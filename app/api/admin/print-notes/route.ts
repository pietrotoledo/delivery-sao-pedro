import { adminOnly, db, ensureSchema, json, sameOrigin } from "@/lib/store";

// Marca as notas como impressas antes de abrir a impressão, para outra pessoa da equipe ver o aviso.
export async function POST(request: Request) {
  if (!await adminOnly(request) || !sameOrigin(request)) return json({error: "Acesso restrito."}, 403);
  const body = await request.json().catch(() => ({})) as {ids?: unknown};
  const ids = Array.isArray(body.ids) ? [...new Set(body.ids.filter((id): id is string => typeof id === "string" && /^[\w-]{1,64}$/.test(id)))] : [];
  if (!ids.length || ids.length > 500) return json({error: "Escolha de 1 a 500 pedidos para imprimir."}, 400);
  await ensureSchema();
  const now = new Date().toISOString();
  const update = db().prepare("UPDATE orders SET printed_at = ?, print_count = print_count + 1 WHERE id = ?");
  await db().batch(ids.map(id => update.bind(now, id)));
  return json({ok: true, printedAt: now});
}
