"use client";
import { useState } from "react";
import Image from "next/image";
import { ArrowUpRight, ChefHat, ClipboardList, EyeOff, LayoutDashboard, ShoppingBag, Truck, Users } from "lucide-react";
import BrandAvatar from "@/components/brand-avatar";
import DemoBanner from "@/components/demo-banner";
import AdminKanban, { type KanbanOrder } from "@/components/admin-kanban";
import { hiddenPrice } from "@/lib/demo-mode";

// Pedidos inventados para a demonstração. Nenhum nome, telefone ou valor é de cliente real.
const people = ["Ana Exemplo", "Bruno Teste", "Carla Demo", "Davi Fictício", "Elisa Modelo", "Fábio Amostra", "Gabi Protótipo", "Hugo Simulado", "Iara Ensaio", "João Rascunho", "Lara Piloto", "Mateus Teste"];
const plan: { status: string; paid: boolean; method: "pickup" | "delivery"; neighborhood: string | null; items: { id: string; name: string; quantity: number; unitDrinks?: string[] }[] }[] = [
  { status: "awaiting_payment", paid: false, method: "delivery", neighborhood: "Manaíra", items: [{ id: "combo", name: "Blueck Combo", quantity: 2, unitDrinks: ["Coca-Cola normal", "Guaraná"] }] },
  { status: "awaiting_payment", paid: false, method: "pickup", neighborhood: null, items: [{ id: "classic", name: "Blueck Burguer", quantity: 1 }] },
  { status: "paid", paid: true, method: "delivery", neighborhood: "Tambaú", items: [{ id: "combo", name: "Blueck Combo", quantity: 1, unitDrinks: ["Coca-Cola Zero"] }, { id: "sweets-kit", name: "Kit com 4 docinhos", quantity: 1 }] },
  { status: "paid", paid: true, method: "pickup", neighborhood: null, items: [{ id: "classic", name: "Blueck Burguer", quantity: 3 }, { id: "fries-small", name: "Batata frita individual", quantity: 2 }] },
  { status: "paid", paid: true, method: "delivery", neighborhood: "Bessa", items: [{ id: "combo", name: "Blueck Combo", quantity: 4, unitDrinks: ["Guaraná", "Guaraná", "Coca-Cola normal", "Água com gás"] }] },
  { status: "preparing", paid: true, method: "delivery", neighborhood: "Cabo Branco", items: [{ id: "classic", name: "Blueck Burguer", quantity: 2 }, { id: "coke", name: "Coca-Cola normal", quantity: 2 }] },
  { status: "preparing", paid: true, method: "pickup", neighborhood: null, items: [{ id: "combo", name: "Blueck Combo", quantity: 1, unitDrinks: ["Guaraná Zero"] }] },
  { status: "ready", paid: true, method: "pickup", neighborhood: null, items: [{ id: "classic", name: "Blueck Burguer", quantity: 1 }, { id: "water", name: "Água mineral", quantity: 1 }] },
  { status: "out_for_delivery", paid: true, method: "delivery", neighborhood: "Aeroclube", items: [{ id: "combo", name: "Blueck Combo", quantity: 2, unitDrinks: ["Coca-Cola normal", "Coca-Cola normal"] }] },
  { status: "out_for_delivery", paid: true, method: "delivery", neighborhood: "Jardim Oceania", items: [{ id: "classic", name: "Blueck Burguer", quantity: 2 }] },
  { status: "completed", paid: true, method: "pickup", neighborhood: null, items: [{ id: "combo", name: "Blueck Combo", quantity: 1, unitDrinks: ["Água com gás"] }] },
  { status: "completed", paid: true, method: "delivery", neighborhood: "Miramar", items: [{ id: "classic", name: "Blueck Burguer", quantity: 4 }, { id: "fries-small", name: "Batata frita individual", quantity: 2 }] },
];

