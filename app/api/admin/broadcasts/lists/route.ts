import { adminOnly, json, sameOrigin } from "@/lib/store";
import { parseContactList } from "@/lib/broadcast-text";
import { createList, listLimits, listLists } from "@/lib/broadcasts";

// Listas de transmissão salvas: grupos de números que podem ser usados em vários envios.
export async function GET(request: Request) {
  if (!await adminOnly(request)) return json({ error: "Acesso restrito." }, 403);
  return json({ lists: await listLists(), limits: listLimits });
}

export async function POST(request: Request) {
  if (!await adminOnly(request) || !sameOrigin(request)) return json({ error: "Acesso restrito." }, 403);
  const body = await request.json().catch(() => null) as { name?: unknown; list?: unknown } | null;
  const name = typeof body?.name === "string" ? body.name.trim().slice(0, listLimits.name) : "";
  if (!name) return json({ error: "Dê um nome para a lista." }, 400);
  const { contacts } = parseContactList(typeof body?.list === "string" ? body.list : "");
  try { return json(await createList(name, contacts)); }
  catch (error) { return json({ error: error instanceof Error ? error.message : "Não foi possível criar a lista." }, 400); }
}
