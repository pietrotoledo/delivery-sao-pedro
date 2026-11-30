import { adminOnly, handoffToken, json, sameOrigin } from "@/lib/store";

// Links da equipe para o QR "Confirmar entrega" de cada nota. Quem escaneia ainda precisa dos 4 últimos dígitos do telefone do cliente.
export async function POST(request: Request) {
  if (!await adminOnly(request) || !sameOrigin(request)) return json({error: "Acesso restrito."}, 403);
  const body = await request.json().catch(() => ({})) as {ids?: unknown};
  const ids = Array.isArray(body.ids) ? [...new Set(body.ids.filter((id): id is string => typeof id === "string" && /^[\w-]{1,64}$/.test(id)))] : [];
  if (!ids.length || ids.length > 500) return json({error: "Escolha de 1 a 500 pedidos."}, 400);
  const origin = new URL(request.url).origin;
  const links: Record<string, string> = {};
  for (const id of ids) {
    const token = await handoffToken(id);
    if (!token) return json({error: "Acesso da equipe indisponível."}, 503);
    links[id] = `${origin}/equipe/pedido/${encodeURIComponent(id)}?token=${token}`;
  }
  return json({links});
}