function demoOrders(): KanbanOrder[] {
  const start = Date.parse("2026-12-03T21:30:00Z");
  return plan.map((order, index) => {
    const created = new Date(start + index * 7 * 60_000).toISOString();
    const burgers = order.items.reduce((sum, item) => sum + (item.id === "classic" || item.id === "combo" ? item.quantity : 0), 0);
    return {
      id: `demo-${index + 1}`, created_at: created, name: people[index], phone: "", method: order.method,
      neighborhood: order.neighborhood, items_json: JSON.stringify(order.items), burger_count: burgers,
      total: 0, status: order.status, paid_at: order.paid ? created : null,
    };
  });
}

const itemsText = (order: KanbanOrder) => (JSON.parse(order.items_json) as { name: string; quantity: number; unitDrinks?: string[] }[])
  .map(item => `${item.quantity}× ${item.name}${item.unitDrinks?.length ? ` (${item.unitDrinks.join(", ")})` : ""}`).join(" · ");

export default function DemoAdmin() {
  const [orders, setOrders] = useState(demoOrders);
  const paid = orders.filter(order => order.paid_at);
  const burgers = paid.reduce((sum, order) => sum + order.burger_count, 0);
  const stats = [
    { label: "Pedidos na noite real", value: "140", note: "em 2 dias de venda" },
    { label: "Hambúrgueres vendidos", value: "~300", note: "toda a renda virou alimento" },
    { label: "Arrecadado", value: hiddenPrice, note: "valor escondido na demonstração", hidden: true },
    { label: "Neste quadro de exemplo", value: `${paid.length} pagos`, note: `${burgers} hambúrgueres na fila` },
  ];

  return <div className="admin-shell demo-admin is-demo">
    <aside className="admin-side">
      <a className="brand" href="/demo"><BrandAvatar /><span>BLUECKYARDIGANS</span></a>
      <nav className="side-nav" aria-label="Painel de demonstração">
        <a className="active" href="/demo/admin" aria-current="page"><LayoutDashboard size={18} /> Pedidos</a>
        <span className="demo-side-disabled"><ShoppingBag size={18} /> Produtos</span>
        <span className="demo-side-disabled"><Users size={18} /> Contatos</span>
        <span className="demo-side-disabled"><Truck size={18} /> Entregas</span>
        <a href="/demo"><ArrowUpRight size={18} /> Ver loja</a>
      </nav>
      <p className="side-foot">Equipe · modo demonstração</p>
    </aside>
    <main className="admin-main">
      <DemoBanner page="painel" />
      <header className="admin-head">
        <div><p className="section-kicker">Painel da equipe</p><h1>Controle da noite</h1><p>É assim que a cozinha e os entregadores acompanhavam cada pedido. Os pedidos abaixo são inventados e os valores estão escondidos.</p></div>
        <Image className="admin-head-pablo" src="/pablo/pablo-correndo.webp" width={300} height={400} sizes="96px" alt="" priority />
      </header>
      <section className="demo-stats" aria-label="Resumo">
        {stats.map(stat => <div key={stat.label} className={`demo-stat${stat.hidden ? " is-hidden" : ""}`}><span>{stat.label}</span><strong>{stat.hidden && <EyeOff size={18} aria-hidden="true" />}{stat.value}</strong><small>{stat.note}</small></div>)}
      </section>
      <section className="demo-admin-tip"><ChefHat size={20} aria-hidden="true" /><p><strong>Pode mexer:</strong> arraste os cartões entre as etapas, como a equipe fazia na noite do evento. Nada é salvo e ninguém recebe mensagem.</p></section>
      <AdminKanban orders={orders} busyId={null} itemsLabel={itemsText} whatsappHref={() => null} hidePrices
        help="Arraste um cartão para a próxima etapa ou use as setas. Na demonstração, as mudanças ficam só na sua tela."
        onMove={(order, status) => setOrders(current => current.map(item => item.id === order.id ? { ...item, status } : item))} />
      <section className="demo-admin-more">
        <ClipboardList size={20} aria-hidden="true" />
        <p>Na versão real, o painel também tinha cadastro de produtos com estoque, relatório da noite, convites pelo WhatsApp, impressão de notas para a cozinha e rotas para os entregadores. Essas telas ficam fechadas porque usam dados de clientes.</p>
      </section>
    </main>
  </div>;
}
