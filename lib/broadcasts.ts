import { env } from "cloudflare:workers";
import { configuredStoreInstance, noticeInstance, saveNoticeInstance } from "./store-whatsapp";
import { db } from "./store";
import { messageFor, normalizePhone, type BroadcastContact } from "./broadcast-text";

// Canal de transmissão: listas salvas de números e envios em ritmo lento, por qualquer número conectado
// na Evolution. Cada número tem o próprio ritmo e teto diário. O número da loja (EVOLUTION_INSTANCE) dá
// prioridade aos avisos de pedido: se houver aviso esperando, o convite espera a próxima rodada.
export const broadcastPace = {
  gapSeconds: [100, 240], burst: 10, longPauseSeconds: [15 * 60, 25 * 60],
  hours: [9, 20], dailyMax: 60, perRun: 2, maxWaitInRunSeconds: 150, errorsToPause: 3,
  // 60 por dia é o recomendado; dá para subir até este teto, com aviso de risco no painel.
  dailyHardMax: 250,
} as const;
export const listLimits = { lists: 50, members: 2000, name: 60 } as const;
// Cada envio pode ter horário, teto diário e ritmo próprios, sempre dentro destes limites.
export const scheduleLimits = { earliestHour: 7, latestHour: 22, maxDaysAhead: 60 } as const;
export type CampaignSettings = { startsAt: string | null; hourFrom: number; hourTo: number; dailyMax: number; slow: boolean };
export const defaultSettings: CampaignSettings = { startsAt: null, hourFrom: broadcastPace.hours[0], hourTo: broadcastPace.hours[1], dailyMax: broadcastPace.dailyMax, slow: false };

/** Confere e corrige os ajustes vindos do painel. Devolve a mensagem de erro, se houver. */
export function readSettings(raw: unknown): CampaignSettings | string {
  const input = (raw && typeof raw === "object" ? raw : {}) as Record<string, unknown>;
  const int = (value: unknown, fallback: number) => typeof value === "number" && Number.isInteger(value) ? value : fallback;
  const hourFrom = int(input.hourFrom, defaultSettings.hourFrom), hourTo = int(input.hourTo, defaultSettings.hourTo);
  const dailyMax = int(input.dailyMax, defaultSettings.dailyMax);
  if (hourFrom < scheduleLimits.earliestHour || hourTo > scheduleLimits.latestHour || hourTo <= hourFrom) return `O horário precisa ficar entre ${scheduleLimits.earliestHour}h e ${scheduleLimits.latestHour}h.`;
  if (dailyMax < 1 || dailyMax > broadcastPace.dailyHardMax) return `O máximo por dia vai de 1 a ${broadcastPace.dailyHardMax}.`;
  let startsAt: string | null = null;
  if (typeof input.startsAt === "string" && input.startsAt) {
    const time = Date.parse(input.startsAt);
    if (!Number.isFinite(time)) return "Data de início inválida.";
    if (time > Date.now() + scheduleLimits.maxDaysAhead * 86_400_000) return `Agende para no máximo ${scheduleLimits.maxDaysAhead} dias à frente.`;
    if (time > Date.now()) startsAt = new Date(time).toISOString();
  }
  return { startsAt, hourFrom, hourTo, dailyMax, slow: input.slow === true };
}

export type Campaign = {
  id: string; name: string; versions_json: string; footer: number; state: "sending" | "paused" | "done" | "cancelled";
  total: number; created_at: string; updated_at: string; next_send_at: string | null; streak: number;
  errors: number; last_error: string | null; instance: string | null;
  starts_at: string | null; hour_from: number | null; hour_to: number | null; daily_max: number | null; slow: number | null;
};
type Recipient = { id: string; campaign_id: string; position: number; phone: string; name: string; state: string };
export type WhatsappNumber = { name: string; state: string; number: string; profileName: string; store: boolean };

// ---------- Evolution ----------

function evolution() {
  const base = env.EVOLUTION_API_URL?.trim().replace(/\/+$/, "");
  const key = env.EVOLUTION_API_KEY?.trim();
  if (!base || !key) return null;
  // No ar só https (túnel). Rodando no PC, aceita a Evolution local em http://127.0.0.1.
  try { const url = new URL(base); return url.protocol === "https:" || (url.protocol === "http:" && ["127.0.0.1", "localhost"].includes(url.hostname)) ? { base, key } : null; } catch { return null; }
}
/** Número que manda os avisos de pedido. Ele nunca manda convites. */
export const storeInstance = noticeInstance;
export const broadcastsEnabled = () => Boolean(evolution() && configuredStoreInstance());
const storeOnly = "O número dos avisos de pedido não manda convites: se ele for bloqueado, os clientes param de receber os avisos. Conecte outro número na aba Números.";
export const validInstanceName = (name: unknown): name is string => typeof name === "string" && /^[a-z0-9][a-z0-9_-]{1,39}$/i.test(name);

