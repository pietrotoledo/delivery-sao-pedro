import { adminOnly, json, sameOrigin } from "@/lib/store";
import { parseContactList } from "@/lib/broadcast-text";
import { addToList, deleteList, listLimits, listMembersDetailed, removeFromList, renameList } from "@/lib/broadcasts";

type Context = { params: Promise<{ id: string }> };

export async function GET(request: Request, context: Context) {
  if (!await adminOnly(request)) return json({ error: "Acesso restrito." }, 403);
  return json({ members: await listMembersDetailed((await context.params).id) });
}

export async function PATCH(request: Request, context: Context) {
  if (!await adminOnly(request) || !sameOrigin(request)) return json({ error: "Acesso restrito." }, 403);
  const id = (await context.params).id;
  const body = await request.json().catch(() => null) as { action?: unknown; list?: unknown; phones?: unknown; name?: unknown } | null;
  try {
    if (body?.action === "add") {
      const { contacts } = parseContactList(typeof body.list === "string" ? body.list : "");
      if (!contacts.length) return json({ error: "Nenhum telefone válido para acrescentar." }, 400);
      return json({ added: await addToList(id, contacts) });
    }
    if (body?.action === "remove") {
      const phones = Array.isArray(body.phones) ? body.phones.filter((p): p is string => typeof p === "string").slice(0, 500) : [];
      return json({ removed: await removeFromList(id, phones) });
    }
    if (body?.action === "rename") {
      const name = typeof body.name === "string" ? body.name.trim().slice(0, listLimits.name) : "";
      if (!name) return json({ error: "Dê um nome para a lista." }, 400);
      return await renameList(id, name) ? json({ ok: true }) : json({ error: "Lista não encontrada." }, 404);
    }
    return json({ error: "Ação inválida." }, 400);
  } catch (error) { return json({ error: error instanceof Error ? error.message : "Não foi possível mudar a lista." }, 400); }
}

export async function DELETE(request: Request, context: Context) {
  if (!await adminOnly(request) || !sameOrigin(request)) return json({ error: "Acesso restrito." }, 403);
  return await deleteList((await context.params).id) ? json({ ok: true }) : json({ error: "Lista não encontrada." }, 404);
}
