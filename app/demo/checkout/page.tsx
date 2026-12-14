import type { Metadata } from "next";
import Checkout from "@/components/checkout";

export const metadata: Metadata = { title: "Checkout de demonstração | Delivery São Pedro" };

export default async function DemoCheckoutPage({ searchParams }: { searchParams: Promise<{ items?: string }> }) {
  const { items = "" } = await searchParams;
  return <Checkout initialItems={items} demo />;
}