async function call(path: string, init: { method?: string; body?: unknown } = {}) {
  const config = evolution();
  if (!config) throw new Error("A Evolution (WhatsApp) não está configurada no site.");
  const response = await fetch(`${config.base}${path}`, {
    method: init.method ?? (init.body ? "POST" : "GET"), headers: { "Content-Type": "application/json", apikey: config.key },
    body: init.body ? JSON.stringify(init.body) : undefined, signal: AbortSignal.timeout(15_000),
  });
  if (!response.ok) throw Object.assign(new Error(`WhatsApp respondeu HTTP ${response.status}`), { status: response.status });
  return response.json().catch(() => ({})) as Promise<unknown>;
}
const at = (instance: string) => encodeURIComponent(instance);

/** Números (instâncias) cadastrados na Evolution, sem o token de cada um. */
export async function listWhatsappNumbers(): Promise<WhatsappNumber[]> {
  const [result, store] = await Promise.all([call("/instance/fetchInstances"), storeInstance()]);
  const rows = (Array.isArray(result) ? result : []) as Record<string, unknown>[];
  return rows.map(row => {
    const item = (row.instance ?? row) as Record<string, unknown>;
    const name = String(item.name ?? item.instanceName ?? "");
    const owner = String(item.ownerJid ?? item.owner ?? item.number ?? "").replace(/\D/g, "");
    return { name, state: String(item.connectionStatus ?? item.status ?? "close"), number: owner, profileName: String(item.profileName ?? ""), store: name === store };
  }).filter(item => validInstanceName(item.name)).sort((a, b) => Number(b.store) - Number(a.store) || a.name.localeCompare(b.name));
}

function qrFrom(result: unknown) {
  const data = (result ?? {}) as { base64?: string; pairingCode?: string; code?: string; qrcode?: { base64?: string; pairingCode?: string } };
  const base64 = data.qrcode?.base64 ?? data.base64 ?? "";
  return { qr: base64.startsWith("data:image/") ? base64 : "", pairingCode: data.qrcode?.pairingCode ?? data.pairingCode ?? "" };
}

/** Cria um número novo na Evolution e devolve o QR para ler no celular (ou o código de pareamento). */
export async function createWhatsappNumber(name: string, phone: string | null) {
  const existing = await listWhatsappNumbers();
  if (existing.some(item => item.name.toLowerCase() === name.toLowerCase())) throw new Error("Já existe um número com esse nome. Use Conectar nele.");
  const result = await call("/instance/create", { body: { instanceName: name, integration: "WHATSAPP-BAILEYS", qrcode: true, ...(phone ? { number: phone } : {}) } });
  const code = qrFrom(result);
  return code.qr || code.pairingCode ? code : connectWhatsappNumber(name, phone);
}

/** QR novo para conectar (ou reconectar) um número já criado. */
export async function connectWhatsappNumber(name: string, phone: string | null) {
  return qrFrom(await call(`/instance/connect/${at(name)}${phone ? `?number=${phone}` : ""}`));
}

export async function whatsappState(name: string) {
  try { return ((await call(`/instance/connectionState/${at(name)}`)) as { instance?: { state?: string } }).instance?.state ?? "close"; }
  catch { return "close"; }
}

/** Passa os avisos de pedido para outro número conectado. Convites que estavam nele ficam pausados. */
export async function setNoticeNumber(name: string) {
  const number = (await listWhatsappNumbers()).find(item => item.name === name);
  if (!number) throw new Error("Esse número não existe mais na Evolution. Atualize a tela.");
  if (number.state !== "open") throw new Error("Conecte o número (ler o QR) antes de usar para os avisos de pedido.");
  await ensureBroadcastSchema();
  await db().prepare(`UPDATE broadcast_campaigns SET state='paused',last_error=?,updated_at=? WHERE state='sending' AND ${instanceOf.replace("c.", "")}=?`)
    .bind(`Pausado: "${name}" passou a mandar os avisos de pedido e não manda mais convites.`, new Date().toISOString(), await storeInstance(), name).run();
  await saveNoticeInstance(name, number.number ? normalizePhone(number.number) : null);
}

/** Desconecta e apaga um número da Evolution. O número da loja nunca sai por aqui. */
export async function removeWhatsappNumber(name: string) {
  if (name === await storeInstance()) throw new Error("Este número manda os avisos de pedido e não pode ser removido. Escolha outro para os avisos antes.");
  await ensureBroadcastSchema();
  const active = await db().prepare("SELECT COUNT(*) AS n FROM broadcast_campaigns WHERE instance=? AND state IN ('sending','paused')").bind(name).first<{ n: number }>();
  if (active?.n) throw new Error("Há envios em andamento por esse número. Cancele ou conclua antes de remover.");
  await call(`/instance/logout/${at(name)}`, { method: "DELETE" }).catch(() => null);
  await call(`/instance/delete/${at(name)}`, { method: "DELETE" });
}

