import { adminOnly, json, sameOrigin } from "@/lib/store";
import { normalizePhone } from "@/lib/broadcast-text";
import { broadcastPace, broadcastsEnabled, connectWhatsappNumber, createWhatsappNumber, listWhatsappNumbers, numberLimits, removeWhatsappNumber, setNumberLimit, setNoticeNumber, validInstanceName, whatsappState } from "@/lib/broadcasts";

// Números da Evolution que podem mandar convites: listar, conectar um novo pelo QR, ver se conectou e remover.
export async function GET(request: Request) {
  if (!await adminOnly(request)) return json({ error: "Acesso restrito." }, 403);
  if (!broadcastsEnabled()) return json({ enabled: false, numbers: [] });
  try {
    const [numbers, limits] = await Promise.all([listWhatsappNumbers(), numberLimits()]);
    return json({ enabled: true, numbers: numbers.map(number => ({ ...number, dailyMax: limits[number.name] ?? broadcastPace.dailyMax })), recommended: broadcastPace.dailyMax, hardMax: broadcastPace.dailyHardMax });
  }
  catch (error) { return json({ enabled: true, numbers: [], error: error instanceof Error ? error.message : "Não foi possível falar com a Evolution." }); }
}

export async function POST(request: Request) {
  if (!await adminOnly(request) || !sameOrigin(request)) return json({ error: "Acesso restrito." }, 403);
  const body = await request.json().catch(() => null) as { action?: unknown; name?: unknown; phone?: unknown; dailyMax?: unknown } | null;
  const name = typeof body?.name === "string" ? body.name.trim().toLowerCase() : "";
  if (!validInstanceName(name)) return json({ error: "Use um nome curto, só com letras, números e hífen. Ex.: ejc-maria." }, 400);
  const typedPhone = typeof body?.phone === "string" ? body.phone.trim() : "";
  const phone = typedPhone ? normalizePhone(typedPhone) : null;
  if (typedPhone && !phone) return json({ error: "Telefone inválido para o código de pareamento." }, 400);
  try {
    if (body?.action === "create") return json(await createWhatsappNumber(name, phone));
    if (body?.action === "connect") return json(await connectWhatsappNumber(name, phone));
    if (body?.action === "state") return json({ state: await whatsappState(name) });
    if (body?.action === "remove") { await removeWhatsappNumber(name); return json({ ok: true }); }
    if (body?.action === "notices") { await setNoticeNumber(name); return json({ ok: true }); }
    if (body?.action === "limit") { await setNumberLimit(name, typeof body.dailyMax === "number" ? body.dailyMax : NaN); return json({ ok: true }); }
    return json({ error: "Ação inválida." }, 400);
  } catch (error) { return json({ error: error instanceof Error ? error.message : "A Evolution não respondeu." }, 502); }
}
