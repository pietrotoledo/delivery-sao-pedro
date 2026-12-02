"use client";

import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import Link from "next/link";
import Image from "next/image";
import { ArrowRight, ArrowUpRight, CirclePause, Clock3, Columns3, ContactRound, FileBarChart, LayoutDashboard, List, LogOut, PackageCheck, Printer, RefreshCw, Search, Send, ShoppingBag, Truck, Undo2 } from "lucide-react";
import { orderItemLabels } from "@/lib/order-item-labels";
import { eventLocation } from "@/lib/event-location";
import { addressWithNeighborhood } from "@/lib/delivery-links";
import { deliveryAreas, deliveryFeeFor } from "@/lib/delivery-areas";
import { requestJson, singleFlight } from "@/lib/client-request";
import { formatBrazilianMobile } from "@/lib/phone";
import BrandAvatar from "./brand-avatar";
import AdminProducts from "./admin-products";
import AdminContacts from "./admin-contacts";
import AdminBroadcasts from "./admin-broadcasts";
import DeliveryDashboard from "./delivery-dashboard";
import useDeliverySync from "./use-delivery-sync";
import { startVisiblePolling } from "@/lib/visible-polling";
import WhatsAppIcon from "./whatsapp-icon";
import AdminKanban from "./admin-kanban";
import AdminReport, { dayLabel } from "./admin-report";
import AdminDays, { type SalesDay } from "./admin-days";

type Order = {
  id: string; created_at: string; name: string; phone: string; email: string | null; method: string;
  neighborhood: string | null; address: string | null; notes: string | null;
  items_json: string; burger_count: number; subtotal: number;
  delivery_fee: number | null; total: number | null; status: string;
  paid_at: string | null; payment_mode: string | null; payment_note: string | null; refund_note: string | null; checkout_url: string | null;
  handoff_confirmed_at: string | null; handoff_note: string | null;
  printed_at?: string | null; print_count?: number;
  delivery_driver_name?: string | null; delivery_route_id?: string | null;
};
type Notice = { order_id: string; event: string; state: string; attempts: number; last_error: string | null; accepted_at: string | null; channel: "whatsapp" | "email" };
type AdminData = { orders: Order[]; notifications?: Notice[]; settings: { capacity: number; paused: boolean; currentDay?: string }; day?: string; dayCapacity?: number; days?: SalesDay[]; allTimeRevenue?: number; nightsWithSales?: number; paid: number; completedBurgers: number; demo: boolean; error?: string };
type Mode = "list" | "kanban" | "report";
type Filter = "all" | "attention" | "payment" | "paid" | "active" | "closed";
const noticeEvents: Record<string, string> = { pix_available: "link Pix", paid: "pagamento", preparing: "preparo", ready: "pedido pronto", out_for_delivery: "saiu para entrega", completed: "conclusão", event_morning: "lembrete do evento · 11h", event_evening: "lembrete do evento · 18h" };
const noticeStates: Record<string, string> = { failed: "falhou; nova tentativa programada", uncertain: "resultado incerto; confira o WhatsApp antes de reenviar", superseded: "substituído", pending: "pendente", sending: "enviando" };

const money = (cents: number) => (cents / 100).toLocaleString("pt-BR", { style: "currency", currency: "BRL" });
const wholeMoney = (cents: number) => (cents / 100).toLocaleString("pt-BR", { style: "currency", currency: "BRL", maximumFractionDigits: 0 });
const labels: Record<string, string> = {
  awaiting_quote: "Aguardando taxa", ready_for_payment: "Aguardando pagamento",
  awaiting_payment: "Aguardando pagamento", paid: "Pago", preparing: "Em preparo",
  ready: "Pronto", out_for_delivery: "Saiu para entrega",
  completed: "Concluído", refunded: "Devolução registrada", expired: "Expirado · Pix não pago",
};
const names: Record<string, string> = {
  classic: "Clássico", bacon: "Bacon", "fries-small": "Batata pequena",
  "fries-large": "Batata grande", water: "Água mineral",
  coke: "Coca-Cola", "coke-zero": "Coca-Cola Zero",
};
const closedStatuses = new Set(["completed", "refunded"]);
const normalizeName = (value: string) => value.normalize("NFD").replace(/[\u0300-\u036f]/g, "").toLocaleLowerCase("pt-BR").trim().replace(/\s+/g, " ");

// Telefone salvo como 5583999000019 aparece como (83) 99900-0019.
function displayPhone(phone: string) {
  const digits = phone.replace(/\D/g, "");
  return formatBrazilianMobile(digits.length === 13 && digits.startsWith("55") ? digits.slice(2) : phone);
}

function whatsappHref(phone: string) {
  if (!/^\+?[\d\s().-]+$/.test(phone.trim()) || (phone.trim().startsWith("+") && !phone.trim().startsWith("+55"))) return null;
  const digits = phone.replace(/\D/g, "");
  const number = digits.length === 10 || digits.length === 11 ? `55${digits}` : digits;
  return /^55\d{10,11}$/.test(number) ? `https://wa.me/${number}` : null;
}

function savedMode(): Mode {
  try { const saved = typeof window === "undefined" ? null : localStorage.getItem("admin-mode"); return saved === "kanban" || saved === "report" ? saved : "list"; } catch { return "list"; }
}

function itemsText(order: { items_json: string }) {
  const products = JSON.parse(order.items_json) as { id: string; quantity: number; name?: string; removedIngredients?: string[]; unitRemovals?: string[][]; unitDrinks?: string[] }[];
  return products.flatMap(item => orderItemLabels({ ...item, name: item.name || names[item.id] || item.id })).join(" · ");
}

