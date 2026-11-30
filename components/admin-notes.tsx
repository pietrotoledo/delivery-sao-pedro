"use client";

import { Fragment, useCallback, useEffect, useMemo, useRef, useState, type CSSProperties } from "react";
import { flushSync } from "react-dom";
import Link from "next/link";
import Image from "next/image";
import { ArrowLeft, CheckCircle2, Printer, RefreshCw } from "lucide-react";
import { orderItemLabels } from "@/lib/order-item-labels";
import { requestJson } from "@/lib/client-request";
import { dayLabel } from "./admin-report";
import QrCode from "./qr-code";
import { deliveryDirectionsUrl } from "@/lib/delivery-links";

type Order = {
  id: string; name: string; phone?: string | null; method: string; neighborhood: string | null; address: string | null; notes: string | null;
  items_json: string; burger_count: number; total: number | null; status: string; paid_at: string | null;
  printed_at?: string | null; print_count?: number; delivery_driver_name?: string | null;
};
type Data = { orders: Order[]; day?: string; settings: { currentDay?: string } };
type Which = "new" | "all";
type Method = "all" | "delivery" | "pickup";
type Sort = "paid" | "neighborhood";
type Paper = "a4" | "thermal";
type PerSheet = "2" | "4" | "6" | "9";
// Grade de cada folha A4: colunas × linhas.
const grid: Record<PerSheet, [number, number]> = { "2": [1, 2], "4": [2, 2], "6": [2, 3], "9": [3, 3] };

type Fit = Record<string, { span: number; zoom: number }>;
type Slot = { order: Order; row: number; col: number; span: number; zoom: number };

/** Distribui as notas nas folhas A4: cada uma ocupa 1 espaço, ou mais na vertical se for longa.
 *  Uma nota curta pode voltar para um buraco de uma folha anterior, para não desperdiçar papel. */
function layoutSheets(orders: Order[], fit: Fit, cols: number, rows: number) {
  const sheets: { slots: Slot[]; taken: boolean[][] }[] = [];
  const spot = (taken: boolean[][], span: number) => {
    for (let row = 0; row + span <= rows; row++) for (let col = 0; col < cols; col++) {
      if (Array.from({ length: span }, (_, step) => taken[row + step][col]).every(used => !used)) return { row, col };
    }
    return null;
  };
  for (const order of orders) {
    const span = Math.min(rows, fit[order.id]?.span ?? 1);
    let sheet = sheets.find(item => spot(item.taken, span));
    if (!sheet) { sheet = { slots: [], taken: Array.from({ length: rows }, () => Array<boolean>(cols).fill(false)) }; sheets.push(sheet); }
    const place = spot(sheet.taken, span)!;
    for (let step = 0; step < span; step++) sheet.taken[place.row + step][place.col] = true;
    sheet.slots.push({ order, ...place, span, zoom: fit[order.id]?.zoom ?? 1 });
  }
  return sheets.map(sheet => sheet.slots);
}

const money = (cents: number) => (cents / 100).toLocaleString("pt-BR", { style: "currency", currency: "BRL" });
const time = (value: string) => new Date(value).toLocaleTimeString("pt-BR", { timeZone: "America/Sao_Paulo", hour: "2-digit", minute: "2-digit" });
// Telefone legível no papel: (83) 99999-9999. Formato desconhecido sai como veio.
const phoneText = (phone: string) => {
  const digits = phone.replace(/\D/g, "").replace(/^55(?=\d{10,11}$)/, "");
  return digits.length === 11 ? `(${digits.slice(0, 2)}) ${digits.slice(2, 7)}-${digits.slice(7)}`
    : digits.length === 10 ? `(${digits.slice(0, 2)}) ${digits.slice(2, 6)}-${digits.slice(6)}` : phone.trim();
};
const code = (id: string) => id.slice(0, 8).toUpperCase();
const items = (order: Order) => (JSON.parse(order.items_json) as (Parameters<typeof orderItemLabels>[0] & { id: string })[]).flatMap(item => orderItemLabels({ ...item, name: item.name || item.id }));

