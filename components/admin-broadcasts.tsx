"use client";

import { useCallback, useEffect, useMemo, useState } from "react";
import { Ban, BellRing, CalendarClock, Inbox, Pause, Play, Plus, QrCode, RefreshCw, Send, SlidersHorizontal, Smartphone, Trash2, Users, X } from "lucide-react";
import { broadcastLimits, defaultBroadcastVersions, fillMessage, parseContactList } from "@/lib/broadcast-text";
import BroadcastImport from "./broadcast-import";

type Counts = Partial<Record<"pending" | "sending" | "sent" | "skipped" | "uncertain", number>>;
type Campaign = {
  id: string; name: string; state: "sending" | "paused" | "done" | "cancelled"; total: number; created_at: string; next_send_at: string | null; last_error: string | null;
  versions: string[]; counts: Counts; instance: string; today: number; starts_at: string | null; hour_from: number; hour_to: number; daily_max: number; slow: number;
};
type Pace = { hours: [number, number]; dailyMax: number; burst: number };
type Data = { campaigns: Campaign[]; sentToday: Record<string, number>; optouts: string[]; pace: Pace; scheduleLimits: { earliestHour: number; latestHour: number; maxDaysAhead: number }; enabled: boolean; storeInstance: string };
type Recipient = { phone: string; name: string; state: string; sent_at: string | null; last_error: string | null };
type WhatsappNumber = { name: string; state: string; number: string; profileName: string; store: boolean; dailyMax: number };
type SavedList = { id: string; name: string; count: number; updated_at: string };
type Member = { phone: string; name: string; others: string | null; sent: number };
type SendCheck = { total: number; sent: string[]; queued: string[]; optouts: string[] };
type Pairing = { name: string; qr: string; pairingCode: string; state: string };
type Tab = "envios" | "novo" | "listas" | "numeros" | "optouts";
type Caps = { recommended: number; hardMax: number };
/** Ajustes de um envio como o formulário guarda: início em horário de João Pessoa ("2026-12-01T10:00") ou vazio para já. */
type Schedule = { startsAt: string; hourFrom: number; hourTo: number; dailyMax: number; slow: boolean };

const stateNames: Record<Campaign["state"], string> = { sending: "Enviando", paused: "Pausado", done: "Concluído", cancelled: "Cancelado" };
const recipientNames: Record<string, string> = { pending: "Na fila", sending: "Enviando", sent: "Enviado", skipped: "Pulado", uncertain: "Conferir" };
const zone = "America/Fortaleza";
const time = (iso: string) => new Date(iso).toLocaleString("pt-BR", { timeZone: zone, day: "2-digit", month: "2-digit", hour: "2-digit", minute: "2-digit" });
const dayName = (date: Date) => date.toLocaleDateString("pt-BR", { timeZone: zone, weekday: "short", day: "2-digit", month: "2-digit" });
const prettyPhone = (p: string) => p.replace(/^55(\d{2})(\d{4,5})(\d{4})$/, "($1) $2-$3");
const plural = (n: number, one: string, many: string) => `${n} ${n === 1 ? one : many}`;
// João Pessoa fica em UTC-3 o ano todo.
const toLocalInput = (iso: string) => new Date(Date.parse(iso) - 3 * 3600_000).toISOString().slice(0, 16);
const fromLocalInput = (value: string) => value ? new Date(`${value}:00-03:00`).toISOString() : null;
// Média do ritmo: 9 intervalos de ~170 s e uma pausa de ~20 min a cada 10 mensagens, cerca de 13 por hora.
const perHour = (slow: boolean) => slow ? 6.5 : 13;

/** Quantos dias o envio leva e em que dia deve terminar, pelo horário, teto diário e ritmo. */
function forecast(total: number, s: Schedule, now: number, numberMax = Infinity) {
  if (!total) return null;
  const perDay = Math.max(1, Math.min(s.dailyMax, numberMax, Math.floor(perHour(s.slow) * (s.hourTo - s.hourFrom))));
  const days = Math.ceil(total / perDay);
  const start = new Date(s.startsAt ? fromLocalInput(s.startsAt)! : now);
  const startHour = new Date(start.getTime() - 3 * 3600_000).getUTCHours();
  const first = new Date(start.getTime() + (startHour >= s.hourTo ? 86_400_000 : 0));
  return { perDay, days, end: new Date(first.getTime() + (days - 1) * 86_400_000), first };
}

function scheduleOf(c: Campaign, now: number): Schedule {
  return { startsAt: c.starts_at && Date.parse(c.starts_at) > now ? toLocalInput(c.starts_at) : "", hourFrom: c.hour_from, hourTo: c.hour_to, dailyMax: c.daily_max, slow: Boolean(c.slow) };
}
const settingsBody = (s: Schedule) => ({ startsAt: fromLocalInput(s.startsAt), hourFrom: s.hourFrom, hourTo: s.hourTo, dailyMax: s.dailyMax, slow: s.slow });