export default function AdminDashboard({ view = "orders" }: { view?: "orders" | "products" | "contacts" | "broadcasts" | "deliveries" }) {
  const [data, setData] = useState<AdminData | null>(null);
  const [capacity, setCapacity] = useState(100);
  const [loading, setLoading] = useState(true);
  const [restricted, setRestricted] = useState(false);
  const [loginBusy, setLoginBusy] = useState(false);
  const [filter, setFilter] = useState<Filter>("all");
  const [methodFilter, setMethodFilter] = useState<"all" | "pickup" | "delivery">("all");
  const [neighborhoodFilter, setNeighborhoodFilter] = useState("");
  const [nameSearch, setNameSearch] = useState("");
  const [error, setError] = useState("");
  const [password, setPassword] = useState("");
  const [feeInputs, setFeeInputs] = useState<Record<string, string>>({});
  const [busyOrderId, setBusyOrderId] = useState<string | null>(null);
  const [editing, setEditing] = useState<{ id: string; name: string; phone: string; method: "pickup" | "delivery"; neighborhood: string; address: string; notes: string } | null>(null);
  const lastServerCapacity = useRef<number | undefined>(undefined);
  const [selectedDay, setSelectedDay] = useState<string | null>(null);
  const dayRef = useRef<string | null>(null);
  // A forma de ver os pedidos fica guardada só neste navegador. Ela só aparece depois que os dados
  // chegam do servidor, então ler o armazenamento aqui não muda a primeira renderização.
  const [mode, setMode] = useState<Mode>(savedMode());

  function chooseMode(next: Mode) {
    setMode(next);
    try { localStorage.setItem("admin-mode", next); } catch { /* sem armazenamento */ }
  }

  const loadTask = useCallback(async () => {
    const { response, result } = await requestJson<AdminData>(`/api/admin${dayRef.current ? `?day=${dayRef.current}` : ""}`, { cache: "no-store" });
    if (response.status === 403) { setData(null); setRestricted(true); return; }
    if (!response.ok) throw new Error(result.error || "Não foi possível carregar o painel.");
    if (!Array.isArray(result.orders) || !result.settings) throw new Error("O painel recebeu dados incompletos. Tente atualizar.");
    setData(result);
    setRestricted(false);
    setError("");
    if (lastServerCapacity.current !== result.settings.capacity) {
      lastServerCapacity.current = result.settings.capacity;
      setCapacity(result.settings.capacity);
    }
  }, []);
  const runLoad = useMemo(() => singleFlight(), []);
  const load = useCallback((fresh = false) => runLoad(loadTask, fresh), [runLoad, loadTask]);
  useDeliverySync(Boolean(data) && view === "orders", load);

  useEffect(() => {
    return startVisiblePolling(() => load().catch(failure => setError(failure.message)).finally(() => setLoading(false)), view === "orders" ? 10000 : null);
  }, [load, view]);

  function retryLoad() {
    setError(""); setLoading(true);
    void load(true).catch(failure => setError(failure.message)).finally(() => setLoading(false));
  }

  const paidOrders = data?.orders.filter(order => order.paid_at && order.status !== "refunded") ?? [];
  const revenue = paidOrders.reduce((sum, order) => sum + (order.total ?? 0), 0);
  const pendingQuotes = data?.orders.filter(order => order.status === "awaiting_quote").length ?? 0;
  const pendingPayments = data?.orders.filter(order => !order.paid_at && ["ready_for_payment", "awaiting_payment"].includes(order.status)).length ?? 0;
  const waitingToStart = data?.orders.filter(order => order.status === "paid").length ?? 0;
  const unprinted = paidOrders.filter(order => !order.printed_at).length;
  const openOrders = data?.orders.filter(order => !closedStatuses.has(order.status)).length ?? 0;
  const activeOrders = data?.orders.filter(order => ["preparing", "ready", "out_for_delivery"].includes(order.status)).length ?? 0;
  const currentDay = data?.settings.currentDay ?? data?.day ?? "";
  const viewingDay = data?.day ?? currentDay;
  const isCurrentDay = viewingDay === currentDay;
  const dayCapacity = data?.dayCapacity ?? data?.settings.capacity ?? 100;
  const over = Math.max(0, (data?.paid ?? 0) - dayCapacity);
  const paidPosition = new Map<string, { start: number; end: number }>();
  let running = 0;
  for (const order of [...paidOrders].sort((a, b) => (a.paid_at || "").localeCompare(b.paid_at || ""))) {
    const start = running + 1;
    running += order.burger_count;
    paidPosition.set(order.id, { start, end: running });
  }
  const normalizedSearch = normalizeName(nameSearch);
  const neighborhoodNames = new Map<string, string>();
  for (const order of data?.orders ?? []) {
    const neighborhood = order.neighborhood?.trim().replace(/\s+/g, " ");
    if (order.method === "delivery" && neighborhood) {
      const key = normalizeName(neighborhood);
      if (!neighborhoodNames.has(key)) neighborhoodNames.set(key, neighborhood);
    }
  }
  const neighborhoods = [...neighborhoodNames].sort((a, b) => a[1].localeCompare(b[1], "pt-BR"));
  const visibleOrders = data?.orders.filter(order => {
    if (methodFilter !== "all" && order.method !== methodFilter) return false;
    if (neighborhoodFilter && (order.method !== "delivery" || normalizeName(order.neighborhood ?? "") !== neighborhoodFilter)) return false;
    if (normalizedSearch && !normalizeName(order.name).includes(normalizedSearch)) return false;
    if (filter === "attention") return order.status === "awaiting_quote";
    if (filter === "payment") return !order.paid_at && ["ready_for_payment", "awaiting_payment"].includes(order.status);
    if (filter === "paid") return order.status === "paid";
    if (filter === "active") return ["preparing", "ready", "out_for_delivery"].includes(order.status);
    if (filter === "closed") return closedStatuses.has(order.status);
    return true;
  }) ?? [];

  function chooseDay(day: string) {
    dayRef.current = day === currentDay ? null : day;
    setSelectedDay(dayRef.current);
    setLoading(true);
    void load(true).catch(failure => setError(failure.message)).finally(() => setLoading(false));
  }

  async function startSelling(day: string, dayCapacity: number) {
    if (!data) return;
    if (!window.confirm(`Começar a vender em ${dayLabel(day)} com limite de ${dayCapacity} hambúrgueres?

O site passa a mostrar essa data e o contador recomeça do zero. Os pedidos de ${dayLabel(currentDay)} continuam guardados. Confira o estoque das bebidas e acompanhamentos na aba Produtos.`)) return;
    dayRef.current = null;
    setSelectedDay(null);
    await changeSettings({ capacity: dayCapacity, paused: data.settings.paused, currentDay: day });
  }

  async function addDay(day: string, dayCapacity: number, startNow: boolean) {
    if (startNow) return startSelling(day, dayCapacity);
    await dayRequest("POST", { day, capacity: dayCapacity });
  }

  async function removeDay(day: string) {
    if (!window.confirm(`Apagar ${dayLabel(day)}? Ele sai da lista de dias de venda.`)) return;
    if (dayRef.current === day) { dayRef.current = null; setSelectedDay(null); }
    await dayRequest("DELETE", undefined, day);
  }

  async function editDay(from: string, day: string, dayCapacity: number) {
    if (from === currentDay && day !== from && !window.confirm(`Mudar o dia de vendas atual para ${dayLabel(day)}? A loja passa a mostrar a nova data.`)) return;
    if (dayRef.current === from) { dayRef.current = day === currentDay || from === currentDay ? null : day; setSelectedDay(dayRef.current); }
    await dayRequest("PATCH", { from, day, capacity: dayCapacity });
  }

  async function dayRequest(method: "POST" | "PATCH" | "DELETE", body?: unknown, day?: string) {
    setError("");
    try {
      const { response, result } = await requestJson<{ error?: string }>(`/api/admin/days${day ? `?day=${day}` : ""}`, {
        method, headers: body ? { "Content-Type": "application/json" } : undefined, body: body ? JSON.stringify(body) : undefined,
      });
      if (!response.ok) throw new Error(result.error || "Não foi possível salvar o dia.");
      await load(true);
    } catch (failure) { setError(failure instanceof Error ? failure.message : "Não foi possível salvar o dia."); }
  }

  async function changeSettings(next: { capacity: number; paused: boolean; currentDay?: string }) {
    setError("");
    try {
      const { response, result } = await requestJson<{ error?: string }>("/api/admin/settings", {
        method: "PATCH", headers: { "Content-Type": "application/json" }, body: JSON.stringify(next),
      });
      if (!response.ok) throw new Error(result.error || "Falha ao salvar.");
      await load(true);
    } catch (failure) { setError(failure instanceof Error ? failure.message : "Falha ao salvar."); }
  }

  async function orderAction(id: string, body: Record<string, unknown>) {
    setError("");
    setBusyOrderId(id);
    try {
      const { response, result } = await requestJson<{ error?: string }>(`/api/admin/orders/${id}`, {
        method: "PATCH", headers: { "Content-Type": "application/json" }, body: JSON.stringify(body),
      });
      if (!response.ok) throw new Error(result.error || "Falha ao atualizar.");
      await load(true);
      return true;
    } catch (failure) { setError(failure instanceof Error ? failure.message : "Falha ao atualizar."); return false; }
    finally { setBusyOrderId(null); }
  }

  function startEdit(order: Order) {
    setEditing({ id: order.id, name: order.name, phone: displayPhone(order.phone), method: order.method === "delivery" ? "delivery" : "pickup", neighborhood: order.neighborhood ?? "", address: order.address ?? "", notes: order.notes ?? "" });
  }

  async function saveEdit(event: React.FormEvent) {
    event.preventDefault();
    if (!editing) return;
    const { id, ...fields } = editing;
    if (await orderAction(id, { action: "edit", ...fields })) setEditing(null);
  }

  async function deleteOrder(order: Order) {
    const code = order.id.slice(0, 8).toUpperCase();
    const warning = order.paid_at
      ? `Apagar o pedido #${code}? O registro do pagamento será removido do painel. Isso não estorna o valor na InfinitePay.`
      : order.status === "refunded"
        ? `Apagar o pedido #${code}? O registro da devolução será removido do painel.`
        : `Apagar o pedido #${code}? Os produtos reservados voltarão ao estoque.${order.checkout_url ? " O link da InfinitePay já compartilhado pode continuar aceitando pagamento; confira-o antes de apagar." : ""}`;
    if (!window.confirm(warning)) return;
    setError("");
    try {
      const { response, result } = await requestJson<{ error?: string }>(`/api/admin/orders/${order.id}`, { method: "DELETE" });
      if (!response.ok) throw new Error(result.error || "Não foi possível apagar o pedido.");
      await load(true);
    } catch (failure) { setError(failure instanceof Error ? failure.message : "Não foi possível apagar o pedido."); }
  }

  function confirmManualPayment(order: Order) {
    const note = window.prompt(`Informe a referência do pagamento recebido para o pedido #${order.id.slice(0, 8).toUpperCase()} (total ${money(order.total ?? 0)}):${order.status === "expired" ? "\nO prazo do Pix expirou, mas o pagamento recebido pode ser registrado. Os produtos voltarão a contar no estoque reservado." : ""}`);
    if (!note?.trim()) return;
    if (!window.confirm("Confirme apenas se o valor já entrou na conta. Esta ação marcará o pedido como pago sem cobrar pela InfinitePay. Continuar?")) return;
    void orderAction(order.id, { action: "manual_paid", note: note.trim() });
  }

  function confirmManualHandoff(order: Order) {
    if (!window.confirm(`Concluir o pedido #${order.id.slice(0, 8).toUpperCase()} de ${order.name}? Confirme só se o cliente já recebeu.`)) return;
    void orderAction(order.id, { action: "manual_handoff" });
  }

  async function login(event: React.FormEvent) {
    event.preventDefault();
    if (loginBusy) return;
    setLoginBusy(true);
    setError("");
    try {
      const { response, result } = await requestJson<{ error?: string }>("/api/admin/login", {
        method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify({ password }),
      });
      if (!response.ok) throw new Error(result.error || "Acesso negado.");
      setPassword("");
      await load(true);
    } catch (failure) { setError(failure instanceof Error ? failure.message : "Não foi possível entrar."); }
    finally { setLoginBusy(false); }
  }

  async function logout() {
    if (!window.confirm("Sair do painel neste aparelho? Para entrar de novo será preciso digitar a senha.")) return;
    try {
      const { response } = await requestJson<{ ok?: boolean }>("/api/admin/logout", { method: "POST" });
      if (!response.ok) throw new Error();
      setData(null);
      setRestricted(true);
      setError("");
    } catch { setError("Não foi possível sair agora. Tente de novo."); }
  }

  return <div className="admin-shell">
    <aside className="admin-side">
      {/* Full page navigation keeps the staff sections reliable across runtimes. */}
      {/* eslint-disable-next-line @next/next/no-html-link-for-pages */}
      <a className="brand" href="/"><BrandAvatar /><span>BLUECKYARDIGANS</span></a>
      {/* eslint-disable-next-line @next/next/no-html-link-for-pages */}
      <nav className="side-nav" aria-label="Painel"><a className={view === "orders" ? "active" : ""} href="/admin" aria-current={view === "orders" ? "page" : undefined}><LayoutDashboard size={18} /> Pedidos</a><a className={view === "products" ? "active" : ""} href="/admin/produtos" aria-current={view === "products" ? "page" : undefined}><ShoppingBag size={18} /> Produtos</a><a className={view === "contacts" ? "active" : ""} href="/admin/contatos" aria-current={view === "contacts" ? "page" : undefined}><ContactRound size={18} /> Contatos</a><a className={view === "broadcasts" ? "active" : ""} href="/admin/convites" aria-current={view === "broadcasts" ? "page" : undefined}><Send size={18} /> Convites</a><a className={view === "deliveries" ? "active" : ""} href="/admin/entregas" aria-current={view === "deliveries" ? "page" : undefined}><Truck size={18} /> Entregas</a><a href="/"><ArrowUpRight size={18} /> Ver loja</a></nav>
      <p className="side-foot">Equipe · {data?.settings.currentDay ? dayLabel(data.settings.currentDay, "short") : "Noite do Hambúrguer"}</p>
      {data && <button type="button" className="side-logout" onClick={logout}><LogOut size={17} /> Sair do painel</button>}
    </aside>
    <main className="admin-main">
      <header className="admin-head">
        <div><p className="section-kicker">Painel da equipe</p><h1>{view === "products" ? "Cardápio" : view === "contacts" ? "Contatos" : view === "broadcasts" ? "Convites" : view === "deliveries" ? "Rotas e entregadores" : "Controle da noite"}</h1><p>{view === "products" ? "Gerencie os produtos que aparecem na loja." : view === "contacts" ? "Dados dos clientes e links de pagamento de cada pedido." : view === "broadcasts" ? "Convide pessoas pelo WhatsApp, devagar e sem precisar ficar com o painel aberto." : view === "deliveries" ? "Distribua as rotas entre os entregadores. As alterações são sincronizadas com os celulares da equipe." : "Pedidos e pagamentos com atualização automática."}</p></div>
        {data && view === "orders" ? <AdminDays days={data.days?.length ? data.days : [{ day: currentDay, orders: data.orders.length }]} currentDay={currentDay} viewingDay={viewingDay} defaultCapacity={data.settings.capacity} onView={chooseDay} onStart={startSelling} onAdd={addDay} onRemove={removeDay} onEdit={editDay} />
          : <Image className="admin-head-pablo" src={view === "products" ? "/pablo/pablo-olhando.webp" : view === "contacts" ? "/pablo/pablo-em-pe.webp" : view === "broadcasts" ? "/pablo/pablo-acenando.webp" : "/pablo/pablo-correndo.webp"} width={300} height={400} sizes="96px" alt="" priority />}
        <Link href="/" target="_blank" rel="noreferrer">Abrir loja <ArrowUpRight size={16} /></Link>
      </header>
      <nav className="admin-tabs" aria-label="Seções do painel"><a href="/admin" className={view === "orders" ? "active" : ""} aria-current={view === "orders" ? "page" : undefined}>Pedidos</a><a href="/admin/produtos" className={view === "products" ? "active" : ""} aria-current={view === "products" ? "page" : undefined}>Produtos</a><a href="/admin/contatos" className={view === "contacts" ? "active" : ""} aria-current={view === "contacts" ? "page" : undefined}>Contatos</a><a href="/admin/convites" className={view === "broadcasts" ? "active" : ""} aria-current={view === "broadcasts" ? "page" : undefined}>Convites</a><a href="/admin/entregas" className={view === "deliveries" ? "active" : ""} aria-current={view === "deliveries" ? "page" : undefined}>Entregas</a><Link href="/">Ver loja</Link>{data && <button type="button" className="tab-logout" onClick={logout}><LogOut size={15} /> Sair</button>}</nav>
      {error && <div className="admin-alert" role="alert">{error}</div>}
      {loading && <div className="admin-panel" role="status">Carregando painel...</div>}
      {!loading && !data && !restricted && <div className="admin-panel"><p>Não foi possível carregar o painel.</p><button type="button" className="mini-button" onClick={retryLoad}>Tentar novamente</button></div>}
      {!loading && !data && restricted && <form className="admin-panel admin-login" onSubmit={login}>
        <Image className="admin-login-pablo" src="/pablo/pablo-acenando.webp" width={503} height={700} sizes="110px" alt="" />
        <h2>Acesso da equipe</h2>
        <p>Entre com a senha do painel.</p>
        <div className="admin-controls"><input type="password" aria-label="Senha do painel" placeholder="Senha do painel" value={password} onChange={event => setPassword(event.target.value)} /><button type="submit" disabled={loginBusy}>{loginBusy ? "Entrando..." : "Entrar"}</button></div>
      </form>}
      {data && view === "products" && <AdminProducts />}
      {data && view === "contacts" && <AdminContacts demo={data.demo} />}
      {data && view === "broadcasts" && <AdminBroadcasts />}
      {data && view === "deliveries" && <DeliveryDashboard embedded />}
      {data && view === "orders" && <>
        <section className="admin-hero" aria-label="Faturamento">
          <div className="admin-hero-main">
            <span>Faturamento da noite · {dayLabel(viewingDay, "short").replace(/\./g, "")}</span>
            <strong>{wholeMoney(revenue)}</strong>
            <small>{paidOrders.length} {paidOrders.length === 1 ? "pedido pago" : "pedidos pagos"}{paidOrders.length ? ` · ticket médio ${wholeMoney(Math.round(revenue / paidOrders.length))}` : ""}</small>
          </div>
          <dl className="admin-hero-total">
            <dt>Faturamento total</dt>
            <dd>{wholeMoney(data.allTimeRevenue ?? revenue)}</dd>
            <small>{(data.nightsWithSales ?? 0) === 1 ? "1 noite com vendas" : `${data.nightsWithSales ?? 0} noites com vendas`}</small>
          </dl>
          <Image className="admin-hero-pablo" src="/pablo/pablo-comemorando.webp" width={259} height={331} sizes="64px" alt="" priority />
        </section>
        <div className="admin-toolbar">
        <nav className="admin-modes" aria-label="Forma de ver os pedidos">
          {([["list", "Lista", List], ["kanban", "Kanban", Columns3], ["report", "Relatório do dia", FileBarChart]] as const).map(([value, label, Icon]) => <button key={value} type="button" className={mode === value ? "selected" : ""} aria-pressed={mode === value} onClick={() => chooseMode(value)}><Icon size={16} aria-hidden="true" /> {label}</button>)}
        </nav>
        <a className={`admin-print-notes${unprinted ? " has-new" : ""}`} href={`/admin/notas${selectedDay ? `?day=${selectedDay}` : ""}`}><Printer size={16} aria-hidden="true" /> Imprimir notas{unprinted ? <b>{unprinted} {unprinted === 1 ? "nova" : "novas"}</b> : null}</a>
        {selectedDay && <button type="button" className="admin-back-today" onClick={() => chooseDay(currentDay)}><Undo2 size={14} aria-hidden="true" /> Voltar para {dayLabel(currentDay, "short")}</button>}
        </div>
        {mode !== "report" && <section id="visao-geral" className="metric-grid" aria-label="Resumo dos pedidos">
          <div className={`metric ${data.paid >= dayCapacity ? "warning" : ""}`}><span>Hambúrgueres pagos</span><strong>{data.paid} <small>/ {dayCapacity}</small></strong><div className="progress-track"><div style={{ width: `${Math.min(100, data.paid / dayCapacity * 100)}%` }} /></div></div>
          <div className="metric"><span>Pedidos em andamento</span><strong>{activeOrders}</strong><small>Em preparo, prontos ou em entrega</small></div>
          <div className="metric"><span>Hambúrgueres concluídos</span><strong>{data.completedBurgers}</strong><small>Entregas e retiradas finalizadas</small></div>
          <div className="metric"><span>Aguardando pagamento</span><strong>{pendingPayments}</strong><small>Pix gerado e ainda não pago</small></div>
        </section>}
        {isCurrentDay && mode !== "report" && data.paid >= dayCapacity && <div className="admin-alert admin-alert-pablo"><Image src="/pablo/pablo-comemorando.webp" width={259} height={331} sizes="44px" alt="" />A capacidade de {dayCapacity} hambúrgueres foi atingida. Revise os pedidos excedentes, aumente a capacidade ou pause novas compras.</div>}
        {isCurrentDay && mode !== "report" && over > 0 && <div className="admin-alert">{over} hambúrguer{over === 1 ? "" : "es"} acima da capacidade atual. Considere a ordem de confirmação do pagamento.</div>}
        {data.demo && <div className="admin-alert">Modo de demonstração. Simular pagamento não movimenta dinheiro.</div>}
        {mode === "report" && <AdminReport day={viewingDay} orders={data.orders} capacity={dayCapacity} itemsLabel={itemsText} />}
        {mode === "kanban" && <AdminKanban orders={data.orders} busyId={busyOrderId} itemsLabel={itemsText} whatsappHref={whatsappHref} onMove={(order, status) => {
          const full = data.orders.find(item => item.id === order.id);
          if (status === "completed") { if (full) confirmManualHandoff(full); } else void orderAction(order.id, { action: "status", status });
        }} />}
        {isCurrentDay && mode === "list" && <section className="admin-panel admin-operations">
          <div className="admin-panel-heading"><div><p className="section-kicker">Operação</p><h2>Vendas e capacidade</h2></div><span className={`operation-state ${data.settings.paused ? "is-paused" : ""}`}>{data.settings.paused ? <CirclePause size={16} /> : <PackageCheck size={16} />}{data.settings.paused ? "Pedidos pausados" : "Pedidos abertos"}</span></div>
          <div className="admin-controls"><label htmlFor="capacity">Limite de hambúrgueres</label><input id="capacity" type="number" min="1" max="10000" value={capacity} onChange={event => setCapacity(Number(event.target.value))} /><button onClick={() => changeSettings({ capacity, paused: data.settings.paused })}>Salvar limite</button><button className="secondary" onClick={() => changeSettings({ capacity: data.settings.capacity, paused: !data.settings.paused })}>{data.settings.paused ? "Reabrir pedidos" : "Pausar pedidos"}</button></div>
          <p className="admin-help">Devoluções registradas saem do contador e liberam vaga.</p>
        </section>}
        {mode === "list" && <section className="admin-panel admin-orders-panel" id="pedidos">
          <div className="admin-panel-heading"><div><p className="section-kicker">Acompanhar</p><h2>Pedidos <span>({data.orders.length})</span></h2></div><span className="admin-refresh"><RefreshCw size={15} /> Atualização automática</span></div>
          <div className="admin-contact-search" role="search" aria-label="Buscar pedidos por nome">
            <label htmlFor="admin-name-search">Buscar pelo nome da pessoa</label>
            <div><Search size={18} aria-hidden="true" /><input id="admin-name-search" type="search" value={nameSearch} onChange={event => setNameSearch(event.target.value)} placeholder="Digite o nome ou parte dele" aria-controls="admin-orders-list" />{nameSearch && <button type="button" onClick={() => setNameSearch("")}>Limpar</button>}</div>
          </div>
          <div className="admin-filters" role="group" aria-label="Filtrar por entrega ou retirada">
            <button type="button" className={methodFilter === "all" ? "selected" : ""} aria-pressed={methodFilter === "all"} onClick={() => setMethodFilter("all")}>Todos os tipos <span>{data.orders.length}</span></button>
            <button type="button" className={methodFilter === "pickup" ? "selected" : ""} aria-pressed={methodFilter === "pickup"} onClick={() => { setMethodFilter("pickup"); setNeighborhoodFilter(""); }}><ShoppingBag size={15} aria-hidden="true" /> Retirada <span>{data.orders.filter(order => order.method === "pickup").length}</span></button>
            <button type="button" className={methodFilter === "delivery" ? "selected" : ""} aria-pressed={methodFilter === "delivery"} onClick={() => setMethodFilter("delivery")}><Truck size={15} aria-hidden="true" /> Delivery <span>{data.orders.filter(order => order.method === "delivery").length}</span></button>
          </div>
          <div className="admin-filters" role="group" aria-label="Filtrar pedidos">
            {([
              ["all", "Todos", data.orders.length],
              ["attention", "Aguardando taxa", pendingQuotes],
              ["payment", "Aguardando pagamento", pendingPayments],
              ["paid", "Pagos", waitingToStart],
              ["active", "Em andamento", activeOrders],
              ["closed", "Concluídos", data.orders.length - openOrders],
            ] as [Filter, string, number][]).map(([value, label, count]) => <button key={value} type="button" className={filter === value ? "selected" : ""} aria-pressed={filter === value} onClick={() => setFilter(value)}>{label} <span>{count}</span></button>)}
          </div>
          {methodFilter !== "pickup" && <div className="admin-contact-search">
            <label htmlFor="admin-neighborhood-filter">Filtrar por bairro</label>
            <div><select id="admin-neighborhood-filter" value={neighborhoodFilter} onChange={event => setNeighborhoodFilter(event.target.value)} aria-controls="admin-orders-list">
              <option value="">Todos os bairros</option>
              {neighborhoods.map(([value, label]) => <option key={value} value={value}>{label}</option>)}
            </select>{neighborhoodFilter && <button type="button" onClick={() => setNeighborhoodFilter("")}>Limpar bairro</button>}</div>
          </div>}
          {filter === "paid" && <p className="admin-filter-help">Pagamentos confirmados ficam aqui até a equipe clicar em “Iniciar preparo”.</p>}
          {neighborhoodFilter && !normalizedSearch && <p className="admin-filter-help" role="status">{visibleOrders.length} {visibleOrders.length === 1 ? "pedido encontrado" : "pedidos encontrados"} no bairro selecionado, considerando os filtros ativos.</p>}
          {normalizedSearch && <p className="admin-filter-help" role="status">{visibleOrders.length} {visibleOrders.length === 1 ? "pedido encontrado" : "pedidos encontrados"} para “{nameSearch.trim()}” no filtro selecionado.</p>}
          <div className="admin-orders" id="admin-orders-list">
            {visibleOrders.length === 0 && <p className="admin-empty">{data.orders.length === 0 && <Image src="/pablo/pablo-esperando.webp" width={168} height={264} sizes="70px" alt="" />}{normalizedSearch ? "Nenhum pedido encontrado com esse nome no filtro selecionado." : neighborhoodFilter ? "Nenhum pedido deste bairro nos filtros selecionados." : methodFilter !== "all" ? "Nenhum pedido desse tipo nos filtros selecionados." : filter === "all" ? "Os pedidos aparecerão aqui assim que alguém finalizar a compra." : "Nenhum pedido nesta situação."}</p>}
            {visibleOrders.map(order => {
              const products = JSON.parse(order.items_json) as { id: string; quantity: number; name?: string; removedIngredients?: string[]; unitRemovals?: string[][]; unitDrinks?: string[] }[];
              const notices = data.notifications?.filter(notice => notice.order_id === order.id) ?? [];
              const position = paidPosition.get(order.id);
              const steps = order.method === "delivery" ? ["paid", "preparing", "ready", "out_for_delivery", "completed"] : ["paid", "preparing", "ready", "completed"];
              const nextStatus = order.paid_at && order.status !== "refunded" ? steps[steps.indexOf(order.status) + 1] : undefined;
              const nextLabel: Record<string, string> = { preparing: "Iniciar preparo", ready: "Marcar pronto", out_for_delivery: "Saiu para entrega" };
              const canAdvance = Boolean(nextStatus && nextStatus !== "completed");
              const canComplete = nextStatus === "completed";
              const busy = busyOrderId === order.id;
              const whatsapp = whatsappHref(order.phone);
              return <article className="admin-order" key={order.id}>
                <div className="admin-order-top"><div><h3><span>{order.name}</span>{whatsapp && <a className="admin-order-whatsapp" href={whatsapp} target="_blank" rel="noopener noreferrer" aria-label={`Abrir WhatsApp de ${order.name}`} title={`Conversar com ${order.name} no WhatsApp`}><WhatsAppIcon size={15} /><span>WhatsApp</span></a>}<small>#{order.id.slice(0, 8).toUpperCase()}</small></h3><small>{new Date(order.created_at).toLocaleString("pt-BR", { timeZone: "America/Sao_Paulo" })} · {displayPhone(order.phone)}{order.email ? ` · ${order.email}` : ""}</small></div><span className="admin-order-pills">{order.paid_at && order.status !== "refunded" && <span className={`print-pill${order.printed_at ? " is-printed" : ""}`} title={order.printed_at ? `Impressa ${order.print_count ?? 1}× · última às ${new Date(order.printed_at).toLocaleTimeString("pt-BR", { timeZone: "America/Sao_Paulo", hour: "2-digit", minute: "2-digit" })}` : "Nota ainda não impressa"}><Printer size={12} aria-hidden="true" /> {order.printed_at ? `Impressa ${new Date(order.printed_at).toLocaleTimeString("pt-BR", { timeZone: "America/Sao_Paulo", hour: "2-digit", minute: "2-digit" })}` : "Sem nota"}</span>}<span className={`status-pill status-${order.status}`}>{labels[order.status] || order.status}</span></span></div>
                <span className={`admin-order-method ${order.method === "pickup" ? "is-pickup" : "is-delivery"}`}>{order.method === "pickup" ? <ShoppingBag size={14} aria-hidden="true" /> : <Truck size={14} aria-hidden="true" />}{order.method === "pickup" ? "Retirada" : "Delivery"}</span>
                <p className="admin-order-items">{products.flatMap(item => orderItemLabels({ ...item, name: item.name || names[item.id] || item.id })).join(" · ")}</p>
                <div className="admin-order-facts"><span>{order.method === "delivery" ? `Entrega · ${addressWithNeighborhood(order.address, order.neighborhood)}${order.delivery_fee === null && order.total !== null ? " · taxa a combinar no WhatsApp" : ""}` : `Retirada no ${eventLocation.name}`}</span><strong>{order.total === null ? "Total a definir" : money(order.total)}</strong></div>
                {order.delivery_driver_name && <p className="admin-order-note"><strong>Entregador: {order.delivery_driver_name}</strong> · Rota #{order.delivery_route_id?.slice(0, 6).toUpperCase()} · <a href="/admin/entregas">Gerenciar rota</a></p>}
                {order.notes && <p className="admin-order-note">Observação: {order.notes}</p>}
                {position && <p className="admin-order-priority"><Clock3 size={14} /> Prioridade pelo pagamento: hambúrgueres {position.start}–{position.end}{position.end > dayCapacity ? " · acima da capacidade" : ""}</p>}
                {notices.length > 0 && <p className="admin-order-note">Avisos: {notices.map(notice => `${notice.channel === "email" ? "E-mail" : "WhatsApp"} ${noticeEvents[notice.event] ?? notice.event} (${notice.state === "accepted" ? `aceito pelo ${notice.channel === "email" ? "Resend" : "Evolution"}` : noticeStates[notice.state] ?? notice.state})`).join(" · ")}</p>}
                {order.paid_at && order.status !== "refunded" && <div className="admin-order-flow" aria-label={`Andamento: ${labels[order.status] || order.status}`}>
                  {steps.map((step, index) => <span key={step} className={index < steps.indexOf(order.status) ? "done" : index === steps.indexOf(order.status) ? "current" : ""} aria-current={step === order.status ? "step" : undefined}>{labels[step]}</span>)}
                </div>}
                {(canAdvance || canComplete) && <div className="admin-order-next"><div><strong>Próxima etapa</strong><span>{labels[order.status]} → {canComplete ? "Concluído" : labels[nextStatus!]}</span></div>{canComplete ? <button type="button" className="mini-button" disabled={busy} onClick={() => confirmManualHandoff(order)}>Concluir manualmente <ArrowRight size={16} /></button> : <button type="button" className="mini-button" disabled={busy} onClick={() => orderAction(order.id, { action: "status", status: nextStatus })}>{busy ? "Salvando..." : nextLabel[nextStatus!]} <ArrowRight size={16} /></button>}</div>}
                {editing?.id === order.id && <form className="admin-order-edit" onSubmit={saveEdit}>
                  <label>Nome<input value={editing.name} maxLength={100} required onChange={event => setEditing({ ...editing, name: event.target.value })} /></label>
                  <label>WhatsApp<input value={editing.phone} inputMode="tel" required onChange={event => setEditing({ ...editing, phone: event.target.value })} /></label>
                  <fieldset><legend>Como recebe</legend>
                    <label><input type="radio" name={`method-${order.id}`} checked={editing.method === "pickup"} disabled={order.status === "out_for_delivery"} onChange={() => setEditing({ ...editing, method: "pickup" })} /> Retirada</label>
                    <label><input type="radio" name={`method-${order.id}`} checked={editing.method === "delivery"} onChange={() => setEditing({ ...editing, method: "delivery" })} /> Delivery</label>
                  </fieldset>
                  {editing.method === "delivery" && <>
                    <label>Bairro<select value={editing.neighborhood} required onChange={event => setEditing({ ...editing, neighborhood: event.target.value })}><option value="">Escolha o bairro</option>{deliveryAreas.map(area => <option key={area.name} value={area.name}>{area.name}</option>)}</select></label>
                    <label>Endereço completo<input value={editing.address} maxLength={220} minLength={8} required placeholder="Rua, número, complemento, referência" onChange={event => setEditing({ ...editing, address: event.target.value })} /></label>
                    {order.method !== "delivery" && editing.neighborhood && typeof deliveryFeeFor(editing.neighborhood, order.subtotal) === "number" && Number(deliveryFeeFor(editing.neighborhood, order.subtotal)) > 0 && <small>O total do pedido não muda. O frete de {money(Number(deliveryFeeFor(editing.neighborhood, order.subtotal)))} para {editing.neighborhood}, se for cobrar, combine com o cliente à parte.</small>}
                  </>}
                  <label>Observação<input value={editing.notes} maxLength={300} onChange={event => setEditing({ ...editing, notes: event.target.value })} /></label>
                  <div><button type="submit" className="mini-button" disabled={busy}>{busy ? "Salvando..." : "Salvar alterações"}</button><button type="button" className="mini-button secondary" onClick={() => setEditing(null)}>Cancelar</button></div>
                </form>}
                <div className="admin-order-actions">
                  {!["completed", "refunded"].includes(order.status) && editing?.id !== order.id && <button type="button" className="mini-button secondary" onClick={() => startEdit(order)}>Editar pedido</button>}
                  {order.status === "awaiting_quote" && <><input aria-label="Taxa de entrega em reais" type="number" min="0" max="100" step=".01" placeholder="Taxa em R$" value={feeInputs[order.id] ?? ""} onChange={event => setFeeInputs(current => ({ ...current, [order.id]: event.target.value }))} /><button className="mini-button" onClick={() => orderAction(order.id, { action: "quote", fee: Math.round(Number(feeInputs[order.id]) * 100) })}>Definir taxa</button></>}
                  {data.demo && order.total !== null && !order.paid_at && <button className="mini-button" onClick={() => orderAction(order.id, { action: "demo_paid" })}>Simular pagamento</button>}
                  {!data.demo && order.total !== null && !order.paid_at && ["ready_for_payment", "awaiting_payment", "expired"].includes(order.status) && <button type="button" className="mini-button" disabled={busy} onClick={() => confirmManualPayment(order)}>{busy ? "Salvando..." : "Confirmar pagamento manual"}</button>}
                  {order.paid_at && order.status !== "refunded" && <><label className="admin-status-correction">Corrigir etapa <select aria-label={`Corrigir etapa do pedido ${order.id.slice(0, 8).toUpperCase()}`} value={order.status} disabled={busy || order.status === "completed"} onChange={event => orderAction(order.id, { action: "status", status: event.target.value })}><option value="paid">Pago</option><option value="preparing">Em preparo</option><option value="ready">Pronto</option>{order.method === "delivery" && <option value="out_for_delivery">Saiu para entrega</option>}{order.status === "completed" && <option value="completed">Concluído</option>}</select></label><button className="mini-button secondary" onClick={() => { const note = window.prompt("Depois de devolver o valor fora do sistema, registre aqui o motivo ou referência da devolução:"); if (note) orderAction(order.id, { action: "refund", note }); }}>Registrar devolução</button></>}
                  {order.handoff_confirmed_at && <small>Recebimento confirmado: {new Date(order.handoff_confirmed_at).toLocaleString("pt-BR", { timeZone: "America/Sao_Paulo" })}{order.handoff_note ? ` · ${order.handoff_note}` : ""}</small>}
                  {order.refund_note && <small>Devolução: {order.refund_note}</small>}
                  {order.payment_mode === "manual" && order.payment_note && <small>Pagamento manual: {order.payment_note}</small>}
                  <a className="mini-button secondary" href={`/pedido/${order.id}`} target="_blank" rel="noreferrer">Ver pedido</a>
                  <a className="mini-button secondary" href={`/api/admin/orders/${order.id}/team-link`} target="_blank" rel="noreferrer">{order.method === "delivery" ? "Tela do entregador" : "Tela da retirada"}</a>
                  <a className={`mini-button secondary${order.printed_at ? " is-printed" : ""}`} href={`/api/admin/orders/${order.id}/team-link?print=1`} target="_blank" rel="noreferrer" onClick={event => { if (order.printed_at && !window.confirm(`A nota do pedido #${order.id.slice(0, 8).toUpperCase()} já foi impressa às ${new Date(order.printed_at).toLocaleTimeString("pt-BR", { timeZone: "America/Sao_Paulo", hour: "2-digit", minute: "2-digit" })}. Imprimir de novo?`)) event.preventDefault(); else window.setTimeout(() => void load(true), 1500); }}>{order.printed_at ? "Reimprimir nota" : "Imprimir nota"}</a>
                  <button className="mini-button danger" type="button" onClick={() => deleteOrder(order)}>Apagar pedido</button>
                </div>
              </article>;
            })}
          </div>
        </section>}
      </>}
    </main>
  </div>;
}
