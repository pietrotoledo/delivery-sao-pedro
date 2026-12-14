import { hamburgerIngredients, includesBurger } from "./menu-options";

// Modo demonstração: as telas da loja, do checkout e do painel funcionam com dados de exemplo,
// sem consultar o banco, sem criar pedidos e sem cobrar nada. Os valores ficam escondidos.

export const hiddenPrice = "R$ ••,••";

export const formatMoney = (cents: number) => (cents / 100).toLocaleString("pt-BR", { style: "currency", currency: "BRL" });

/** Mostra o preço de verdade na loja real e esconde na demonstração. */
export const priceLabel = (cents: number, hide = false) => hide ? hiddenPrice : formatMoney(cents);

// Mesmo cardápio da noite (lib/store.ts), copiado aqui para a demonstração não depender do banco.
const baseMenu = [
  { id: "classic", name: "Blueck Burguer", price: 2500, category: "burger", description: "Carne de 140 g, queijo, cebola caramelizada e maionese artesanal.", imageUrl: "/products/hamburguer-solo-azul.webp" },
  { id: "combo", name: "Blueck Combo", price: 3500, category: "combo", description: "Hambúrguer artesanal + batata frita + bebida à escolha: Coca-Cola normal, Coca-Cola Zero, Guaraná ou água com gás.", imageUrl: "/products/combo-azul-v2.webp" },
  { id: "fries-small", name: "Batata frita individual", price: 800, category: "side", description: "Porção individual de batata frita.", imageUrl: "/products/batata-azul.webp" },
  { id: "coke", name: "Coca-Cola normal", price: 600, category: "drink", description: "Coca-Cola original.", imageUrl: "/products/coca-original-azul.webp" },
  { id: "coke-zero", name: "Coca-Cola Zero", price: 600, category: "drink", description: "Coca-Cola sem açúcar.", imageUrl: "/products/coca-zero-azul.webp" },
  { id: "guarana", name: "Guaraná", price: 600, category: "drink", description: "Refrigerante de guaraná.", imageUrl: "/products/guarana-azul.webp" },
  { id: "guarana-zero", name: "Guaraná Zero", price: 500, category: "drink", description: "Guaraná Antarctica Zero açúcar, lata de 350 ml.", imageUrl: "/products/guarana-zero-azul.webp" },
  { id: "water", name: "Água mineral", price: 300, category: "drink", description: "Água mineral.", imageUrl: "/products/water.webp" },
  { id: "sparkling-water", name: "Água com gás", price: 400, category: "drink", description: "Água mineral com gás.", imageUrl: "/products/sparkling-water.png" },
  { id: "sweets-kit", name: "Kit com 4 docinhos", price: 700, category: "side", description: "Quatro docinhos por kit.", imageUrl: "/products/docinhos-nuvens.webp" },
];

export const demoMenu = baseMenu.map(product => ({ ...product, stock: null, ingredients: includesBurger(product) ? [...hamburgerIngredients] : [] }));

export const demoPublicData = { menu: demoMenu, capacity: 300, paid: 0, paused: false, demo: true, whatsappNotifications: false, emailNotifications: false };

/** Número de pedido só para a demonstração; nunca coincide com o formato dos pedidos reais. */
export const demoOrderCode = () => `DEMO-${Math.floor(100 + Math.random() * 900)}`;
