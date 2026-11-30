import { adminOnly, json, sameOrigin } from "@/lib/store";
import { setOptouts } from "@/lib/broadcasts";

// Lista de quem pediu para não receber convites: esses números são pulados em qualquer envio.
export async function POST(request: Request) {
  if (!await adminOnly(request) || !sameOrigin(request)) return json({ error: "Acesso restrito." }, 403);
  const body = await request.json().catch(() => null) as { phones?: unknown; remove?: unknown } | null;
  const phones = typeof body?.phones === "string" ? body.phones.split(/[\n,;]+/) : [];
  const count = await setOptouts(phones.slice(0, 500), body?.remove === true);
  return count ? json({ count }) : json({ error: "Nenhum telefone válido." }, 400);
}