/** Notas da cozinha e da entrega em lote: imprime todas de uma vez e marca quais já saíram. */
export default function AdminNotes() {
  const [data, setData] = useState<Data | null>(null);
  const [error, setError] = useState("");
  const [which, setWhich] = useState<Which>("new");
  const [method, setMethod] = useState<Method>("all");
  const [sort, setSort] = useState<Sort>("paid");
  // Sem padrão salvo, abre em Folha A4 com 4 notas por folha. Trocar a opção vale só agora;
  // o botão "Definir como padrão" guarda a escolha neste navegador para as próximas vezes.
  const [paper, setPaper] = useState<Paper>("a4");
  const [perSheet, setPerSheet] = useState<PerSheet>("4");
  const [saved, setSaved] = useState<{ paper: Paper; perSheet: PerSheet }>({ paper: "a4", perSheet: "4" });
  useEffect(() => {
    const timer = window.setTimeout(() => {
      try {
        const stored = JSON.parse(localStorage.getItem("notes-default") || "null") as { paper?: string; perSheet?: string } | null;
        if (!stored) return;
        const next = { paper: stored.paper === "thermal" ? "thermal" as const : "a4" as const, perSheet: stored.perSheet && stored.perSheet in grid ? stored.perSheet as PerSheet : "4" as const };
        setSaved(next); setPaper(next.paper); setPerSheet(next.perSheet);
      } catch { /* sem armazenamento */ }
    }, 0);
    return () => window.clearTimeout(timer);
  }, []);
  const isDefault = saved.paper === paper && (paper === "thermal" || saved.perSheet === perSheet);
  const makeDefault = () => { const next = { paper, perSheet }; setSaved(next); try { localStorage.setItem("notes-default", JSON.stringify(next)); } catch { /* sem armazenamento */ } };
  const [busy, setBusy] = useState(false);
  const pageRef = useRef<HTMLDivElement>(null);
  const [printing, setPrinting] = useState(false);
  const [fit, setFit] = useState<Fit>({});
  const [links, setLinks] = useState<Record<string, string>>({});
  const [lastBatch, setLastBatch] = useState<{ ids: string[]; at: string } | null>(null);
  // Notas desmarcadas na tela: continuam aparecendo, mas não vão para o papel nem são marcadas como impressas.
  const [skipped, setSkipped] = useState<Set<string>>(() => new Set());

  const load = useCallback(async () => {
    const day = new URLSearchParams(window.location.search).get("day");
    const { response, result } = await requestJson<Data & { error?: string }>(`/api/admin${day ? `?day=${encodeURIComponent(day)}` : ""}`, { cache: "no-store" });
    if (response.status === 403) throw new Error("Entre no painel com a senha da equipe e volte para esta página.");
    if (!response.ok || !Array.isArray(result.orders)) throw new Error(result.error || "Não foi possível carregar os pedidos.");
    setData(result);
    setError("");
  }, []);

  useEffect(() => {
    const run = () => { load().catch(failure => setError(failure instanceof Error ? failure.message : "Falha ao carregar.")); };
    run();
    // Pedidos novos chegam durante a noite: atualiza a cada 15 s enquanto a aba estiver aberta.
    const timer = window.setInterval(() => { if (document.visibilityState === "visible") run(); }, 15000);
    return () => window.clearInterval(timer);
  }, [load]);

  // Só pedidos pagos viram nota. O número de cada nota segue a ordem do pagamento, igual à fila da cozinha.
  const paid = useMemo(() => (data?.orders ?? [])
    .filter(order => order.paid_at && order.status !== "refunded")
    .sort((a, b) => (a.paid_at || "").localeCompare(b.paid_at || "")), [data]);
  const number = useMemo(() => new Map(paid.map((order, index) => [order.id, index + 1])), [paid]);
  const fresh = paid.filter(order => !order.printed_at);
  const selected = paid
    .filter(order => which === "all" || !order.printed_at)
    .filter(order => method === "all" || order.method === method)
    .sort((a, b) => sort === "neighborhood"
      ? (a.method === "pickup" ? "zzz" : a.neighborhood || "").localeCompare(b.method === "pickup" ? "zzz" : b.neighborhood || "", "pt-BR") || number.get(a.id)! - number.get(b.id)!
      : number.get(a.id)! - number.get(b.id)!);
  const chosen = selected.filter(order => !skipped.has(order.id));
  const toggle = (id: string) => setSkipped(current => { const next = new Set(current); if (next.has(id)) next.delete(id); else next.add(id); return next; });
  const pickAll = () => setSkipped(current => { const next = new Set(current); selected.forEach(order => next.delete(order.id)); return next; });
  const pickNone = () => setSkipped(current => new Set([...current, ...selected.map(order => order.id)]));
  // Link da equipe de cada entrega paga, para o QR "Confirmar entrega". Retirada não precisa. Busca só os que ainda não tem.
  const missing = paid.filter(order => order.method === "delivery" && !links[order.id]).map(order => order.id).join(",");
  useEffect(() => {
    if (!missing) return;
    let cancelled = false;
    requestJson<{ links?: Record<string, string> }>("/api/admin/print-notes/links", {
      method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify({ ids: missing.split(",").slice(0, 500) }),
    }).then(({ result }) => { if (!cancelled && result.links) setLinks(current => ({ ...current, ...result.links })); }).catch(() => { /* a nota sai sem o QR de confirmar */ });
    return () => { cancelled = true; };
  }, [missing]);
  const reprints = chosen.filter(order => order.printed_at).length;
  // No A4 as notas vão em grupos de uma folha cada, para sair sempre a mesma quantidade por página.
  const [cols, rows] = grid[perSheet];
  // Na tela aparecem todas as do filtro, para poder marcar e desmarcar; no papel, só as marcadas.
  const shown = printing ? chosen : selected;
  const sheets = paper === "a4" ? layoutSheets(shown, fit, cols, rows) : [shown.map(order => ({ order, row: 0, col: 0, span: 1, zoom: 1 }))];

  // Antes de imprimir (pelo botão ou Ctrl+P), mede cada nota no tamanho real do papel.
  // Nota mais alta que o espaço ocupa dois ou mais espaços; se nem a folha inteira bastar, a letra diminui até caber.
  useEffect(() => {
    const before = () => {
      flushSync(() => { setPrinting(true); setFit({}); });
      if (paper !== "a4" || !pageRef.current) return;
      const cell = (284 / rows) * (96 / 25.4);
      const next: Fit = {};
      pageRef.current.querySelectorAll<HTMLElement>(".note[data-id]").forEach(note => {
        const last = note.lastElementChild as HTMLElement | null;
        if (!last) return;
        const height = last.getBoundingClientRect().bottom - note.getBoundingClientRect().top + parseFloat(getComputedStyle(note).paddingBottom);
        const span = Math.min(rows, Math.max(1, Math.ceil(height / cell - 0.01)));
        next[note.dataset.id!] = { span, zoom: height > rows * cell ? (rows * cell) / height * 0.97 : 1 };
      });
      flushSync(() => setFit(next));
    };
    const after = () => setPrinting(false);
    window.addEventListener("beforeprint", before);
    window.addEventListener("afterprint", after);
    return () => { window.removeEventListener("beforeprint", before); window.removeEventListener("afterprint", after); };
  }, [paper, rows]);
  const day = data?.day ?? data?.settings.currentDay ?? "";

  async function print() {
    if (!chosen.length || busy) return;
    if (chosen.some(order => order.method === "delivery" && !links[order.id]) && !window.confirm("Os QR codes de confirmar ainda estão carregando. Imprimir sem eles?")) return;
    if (reprints && !window.confirm(`${reprints} ${reprints === 1 ? "nota já foi impressa" : "notas já foram impressas"} antes. Imprimir de novo mesmo assim?`)) return;
    setBusy(true);
    setError("");
    try {
      const { response, result } = await requestJson<{ printedAt?: string; error?: string }>("/api/admin/print-notes", {
        method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify({ ids: chosen.map(order => order.id) }),
      });
      if (!response.ok || !result.printedAt) throw new Error(result.error || "Não foi possível marcar as notas.");
      setLastBatch({ ids: chosen.map(order => order.id), at: result.printedAt });
      // A impressão usa o que está na tela agora; a marcação nova aparece depois que a janela fecha.
      window.print();
      await load();
    } catch (failure) { setError(failure instanceof Error ? failure.message : "Não foi possível imprimir."); }
    finally { setBusy(false); }
  }

  async function undo() {
    if (!lastBatch || busy) return;
    setBusy(true);
    setError("");
    try {
      const { response, result } = await requestJson<{ error?: string }>("/api/admin/print-notes", {
        method: "DELETE", headers: { "Content-Type": "application/json" }, body: JSON.stringify({ ids: lastBatch.ids }),
      });
      if (!response.ok) throw new Error(result.error || "Não foi possível desfazer.");
      setLastBatch(null);
      await load();
    } catch (failure) { setError(failure instanceof Error ? failure.message : "Não foi possível desfazer."); }
    finally { setBusy(false); }
  }

  const choice = <T extends string>(value: T, current: T, set: (value: T) => void, text: string) =>
    <button type="button" className={value === current ? "selected" : ""} aria-pressed={value === current} onClick={() => set(value)}>{text}</button>;

  return <div ref={pageRef} className={`notes-page paper-${paper} per-${perSheet} cols-${cols}${printing ? " printing" : ""}`} style={{ "--cols": cols, "--rows": rows } as CSSProperties}>
    <header className="notes-bar">
      <Link href="/admin" className="notes-back"><ArrowLeft size={16} aria-hidden="true" /> Painel</Link>
      <div className="notes-title">
        <h1>Notas dos pedidos</h1>
        <p>{day ? dayLabel(day) : "Carregando..."} · {paid.length} pagos · <b>{fresh.length} {fresh.length === 1 ? "nova" : "novas"}</b> para imprimir</p>
      </div>
      <button type="button" className="notes-print" disabled={!chosen.length || busy} onClick={print}>
        <Printer size={18} aria-hidden="true" /> {busy ? "Preparando..." : chosen.length ? `Imprimir ${chosen.length} ${chosen.length === 1 ? "nota" : "notas"}` : selected.length ? "Marque as notas" : "Nada para imprimir"}
      </button>
    </header>

    <section className="notes-options" aria-label="O que imprimir">
      <div className="notes-group" role="group" aria-label="Quais notas">{choice<Which>("new", which, setWhich, `Só novas (${fresh.length})`)}{choice<Which>("all", which, setWhich, `Todas (${paid.length})`)}</div>
      <div className="notes-group" role="group" aria-label="Tipo de pedido">{choice<Method>("all", method, setMethod, "Tudo")}{choice<Method>("delivery", method, setMethod, "Entrega")}{choice<Method>("pickup", method, setMethod, "Retirada")}</div>
      <div className="notes-group" role="group" aria-label="Ordem">{choice<Sort>("paid", sort, setSort, "Ordem do pagamento")}{choice<Sort>("neighborhood", sort, setSort, "Por bairro")}</div>
      <div className="notes-group" role="group" aria-label="Papel">{choice<Paper>("a4", paper, setPaper, "Folha A4")}{choice<Paper>("thermal", paper, setPaper, "Térmica · 1 por nota")}</div>
      {paper === "a4" && <div className="notes-group" role="group" aria-label="Notas por folha A4"><span className="notes-group-label">Por folha</span>{(Object.keys(grid) as PerSheet[]).map(value => <Fragment key={value}>{choice<PerSheet>(value, perSheet, setPerSheet, value)}</Fragment>)}</div>}
      <button type="button" className="notes-default" disabled={isDefault} onClick={makeDefault}>{isDefault ? <><CheckCircle2 size={14} aria-hidden="true" /> Padrão</> : "Definir como padrão"}</button>
      <span className="notes-refresh"><RefreshCw size={13} aria-hidden="true" /> Atualiza sozinho</span>
    </section>

    {error && <p className="notes-error" role="alert">{error}</p>}
    {lastBatch && <p className="notes-done" role="status"><CheckCircle2 size={16} aria-hidden="true" /> <span>{lastBatch.ids.length} {lastBatch.ids.length === 1 ? "nota marcada" : "notas marcadas"} como impressa{lastBatch.ids.length === 1 ? "" : "s"} às {time(lastBatch.at)}. Era só um teste ou a impressão não saiu?</span><button type="button" disabled={busy} onClick={undo}>Desfazer</button></p>}
    {selected.length > 0 && <div className="notes-pickbar" role="group" aria-label="Escolher notas">
      <span><b>{chosen.length}</b> de {selected.length} {selected.length === 1 ? "nota marcada" : "notas marcadas"} para imprimir. Desmarque as que não quer imprimir agora.</span>
      <button type="button" onClick={pickAll} disabled={chosen.length === selected.length}>Marcar todas</button>
      <button type="button" onClick={pickNone} disabled={!chosen.length}>Desmarcar todas</button>
    </div>}
    {data && !selected.length && <p className="notes-empty">{which === "new" && paid.length ? "Todas as notas pagas já foram impressas. Os pedidos novos aparecem aqui sozinhos." : "Nenhum pedido pago nesse filtro ainda."}</p>}

    <div className="notes-list">
      {sheets.map((sheet, page) => <div key={page} className="notes-sheet">{sheet.map(({ order, row, col, span, zoom }) => {
        const delivery = order.method === "delivery";
        const place = printing && paper === "a4" ? { gridColumn: col + 1, gridRow: `${row + 1} / span ${span}`, zoom } : undefined;
        const picked = !skipped.has(order.id);
        return <article key={order.id} data-id={order.id} style={place} className={`note${order.printed_at ? " is-printed" : ""}${picked ? "" : " is-skipped"}${col === cols - 1 ? " last-col" : ""}`}>
          <label className="note-pick"><input type="checkbox" checked={picked} onChange={() => toggle(order.id)} /><span>{picked ? "Vai imprimir" : "Não vai imprimir"}</span></label>
          {order.printed_at && <p className="note-flag">Já impressa às {time(order.printed_at)}{(order.print_count ?? 0) > 1 ? ` · ${order.print_count}×` : ""}</p>}
          <div className="note-brand"><Image src="/pablo/pablo-acenando.webp" alt="" width={503} height={700} sizes="32px" /><span>BLUECKYARDIGANS</span><small>Noite do Hambúrguer</small></div>
          <div className="note-head">
            <span className="note-number">Nº {number.get(order.id)}</span>
            <span className={`note-method${delivery ? " is-delivery" : ""}`}>{delivery ? "ENTREGA" : "RETIRADA"}</span>
          </div>
          <h2>{order.name}</h2>
          {order.phone?.trim() && <p className="note-phone">Tel. {phoneText(order.phone)}</p>}
          <p className="note-meta">#{code(order.id)} · pago às {time(order.paid_at!)}</p>
          {delivery && <p className="note-address"><b>{order.neighborhood || "Bairro não informado"}</b>{order.address ? ` · ${order.address}` : ""}</p>}
          {order.delivery_driver_name && <p className="note-meta">Entregador: {order.delivery_driver_name}</p>}
          <ul className="note-items">{items(order).map((line, index) => <li key={index}>{line}</li>)}</ul>
          {order.notes && <p className="note-obs"><b>Obs.:</b> {order.notes}</p>}
          <div className="note-qrs">
            {delivery && order.address && <figure><QrCode value={deliveryDirectionsUrl(order.address, order.neighborhood)} label="Rota no Google Maps" /><figcaption>Rota no Maps</figcaption></figure>}
            {delivery && links[order.id] && <figure><QrCode value={links[order.id]} label="Confirmar entrega" /><figcaption>Confirmar entrega</figcaption></figure>}
          </div>
          <div className="note-foot"><span>{order.burger_count} {order.burger_count === 1 ? "hambúrguer" : "hambúrgueres"}</span><strong>{order.total === null ? "—" : money(order.total)} · PAGO</strong></div>
        </article>;
      })}</div>)}
    </div>
  </div>;
}
