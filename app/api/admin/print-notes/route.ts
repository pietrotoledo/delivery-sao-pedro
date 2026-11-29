import { adminOnly, db, ensureSchema, json, sameOrigin } from "@/lib/store";

// Marca as notas como impressas antes de abrir a impressão, para outra pessoa da equipe ver o aviso.
async function readIds(request: Request) {
  const body = await request.json().catch(() => ({})) as {ids?: unknown};
  const ids = Array.isArray(body.ids) ? [...new Set(body.ids.filter((id): id is string => typeof id === "string" && /^[\w-]{1,64}$/.test(id)))] : [];
  return ids.length && ids.length <= 500 ? ids : null;
}

export async function POST(request: Request) {
  if (!await adminOnly(request) || !sameOrigin(request)) return json({error: "Acesso restrito."}, 403);
  const ids = await readIds(request);
  if (!ids) return json({error: "Escolha de 1 a 500 pedidos para imprimir."}, 400);
  await ensureSchema();
  const now = new Date().toISOString();
  const update = db().prepare("UPDATE orders SET printed_at = ?, print_count = print_count + 1 WHERE id = ?");
  await db().batch(ids.map(id => update.bind(now, id)));
  return json({ok: true, printedAt: now});
}

// Desfaz a última marcação (teste ou impressão que não saiu). Se a nota já tinha saído antes, volta a contar uma vez a menos.
export async function DELETE(request: Request) {
  if (!await adminOnly(request) || !sameOrigin(request)) return json({error: "Acesso restrito."}, 403);
  const ids = await readIds(request);
  if (!ids) return json({error: "Escolha de 1 a 500 pedidos."}, 400);
  await ensureSchema();
  const undo = db().prepare("UPDATE orders SET print_count = MAX(print_count - 1, 0), printed_at = CASE WHEN print_count <= 1 THEN NULL ELSE printed_at END WHERE id = ?");
  await db().batch(ids.map(id => undo.bind(id)));
  return json({ok: true});
}
