import { adminOnly, json, sameOrigin } from "@/lib/store";
import { recipientsOf, setCampaignState } from "@/lib/broadcasts";

export async function GET(request: Request, context: { params: Promise<{ id: string }> }) {
  if (!await adminOnly(request)) return json({ error: "Acesso restrito." }, 403);
  return json({ recipients: await recipientsOf((await context.params).id) });
}

export async function PATCH(request: Request, context: { params: Promise<{ id: string }> }) {
  if (!await adminOnly(request) || !sameOrigin(request)) return json({ error: "Acesso restrito." }, 403);
  const action = (await request.json().catch(() => null) as { action?: string } | null)?.action;
  if (action !== "pause" && action !== "resume" && action !== "cancel") return json({ error: "Ação inválida." }, 400);
  return await setCampaignState((await context.params).id, action) ? json({ ok: true }) : json({ error: "Esse envio não pode mudar para esse estado." }, 409);
}