/** O que um envio está esperando agora, em palavras. */
function waitingFor(c: Campaign, now: number) {
  if (c.state !== "sending") return null;
  if (c.starts_at && Date.parse(c.starts_at) > now) return `Agendado para ${time(c.starts_at)}`;
  const hour = new Date(now - 3 * 3600_000).getUTCHours();
  if (hour < c.hour_from) return `Começa hoje às ${c.hour_from}h`;
  if (hour >= c.hour_to) return `Continua amanhã às ${c.hour_from}h`;
  if (c.today >= c.daily_max) return `Limite de hoje atingido · continua amanhã às ${c.hour_from}h`;
  return null;
}

async function request<T>(url: string, init?: RequestInit) {
  const response = await fetch(url, { cache: "no-store", ...init, headers: { "Content-Type": "application/json", ...init?.headers } });
  const result = await response.json().catch(() => ({})) as T & { error?: string };
  if (!response.ok) throw new Error(result.error || "Algo deu errado. Tente de novo.");
  return result;
}

/** Quando começar, horário, máximo por dia e ritmo. Usado no novo envio e no "Ajustar" de um envio em andamento. */
function ScheduleFields({ value, onChange, limits, caps, numberMax, now }: { value: Schedule; onChange: (s: Schedule) => void; limits: Data["scheduleLimits"]; caps: Caps; numberMax?: number; now: number }) {
  const hours = Array.from({ length: limits.latestHour - limits.earliestHour + 1 }, (_, i) => limits.earliestHour + i);
  const set = (patch: Partial<Schedule>) => onChange({ ...value, ...patch });
  const min = toLocalInput(new Date(now).toISOString());
  return <div className="broadcast-schedule">
    <div className="broadcast-field"><span>Quando começar</span>
      <div className="broadcast-segment" role="radiogroup">
        <button type="button" role="radio" aria-checked={!value.startsAt} className={!value.startsAt ? "is-on" : ""} onClick={() => set({ startsAt: "" })}>Agora</button>
        <button type="button" role="radio" aria-checked={Boolean(value.startsAt)} className={value.startsAt ? "is-on" : ""} onClick={() => set({ startsAt: value.startsAt || toLocalInput(new Date(now + 3600_000).toISOString()) })}><CalendarClock size={14} /> Agendar</button>
      </div>
      {value.startsAt && <input type="datetime-local" value={value.startsAt} min={min} onChange={e => set({ startsAt: e.target.value })} aria-label="Data e hora de início (horário de João Pessoa)" />}
    </div>
    <div className="broadcast-field"><span>Horário dos envios</span>
      <div className="broadcast-hours">
        <select value={value.hourFrom} onChange={e => set({ hourFrom: +e.target.value, hourTo: Math.max(value.hourTo, +e.target.value + 1) })} aria-label="Começa às">{hours.slice(0, -1).map(h => <option key={h} value={h}>das {h}h</option>)}</select>
        <select value={value.hourTo} onChange={e => set({ hourTo: +e.target.value })} aria-label="Termina às">{hours.filter(h => h > value.hourFrom).map(h => <option key={h} value={h}>às {h}h</option>)}</select>
      </div>
    </div>
    <label className="broadcast-field"><span>Máximo por dia <b className="broadcast-range-value">{value.dailyMax}</b></span>
      <input type="range" min={5} max={caps.hardMax} step={5} value={value.dailyMax} onChange={e => set({ dailyMax: +e.target.value })} />
      {value.dailyMax > caps.recommended
        ? <small className="broadcast-limit-warn">Acima do limite recomendado de {caps.recommended} por dia. Pode seguir, mas o risco de o WhatsApp bloquear o número aumenta.</small>
        : <small className="broadcast-panel-help">Recomendado: até {caps.recommended} por dia em cada número. Menos é mais seguro para números novos.</small>}
      {numberMax !== undefined && value.dailyMax > numberMax && <small className="broadcast-limit-warn">O número escolhido está limitado a {numberMax} por dia, então valem {numberMax}. Para subir, mude o limite dele na aba Números.</small>}
    </label>
    <div className="broadcast-field"><span>Ritmo</span>
      <div className="broadcast-segment" role="radiogroup">
        <button type="button" role="radio" aria-checked={!value.slow} className={!value.slow ? "is-on" : ""} onClick={() => set({ slow: false })}>Normal <small>2 a 4 min</small></button>
        <button type="button" role="radio" aria-checked={value.slow} className={value.slow ? "is-on" : ""} onClick={() => set({ slow: true })}>Mais devagar <small>4 a 8 min</small></button>
      </div>
    </div>
  </div>;
}