async function hasWhatsapp(instance: string, phone: string) {
  const result = await call(`/chat/whatsappNumbers/${at(instance)}`, { body: { numbers: [phone] } });
  return Array.isArray(result) && result.some(r => (r as { exists?: boolean }).exists === true);
}

async function sendText(instance: string, phone: string, text: string) {
  const result = await call(`/message/sendText/${at(instance)}`, { body: { number: phone, text, delay: 3_000 + Math.floor(Math.random() * 4_000) } }) as { key?: { id?: string } };
  if (!result.key?.id) throw new Error("O WhatsApp não confirmou o envio.");
}

export async function sendBroadcastTest(instance: string, phone: string, text: string) {
  if (instance === await storeInstance()) throw new Error(storeOnly);
  if (await whatsappState(instance) !== "open") throw new Error("Esse número está desconectado agora. Conecte pelo QR antes de testar.");
  await sendText(instance, phone, text);
}

// ---------- Banco ----------

let ready: Promise<void> | undefined;
export async function ensureBroadcastSchema() {
  ready ??= (async () => {
    await db().batch([
      db().prepare(`CREATE TABLE IF NOT EXISTS broadcast_campaigns (
        id text PRIMARY KEY NOT NULL, name text NOT NULL, versions_json text NOT NULL, footer integer NOT NULL DEFAULT 1,
        state text NOT NULL, total integer NOT NULL, created_at text NOT NULL, updated_at text NOT NULL,
        next_send_at text, streak integer NOT NULL DEFAULT 0, errors integer NOT NULL DEFAULT 0, last_error text)`),
      db().prepare(`CREATE TABLE IF NOT EXISTS broadcast_recipients (
        id text PRIMARY KEY NOT NULL, campaign_id text NOT NULL, position integer NOT NULL, phone text NOT NULL,
        name text NOT NULL DEFAULT '', state text NOT NULL DEFAULT 'pending', sent_at text, last_error text,
        UNIQUE(campaign_id, phone))`),
      db().prepare("CREATE INDEX IF NOT EXISTS broadcast_recipients_queue ON broadcast_recipients(campaign_id, state, position)"),
      db().prepare("CREATE TABLE IF NOT EXISTS broadcast_optouts (phone text PRIMARY KEY NOT NULL, created_at text NOT NULL)"),
      db().prepare("CREATE TABLE IF NOT EXISTS broadcast_lists (id text PRIMARY KEY NOT NULL, name text NOT NULL, created_at text NOT NULL, updated_at text NOT NULL)"),
      db().prepare(`CREATE TABLE IF NOT EXISTS broadcast_list_members (
        list_id text NOT NULL, phone text NOT NULL, name text NOT NULL DEFAULT '', created_at text NOT NULL, PRIMARY KEY(list_id, phone))`),
      // Para achar o mesmo número em outras listas e em envios anteriores.
      db().prepare("CREATE INDEX IF NOT EXISTS broadcast_list_members_phone ON broadcast_list_members(phone)"),
      db().prepare("CREATE INDEX IF NOT EXISTS broadcast_recipients_phone ON broadcast_recipients(phone, state)"),
      db().prepare("CREATE TABLE IF NOT EXISTS broadcast_number_limits (instance text PRIMARY KEY NOT NULL, daily_max integer NOT NULL, updated_at text NOT NULL)"),
    ]);
    const columns = await db().prepare("PRAGMA table_info(broadcast_campaigns)").all<{ name: string }>();
    const added = [["instance", "text"], ["starts_at", "text"], ["hour_from", "integer"], ["hour_to", "integer"], ["daily_max", "integer"], ["slow", "integer"]]
      .filter(([name]) => !columns.results.some(column => column.name === name));
    for (const [name, type] of added) await db().prepare(`ALTER TABLE broadcast_campaigns ADD COLUMN ${name} ${type}`).run();
  })().catch(error => { ready = undefined; throw error; });
  await ready;
}

const rand = ([min, max]: readonly [number, number]) => min + Math.random() * (max - min);
const later = (seconds: number) => new Date(Date.now() + seconds * 1000).toISOString();
const pause = (ms: number) => new Promise(resolve => setTimeout(resolve, ms));

// João Pessoa não tem horário de verão: UTC-3 o ano todo.
function localNow() { const d = new Date(Date.now() - 3 * 3600_000); return { hour: d.getUTCHours(), dayStart: new Date(Date.UTC(d.getUTCFullYear(), d.getUTCMonth(), d.getUTCDate(), 3)).toISOString() }; }
// Envios antigos (de antes da escolha de número) saíram pelo número da loja.
const instanceOf = "COALESCE(c.instance, ?)";

// ---------- Limite diário de cada número ----------

