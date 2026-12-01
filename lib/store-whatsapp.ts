import { env } from "cloudflare:workers";
import { db } from "./store";
import { defaultStoreWhatsapp } from "./store-contact";

// Qual número da Evolution manda os avisos de pedido. Escolhido no painel (aba Números) e guardado no banco;
// sem escolha, vale o EVOLUTION_INSTANCE da configuração. O número mostrado ao cliente acompanha a escolha.

type Saved = { instance: string; phone: string | null };
let ready: Promise<unknown> | undefined;

function ensure() {
  ready ??= db().prepare("CREATE TABLE IF NOT EXISTS store_whatsapp (id integer PRIMARY KEY NOT NULL, instance text NOT NULL, phone text, updated_at text NOT NULL)").run()
    .catch(error => { ready = undefined; throw error; });
  return ready;
}

async function saved(): Promise<Saved | null> {
  try {
    await ensure();
    return await db().prepare("SELECT instance, phone FROM store_whatsapp WHERE id=1").first<Saved>();
  } catch { return null; }
}

export const configuredStoreInstance = () => env.EVOLUTION_INSTANCE?.trim() || "";

/** Nome da instância da Evolution que manda os avisos de pedido. */
export async function noticeInstance() {
  return (await saved())?.instance || configuredStoreInstance();
}

/** WhatsApp da loja mostrado ao cliente (com 55 na frente). */
export async function storeWhatsappNumber(): Promise<string> {
  const chosen = (await saved())?.phone;
  if (chosen) return chosen;
  const configured = env.STORE_WHATSAPP?.replace(/\D/g, "");
  if (!configured) return defaultStoreWhatsapp;
  return configured.length <= 11 ? `55${configured}` : configured;
}

export async function saveNoticeInstance(instance: string, phone: string | null) {
  await ensure();
  await db().prepare("INSERT INTO store_whatsapp (id,instance,phone,updated_at) VALUES (1,?,?,?) ON CONFLICT(id) DO UPDATE SET instance=excluded.instance, phone=excluded.phone, updated_at=excluded.updated_at")
    .bind(instance, phone, new Date().toISOString()).run();
}
