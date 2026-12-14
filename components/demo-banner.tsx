import Image from "next/image";
import { Sparkles } from "lucide-react";

type DemoPage = "loja" | "checkout" | "painel";

const tape = "MODO DEMONSTRAÇÃO ✦ NADA É COBRADO ✦ NENHUM PEDIDO CHEGA À COZINHA ✦ VALORES ESCONDIDOS ✦ ";

/** Aviso fixo das telas de demonstração: a faixa de "obra" e o recado do Pablo. */
export default function DemoBanner({ page }: { page: DemoPage }) {
  const links: { id: DemoPage; href: string; label: string }[] = [
    { id: "loja", href: "/demo", label: "Loja" },
    { id: "checkout", href: "/demo/checkout?items=combo:1", label: "Checkout" },
    { id: "painel", href: "/demo/admin", label: "Painel da equipe" },
  ];
  return <aside className="demo-banner" aria-label="Aviso: site em modo demonstração">
    <div className="demo-tape" aria-hidden="true"><div className="demo-tape-track"><span>{tape.repeat(3)}</span><span>{tape.repeat(3)}</span></div></div>
    <div className="demo-card">
      <Image className="demo-pablo" src="/pablo/pablo-acenando.webp" width={300} height={400} sizes="96px" alt="" />
      <div className="demo-copy">
        <p className="demo-kicker"><Sparkles size={16} aria-hidden="true" /> A chapa já esfriou</p>
        <h2>A Noite do Hambúrguer já aconteceu.</h2>
        <p>Foram <strong>140 pedidos</strong> e <strong>quase 300 hambúrgueres</strong>, e o dinheiro arrecadado virou alimento para instituições carentes. O site não está mais vendendo: agora ele está em <strong>modo demonstração</strong>. Pode clicar à vontade, montar um pedido e chegar até o Pix. Nada é cobrado, nenhum pedido chega à cozinha e os valores ficam escondidos.</p>
        <nav className="demo-links" aria-label="Telas da demonstração">
          {links.map(link => <a key={link.id} href={link.href} className={link.id === page ? "active" : ""} aria-current={link.id === page ? "page" : undefined}>{link.label}</a>)}
        </nav>
      </div>
    </div>
  </aside>;
}
