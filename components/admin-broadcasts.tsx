"use client";

import { useCallback, useEffect, useMemo, useState } from "react";
import { Ban, Pause, Play, Plus, QrCode, RefreshCw, Send, Smartphone, Trash2, Users, X } from "lucide-react";
import { broadcastLimits, defaultBroadcastVersions, fillMessage, parseContactList } from "@/lib/broadcast-text";
import BroadcastImport from "./broadcast-import";

type Counts = Partial<Record<"pending" | "sending" | "sent" | "skipped" | "uncertain", number>>;
type Campaign = { id: string; name: string; state: "sending" | "paused" | "done" | "cancelled"; total: number; created_at: string; next_send_at: string | null; last_error: string | null; versions: string[]; counts: Counts; instance: string };
type Pace = { hours: [number, number]; dailyMax: number; burst: number };
type Data = { campaigns: Campaign[]; sentToday: Record<string, number>; optouts: string[]; pace: Pace; enabled: boolean; storeInstance: string };
type Recipient = { phone: string; name: string; state: string; sent_at: string | null; last_error: string | null };
type WhatsappNumber = { name: string; state: string; number: string; profileName: string; store: boolean };
type SavedList = { id: string; name: string; count: number; updated_at: string };
type Member = { phone: string; name: string; others: string | null; sent: number };
type SendCheck = { total: number; sent: string[]; queued: string[]; optouts: string[] };
type Pairing = { name: string; qr: string; pairingCode: string; state: string };

const stateNames: Record<Campaign["state"], string> = { sending: "Enviando", paused: "Pausado", done: "Concluído", cancelled: "Cancelado" };
const recipientNames: Record<string, string> = { pending: "Na fila", sending: "Enviando", sent: "Enviado", skipped: "Pulado", uncertain: "Conferir" };
const time = (iso: string) => new Date(iso).toLocaleString("pt-BR", { timeZone: "America/Fortaleza", day: "2-digit", month: "2-digit", hour: "2-digit", minute: "2-digit" });
const prettyPhone = (p: string) => p.replace(/^55(\d{2})(\d{4,5})(\d{4})$/, "($1) $2-$3");
const plural = (n: number, one: string, many: string) => `${n} ${n === 1 ? one : many}`;

async function request<T>(url: string, init?: RequestInit) {
  const response = await fetch(url, { cache: "no-store", ...init, headers: { "Content-Type": "application/json", ...init?.headers } });
  const result = await response.json().catch(() => ({})) as T & { error?: string };
  if (!response.ok) throw new Error(result.error || "Algo deu errado. Tente de novo.");
  return result;
}

