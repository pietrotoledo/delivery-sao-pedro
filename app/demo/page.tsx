import type { Metadata } from "next";
import Storefront from "@/components/storefront";

export const metadata: Metadata = { title: "Modo demonstração | Delivery São Pedro" };

export default function DemoHome() { return <Storefront demo />; }
