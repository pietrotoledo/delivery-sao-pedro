"use client";
import { useState } from "react";
import { Check, Copy, Heart, Share2 } from "lucide-react";
import WhatsAppIcon from "./whatsapp-icon";
import { eventDayText } from "@/lib/event-schedule";

// Depois do pagamento, o cliente indica a Noite do Hambúrguer para amigos pelo próprio WhatsApp.
// A mensagem sai do celular dele, então não pesa no número da loja.
export function recommendMessage(origin: string, eventDay?: string | null) {
  const { weekday, short } = eventDayText(eventDay);
  return [
    "Oi! Acabei de garantir meu hambúrguer na Noite do Hambúrguer do EJC da Igreja São Pedro Pescador 🍔",
    `É na ${weekday}, ${short}: entrega a partir das 19h ou retirada em Manaíra, das 18h às 22h.`,
    "Toda a renda vai para a compra de alimentos para instituições carentes.",
    `Peça o seu aqui: ${origin}`,
  ].join("\n\n");
}

export default function RecommendFriend({ eventDay }: { eventDay?: string | null }) {
  const [copied, setCopied] = useState(false);
  const origin = typeof window === "undefined" ? "" : window.location.origin;
  const message = recommendMessage(origin, eventDay);
  const canShare = typeof navigator !== "undefined" && typeof navigator.share === "function";

  async function copy() {
    try { await navigator.clipboard.writeText(message); setCopied(true); setTimeout(() => setCopied(false), 2500); }
    catch { /* Sem acesso à área de transferência: o botão do WhatsApp continua funcionando. */ }
  }

  async function share() {
    try { await navigator.share({ title: "Noite do Hambúrguer", text: message }); }
    catch { /* O cliente fechou o compartilhamento. */ }
  }

  return <section className="recommend-card" aria-labelledby="recommend-title">
    <p className="recommend-kicker"><Heart size={15} aria-hidden="true" /> Ajude a causa</p>
    <h3 id="recommend-title">Recomende para um amigo</h3>
    <p>Seu pedido já está garantido. Agora, cada amigo que pedir também vira comida para instituições carentes.</p>
    <ol className="recommend-steps">
      <li><b>1</b><span>Toque em <strong>Enviar pelo WhatsApp</strong>.</span></li>
      <li><b>2</b><span>Escolha um amigo, um grupo da família ou da igreja.</span></li>
      <li><b>3</b><span>A mensagem já vai pronta, com o link do site. É só enviar.</span></li>
    </ol>
    <details className="recommend-preview"><summary>Ver a mensagem que será enviada</summary><pre>{message}</pre></details>
    <div className="recommend-actions">
      <a className="button-whatsapp" href={`https://wa.me/?text=${encodeURIComponent(message)}`} target="_blank" rel="noopener noreferrer"><WhatsAppIcon /> Enviar pelo WhatsApp</a>
      {canShare
        ? <button type="button" className="recommend-secondary" onClick={share}><Share2 size={17} aria-hidden="true" /> Outros apps</button>
        : <button type="button" className="recommend-secondary" onClick={copy}>{copied ? <><Check size={17} aria-hidden="true" /> Mensagem copiada</> : <><Copy size={17} aria-hidden="true" /> Copiar mensagem</>}</button>}
    </div>
  </section>;
}