/** Limite por dia de cada número da Evolution. Sem ajuste, vale o recomendado (60). */
export async function numberLimits() {
  await ensureBroadcastSchema();
  const rows = (await db().prepare("SELECT instance, daily_max FROM broadcast_number_limits").all<{ instance: string; daily_max: number }>()).results;
  return Object.fromEntries(rows.map(row => [row.instance, row.daily_max])) as Record<string, number>;
}

async function numberLimit(instance: string) {
  return (await numberLimits())[instance] ?? broadcastPace.dailyMax;
}

export async function setNumberLimit(instance: string, dailyMax: number) {
  if (!validInstanceName(instance)) throw new Error("Número inválido.");
  if (!Number.isInteger(dailyMax) || dailyMax < 1 || dailyMax > broadcastPace.dailyHardMax) throw new Error(`O limite vai de 1 a ${broadcastPace.dailyHardMax} por dia.`);
  await ensureBroadcastSchema();
  await db().prepare("INSERT INTO broadcast_number_limits (instance,daily_max,updated_at) VALUES (?,?,?) ON CONFLICT(instance) DO UPDATE SET daily_max=excluded.daily_max, updated_at=excluded.updated_at")
    .bind(instance, dailyMax, new Date().toISOString()).run();
}

// ---------- Listas de transmissão ----------

export async function listLists() {
  await ensureBroadcastSchema();
  return (await db().prepare(`SELECT l.id,l.name,l.updated_at,(SELECT COUNT(*) FROM broadcast_list_members m WHERE m.list_id=l.id) AS count
    FROM broadcast_lists l ORDER BY l.updated_at DESC`).all<{ id: string; name: string; updated_at: string; count: number }>()).results;
}

export async function listMembers(id: string) {
  await ensureBroadcastSchema();
  return (await db().prepare("SELECT phone,name,created_at FROM broadcast_list_members WHERE list_id=? ORDER BY created_at DESC, phone").bind(id).all<{ phone: string; name: string; created_at: string }>()).results;
}

/** Membros com o que mais se sabe de cada número: em quais outras listas está e em quantos envios já recebeu. */
export async function listMembersDetailed(id: string) {
  await ensureBroadcastSchema();
  return (await db().prepare(`SELECT m.phone, m.name,
      (SELECT group_concat(l.name, ' · ') FROM broadcast_list_members o JOIN broadcast_lists l ON l.id=o.list_id WHERE o.phone=m.phone AND o.list_id<>m.list_id) AS others,
      (SELECT COUNT(DISTINCT r.campaign_id) FROM broadcast_recipients r WHERE r.phone=m.phone AND r.state IN ('sent','uncertain')) AS sent
    FROM broadcast_list_members m WHERE m.list_id=? ORDER BY m.created_at DESC, m.phone`).bind(id).all<{ phone: string; name: string; others: string | null; sent: number }>()).results;
}

export type PhoneCheck = { inList: string[]; otherLists: Record<string, string[]>; sent: string[]; queued: string[]; optouts: string[] };

/** Confere uma leva de números contra a lista escolhida, as outras listas, os envios anteriores e quem pediu para sair. */
export async function checkPhones(phones: string[], listId?: string): Promise<PhoneCheck> {
  await ensureBroadcastSchema();
  const unique = [...new Set(phones)];
  const result: PhoneCheck = { inList: [], otherLists: {}, sent: [], queued: [], optouts: [] };
  // Em blocos para não passar do limite de tamanho de um parâmetro do D1.
  for (let i = 0; i < unique.length; i += 500) {
    const chunk = JSON.stringify(unique.slice(i, i + 500));
    const [members, sent, queued, optouts] = await db().batch([
      db().prepare("SELECT m.phone, m.list_id, l.name FROM broadcast_list_members m JOIN broadcast_lists l ON l.id=m.list_id WHERE m.phone IN (SELECT value FROM json_each(?))").bind(chunk),
      db().prepare("SELECT DISTINCT phone FROM broadcast_recipients WHERE state IN ('sent','uncertain') AND phone IN (SELECT value FROM json_each(?))").bind(chunk),
      db().prepare(`SELECT DISTINCT r.phone FROM broadcast_recipients r JOIN broadcast_campaigns c ON c.id=r.campaign_id
        WHERE r.state IN ('pending','sending') AND c.state IN ('sending','paused') AND r.phone IN (SELECT value FROM json_each(?))`).bind(chunk),
      db().prepare("SELECT phone FROM broadcast_optouts WHERE phone IN (SELECT value FROM json_each(?))").bind(chunk),
    ]);
    for (const row of members.results as { phone: string; list_id: string; name: string }[]) {
      if (row.list_id === listId) result.inList.push(row.phone);
      else (result.otherLists[row.phone] ??= []).push(row.name);
    }
    result.sent.push(...(sent.results as { phone: string }[]).map(r => r.phone));
    result.queued.push(...(queued.results as { phone: string }[]).map(r => r.phone));
    result.optouts.push(...(optouts.results as { phone: string }[]).map(r => r.phone));
  }
  return result;
}

