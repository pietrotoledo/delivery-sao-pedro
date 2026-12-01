import { adminOnly, json, sameOrigin } from "@/lib/store";
import { readSettings, recipientsOf, setCampaignSettings, setCampaignState } from "@/lib/broadcasts";

export async function GET(request: Request, context: { params: Promise<{ id: string }> }) {
  if (!await adminOnly(request)) return json({ error: "Acesso restrito." }, 403);
  return json({ recipients: await recipientsOf((await context.params).id) });
}

export async function PATCH(request: Request, context: { params: Promise<{ id: string }> }) {
  if (!await adminOnly(request) || !sameOrigin(request)) return json({ error: "Acesso restrito." }, 403);
  const body = await request.json().catch(() => null) as { action?: string; settings?: unknown } | null;
  const action = body?.action;
  if (action === "settings") {
    const settings = readSettings(body?.settings);
    if (typeof settings === "string") return json({ error: settings }, 400);
    return await setCampaignSettings((await context.params).id, settings) ? json({ ok: true }) : json({ error: "Esse envio já terminou." }, 409);
  }
  if (action !== "pause" && action !== "resume" && action !== "cancel") return json({ error: "Ação inválida." }, 400);
  try {
    return await setCampaignState((await context.params).id, action) ? json({ ok: true }) : json({ error: "Esse envio não pode mudar para esse estado." }, 409);
  } catch (error) { return json({ error: error instanceof Error ? error.message : "Não foi possível mudar o envio." }, 400); }
}
