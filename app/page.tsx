import { redirect } from "next/navigation";

// As vendas acabaram: a página inicial agora abre o modo demonstração.
// Para voltar a vender, troque por: return <Storefront />;
export default function Home() { redirect("/demo"); }