export async function createList(name: string, contacts: BroadcastContact[]) {
  await ensureBroadcastSchema();
  const total = await db().prepare("SELECT COUNT(*) AS n FROM broadcast_lists").first<{ n: number }>();
  if ((total?.n ?? 0) >= listLimits.lists) throw new Error(`Dá para ter até ${listLimits.lists} listas. Apague uma que não usa mais.`);
  const id = crypto.randomUUID(), now = new Date().toISOString();
  await db().prepare("INSERT INTO broadcast_lists (id,name,created_at,updated_at) VALUES (?,?,?,?)").bind(id, name, now, now).run();
  const added = contacts.length ? await addToList(id, contacts) : 0;
  return { id, added };
}

/** Acrescenta números à lista. Número repetido não entra de novo; se vier com nome e a lista não tinha, o nome é guardado. */
export async function addToList(id: string, contacts: BroadcastContact[]) {
  await ensureBroadcastSchema();
  const list = await db().prepare("SELECT (SELECT COUNT(*) FROM broadcast_list_members WHERE list_id=?) AS n, (SELECT 1 FROM broadcast_lists WHERE id=?) AS hit").bind(id, id).first<{ n: number; hit: number | null }>();
  if (!list?.hit) throw new Error("Lista não encontrada.");
  if (list.n + contacts.length > listLimits.members) throw new Error(`Cada lista guarda até ${listLimits.members} números. Esta já tem ${list.n}.`);
  const now = new Date().toISOString();
  const statements = contacts.map(contact => db().prepare(`INSERT INTO broadcast_list_members (list_id,phone,name,created_at) VALUES (?,?,?,?)
    ON CONFLICT(list_id,phone) DO UPDATE SET name=CASE WHEN broadcast_list_members.name='' THEN excluded.name ELSE broadcast_list_members.name END`).bind(id, contact.phone, contact.name, now));
  const before = list.n;
  for (let i = 0; i < statements.length; i += 90) await db().batch(statements.slice(i, i + 90));
  await db().prepare("UPDATE broadcast_lists SET updated_at=? WHERE id=?").bind(now, id).run();
  const after = await db().prepare("SELECT COUNT(*) AS n FROM broadcast_list_members WHERE list_id=?").bind(id).first<{ n: number }>();
  return (after?.n ?? before) - before;
}

export async function removeFromList(id: string, phones: string[]) {
  await ensureBroadcastSchema();
  const valid = phones.map(normalizePhone).filter((p): p is string => Boolean(p));
  if (!valid.length) return 0;
  await db().batch(valid.map(phone => db().prepare("DELETE FROM broadcast_list_members WHERE list_id=? AND phone=?").bind(id, phone)));
  await db().prepare("UPDATE broadcast_lists SET updated_at=? WHERE id=?").bind(new Date().toISOString(), id).run();
  return valid.length;
}

export async function renameList(id: string, name: string) {
  await ensureBroadcastSchema();
  return (await db().prepare("UPDATE broadcast_lists SET name=?,updated_at=? WHERE id=?").bind(name, new Date().toISOString(), id).run()).meta.changes > 0;
}

export async function deleteList(id: string) {
  await ensureBroadcastSchema();
  const [, result] = await db().batch([
    db().prepare("DELETE FROM broadcast_list_members WHERE list_id=?").bind(id),
    db().prepare("DELETE FROM broadcast_lists WHERE id=?").bind(id),
  ]);
  return result.meta.changes > 0;
}

/** Junta os números das listas escolhidas com os colados, sem repetir ninguém. */
export async function contactsFrom(listIds: string[], pasted: BroadcastContact[]) {
  await ensureBroadcastSchema();
  const byPhone = new Map(pasted.map(contact => [contact.phone, contact]));
  for (const id of listIds) {
    for (const member of await listMembers(id)) {
      const current = byPhone.get(member.phone);
      if (!current) byPhone.set(member.phone, { phone: member.phone, name: member.name });
      else if (!current.name && member.name) current.name = member.name;
    }
  }
  return [...byPhone.values()];
}

// ---------- Envios ----------

/** Quem já recebeu convite ou está na fila de outro envio que ainda não terminou. */
async function alreadyContacted(phones: string[]) {
  const check = await checkPhones(phones);
  return new Set([...check.sent, ...check.queued]);
}

