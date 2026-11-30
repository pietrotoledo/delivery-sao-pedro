import { json, sameOrigin } from "@/lib/store";

// Apaga o acesso deste aparelho ao painel, para quem usa um computador ou celular compartilhado.
export async function POST(request: Request) {
  if (!sameOrigin(request)) return json({ error: "Origem inválida." }, 403);
  const secure = new URL(request.url).protocol === "https:" ? "; Secure" : "";
  return Response.json({ ok: true }, { headers: { "Set-Cookie": `blueck_admin=; HttpOnly${secure}; SameSite=Strict; Path=/; Max-Age=0`, "Cache-Control": "no-store" } });
}
