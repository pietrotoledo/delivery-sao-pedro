import { adminOnly, json, sameOrigin } from "@/lib/store";
import { broadcastLimits, parseContactList } from "@/lib/broadcast-text";
import { contactsFrom, createCampaign, listCampaigns, listWhatsappNumbers, readSettings, validInstanceName } from "@/lib/broadcasts";

export async function GET(request: Request) {
  if (!await adminOnly(request)) return json({ error: "Acesso restrito." }, 403);
  return json(await listCampaigns());
}

export async function POST(request: Request) {
  if (!await adminOnly(request) || !sameOrigin(request)) return json({ error: "Acesso restrito." }, 403);
  const body = await request.json().catch(() => null) as { name?: unknown; list?: unknown; listIds?: unknown; versions?: unknown; footer?: unknown; instance?: unknown; skipContacted?: unknown; settings?: unknown; limit?: unknown } | null;
  const name = typeof body?.name === "string" ? body.name.trim().slice(0, 80) : "";
  const versions = Array.isArray(body?.versions) ? body.versions.filter((v): v is string => typeof v === "string" && v.trim().length > 0).map(v => v.trim()) : [];
  const listIds = Array.isArray(body?.listIds) ? [...new Set(body.listIds.filter((id): id is string => typeof id === "string" && id.length <= 64))].slice(0, 20) : [];
  const instance = body?.instance;
  if (!name) return json({ error: "Dê um nome para o envio." }, 400);
  if (!validInstanceName(instance)) return json({ error: "Escolha por qual número o envio vai sair." }, 400);
  if (!versions.length || versions.length > broadcastLimits.versions) return json({ error: "Escreva de 1 a 3 versões da mensagem." }, 400);
  const settings = readSettings(body?.settings);
  if (typeof settings === "string") return json({ error: settings }, 400);
  const limit = typeof body?.limit === "number" && Number.isInteger(body.limit) && body.limit > 0 ? body.limit : undefined;
  if (versions.some(v => v.length > broadcastLimits.messageLength)) return json({ error: `Cada mensagem pode ter até ${broadcastLimits.messageLength} caracteres.` }, 400);
  try {
    const numbers = await listWhatsappNumbers();
    if (!numbers.some(number => number.name === instance)) return json({ error: "Esse número não existe mais na Evolution. Atualize a tela." }, 400);
    const contacts = await contactsFrom(listIds, parseContactList(typeof body?.list === "string" ? body.list : "").contacts);
    if (!contacts.length) return json({ error: "Escolha uma lista ou cole pelo menos um telefone válido." }, 400);
    if (Math.min(contacts.length, limit ?? Infinity) > broadcastLimits.contacts) return json({ error: `Envie no máximo ${broadcastLimits.contacts} contatos por vez. Escolha uma quantidade menor.` }, 400);
    return json(await createCampaign(name, versions, body?.footer !== false, contacts, instance, body?.skipContacted === true, settings, limit));
  } catch (error) { return json({ error: error instanceof Error ? error.message : "Não foi possível criar o envio." }, 400); }
}