export async function createCampaign(name: string, versions: string[], footer: boolean, contacts: BroadcastContact[], instance: string, skipContacted = false, settings: CampaignSettings = defaultSettings, limit?: number) {
  await ensureBroadcastSchema();
  if (instance === await storeInstance()) throw new Error(storeOnly);
  const optouts = new Set((await db().prepare("SELECT phone FROM broadcast_optouts").all<{ phone: string }>()).results.map(r => r.phone));
  const contacted = skipContacted ? await alreadyContacted(contacts.map(c => c.phone)) : new Set<string>();
  const allowed = contacts.filter(c => !optouts.has(c.phone));
  const eligible = allowed.filter(c => !contacted.has(c.phone));
  // "Mandar para quantas pessoas": os primeiros da lista. Os outros ficam para um próximo envio.
  const list = limit && limit > 0 ? eligible.slice(0, limit) : eligible;
  if (!allowed.length) throw new Error("Nenhum contato para enviar (todos estão na lista de quem não quer receber).");
  if (!list.length) throw new Error("Todos esses números já receberam convite ou estão na fila de outro envio.");
  const id = crypto.randomUUID(), now = new Date().toISOString();
  const statements = [db().prepare(`INSERT INTO broadcast_campaigns (id,name,versions_json,footer,state,total,created_at,updated_at,next_send_at,instance,starts_at,hour_from,hour_to,daily_max,slow)
      VALUES (?,?,?,?,'sending',?,?,?,?,?,?,?,?,?,?)`)
    .bind(id, name, JSON.stringify(versions), footer ? 1 : 0, list.length, now, now, settings.startsAt ?? now, instance, settings.startsAt, settings.hourFrom, settings.hourTo, settings.dailyMax, settings.slow ? 1 : 0)];
  list.forEach((c, position) => statements.push(db().prepare("INSERT OR IGNORE INTO broadcast_recipients (id,campaign_id,position,phone,name) VALUES (?,?,?,?,?)")
    .bind(crypto.randomUUID(), id, position, c.phone, c.name)));
  for (let i = 0; i < statements.length; i += 90) await db().batch(statements.slice(i, i + 90));
  return { id, total: list.length, skippedOptouts: contacts.length - allowed.length, skippedContacted: allowed.length - eligible.length, leftForLater: eligible.length - list.length };
}

async function sentTodayBy(instance: string) {
  const { dayStart } = localNow();
  return (await db().prepare(`SELECT COUNT(*) AS n FROM broadcast_recipients r JOIN broadcast_campaigns c ON c.id=r.campaign_id
    WHERE r.state IN ('sent','uncertain') AND r.sent_at>=? AND ${instanceOf}=?`).bind(dayStart, await storeInstance(), instance).first<{ n: number }>())?.n ?? 0;
}

export async function listCampaigns() {
  await ensureBroadcastSchema();
  const store = await storeInstance();
  const campaigns = (await db().prepare("SELECT * FROM broadcast_campaigns ORDER BY created_at DESC LIMIT 20").all<Campaign>()).results;
  const counts = (await db().prepare("SELECT campaign_id,state,COUNT(*) AS n FROM broadcast_recipients GROUP BY campaign_id,state").all<{ campaign_id: string; state: string; n: number }>()).results;
  const { dayStart } = localNow();
  const today = (await db().prepare(`SELECT ${instanceOf} AS instance, COUNT(*) AS n FROM broadcast_recipients r JOIN broadcast_campaigns c ON c.id=r.campaign_id
    WHERE r.state IN ('sent','uncertain') AND r.sent_at>=? GROUP BY 1`).bind(store, dayStart).all<{ instance: string; n: number }>()).results;
  const optouts = (await db().prepare("SELECT phone FROM broadcast_optouts ORDER BY created_at DESC").all<{ phone: string }>()).results.map(r => r.phone);
  const campaignToday = (await db().prepare("SELECT campaign_id, COUNT(*) AS n FROM broadcast_recipients WHERE state IN ('sent','uncertain') AND sent_at>=? GROUP BY campaign_id")
    .bind(dayStart).all<{ campaign_id: string; n: number }>()).results;
  return {
    campaigns: campaigns.map(c => ({ ...c, instance: c.instance ?? store, today: campaignToday.find(r => r.campaign_id === c.id)?.n ?? 0,
      hour_from: c.hour_from ?? defaultSettings.hourFrom, hour_to: c.hour_to ?? defaultSettings.hourTo, daily_max: c.daily_max ?? defaultSettings.dailyMax, slow: c.slow ?? 0, versions: JSON.parse(c.versions_json) as string[], counts: Object.fromEntries(counts.filter(r => r.campaign_id === c.id).map(r => [r.state, r.n])) })),
    sentToday: Object.fromEntries(today.map(row => [row.instance, row.n])), optouts, pace: broadcastPace, scheduleLimits, enabled: broadcastsEnabled(), storeInstance: store,
  };
}

export async function recipientsOf(id: string) {
  await ensureBroadcastSchema();
  return (await db().prepare("SELECT phone,name,state,sent_at,last_error FROM broadcast_recipients WHERE campaign_id=? ORDER BY position").bind(id).all()).results;
}

