import { adminOnly, json, sameOrigin } from "@/lib/store";
import { broadcastLimits, fillMessage, normalizePhone } from "@/lib/broadcast-text";
import { sendBroadcastTest, validInstanceName } from "@/lib/broadcasts";

// Manda uma das versões, na hora, para um número da equipe conferir como chega, pelo número escolhido.
export async function POST(request: Request) {
  if (!await adminOnly(request) || !sameOrigin(request)) return json({ error: "Acesso restrito." }, 403);
  const body = await request.json().catch(() => null) as { phone?: unknown; message?: unknown; footer?: unknown; instance?: unknown } | null;
  const phone = typeof body?.phone === "string" ? normalizePhone(body.phone) : null;
  const message = typeof body?.message === "string" ? body.message.trim() : "";
  const instance = body?.instance;
  if (!phone) return json({ error: "Telefone de teste inválido." }, 400);
  if (!validInstanceName(instance)) return json({ error: "Escolha por qual número o teste vai sair." }, 400);
  if (!message || message.length > broadcastLimits.messageLength) return json({ error: "Mensagem vazia ou longa demais." }, 400);
  try { await sendBroadcastTest(instance, phone, `[TESTE]\n${fillMessage(message, "Pietro", body?.footer !== false)}`); return json({ ok: true }); }
  catch (error) { return json({ error: error instanceof Error ? error.message : "Não foi possível enviar o teste." }, 502); }
}