export default function AdminBroadcasts() {
  const [data, setData] = useState<Data | null>(null);
  const [numbers, setNumbers] = useState<WhatsappNumber[]>([]);
  const [numbersError, setNumbersError] = useState("");
  const [lists, setLists] = useState<SavedList[]>([]);
  const [error, setError] = useState("");
  const [notice, setNotice] = useState("");
  const [busy, setBusy] = useState("");
  // Novo envio
  const [name, setName] = useState("Convite Noite do Hambúrguer");
  const [instance, setInstance] = useState("");
  const [chosenLists, setChosenLists] = useState<string[]>([]);
  const [list, setList] = useState("");
  const [versions, setVersions] = useState<string[]>(defaultBroadcastVersions);
  const [footer, setFooter] = useState(true);
  const [testPhone, setTestPhone] = useState("");
  const [optoutText, setOptoutText] = useState("");
  const [open, setOpen] = useState<string | null>(null);
  const [recipients, setRecipients] = useState<Recipient[]>([]);
  // Listas
  const [newListName, setNewListName] = useState("");
  const [openList, setOpenList] = useState<string | null>(null);
  const [members, setMembers] = useState<Member[]>([]);
  const [skipContacted, setSkipContacted] = useState(true);
  const [sendCheck, setSendCheck] = useState<SendCheck | null>(null);
  // Números
  const [newNumberName, setNewNumberName] = useState("");
  const [pairPhone, setPairPhone] = useState("");
  const [pairing, setPairing] = useState<Pairing | null>(null);

  const parsed = useMemo(() => parseContactList(list), [list]);
  const blocked = useMemo(() => new Set(data?.optouts ?? []), [data]);
  const pastedSendable = parsed.contacts.filter(c => !blocked.has(c.phone));
  const fromLists = lists.filter(l => chosenLists.includes(l.id)).reduce((sum, l) => sum + l.count, 0);
  // Conta exata vinda do servidor (sem repetidos entre listas); enquanto não chega, uma estimativa.
  const contactedSet = useMemo(() => new Set([...(sendCheck?.sent ?? []), ...(sendCheck?.queued ?? [])]), [sendCheck]);
  const optoutSet = useMemo(() => new Set(sendCheck?.optouts ?? []), [sendCheck]);
  const contactedCount = [...contactedSet].filter(p => !optoutSet.has(p)).length;
  const estimate = sendCheck ? sendCheck.total - optoutSet.size - (skipContacted ? contactedCount : 0) : pastedSendable.length + fromLists;
  const selectedNumber = numbers.find(n => n.name === instance);

  const load = useCallback(async () => setData(await request<Data>("/api/admin/broadcasts")), []);
  const loadLists = useCallback(async () => setLists((await request<{ lists: SavedList[] }>("/api/admin/broadcasts/lists")).lists), []);
  const loadNumbers = useCallback(async () => {
    const result = await request<{ numbers: WhatsappNumber[]; error?: string }>("/api/admin/broadcasts/numbers");
    setNumbers(result.numbers); setNumbersError(result.error ?? "");
    // Padrão: um número conectado que não seja o da loja, para os convites não arriscarem os avisos de pedido.
    setInstance(current => current && result.numbers.some(n => n.name === current) ? current
      : (result.numbers.find(n => !n.store && n.state === "open") ?? result.numbers.find(n => n.state === "open") ?? result.numbers[0])?.name ?? "");
  }, []);
  useEffect(() => {
    load().catch(failure => setError(failure.message));
    loadLists().catch(() => {});
    loadNumbers().catch(failure => setNumbersError(failure.message));
  }, [load, loadLists, loadNumbers]);
  const sending = data?.campaigns.some(c => c.state === "sending");
  const sendKey = JSON.stringify([chosenLists, list, data?.campaigns.length, lists.map(l => l.count)]);
  useEffect(() => {
    setSendCheck(null);
    if (!chosenLists.length && !list.trim()) return;
    const controller = new AbortController();
    const timer = window.setTimeout(() => {
      request<SendCheck>("/api/admin/broadcasts/check", { method: "POST", body: JSON.stringify({ listIds: chosenLists, list }), signal: controller.signal }).then(setSendCheck).catch(() => {});
    }, 450);
    return () => { controller.abort(); window.clearTimeout(timer); };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [sendKey]);
  useEffect(() => {
    if (!sending) return;
    const timer = window.setInterval(() => { if (!document.hidden) load().catch(() => {}); }, 30_000);
    return () => window.clearInterval(timer);
  }, [sending, load]);
  // Enquanto o QR está na tela, confere a cada 4 s se o celular já conectou.
  useEffect(() => {
    if (!pairing || pairing.state === "open") return;
    const timer = window.setInterval(async () => {
      try {
        const { state } = await request<{ state: string }>("/api/admin/broadcasts/numbers", { method: "POST", body: JSON.stringify({ action: "state", name: pairing.name }) });
        if (state === "open") { setPairing(p => p && { ...p, state }); setNotice(`Número "${pairing.name}" conectado. Já dá para escolher ele nos envios.`); loadNumbers().catch(() => {}); }
      } catch { /* tenta de novo no próximo intervalo */ }
    }, 4000);
    return () => window.clearInterval(timer);
  }, [pairing, loadNumbers]);

  async function run(key: string, action: () => Promise<string | void>, after: () => Promise<unknown> = load) {
    setBusy(key); setError(""); setNotice("");
    try { const message = await action(); if (message) setNotice(message); await after(); return true; }
    catch (failure) { setError(failure instanceof Error ? failure.message : "Algo deu errado."); return false; }
    finally { setBusy(""); }
  }

  const start = () => run("start", async () => {
    const who = selectedNumber ? `${selectedNumber.profileName || selectedNumber.name}${selectedNumber.number ? ` (${prettyPhone(selectedNumber.number)})` : ""}` : instance;
    const storeWarning = selectedNumber?.store ? "\n\nAtenção: este é o número da loja, que manda os avisos de pedido." : "";
    if (!window.confirm(`Começar a enviar para cerca de ${plural(estimate, "pessoa", "pessoas")} pelo número ${who}? O envio vai devagar, ao longo de várias horas.${storeWarning}`)) return;
    const result = await request<{ total: number; skippedContacted: number }>("/api/admin/broadcasts", { method: "POST", body: JSON.stringify({ name, list, listIds: chosenLists, versions, footer, instance, skipContacted }) });
    setList(""); setChosenLists([]);
    const skipped = result.skippedContacted ? ` ${plural(result.skippedContacted, "número que já recebeu ficou", "números que já receberam ficaram")} de fora.` : "";
    return `Envio criado para ${plural(result.total, "pessoa", "pessoas")}. As primeiras mensagens saem nos próximos minutos.${skipped}`;
  });
  const test = (message: string) => run("test", async () => {
    await request("/api/admin/broadcasts/test", { method: "POST", body: JSON.stringify({ phone: testPhone, message, footer, instance }) });
    return "Teste enviado. Confira no WhatsApp como chegou.";
  });
  const change = (id: string, action: "pause" | "resume" | "cancel") => run(id + action, async () => {
    if (action === "cancel" && !window.confirm("Cancelar este envio? Quem ainda está na fila não vai receber.")) return;
    await request(`/api/admin/broadcasts/${id}`, { method: "PATCH", body: JSON.stringify({ action }) });
  });
  const optouts = (remove: boolean, phones = optoutText) => run("optout", async () => {
    const result = await request<{ count: number }>("/api/admin/broadcasts/optouts", { method: "POST", body: JSON.stringify({ phones, remove }) });
    if (!remove) setOptoutText("");
    return remove ? "Número liberado para receber de novo." : `${result.count} ${result.count === 1 ? "número não vai" : "números não vão"} mais receber convites.`;
  });
  async function toggleRecipients(id: string) {
    if (open === id) { setOpen(null); return; }
    setOpen(id); setRecipients([]);
    try { setRecipients((await request<{ recipients: Recipient[] }>(`/api/admin/broadcasts/${id}`)).recipients); }
    catch (failure) { setError(failure instanceof Error ? failure.message : "Não foi possível carregar os contatos."); }
  }

  // ----- Listas -----
  const createList = (text: string) => run("list-new", async () => {
    const result = await request<{ added: number }>("/api/admin/broadcasts/lists", { method: "POST", body: JSON.stringify({ name: newListName, list: text }) });
    setNewListName("");
    return `Lista criada com ${plural(result.added, "número", "números")}.`;
  }, loadLists);
  async function toggleList(id: string) {
    if (openList === id) { setOpenList(null); return; }
    setOpenList(id); setMembers([]);
    try { setMembers((await request<{ members: Member[] }>(`/api/admin/broadcasts/lists/${id}`)).members); }
    catch (failure) { setError(failure instanceof Error ? failure.message : "Não foi possível abrir a lista."); }
  }
  const refreshMembers = async (id: string) => { setMembers((await request<{ members: Member[] }>(`/api/admin/broadcasts/lists/${id}`)).members); await loadLists(); };
  const addMembers = (id: string, text: string) => run("list-add", async () => {
    const result = await request<{ added: number }>(`/api/admin/broadcasts/lists/${id}`, { method: "PATCH", body: JSON.stringify({ action: "add", list: text }) });
    return result.added ? `${plural(result.added, "número entrou", "números entraram")} na lista.` : "Esses números já estavam na lista.";
  }, () => refreshMembers(id));
  const removeMember = (id: string, phone: string) => run("list-remove", async () => {
    await request(`/api/admin/broadcasts/lists/${id}`, { method: "PATCH", body: JSON.stringify({ action: "remove", phones: [phone] }) });
  }, () => refreshMembers(id));
  const removeList = (saved: SavedList) => run("list-delete", async () => {
    if (!window.confirm(`Apagar a lista "${saved.name}" com ${plural(saved.count, "número", "números")}? Os envios já feitos não mudam.`)) return;
    await request(`/api/admin/broadcasts/lists/${saved.id}`, { method: "DELETE" });
    setChosenLists(ids => ids.filter(id => id !== saved.id)); if (openList === saved.id) setOpenList(null);
  }, loadLists);

  // ----- Números -----
  const connect = (numberName: string, create: boolean) => run("number-" + numberName, async () => {
    const result = await request<{ qr: string; pairingCode: string }>("/api/admin/broadcasts/numbers", { method: "POST", body: JSON.stringify({ action: create ? "create" : "connect", name: numberName, phone: pairPhone }) });
    if (!result.qr && !result.pairingCode) throw new Error("A Evolution não mandou o QR. Tente Conectar de novo em alguns segundos.");
    setPairing({ name: numberName, qr: result.qr, pairingCode: result.pairingCode, state: "connecting" });
    if (create) setNewNumberName("");
  }, loadNumbers);
  const removeNumber = (item: WhatsappNumber) => run("number-" + item.name, async () => {
    if (!window.confirm(`Desconectar e remover o número "${item.name}" da Evolution? Para usar de novo será preciso ler o QR.`)) return;
    await request("/api/admin/broadcasts/numbers", { method: "POST", body: JSON.stringify({ action: "remove", name: item.name }) });
    return "Número removido.";
  }, loadNumbers);

  const pace = data?.pace;
  const example = pastedSendable[0]?.name || parsed.contacts[0]?.name || "Maria";
  const numberLabel = (n: WhatsappNumber) => `${n.profileName || n.name}${n.number ? ` · ${prettyPhone(n.number)}` : ""}${n.store ? " · número da loja" : ""}${n.state === "open" ? "" : " · desconectado"}`;

  return <section className="broadcasts">
    <div className="broadcasts-heading">
      <div><p className="section-kicker">Divulgação</p><h2>Canal de transmissão</h2>
        <p>Guarde listas de números, escolha por qual WhatsApp sair e o site manda um por um, devagar. Dá pra fechar o painel: o envio continua sozinho.</p></div>
    </div>
    {pace && <ul className="broadcasts-pace">
      <li>Uma mensagem a cada 2 a 4 minutos, com pausa de 15 a 25 min a cada {pace.burst}</li>
      <li>Só das {pace.hours[0]}h às {pace.hours[1]}h, no máximo {pace.dailyMax} por dia em cada número</li>
      <li>Números sem WhatsApp são pulados e, no número da loja, os avisos de pedido passam na frente</li>
    </ul>}
    {data && !data.enabled && <p className="admin-alert">O WhatsApp (Evolution) não está configurado no site. Os envios ficam parados até ele ser ligado.</p>}
    {error && <p className="admin-alert" role="alert">{error}</p>}
    {notice && <p className="admin-success" role="status">{notice}</p>}

    {/* ----- Números de WhatsApp ----- */}
    <div className="admin-panel broadcast-numbers-panel">
      <div className="broadcast-panel-head"><h3><Smartphone size={18} /> Números de WhatsApp</h3>
        <button type="button" className="broadcast-icon-button" onClick={() => loadNumbers().catch(f => setNumbersError(f.message))} title="Atualizar"><RefreshCw size={15} /> Atualizar</button></div>
      <p className="broadcast-panel-help">Cada número conectado na Evolution pode mandar convites, com limite próprio de {pace?.dailyMax ?? 60} por dia. Use um número diferente do da loja para não arriscar os avisos de pedido.</p>
      {numbersError && <p className="broadcast-error">{numbersError}</p>}
      <div className="broadcast-number-grid">{numbers.map(n => <div className={`broadcast-number ${n.state === "open" ? "is-open" : "is-closed"}`} key={n.name}>
        <div><strong>{n.profileName || n.name}</strong><small>{n.number ? prettyPhone(n.number) : "sem número ainda"} · {n.name}</small></div>
        <div className="broadcast-number-tags">
          <span className={`number-state ${n.state === "open" ? "is-open" : ""}`}>{n.state === "open" ? "Conectado" : n.state === "connecting" ? "Aguardando QR" : "Desconectado"}</span>
          {n.store && <span className="number-store">Loja · avisos de pedido</span>}
          <span className="number-today">{data?.sentToday[n.name] ?? 0}/{pace?.dailyMax ?? 60} hoje</span>
        </div>
        <div className="broadcast-actions">
          {n.state !== "open" && <button type="button" disabled={Boolean(busy)} onClick={() => connect(n.name, false)}><QrCode size={15} /> Conectar</button>}
          {!n.store && <button type="button" className="danger" disabled={Boolean(busy)} onClick={() => removeNumber(n)}><Trash2 size={15} /> Remover</button>}
        </div>
      </div>)}</div>
      {pairing && pairing.state !== "open" && <div className="broadcast-pairing" role="dialog" aria-label={`Conectar ${pairing.name}`}>
        <div><h4>Conecte o número &quot;{pairing.name}&quot;</h4>
          <ol><li>No celular desse número, abra o WhatsApp.</li><li>Toque em <b>Configurações › Aparelhos conectados › Conectar um aparelho</b>.</li><li>Aponte a câmera para o QR ao lado.</li></ol>
          {pairing.pairingCode && <p>Ou use o código de pareamento: <b className="pairing-code">{pairing.pairingCode}</b></p>}
          <p className="broadcast-panel-help">Esta tela confere sozinha e avisa quando conectar. O QR vence em cerca de 40 segundos: se vencer, toque em Novo QR.</p>
          <div className="broadcast-actions"><button type="button" disabled={Boolean(busy)} onClick={() => connect(pairing.name, false)}><RefreshCw size={15} /> Novo QR</button><button type="button" onClick={() => setPairing(null)}><X size={15} /> Fechar</button></div></div>
        {/* eslint-disable-next-line @next/next/no-img-element */}
        {pairing.qr && <img src={pairing.qr} width={220} height={220} alt={`QR para conectar ${pairing.name}`} />}
      </div>}
      <details className="broadcast-add-number"><summary><Plus size={15} /> Conectar outro número</summary>
        <div className="broadcast-add-number-body">
          <label className="broadcast-field">Nome para identificar<input value={newNumberName} maxLength={40} onChange={e => setNewNumberName(e.target.value.toLowerCase().replace(/[^a-z0-9_-]/g, "-"))} placeholder="ex.: ejc-maria" /></label>
          <label className="broadcast-field">Telefone desse número (opcional, para código em vez de QR)<input inputMode="tel" value={pairPhone} onChange={e => setPairPhone(e.target.value)} placeholder="(83) 99999-9999" /></label>
          <button type="button" className="admin-primary" disabled={Boolean(busy) || newNumberName.length < 2} onClick={() => connect(newNumberName, true)}><QrCode size={16} /> Gerar QR</button>
        </div>
      </details>
    </div>

    {/* ----- Envios ----- */}
    {data?.campaigns.length ? <div className="broadcasts-list">{data.campaigns.map(c => {
      const sent = (c.counts.sent ?? 0) + (c.counts.uncertain ?? 0), skipped = c.counts.skipped ?? 0, left = (c.counts.pending ?? 0) + (c.counts.sending ?? 0);
      const done = sent + skipped;
      const via = numbers.find(n => n.name === c.instance);
      return <article className={`broadcast-card is-${c.state}`} key={c.id}>
        <div className="broadcast-card-top">
          <div><h3>{c.name}</h3><small>Criado em {time(c.created_at)} · {c.total} contatos · sai por {via ? (via.profileName || via.name) : c.instance}</small></div>
          <span className="status-pill">{stateNames[c.state]}</span>
        </div>
        <div className="broadcast-progress" role="progressbar" aria-valuemin={0} aria-valuemax={c.total} aria-valuenow={done}><i style={{ width: `${c.total ? (done / c.total) * 100 : 0}%` }} /></div>
        <p className="broadcast-numbers"><b>{sent}</b> enviados · <b>{left}</b> na fila · <b>{skipped}</b> pulados{c.counts.uncertain ? <> · <b>{c.counts.uncertain}</b> para conferir</> : null}
          {c.state === "sending" && c.next_send_at && left > 0 ? <span> · próxima por volta de {time(c.next_send_at)}</span> : null}</p>
        {c.last_error && c.state !== "done" && <p className="broadcast-error">{c.last_error}</p>}
        <div className="broadcast-actions">
          {c.state === "sending" && <button type="button" disabled={Boolean(busy)} onClick={() => change(c.id, "pause")}><Pause size={15} /> Pausar</button>}
          {c.state === "paused" && <button type="button" disabled={Boolean(busy)} onClick={() => change(c.id, "resume")}><Play size={15} /> Retomar</button>}
          {(c.state === "sending" || c.state === "paused") && <button type="button" className="danger" disabled={Boolean(busy)} onClick={() => change(c.id, "cancel")}><X size={15} /> Cancelar</button>}
          <button type="button" onClick={() => toggleRecipients(c.id)}><Users size={15} /> {open === c.id ? "Esconder contatos" : "Ver contatos"}</button>
        </div>
        {open === c.id && <div className="broadcast-recipients">{recipients.length ? <table><tbody>{recipients.map(r => <tr key={r.phone}>
          <td>{r.name || "—"}</td><td>{prettyPhone(r.phone)}</td><td><span className={`recipient-state is-${r.state}`}>{recipientNames[r.state] ?? r.state}</span></td>
          <td>{r.sent_at ? time(r.sent_at) : r.last_error ?? ""}</td>
          <td>{r.state === "pending" && <button type="button" title="Não enviar para este número" onClick={() => optouts(false, r.phone)}><Ban size={14} /></button>}</td>
        </tr>)}</tbody></table> : <p>Carregando...</p>}</div>}
      </article>;
    })}</div> : null}

    {/* ----- Listas de transmissão ----- */}
    <div className="admin-panel broadcast-lists-panel">
      <div className="broadcast-panel-head"><h3><Users size={18} /> Listas de transmissão <small>({lists.length})</small></h3></div>
      <p className="broadcast-panel-help">Guarde grupos de números, como &quot;EJC&quot;, &quot;Paróquia&quot; ou &quot;Família&quot;, e use em quantos envios quiser. Número repetido não entra duas vezes.</p>
      {lists.length ? <ul className="broadcast-saved-lists">{lists.map(saved => <li key={saved.id} className={openList === saved.id ? "is-open" : ""}>
        <div className="broadcast-saved-row">
          <button type="button" className="broadcast-saved-name" onClick={() => toggleList(saved.id)} aria-expanded={openList === saved.id}><strong>{saved.name}</strong><small>{plural(saved.count, "número", "números")}</small></button>
          <button type="button" className="broadcast-icon-button danger" title="Apagar lista" disabled={Boolean(busy)} onClick={() => removeList(saved)}><Trash2 size={15} /></button>
        </div>
        {openList === saved.id && <div className="broadcast-saved-body">
          <BroadcastImport listId={saved.id} busy={busy === "list-add"} label="Acrescentar números (um por linha: Nome, telefone)" submitLabel={n => n ? `Acrescentar ${plural(n, "número", "números")}` : "Acrescentar à lista"} onSubmit={text => addMembers(saved.id, text)} />
          <div className="broadcast-recipients">{members.length ? <table><tbody>{members.map(m => <tr key={m.phone}>
            <td>{m.name || "—"}</td><td>{prettyPhone(m.phone)}</td>
            <td className="member-flags">{m.others && <span className="member-flag" title={`Também está em: ${m.others}`}>também em {m.others}</span>}{m.sent > 0 && <span className="member-flag is-sent">{m.sent === 1 ? "já recebeu" : `recebeu ${m.sent}×`}</span>}</td>
            <td><button type="button" title="Tirar da lista" onClick={() => removeMember(saved.id, m.phone)}><X size={14} /></button></td>
          </tr>)}</tbody></table> : <p>{saved.count ? "Carregando..." : "Lista vazia. Acrescente números acima."}</p>}</div>
        </div>}
      </li>)}</ul> : <p className="broadcast-panel-help">Nenhuma lista ainda.</p>}
      <details className="broadcast-add-number" open={!lists.length}><summary><Plus size={15} /> Nova lista</summary>
        <div className="broadcast-add-number-body">
          <label className="broadcast-field">Nome da lista<input value={newListName} maxLength={60} onChange={e => setNewListName(e.target.value)} placeholder="ex.: EJC 2026" /></label>
          <BroadcastImport busy={busy === "list-new"} disabled={!newListName.trim()} label="Números (um por linha: Nome, telefone)" submitLabel={n => n ? `Criar lista com ${plural(n, "número", "números")}` : "Criar lista vazia"} onSubmit={createList} />
        </div>
      </details>
    </div>

    {/* ----- Novo envio ----- */}
    <div className="admin-panel broadcast-new">
      <h3>Novo envio</h3>
      <label className="broadcast-field">Nome do envio<input value={name} maxLength={80} onChange={e => setName(e.target.value)} /></label>
      <label className="broadcast-field">Sai pelo número
        <select value={instance} onChange={e => setInstance(e.target.value)}>
          {!numbers.length && <option value="">Nenhum número disponível</option>}
          {numbers.map(n => <option key={n.name} value={n.name} disabled={n.state !== "open"}>{numberLabel(n)}</option>)}
        </select>
      </label>
      {selectedNumber?.store && <p className="broadcast-error">Este é o número da loja. Se ele for bloqueado, os avisos de pedido também param. Prefira outro número para convites.</p>}
      <div className="broadcast-field"><span>Para quem</span>
        {lists.length ? <div className="broadcast-list-choices">{lists.map(saved => <label key={saved.id} className={chosenLists.includes(saved.id) ? "is-on" : ""}>
          <input type="checkbox" checked={chosenLists.includes(saved.id)} onChange={e => setChosenLists(ids => e.target.checked ? [...ids, saved.id] : ids.filter(id => id !== saved.id))} />
          {saved.name} <small>{saved.count}</small></label>)}</div> : <small className="broadcast-panel-help">Crie uma lista acima ou cole os números aqui embaixo.</small>}
      </div>
      <label className="broadcast-field">Números avulsos (opcional, um por linha: Nome, telefone)
        <textarea rows={4} value={list} onChange={e => setList(e.target.value)} placeholder={"Maria Silva, (83) 99876-5432\nJoão, 83 98888-7777"} />
      </label>
      {sendCheck && contactedCount > 0 && <label className="broadcast-check broadcast-skip"><input type="checkbox" checked={skipContacted} onChange={e => setSkipContacted(e.target.checked)} /> Pular {plural(contactedCount, "número que já recebeu", "números que já receberam")} convite ou {contactedCount === 1 ? "está" : "estão"} na fila de outro envio</label>}
      <p className="broadcast-parse">{sendCheck ? "" : "Cerca de "}<b>{estimate}</b> vão receber{sendCheck && sendCheck.total !== pastedSendable.length + fromLists && <> · repetidos entre listas já tirados</>}{chosenLists.length ? <> · {plural(chosenLists.length, "lista", "listas")}</> : null}
        {list.trim() && <> · {pastedSendable.length} avulsos</>}
        {(sendCheck ? optoutSet.size : parsed.contacts.length - pastedSendable.length) > 0 && <> · {sendCheck ? optoutSet.size : parsed.contacts.length - pastedSendable.length} pediram para não receber</>}
        {parsed.invalid.length > 0 && <> · <span className="warn">{plural(parsed.invalid.length, "linha", "linhas")} sem telefone válido</span></>}
        {estimate > broadcastLimits.contacts && <> · <span className="warn">máximo de {broadcastLimits.contacts} por envio</span></>}</p>

      <div className="broadcast-versions">
        <p>Mensagem <small>Use {"{nome}"} para o primeiro nome. Com mais de uma versão, cada pessoa recebe uma diferente, o que ajuda a não parecer envio em massa.</small></p>
        {versions.map((text, index) => <div className="broadcast-version" key={index}>
          <div className="broadcast-version-head"><b>Versão {index + 1}</b>
            {versions.length > 1 && <button type="button" onClick={() => setVersions(v => v.filter((_, i) => i !== index))}><Trash2 size={14} /> Remover</button>}</div>
          <textarea rows={8} maxLength={broadcastLimits.messageLength} value={text} onChange={e => setVersions(v => v.map((t, i) => i === index ? e.target.value : t))} />
          <details><summary>Como chega para {example}</summary><pre>{fillMessage(text, example, footer)}</pre></details>
          <button type="button" className="broadcast-test" disabled={busy === "test" || !testPhone.trim() || !text.trim() || selectedNumber?.state !== "open"} onClick={() => test(text)}><Send size={14} /> Enviar teste desta versão</button>
        </div>)}
        {versions.length < broadcastLimits.versions && <button type="button" className="broadcast-add" onClick={() => setVersions(v => [...v, ""])}><Plus size={15} /> Adicionar versão</button>}
      </div>
      <label className="broadcast-check"><input type="checkbox" checked={footer} onChange={e => setFooter(e.target.checked)} /> Terminar com &quot;Se preferir não receber esse tipo de mensagem, é só me avisar&quot; (diminui denúncias de spam)</label>
      <label className="broadcast-field broadcast-test-phone">Seu WhatsApp para os testes<input inputMode="tel" value={testPhone} onChange={e => setTestPhone(e.target.value)} placeholder="(83) 99999-9999" /></label>
      <p className="broadcast-note">Use listas de pessoas que conhecem a ação, como grupos da paróquia e do EJC. A lista de clientes do site não pode ser usada para isso: a política de privacidade só permite mensagens sobre o próprio pedido.</p>
      <button type="button" className="admin-primary" disabled={busy === "start" || !estimate || estimate > broadcastLimits.contacts || !name.trim() || !versions.some(v => v.trim()) || selectedNumber?.state !== "open"} onClick={start}>
        <Send size={17} /> {busy === "start" ? "Criando..." : `Começar envio para ${sendCheck ? "" : "cerca de "}${plural(estimate, "pessoa", "pessoas")}`}</button>
    </div>

    <div className="admin-panel broadcast-optouts">
      <h3>Não querem receber <small>({data?.optouts.length ?? 0})</small></h3>
      <p>Quem responder pedindo para sair entra aqui e é pulado em todos os envios e todos os números, inclusive os que já estão na fila.</p>
      <div className="broadcast-optout-add"><input value={optoutText} onChange={e => setOptoutText(e.target.value)} placeholder="Telefones, separados por vírgula" /><button type="button" disabled={busy === "optout" || !optoutText.trim()} onClick={() => optouts(false)}><Ban size={15} /> Adicionar</button></div>
      {data?.optouts.length ? <ul>{data.optouts.map(p => <li key={p}>{prettyPhone(p)}<button type="button" title="Liberar este número" onClick={() => optouts(true, p)}><X size={13} /></button></li>)}</ul> : null}
    </div>
  </section>;
}