export async function setCampaignState(id: string, action: "pause" | "resume" | "cancel") {
  await ensureBroadcastSchema();
  if (action === "resume") {
    const store = await storeInstance();
    const campaign = await db().prepare(`SELECT ${instanceOf} AS instance FROM broadcast_campaigns c WHERE id=?`).bind(store, id).first<{ instance: string }>();
    if (campaign?.instance === store) throw new Error(storeOnly);
  }
  const now = new Date().toISOString();
  const query = action === "pause" ? "UPDATE broadcast_campaigns SET state='paused',updated_at=? WHERE id=? AND state='sending'"
    : action === "resume" ? "UPDATE broadcast_campaigns SET state='sending',errors=0,last_error=NULL,next_send_at=?,updated_at=? WHERE id=? AND state='paused'"
    : "UPDATE broadcast_campaigns SET state='cancelled',updated_at=? WHERE id=? AND state IN ('sending','paused')";
  const result = await (action === "resume" ? db().prepare(query).bind(now, now, id) : db().prepare(query).bind(now, id)).run();
  return result.meta.changes > 0;
}

/** Muda início, horário, teto diário e ritmo de um envio que ainda não terminou. */
export async function setCampaignSettings(id: string, settings: CampaignSettings) {
  await ensureBroadcastSchema();
  const now = new Date().toISOString();
  const result = await db().prepare(`UPDATE broadcast_campaigns SET starts_at=?,hour_from=?,hour_to=?,daily_max=?,slow=?,next_send_at=?,updated_at=?
    WHERE id=? AND state IN ('sending','paused')`).bind(settings.startsAt, settings.hourFrom, settings.hourTo, settings.dailyMax, settings.slow ? 1 : 0, settings.startsAt ?? now, now, id).run();
  return result.meta.changes > 0;
}

export async function setOptouts(phones: string[], remove = false) {
  await ensureBroadcastSchema();
  const now = new Date().toISOString();
  const valid = phones.map(normalizePhone).filter((p): p is string => Boolean(p));
  if (!valid.length) return 0;
  await db().batch(valid.map(phone => remove ? db().prepare("DELETE FROM broadcast_optouts WHERE phone=?").bind(phone)
    : db().prepare("INSERT OR IGNORE INTO broadcast_optouts (phone,created_at) VALUES (?,?)").bind(phone, now)));
  if (!remove) await db().batch(valid.map(phone => db().prepare("UPDATE broadcast_recipients SET state='skipped',last_error='Pediu para não receber' WHERE phone=? AND state='pending'").bind(phone)));
  return valid.length;
}

/** Uma rodada do cron: cada número com envio em andamento manda até 2 convites, ao mesmo tempo que os outros números. */
export async function processBroadcasts() {
  if (!broadcastsEnabled()) return;
  await ensureBroadcastSchema();
  const { hour } = localNow();
  if (hour < scheduleLimits.earliestHour || hour >= scheduleLimits.latestHour) return;
  const store = await storeInstance();
  await db().prepare(`UPDATE broadcast_campaigns SET state='paused',last_error=?,updated_at=? WHERE state='sending' AND ${instanceOf.replace("c.", "")}=?`)
    .bind(`Pausado: "${store}" é o número dos avisos de pedido e não manda convites.`, new Date().toISOString(), store, store).run();
  const instances = (await db().prepare(`SELECT DISTINCT ${instanceOf} AS instance FROM broadcast_campaigns c WHERE c.state='sending' AND (c.starts_at IS NULL OR c.starts_at<=?)`)
    .bind(store, new Date().toISOString()).all<{ instance: string }>()).results.map(row => row.instance).filter(instance => instance !== store);
  await Promise.all(instances.map(instance => processInstance(instance, store).catch(error => console.error(`Falha nos convites de ${instance}`, error))));
}

