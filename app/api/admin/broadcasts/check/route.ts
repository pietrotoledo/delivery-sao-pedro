import { adminOnly, json, sameOrigin } from "@/lib/store";
import { normalizePhone, parseContactList } from "@/lib/broadcast-text";
import { checkPhones, contactsFrom, listLimits } from "@/lib/broadcasts";

// Antes de salvar uma lista ou começar um envio: quais números já estão nesta lista, em outras listas,
// já receberam convite, estão na fila de outro envio ou pediram para não receber.
export async function POST(request: Request) {
  if (!await adminOnly(request) || !sameOrigin(request)) return json({ error: "Acesso restrito." }, 403);
  const body = await request.json().catch(() => null) as { phones?: unknown; listId?: unknown; listIds?: unknown; list?: unknown } | null;
  const phones = Array.isArray(body?.phones) ? body.phones.slice(0, listLimits.members * 2).map(p => typeof p === "string" ? normalizePhone(p) : null).filter((p): p is string => Boolean(p)) : [];
  const listIds = Array.isArray(body?.listIds) ? body.listIds.filter((id): id is string => typeof id === "string" && id.length <= 64).slice(0, 20) : [];
  const pasted = parseContactList(typeof body?.list === "string" ? body.list : "").contacts;
  const all = listIds.length || pasted.length ? [...new Set([...phones, ...(await contactsFrom(listIds, pasted)).map(c => c.phone)])] : [...new Set(phones)];
  const listId = typeof body?.listId === "string" ? body.listId : undefined;
  return json({ total: all.length, ...await checkPhones(all, listId) });
}
