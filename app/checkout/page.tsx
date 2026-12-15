import { redirect } from "next/navigation";

// As vendas acabaram: links antigos do checkout abrem o checkout de demonstração, que não cobra nada.
// Para voltar a vender, restaure a versão anterior deste arquivo (git log app/checkout/page.tsx).
export default async function CheckoutPage({ searchParams }: { searchParams: Promise<{ items?: string }> }) {
  const { items = "" } = await searchParams;
  redirect(items ? `/demo/checkout?items=${encodeURIComponent(items)}` : "/demo");
}