async function processInstance(instance: string, store: string) {
  let waited = false;
  for (let round = 0; round < broadcastPace.perRun; round++) {
    // O primeiro envio deste número que já começou, está no horário dele e ainda não bateu o teto do dia.
    const { hour, dayStart } = localNow();
    const campaign = await db().prepare(`SELECT c.* FROM broadcast_campaigns c WHERE c.state='sending' AND ${instanceOf}=?
        AND (c.starts_at IS NULL OR c.starts_at<=?) AND ? >= COALESCE(c.hour_from, ?) AND ? < COALESCE(c.hour_to, ?)
        AND (SELECT COUNT(*) FROM broadcast_recipients r WHERE r.campaign_id=c.id AND r.state IN ('sent','uncertain') AND r.sent_at>=?) < COALESCE(c.daily_max, ?)
      ORDER BY c.created_at LIMIT 1`)
      .bind(store, instance, new Date().toISOString(), hour, defaultSettings.hourFrom, hour, defaultSettings.hourTo, dayStart, defaultSettings.dailyMax).first<Campaign>();
    if (!campaign) return;
    if (await sentTodayBy(instance) >= await numberLimit(instance)) return;

    const due = campaign.next_send_at ? Date.parse(campaign.next_send_at) - Date.now() : 0;
    if (due > 0) {
      if (waited || due > broadcastPace.maxWaitInRunSeconds * 1000) return;
      waited = true; await pause(due);
    }
    if (await whatsappState(instance) !== "open") {
      // Número caiu (pode ser restrição do WhatsApp): pausa tudo dele. Só volta quando você retomar, depois de conferir o celular.
      const when = new Intl.DateTimeFormat("pt-BR", { timeZone: "America/Fortaleza", day: "2-digit", month: "2-digit", hour: "2-digit", minute: "2-digit" }).format(new Date());
      await db().prepare(`UPDATE broadcast_campaigns SET state='paused',last_error=?,updated_at=? WHERE state='sending' AND ${instanceOf.replace("c.", "")}=?`)
        .bind(`Pausado sozinho: o número "${instance}" desconectou (${when}). Abra o WhatsApp no celular e veja se há restrição antes de retomar.`, new Date().toISOString(), store, instance).run();
      return;
    }

    // Reserva a vez desta campanha antes de enviar, para duas rodadas do cron não mandarem juntas.
    const now = new Date().toISOString();
    const nextStreak = campaign.streak + 1;
    const gap = (nextStreak % broadcastPace.burst === 0 ? rand(broadcastPace.longPauseSeconds) : rand(broadcastPace.gapSeconds)) * (campaign.slow ? 2 : 1);
    const slot = await db().prepare("UPDATE broadcast_campaigns SET next_send_at=?,updated_at=? WHERE id=? AND state='sending' AND (next_send_at IS NULL OR next_send_at<=?)")
      .bind(later(gap), now, campaign.id, now).run();
    if (!slot.meta.changes) return;

    const recipient = await db().prepare("SELECT * FROM broadcast_recipients WHERE campaign_id=? AND state='pending' ORDER BY position LIMIT 1").bind(campaign.id).first<Recipient>();
    if (!recipient) {
      await db().prepare("UPDATE broadcast_campaigns SET state='done',updated_at=? WHERE id=?").bind(now, campaign.id).run();
      continue;
    }
    const claim = await db().prepare("UPDATE broadcast_recipients SET state='sending' WHERE id=? AND state='pending'").bind(recipient.id).run();
    if (!claim.meta.changes) continue;
    const mark = (state: string, error: string | null) => db().prepare("UPDATE broadcast_recipients SET state=?,last_error=?,sent_at=? WHERE id=?")
      .bind(state, error, state === "sent" || state === "uncertain" ? new Date().toISOString() : null, recipient.id).run();

    const optedOut = await db().prepare("SELECT 1 FROM broadcast_optouts WHERE phone=?").bind(recipient.phone).first();
    if (optedOut) { await mark("skipped", "Pediu para não receber"); await releaseSlot(campaign.id); continue; }

    let submitted = false;
    try {
      if (!await hasWhatsapp(instance, recipient.phone)) { await mark("skipped", "Número sem WhatsApp"); await releaseSlot(campaign.id); continue; }
      const versions = JSON.parse(campaign.versions_json) as string[];
      submitted = true;
      await sendText(instance, recipient.phone, messageFor(versions, recipient.position, recipient.name, campaign.footer === 1));
      await mark("sent", null);
      await db().prepare("UPDATE broadcast_campaigns SET streak=?,errors=0,last_error=NULL WHERE id=?").bind(nextStreak, campaign.id).run();
    } catch (error) {
      const status = (error as { status?: number }).status;
      const detail = error instanceof Error ? error.message : "Falha no envio";
      // Se a mensagem pode ter saído, não reenviamos para não mandar duas vezes para a mesma pessoa.
      const uncertain = submitted && !(status && status >= 400 && status < 500);
      await mark(uncertain ? "uncertain" : "pending", (uncertain ? "Confira no WhatsApp se chegou. " : "") + detail.slice(0, 200));
      const errors = campaign.errors + 1;
      const stop = errors >= broadcastPace.errorsToPause;
      await db().prepare(`UPDATE broadcast_campaigns SET errors=?,last_error=?,updated_at=?${stop ? ",state='paused'" : ""} WHERE id=?`)
        .bind(errors, stop ? `Pausado depois de ${errors} erros seguidos: ${detail}`.slice(0, 300) : detail.slice(0, 300), new Date().toISOString(), campaign.id).run();
      return;
    }
    const left = await db().prepare("SELECT COUNT(*) AS n FROM broadcast_recipients WHERE campaign_id=? AND state='pending'").bind(campaign.id).first<{ n: number }>();
    if (!left?.n) await db().prepare("UPDATE broadcast_campaigns SET state='done',updated_at=? WHERE id=?").bind(new Date().toISOString(), campaign.id).run();
  }
}

// Quem foi pulado não recebeu nada: a vez volta a ficar livre para o próximo.
function releaseSlot(id: string) {
  return db().prepare("UPDATE broadcast_campaigns SET next_send_at=? WHERE id=?").bind(new Date().toISOString(), id).run();
}