export default function AdminBroadcasts() {
  const [data, setData] = useState<Data | null>(null);
  const [numbers, setNumbers] = useState<WhatsappNumber[]>([]);
  const [numbersError, setNumbersError] = useState("");
  const [lists, setLists] = useState<SavedList[]>([]);
  const [error, setError] = useState("");
  const [notice, setNotice] = useState("");
  const [busy, setBusy] = useState("");
  const [tab, setTab] = useState<Tab | null>(null);
  // Novo envio
  const [name, setName] = useState("Convite Noite do Hambúrguer");
  const [instance, setInstance] = useState("");
  const [chosenLists, setChosenLists] = useState<string[]>([]);
  const [list, setList] = useState("");
  const [versions, setVersions] = useState<string[]>(defaultBroadcastVersions);
  const [footer, setFooter] = useState(true);
  const [testPhone, setTestPhone] = useState("");
  const [skipContacted, setSkipContacted] = useState(true);
  const [checked, setChecked] = useState<{ key: string; value: SendCheck } | null>(null);
  // Hora atual para "agendado" e "aguardando horário", atualizada junto com a lista de envios.
  const [now, setNow] = useState(() => Date.now());
  const [limitOn, setLimitOn] = useState(false);
  const [limit, setLimit] = useState(50);
  const [schedule, setSchedule] = useState<Schedule>({ startsAt: "", hourFrom: 9, hourTo: 20, dailyMax: 60, slow: false });
  // Envios
  const [open, setOpen] = useState<string | null>(null);
  const [recipients, setRecipients] = useState<Recipient[]>([]);
  const [editing, setEditing] = useState<{ id: string; schedule: Schedule } | null>(null);
  const [optoutText, setOptoutText] = useState("");
  // Listas
  const [newListName, setNewListName] = useState("");
  const [openList, setOpenList] = useState<string | null>(null);
  const [members, setMembers] = useState<Member[]>([]);
  // Números
  const [newNumberName, setNewNumberName] = useState("");
  const [pairPhone, setPairPhone] = useState("");
  const [pairing, setPairing] = useState<Pairing | null>(null);
  const [caps, setCaps] = useState<Caps>({ recommended: 60, hardMax: 250 });
  const [limitDraft, setLimitDraft] = useState<Record<string, string>>({});

  const parsed = useMemo(() => parseContactList(list), [list]);
  const blocked = useMemo(() => new Set(data?.optouts ?? []), [data]);
  const pastedSendable = parsed.contacts.filter(c => !blocked.has(c.phone));
  const fromLists = lists.filter(l => chosenLists.includes(l.id)).reduce((sum, l) => sum + l.count, 0);
  // Conta exata vinda do servidor (sem repetidos entre listas); enquanto não chega, uma estimativa.
  const sendKey = JSON.stringify([chosenLists, list, data?.campaigns.length, lists.map(l => l.count)]);
  const sendCheck = checked?.key === sendKey ? checked.value : null;
  const contactedSet = useMemo(() => new Set([...(sendCheck?.sent ?? []), ...(sendCheck?.queued ?? [])]), [sendCheck]);
  const optoutSet = useMemo(() => new Set(sendCheck?.optouts ?? []), [sendCheck]);
  const contactedCount = [...contactedSet].filter(p => !optoutSet.has(p)).length;
  const available = sendCheck ? sendCheck.total - optoutSet.size - (skipContacted ? contactedCount : 0) : pastedSendable.length + fromLists;
  const recipientsCount = limitOn ? Math.min(limit, available) : available;
  const selectedNumber = numbers.find(n => n.name === instance);
  const plan = forecast(recipientsCount, schedule, now, selectedNumber?.dailyMax);
  const limits = data?.scheduleLimits ?? { earliestHour: 7, latestHour: 22, maxDaysAhead: 60 };
  const leftToday = selectedNumber ? Math.max(0, selectedNumber.dailyMax - (data?.sentToday[selectedNumber.name] ?? 0)) : 0;
  const currentTab: Tab = tab ?? (data?.campaigns.length ? "envios" : "novo");

  const load = useCallback(async () => { setData(await request<Data>("/api/admin/broadcasts")); setNow(Date.now()); }, []);
  const loadLists = useCallback(async () => setLists((await request<{ lists: SavedList[] }>("/api/admin/broadcasts/lists")).lists), []);
  const loadNumbers = useCallback(async () => {
    const result = await request<{ numbers: WhatsappNumber[]; error?: string; recommended?: number; hardMax?: number }>("/api/admin/broadcasts/numbers");
    setNumbers(result.numbers); setNumbersError(result.error ?? "");
    if (result.recommended && result.hardMax) setCaps({ recommended: result.recommended, hardMax: result.hardMax });
    // Padrão: um número conectado que não seja o da loja, para os convites não arriscarem os avisos de pedido.
    setInstance(current => current && result.numbers.some(n => n.name === current) ? current
      : result.numbers.find(n => !n.store && n.state === "open")?.name ?? "");
  }, []);
  useEffect(() => {
    const initial = window.setTimeout(() => {
      load().catch(failure => setError(failure.message));
      loadLists().catch(() => {});
      loadNumbers().catch(failure => setNumbersError(failure.message));
    }, 0);
    return () => window.clearTimeout(initial);
  }, [load, loadLists, loadNumbers]);
  const sending = data?.campaigns.some(c => c.state === "sending");
  useEffect(() => {
    const timer = window.setInterval(() => { setNow(Date.now()); if (sending && !document.hidden) load().catch(() => {}); }, 30_000);
    return () => window.clearInterval(timer);
  }, [sending, load]);
  useEffect(() => {
    if (!chosenLists.length && !list.trim()) return;
    const controller = new AbortController();
    const key = sendKey;
    const timer = window.setTimeout(() => {
      request<SendCheck>("/api/admin/broadcasts/check", { method: "POST", body: JSON.stringify({ listIds: chosenLists, list }), signal: controller.signal }).then(value => setChecked({ key, value })).catch(() => {});
    }, 450);
    return () => { controller.abort(); window.clearTimeout(timer); };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [sendKey]);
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
    const when = schedule.startsAt ? `a partir de ${time(fromLocalInput(schedule.startsAt)!)}` : "a partir de agora";
    if (!window.confirm(`Enviar para ${plural(recipientsCount, "pessoa", "pessoas")} pelo número ${who}, ${when}?\n\nDas ${schedule.hourFrom}h às ${schedule.hourTo}h, até ${schedule.dailyMax} por dia${plan ? `, terminando por volta de ${dayName(plan.end)}` : ""}.`)) return;
    const result = await request<{ total: number; skippedContacted: number; leftForLater: number }>("/api/admin/broadcasts", { method: "POST", body: JSON.stringify({
      name, list, listIds: chosenLists, versions, footer, instance, skipContacted, limit: limitOn ? limit : undefined, settings: settingsBody(schedule),
    }) });
    setList(""); setChosenLists([]); setTab("envios");
    const skipped = result.skippedContacted ? ` ${plural(result.skippedContacted, "que já recebeu ficou", "que já receberam ficaram")} de fora.` : "";
    const later = result.leftForLater ? ` ${plural(result.leftForLater, "pessoa ficou", "pessoas ficaram")} para um próximo envio.` : "";
    return `${schedule.startsAt ? "Envio agendado" : "Envio criado"} para ${plural(result.total, "pessoa", "pessoas")}.${skipped}${later}`;
  });
  const test = (message: string) => run("test", async () => {
    await request("/api/admin/broadcasts/test", { method: "POST", body: JSON.stringify({ phone: testPhone, message, footer, instance }) });
    return "Teste enviado. Confira no WhatsApp como chegou.";
  });
  const change = (id: string, action: "pause" | "resume" | "cancel") => run(id + action, async () => {
    if (action === "cancel" && !window.confirm("Cancelar este envio? Quem ainda está na fila não vai receber.")) return;
    await request(`/api/admin/broadcasts/${id}`, { method: "PATCH", body: JSON.stringify({ action }) });
  });
  const saveSettings = () => editing && run("settings", async () => {
    await request(`/api/admin/broadcasts/${editing.id}`, { method: "PATCH", body: JSON.stringify({ action: "settings", settings: settingsBody(editing.schedule) }) });
    setEditing(null);
    return "Ajustes salvos. Valem a partir da próxima mensagem.";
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
  const saveLimit = (item: WhatsappNumber) => run("limit-" + item.name, async () => {
    const dailyMax = Math.floor(Number(limitDraft[item.name]));
    if (dailyMax > caps.recommended && !window.confirm(`Deixar "${item.profileName || item.name}" mandar até ${dailyMax} por dia? Acima de ${caps.recommended} o risco de bloqueio do número aumenta.`)) return;
    await request("/api/admin/broadcasts/numbers", { method: "POST", body: JSON.stringify({ action: "limit", name: item.name, dailyMax }) });
    setLimitDraft(d => { const next = { ...d }; delete next[item.name]; return next; });
    return `Limite de "${item.profileName || item.name}" agora é ${dailyMax} por dia.`;
  }, loadNumbers);
  const setNoticeNumber = (item: WhatsappNumber) => run("number-" + item.name, async () => {
    const label = `${item.profileName || item.name}${item.number ? ` (${prettyPhone(item.number)})` : ""}`;
    if (!window.confirm(`Usar ${label} para os avisos de pedido?\n\nOs clientes passam a receber os avisos por ele, e a página do pedido mostra este número para falar com a equipe.\n\nEle deixa de mandar convites: envios que estavam nele ficam pausados.`)) return;
    await request("/api/admin/broadcasts/numbers", { method: "POST", body: JSON.stringify({ action: "notices", name: item.name }) });
    return `Pronto: os avisos de pedido agora saem por ${label}.`;
  }, async () => { await Promise.all([loadNumbers(), load()]); });
  const removeNumber = (item: WhatsappNumber) => run("number-" + item.name, async () => {
    if (!window.confirm(`Desconectar e remover o número "${item.name}" da Evolution? Para usar de novo será preciso ler o QR.`)) return;
    await request("/api/admin/broadcasts/numbers", { method: "POST", body: JSON.stringify({ action: "remove", name: item.name }) });
    return "Número removido.";
  }, loadNumbers);

  const example = pastedSendable[0]?.name || parsed.contacts[0]?.name || "Maria";
  const numberLabel = (n: WhatsappNumber) => `${n.profileName || n.name}${n.number ? ` · ${prettyPhone(n.number)}` : ""}${n.store ? " · avisos de pedido (não manda convites)" : ""}${n.state === "open" ? "" : " · desconectado"}`;
  const active = data?.campaigns.filter(c => c.state === "sending" || c.state === "paused") ?? [];
  const scheduled = active.filter(c => c.state === "sending" && c.starts_at && Date.parse(c.starts_at) > now).length;
  const sentTodayTotal = Object.values(data?.sentToday ?? {}).reduce((a, b) => a + b, 0);
  const connected = numbers.filter(n => n.state === "open").length;
  const tabs: { id: Tab; label: string; count?: number }[] = [
    { id: "envios", label: "Envios", count: data?.campaigns.length }, { id: "novo", label: "Novo envio" }, { id: "listas", label: "Listas", count: lists.length },
    { id: "numeros", label: "Números", count: numbers.length }, { id: "optouts", label: "Não querem receber", count: data?.optouts.length },
  ];
  const startDisabled = busy === "start" || !recipientsCount || recipientsCount > broadcastLimits.contacts || !name.trim() || !versions.some(v => v.trim()) || selectedNumber?.state !== "open";

  return <section className="broadcasts">
    <div className="broadcasts-heading">
      <div><p className="section-kicker">Divulgação</p><h2>Canal de transmissão</h2>
        <p>Guarde listas, escolha por qual WhatsApp sair, quando começar e quantos por dia. O site manda um por um, devagar, mesmo com o painel fechado.</p></div>
    </div>
    <dl className="broadcast-stats">
      <div><dt>Em andamento</dt><dd>{active.length - scheduled}</dd></div>
      <div><dt>Agendados</dt><dd>{scheduled}</dd></div>
      <div><dt>Enviados hoje</dt><dd>{sentTodayTotal}</dd></div>
      <div><dt>Números conectados</dt><dd>{connected}<small>/{numbers.length}</small></dd></div>
    </dl>
    {data && !data.enabled && <p className="admin-alert">O WhatsApp (Evolution) não está configurado no site. Os envios ficam parados até ele ser ligado.</p>}
    {error && <p className="admin-alert" role="alert">{error}</p>}
    {notice && <p className="admin-success" role="status">{notice}</p>}

    <nav className="broadcast-tabs" role="tablist" aria-label="Seções do canal">
      {tabs.map(t => <button key={t.id} type="button" role="tab" aria-selected={currentTab === t.id} className={currentTab === t.id ? "is-on" : ""} onClick={() => setTab(t.id)}>
        {t.id === "novo" && <Plus size={15} />}{t.label}{t.count ? <small>{t.count}</small> : null}</button>)}
    </nav>

    {/* ----- Envios ----- */}
    {currentTab === "envios" && (data?.campaigns.length ? <div className="broadcasts-list">{data.campaigns.map(c => {
      const sent = (c.counts.sent ?? 0) + (c.counts.uncertain ?? 0), skipped = c.counts.skipped ?? 0, left = (c.counts.pending ?? 0) + (c.counts.sending ?? 0);
      const done = sent + skipped;
      const via = numbers.find(n => n.name === c.instance);
      const waiting = waitingFor(c, now);
      const isScheduled = c.state === "sending" && c.starts_at && Date.parse(c.starts_at) > now;
      const eta = left && (c.state === "sending" || c.state === "paused") ? forecast(left, scheduleOf(c, now), now, via?.dailyMax) : null;
      return <article className={`broadcast-card is-${c.state}${isScheduled ? " is-scheduled" : ""}`} key={c.id}>
        <div className="broadcast-card-top">
          <div><h3>{c.name}</h3><small>Criado em {time(c.created_at)} · {c.total} contatos · sai por {via ? (via.profileName || via.name) : c.instance}</small></div>
          <span className="status-pill">{isScheduled ? "Agendado" : stateNames[c.state]}</span>
        </div>
        <ul className="broadcast-chips">
          {c.starts_at && <li><CalendarClock size={13} /> {Date.parse(c.starts_at) > now ? "Começa" : "Começou"} {time(c.starts_at)}</li>}
          <li>Das {c.hour_from}h às {c.hour_to}h</li>
          <li>Até {c.daily_max} por dia · {c.today} hoje</li>
          <li>{c.slow ? "Ritmo mais devagar" : "Ritmo normal"}</li>
          {eta && <li>Termina por volta de {dayName(eta.end)}</li>}
        </ul>
        <div className="broadcast-progress" role="progressbar" aria-valuemin={0} aria-valuemax={c.total} aria-valuenow={done}><i style={{ width: `${c.total ? (done / c.total) * 100 : 0}%` }} /></div>
        <p className="broadcast-numbers"><b>{sent}</b> enviados · <b>{left}</b> na fila · <b>{skipped}</b> pulados{c.counts.uncertain ? <> · <b>{c.counts.uncertain}</b> para conferir</> : null}
          {waiting ? <span> · {waiting}</span> : c.state === "sending" && c.next_send_at && left > 0 ? <span> · próxima por volta de {time(c.next_send_at)}</span> : null}</p>
        {c.last_error && c.state !== "done" && <p className="broadcast-error">{c.last_error}</p>}
        <div className="broadcast-actions">
          {c.state === "sending" && <button type="button" disabled={Boolean(busy)} onClick={() => change(c.id, "pause")}><Pause size={15} /> Pausar</button>}
          {c.state === "paused" && <button type="button" disabled={Boolean(busy)} onClick={() => change(c.id, "resume")}><Play size={15} /> Retomar</button>}
          {(c.state === "sending" || c.state === "paused") && <button type="button" disabled={Boolean(busy)} onClick={() => setEditing(editing?.id === c.id ? null : { id: c.id, schedule: scheduleOf(c, now) })}><SlidersHorizontal size={15} /> Ajustar</button>}
          {(c.state === "sending" || c.state === "paused") && <button type="button" className="danger" disabled={Boolean(busy)} onClick={() => change(c.id, "cancel")}><X size={15} /> Cancelar</button>}
          <button type="button" onClick={() => toggleRecipients(c.id)}><Users size={15} /> {open === c.id ? "Esconder contatos" : "Ver contatos"}</button>
        </div>
        {editing?.id === c.id && <div className="broadcast-edit">
          <ScheduleFields value={editing.schedule} onChange={s => setEditing({ id: c.id, schedule: s })} limits={limits} caps={caps} numberMax={via?.dailyMax} now={now} />
          <div className="broadcast-actions"><button type="button" className="is-primary" disabled={busy === "settings"} onClick={saveSettings}>Salvar ajustes</button><button type="button" onClick={() => setEditing(null)}>Fechar</button></div>
        </div>}
        {open === c.id && <div className="broadcast-recipients">{recipients.length ? <table><tbody>{recipients.map(r => <tr key={r.phone}>
          <td>{r.name || "—"}</td><td>{prettyPhone(r.phone)}</td><td><span className={`recipient-state is-${r.state}`}>{recipientNames[r.state] ?? r.state}</span></td>
          <td>{r.sent_at ? time(r.sent_at) : r.last_error ?? ""}</td>
          <td>{r.state === "pending" && <button type="button" title="Não enviar para este número" onClick={() => optouts(false, r.phone)}><Ban size={14} /></button>}</td>
        </tr>)}</tbody></table> : <p>Carregando...</p>}</div>}
      </article>;
    })}</div> : <div className="admin-panel broadcast-empty"><Inbox size={28} /><h3>Nenhum envio ainda</h3><p>Monte o primeiro: escolha as listas, a mensagem e quando começar.</p>
      <button type="button" className="admin-primary" onClick={() => setTab("novo")}><Plus size={16} /> Criar envio</button></div>)}

    {/* ----- Novo envio ----- */}
    {currentTab === "novo" && <div className="broadcast-new">
      <div className="admin-panel broadcast-step">
        <h3><span>1</span> Quem recebe</h3>
        <label className="broadcast-field">Nome do envio<input value={name} maxLength={80} onChange={e => setName(e.target.value)} /></label>
        <label className="broadcast-field">Sai pelo número
          <select value={instance} onChange={e => setInstance(e.target.value)}>
            {!numbers.length && <option value="">Nenhum número disponível</option>}
            {!numbers.some(n => !n.store && n.state === "open") && <option value="">Conecte um número só para convites na aba Números</option>}
            {numbers.map(n => <option key={n.name} value={n.name} disabled={n.store || n.state !== "open"}>{numberLabel(n)}</option>)}
          </select>
        </label>
        <small className="broadcast-panel-help">O número dos avisos de pedido nunca manda convites. Se um número cair, os envios dele pausam sozinhos.</small>
        <div className="broadcast-field"><span>Listas</span>
          {lists.length ? <div className="broadcast-list-choices">{lists.map(saved => <label key={saved.id} className={chosenLists.includes(saved.id) ? "is-on" : ""}>
            <input type="checkbox" checked={chosenLists.includes(saved.id)} onChange={e => setChosenLists(ids => e.target.checked ? [...ids, saved.id] : ids.filter(id => id !== saved.id))} />
            {saved.name} <small>{saved.count}</small></label>)}</div>
            : <small className="broadcast-panel-help">Nenhuma lista ainda. <button type="button" className="broadcast-link" onClick={() => setTab("listas")}>Criar uma lista</button> ou cole os números aqui embaixo.</small>}
        </div>
        <label className="broadcast-field">Números avulsos (opcional, um por linha: Nome, telefone)
          <textarea rows={3} value={list} onChange={e => setList(e.target.value)} placeholder={"Maria Silva, (83) 99876-5432\nJoão, 83 98888-7777"} />
        </label>
        {sendCheck && contactedCount > 0 && <label className="broadcast-check broadcast-skip"><input type="checkbox" checked={skipContacted} onChange={e => setSkipContacted(e.target.checked)} /> Pular {plural(contactedCount, "número que já recebeu", "números que já receberam")} convite ou {contactedCount === 1 ? "está" : "estão"} na fila de outro envio</label>}
        <div className="broadcast-field"><span>Quantas pessoas</span>
          <div className="broadcast-segment" role="radiogroup">
            <button type="button" role="radio" aria-checked={!limitOn} className={!limitOn ? "is-on" : ""} onClick={() => setLimitOn(false)}>Todas ({available})</button>
            <button type="button" role="radio" aria-checked={limitOn} className={limitOn ? "is-on" : ""} onClick={() => { setLimitOn(true); setLimit(l => Math.max(1, Math.min(l, available || l))); }}>Só uma parte</button>
          </div>
          {limitOn && <div className="broadcast-limit"><input type="number" min={1} max={Math.max(1, available)} value={limit} onChange={e => setLimit(Math.max(1, Math.floor(+e.target.value || 1)))} aria-label="Quantas pessoas" />
            <small className="broadcast-panel-help">Os primeiros {Math.min(limit, available)} das listas. Para mandar aos outros depois, crie um novo envio com as mesmas listas: quem já recebeu é pulado.</small></div>}
        </div>
        <p className="broadcast-parse"><b>{recipientsCount}</b> {recipientsCount === 1 ? "pessoa vai" : "pessoas vão"} receber{sendCheck && sendCheck.total !== pastedSendable.length + fromLists && <> · repetidos entre listas já tirados</>}
          {(sendCheck ? optoutSet.size : parsed.contacts.length - pastedSendable.length) > 0 && <> · {sendCheck ? optoutSet.size : parsed.contacts.length - pastedSendable.length} pediram para não receber</>}
          {parsed.invalid.length > 0 && <> · <span className="warn">{plural(parsed.invalid.length, "linha", "linhas")} sem telefone válido</span></>}
          {recipientsCount > broadcastLimits.contacts && <> · <span className="warn">máximo de {broadcastLimits.contacts} por envio: use &quot;Só uma parte&quot;</span></>}</p>
      </div>

      <div className="admin-panel broadcast-step">
        <h3><span>2</span> Mensagem</h3>
        <p className="broadcast-panel-help">Use {"{nome}"} para o primeiro nome. Com mais de uma versão, cada pessoa recebe uma diferente, o que ajuda a não parecer envio em massa.</p>
        <label className="broadcast-field broadcast-test-phone">Seu WhatsApp para os testes<input inputMode="tel" value={testPhone} onChange={e => setTestPhone(e.target.value)} placeholder="(83) 99999-9999" /></label>
        <div className="broadcast-versions">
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
      </div>

      <div className="admin-panel broadcast-step">
        <h3><span>3</span> Quando enviar</h3>
        <ScheduleFields value={schedule} onChange={setSchedule} limits={limits} caps={caps} numberMax={selectedNumber?.dailyMax} now={now} />
        {plan && <div className="broadcast-forecast">
          <CalendarClock size={20} />
          <p><b>{plural(recipientsCount, "pessoa", "pessoas")}</b>, até {plan.perDay} por dia, das {schedule.hourFrom}h às {schedule.hourTo}h.
            <br />{plan.days === 1 ? <>Deve terminar no mesmo dia ({dayName(plan.end)}).</> : <>Leva cerca de {plan.days} dias: de {dayName(plan.first)} até {dayName(plan.end)}.</>}</p>
        </div>}
        {plan && recipientsCount > Math.min(caps.recommended, plan.perDay) && <div className="broadcast-limit-box">
          <b>{recipientsCount > caps.recommended ? `Passa do limite de ${caps.recommended} por dia` : `Passa do máximo de ${plan.perDay} por dia`}, e tudo bem.</b>
          <p>O site manda {plan.perDay} por dia e continua nos dias seguintes até terminar ({plural(plan.days, "dia", "dias")}). Se quiser mais rápido, aumente o máximo por dia acima ou divida as listas entre dois números.</p>
          {selectedNumber && <p>Hoje este número ainda pode mandar <b>{leftToday}</b> de {selectedNumber.dailyMax}.</p>}
        </div>}
        <p className="broadcast-note">Use listas de pessoas que conhecem a ação, como grupos da paróquia e do EJC. A lista de clientes do site não pode ser usada para isso: a política de privacidade só permite mensagens sobre o próprio pedido.</p>
        <button type="button" className="admin-primary broadcast-start" disabled={startDisabled} onClick={start}>
          {schedule.startsAt ? <CalendarClock size={17} /> : <Send size={17} />} {busy === "start" ? "Criando..." : `${schedule.startsAt ? "Agendar envio" : "Começar envio"} para ${plural(recipientsCount, "pessoa", "pessoas")}`}</button>
      </div>
    </div>}

    {/* ----- Listas de transmissão ----- */}
    {currentTab === "listas" && <div className="admin-panel broadcast-lists-panel">
      <div className="broadcast-panel-head"><h3><Users size={18} /> Listas de transmissão</h3></div>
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
    </div>}

    {/* ----- Números de WhatsApp ----- */}
    {currentTab === "numeros" && <div className="admin-panel broadcast-numbers-panel">
      <div className="broadcast-panel-head"><h3><Smartphone size={18} /> Números de WhatsApp</h3>
        <button type="button" className="broadcast-icon-button" onClick={() => loadNumbers().catch(f => setNumbersError(f.message))} title="Atualizar"><RefreshCw size={15} /> Atualizar</button></div>
      <p className="broadcast-panel-help">Um número manda os <b>avisos de pedido</b> para os clientes e nunca manda convites. Os outros mandam convites, com limite próprio por dia (recomendado: até {caps.recommended}). Para trocar o número dos avisos, conecte o novo e toque em &quot;Usar para avisos de pedido&quot;.</p>
      {numbers.some(n => n.store && n.state !== "open") && <p className="broadcast-error">O número dos avisos de pedido está desconectado: os clientes não estão recebendo os avisos. Reconecte ele ou passe os avisos para outro número conectado.</p>}
      {numbersError && <p className="broadcast-error">{numbersError}</p>}
      <div className="broadcast-number-grid">{numbers.map(n => <div className={`broadcast-number ${n.state === "open" ? "is-open" : "is-closed"}`} key={n.name}>
        <div><strong>{n.profileName || n.name}</strong><small>{n.number ? prettyPhone(n.number) : "sem número ainda"} · {n.name}</small></div>
        <div className="broadcast-number-tags">
          <span className={`number-state ${n.state === "open" ? "is-open" : ""}`}>{n.state === "open" ? "Conectado" : n.state === "connecting" ? "Aguardando QR" : "Desconectado"}</span>
          {n.store && <span className="number-store">Avisos de pedido</span>}
          <span className={`number-today${(data?.sentToday[n.name] ?? 0) >= n.dailyMax ? " is-full" : ""}`}>{data?.sentToday[n.name] ?? 0}/{n.dailyMax} hoje</span>
        </div>
        <div className="broadcast-number-limit">
          <label>Limite por dia<input type="number" min={1} max={caps.hardMax} inputMode="numeric" value={limitDraft[n.name] ?? String(n.dailyMax)} onChange={e => setLimitDraft(d => ({ ...d, [n.name]: e.target.value }))} /></label>
          {limitDraft[n.name] !== undefined && Number(limitDraft[n.name]) !== n.dailyMax && <button type="button" disabled={Boolean(busy) || !(Number(limitDraft[n.name]) >= 1 && Number(limitDraft[n.name]) <= caps.hardMax)} onClick={() => saveLimit(n)}>Salvar</button>}
          {Number(limitDraft[n.name] ?? n.dailyMax) > caps.recommended && <small className="broadcast-limit-warn">Acima de {caps.recommended} por dia: mais risco de bloqueio. Pode usar, mas vá com calma em número novo.</small>}
        </div>
        <div className="broadcast-actions">
          {n.state !== "open" && <button type="button" disabled={Boolean(busy)} onClick={() => connect(n.name, false)}><QrCode size={15} /> Conectar</button>}
          {!n.store && n.state === "open" && <button type="button" disabled={Boolean(busy)} onClick={() => setNoticeNumber(n)}><BellRing size={15} /> Usar para avisos de pedido</button>}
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
    </div>}

    {/* ----- Não querem receber ----- */}
    {currentTab === "optouts" && <div className="admin-panel broadcast-optouts">
      <h3>Não querem receber <small>({data?.optouts.length ?? 0})</small></h3>
      <p>Quem responder pedindo para sair entra aqui e é pulado em todos os envios e todos os números, inclusive os que já estão na fila.</p>
      <div className="broadcast-optout-add"><input value={optoutText} onChange={e => setOptoutText(e.target.value)} placeholder="Telefones, separados por vírgula" /><button type="button" disabled={busy === "optout" || !optoutText.trim()} onClick={() => optouts(false)}><Ban size={15} /> Adicionar</button></div>
      {data?.optouts.length ? <ul>{data.optouts.map(p => <li key={p}>{prettyPhone(p)}<button type="button" title="Liberar este número" onClick={() => optouts(true, p)}><X size={13} /></button></li>)}</ul> : null}
    </div>}
  </section>;
}
