"use client";
import Image from "next/image";
import { ArrowRight, Check, ChefHat, PartyPopper, RotateCcw, Truck } from "lucide-react";
import QrCode from "@/components/qr-code";
import { hiddenPrice } from "@/lib/demo-mode";

export type DemoOrder = { code: string; name: string; method: "pickup" | "delivery"; lines: { name: string; quantity: number }[] };

/** Tela final da demonstração: o Pix aparece, mas o QR code não cobra nada. */
export default function DemoReceipt({ order, onRestart }: { order: DemoOrder; onRestart: () => void }) {
  const firstName = order.name.split(" ")[0] || "você";
  const steps = [
    { icon: Check, title: "Pedido criado", text: "Na versão real, o pedido entra no banco e o estoque é reservado." },
    { icon: ChefHat, title: "Pago e na chapa", text: "A InfinitePay avisa o pagamento e o pedido aparece no painel da equipe." },
    { icon: order.method === "delivery" ? Truck : PartyPopper, title: order.method === "delivery" ? "Saiu para entrega" : "Pronto para retirada", text: "O cliente recebe cada etapa pelo WhatsApp." },
  ];
  return <section className="demo-receipt" aria-labelledby="demo-receipt-title">
    <div className="demo-receipt-head">
      <Image src="/pablo/pablo-comemorando.webp" width={300} height={400} sizes="110px" alt="" />
      <div>
        <p className="section-kicker">Pedido {order.code}</p>
        <h1 id="demo-receipt-title">Prontinho, {firstName}! Agora seria a hora do Pix.</h1>
        <p>Este é o mesmo caminho que os compradores fizeram na noite do evento. Como o site está em modo demonstração, o QR code abaixo não leva a nenhuma cobrança.</p>
      </div>
    </div>
    <div className="demo-receipt-grid">
      <div className="demo-pix">
        <div className="demo-pix-code"><QrCode value="MODO DEMONSTRACAO - DELIVERY SAO PEDRO - NENHUMA COBRANCA" label="QR code de demonstração, sem cobrança" /><span className="demo-pix-stamp">Demonstração</span></div>
        <p><strong>Total:</strong> {hiddenPrice}</p>
        <small>Valor escondido de propósito. Nenhum dinheiro é cobrado.</small>
      </div>
      <div className="demo-receipt-summary">
        <h2>Resumo</h2>
        <ul>{order.lines.map(line => <li key={line.name}><b>{line.quantity}×</b> {line.name}</li>)}</ul>
        <p>{order.method === "delivery" ? "Entrega no endereço informado." : "Retirada no local do evento."}</p>
        <ol className="demo-steps">{steps.map(step => <li key={step.title}><step.icon size={18} aria-hidden="true" /><span><strong>{step.title}</strong>{step.text}</span></li>)}</ol>
      </div>
    </div>
    <div className="demo-receipt-actions">
      <a className="button button-yellow" href="/demo/admin">Ver como a equipe recebe o pedido <ArrowRight size={18} aria-hidden="true" /></a>
      <button type="button" className="demo-restart" onClick={onRestart}><RotateCcw size={16} aria-hidden="true" /> Voltar ao checkout</button>
    </div>
  </section>;
}
