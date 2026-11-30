"use client";
import { useParams } from "next/navigation";
import { useCallback, useEffect, useMemo, useState } from "react";
import { ArrowLeft, ArrowRight, CheckCircle2, Clock3, MessageCircle, RefreshCw } from "lucide-react";
import Link from "next/link";
import Image from "next/image";
import BrandAvatar from "@/components/brand-avatar";
import ErrorScreen from "@/components/error-screen";
import PaymentReceipt from "@/components/payment-receipt";
import RecommendFriend from "@/components/recommend-friend";
import WhatsAppIcon from "@/components/whatsapp-icon";
import { eventLocation, eventLocationMapUrl } from "@/lib/event-location";
import { addressWithNeighborhood } from "@/lib/delivery-links";
import { orderItemLabels } from "@/lib/order-item-labels";
import { eventDayText } from "@/lib/event-schedule";
import { requestJson, singleFlight } from "@/lib/client-request";
import { orderPollingFinished, startVisiblePolling } from "@/lib/visible-polling";
const money=(c:number)=>(c/100).toLocaleString("pt-BR",{style:"currency",currency:"BRL"});
type Order = {id:string;name:string;method:string;address:string|null;neighborhood:string|null;items:{id:string;quantity:number;name:string;price:number;removedIngredients?:string[];unitRemovals?:string[][];unitDrinks?:string[]}[];burgerCount:number;subtotal:number;deliveryFee:number|null;total:number|null;status:string;checkoutUrl:string|null;paidAt:string|null;eventDay?:string};
const names:Record<string,string>={classic:"Hambúrguer Clássico",bacon:"Hambúrguer Bacon","fries-small":"Batata frita pequena","fries-large":"Batata frita grande",water:"Água mineral",coke:"Coca-Cola 350 ml","coke-zero":"Coca-Cola Zero 350 ml"};
const phoneLabel=(n:string)=>{const d=n.replace(/^55/,"");return d.length===11?`(${d.slice(0,2)}) ${d.slice(2,7)}-${d.slice(7)}`:d.length===10?`(${d.slice(0,2)}) ${d.slice(2,6)}-${d.slice(6)}`:n;};
// Uma pose do Pablo para cada momento do pedido.
const pabloByStatus:Record<string,{src:string;width:number;height:number;say?:string}>={
  awaiting_quote:{src:"/pablo/pablo-esperando.webp",width:168,height:264,say:"Calculando a sua entrega..."},
  ready_for_payment:{src:"/pablo/pablo-esperando.webp",width:168,height:264,say:"Falta só o Pix!"},
  awaiting_payment:{src:"/pablo/pablo-esperando.webp",width:168,height:264,say:"Esperando o seu Pix..."},
  paid:{src:"/pablo/pablo-comemorando.webp",width:259,height:331,say:"Oba! Pagamento confirmado!"},
  preparing:{src:"/pablo/pablo-andando.webp",width:277,height:350,say:"Seu hambúrguer está na chapa."},
  ready:{src:"/pablo/pablo-acenando.webp",width:503,height:700,say:"Pode vir buscar!"},
  out_for_delivery:{src:"/pablo/pablo-correndo.webp",width:569,height:700,say:"Já saiu! Está indo até você."},
  completed:{src:"/pablo/pablo-dancando.webp",width:186,height:245,say:"Bom apetite!"},
};
const pabloDefault={src:"/pablo/pablo-em-pe.webp",width:169,height:252};

const labels:Record<string,string>={awaiting_quote:"Aguardando taxa de entrega",ready_for_payment:"Pronto para pagar",awaiting_payment:"Aguardando Pix",paid:"Pagamento confirmado",preparing:"Em preparo",ready:"Pronto para retirada",out_for_delivery:"Saiu para entrega",completed:"Pedido concluído",refunded:"Devolução registrada",expired:"Pedido expirado"};
export default function OrderPage() {
  const params=useParams();
  const id=String(params.id);
  const [order,setOrder]=useState<Order|null>(null);
  const [demo,setDemo]=useState(false);
  const [storeWhatsapp,setStoreWhatsapp]=useState<string|null>(null);
  const [busy,setBusy]=useState(false);
  const [copied,setCopied]=useState(false);
  const [error,setError]=useState("");
  const [missing,setMissing]=useState(false);
  const loadTask = useCallback(async () => {
    const { response, result } = await requestJson<{order?: Order; storeWhatsapp?: string | null; demo?: boolean}>(`/api/orders/${encodeURIComponent(id)}`, { cache: "no-store" });
    if (response.status === 404) { setMissing(true); return; }
    if (!response.ok || !result.order) throw new Error("Falha ao carregar o pedido");
    setMissing(false);
    setOrder(result.order);
    setStoreWhatsapp(result.storeWhatsapp ?? null);
    setDemo(Boolean(result.demo));
    setError("");
  }, [id]);
  const runLoad = useMemo(() => singleFlight(), []);
  const load = useCallback(() => runLoad(loadTask), [runLoad, loadTask]);
  const pollingFinished = orderPollingFinished(order?.status);
  useEffect(() => {
    if (pollingFinished || missing) return;
    return startVisiblePolling(() => load().catch(() => setError("Não foi possível carregar o pedido.")), 30000);
  }, [load, pollingFinished, missing]);
  useEffect(()=>{const query=new URLSearchParams(window.location.search);const transaction_nsu=query.get("transaction_nsu");const slug=query.get("slug");if(transaction_nsu&&slug){fetch(`/api/orders/${id}/verify`,{method:"POST",headers:{"Content-Type":"application/json"},body:JSON.stringify({transaction_nsu,slug})}).then(()=>load()).catch(()=>{});}},[id,load]);
  useEffect(()=>{
    if (!order || new URLSearchParams(window.location.search).get("abrir-pix") !== "1") return;
    const url = new URL(window.location.href);
    url.searchParams.delete("abrir-pix");
    window.history.replaceState(null,"",`${url.pathname}${url.search}${url.hash}`);
    if (!order.paidAt && order.checkoutUrl) window.location.assign(order.checkoutUrl);
  },[order]);
  async function pay(){setBusy(true);setError("");try{const r=await fetch(`/api/orders/${id}/checkout`,{method:"POST"});const result=await r.json() as {error?:string;demo?:boolean;url?:string};if(!r.ok)throw new Error(result.error);if(result.demo){setError("Este é um ambiente de demonstração. A equipe pode simular o pagamento no painel.");await load();}else if(result.url){window.location.href=result.url;}}catch(e){setError(e instanceof Error?e.message:"Não foi possível abrir o Pix.");}finally{setBusy(false)}}
  if(missing&&!order)return <ErrorScreen code="404" title="Pedido não encontrado" message="Não achamos um pedido com este link. Confira se o link está completo ou fale com a gente no WhatsApp informando seu nome." />;
  return <div className="order-page"><header className="topbar wrap"><Link className="brand" href="/"><BrandAvatar /><span>BLUECKYARDIGANS</span></Link><Link className="nav-cta" href="/">Ver cardápio</Link></header><main className="order-status-wrap"><Link className="backlink" href="/"><ArrowLeft size={16} style={{verticalAlign:"middle"}}/> Voltar ao início</Link><div className="status-header">{order&&(()=>{const pose=pabloByStatus[order.status]??pabloDefault;return <div className="status-pablo" key={order.status} aria-hidden="true">{"say" in pose&&pose.say&&<span className="status-pablo-say">{pose.say}</span>}<Image src={pose.src} width={pose.width} height={pose.height} sizes="130px" alt="" /></div>;})()}<p className="section-kicker">Acompanhe sua compra</p><h1>{order?labels[order.status]||"Seu pedido":"Carregando pedido..."}</h1><p>Guarde esta página para acompanhar as atualizações do pedido. Ela atualiza automaticamente.</p></div>
    {order&&<><div className="status-card order-details-card"><h2>Pedido #{order.id.slice(0,8).toUpperCase()}</h2><div className="order-id-tools"><span>ID: <code>{order.id}</code></span><button type="button" onClick={() => navigator.clipboard.writeText(`${window.location.origin}/pedido/${order.id}`).then(() => setCopied(true)).catch(() => setError("Não foi possível copiar o link."))}>{copied ? "Link copiado" : "Copiar link do pedido"}</button></div><div className="status-list"><div className="status-line"><span>Nome</span><strong>{order.name}</strong></div><div className="status-line"><span>Recebimento</span><strong>{order.method==="delivery"?"Entrega":"Retirada"}</strong></div><div className="status-line"><span>Data e horário</span><strong>{order.method==="delivery"?`${eventDayText(order.eventDay).numeric} · entregas a partir das 19h`:`${eventDayText(order.eventDay).numeric} · retirada das 18h às 22h`}</strong></div>{order.method==="delivery"&&<div className="status-line"><span>Endereço</span><strong>{addressWithNeighborhood(order.address, order.neighborhood)}</strong></div>}{order.method==="pickup"&&<div className="status-line"><span>Local de retirada</span><strong>{eventLocation.name}<br />{eventLocation.address}<br /><a className="pickup-map-link" href={eventLocationMapUrl} target="_blank" rel="noopener noreferrer">Ver localização no Google Maps</a></strong></div>}{order.items.flatMap(item => orderItemLabels({ ...item, name: item.name || names[item.id] || item.id })).map((label, index) => <div className="status-line" key={index}><span>{label}</span></div>)}<div className="status-line"><span>Produtos</span><strong>{money(order.subtotal)}</strong></div>{order.method==="delivery"&&<div className="status-line"><span>Taxa de entrega</span><strong>{order.deliveryFee===null?(order.total===null?"A definir":"A combinar no WhatsApp"):money(order.deliveryFee)}</strong></div>}<div className="status-line"><span>Total</span><strong>{order.total===null?"Após definir entrega":money(order.total)}</strong></div></div></div>
      <div className="status-card"><h2>Próximo passo</h2>{order.status==="awaiting_quote"?<div className="status-highlight"><Clock3 size={20} style={{verticalAlign:"middle"}}/> A equipe vai definir a taxa de entrega. Volte a esta página para ver o total antes de pagar.</div>:null}
      {(order.status==="ready_for_payment"||order.status==="awaiting_payment")&&<><div className="status-highlight">Revise o valor total. Seu pedido só será confirmado depois que o Pix for aprovado pela InfinitePay.</div><div className="status-actions">{order.checkoutUrl?<a className="button button-yellow" href={order.checkoutUrl}>Abrir Pix novamente <ArrowRight size={18}/></a>:<button className="button button-yellow" disabled={busy} onClick={pay}>{busy?"Preparando Pix...":"Pagar com Pix"} <ArrowRight size={18}/></button>}<button className="button button-outline" onClick={()=>load()}><RefreshCw size={17}/> Atualizar</button></div></>}
      {storeWhatsapp&&order.total!==null&&!order.paidAt&&["ready_for_payment","awaiting_payment","expired"].includes(order.status)&&<PaymentReceipt phone={storeWhatsapp} orderId={order.id} customerName={order.name} total={order.total} />}
      {order.paidAt&&order.status!=="refunded"&&<div className="status-highlight"><CheckCircle2 size={20} style={{verticalAlign:"middle"}}/> Pagamento registrado. {order.method==="pickup"?`Retirada no ${eventLocation.name}, ${eventLocation.address}, das 18h às 22h em ${eventDayText(order.eventDay).numeric}.`:`As entregas começam em ${eventDayText(order.eventDay).numeric}, às 19h. Acompanhe aqui a preparação e a saída do pedido.`} Obrigado! Toda a renda vai para a compra de alimentos para instituições carentes.</div>}
      {order.paidAt&&order.status!=="refunded"&&<RecommendFriend eventDay={order.eventDay} />}
      {order.status!=="refunded"&&order.status!=="completed"&&order.method==="delivery"&&order.deliveryFee===null&&order.total!==null&&<section className="uber-moto-card" aria-labelledby="uber-moto-title"><div className="uber-moto-heading"><MessageCircle size={28} aria-hidden="true"/><h3 id="uber-moto-title">Seu frete é calculado pelo Uber Moto</h3></div><p>{order.paidAt?"Pagamento confirmado! Agora vamos calcular o frete do Uber Moto até o seu endereço e te enviar o valor pelo WhatsApp.":"O frete deste pedido não está no Pix: ele é calculado pelo Uber Moto até o seu endereço e combinado com você pelo WhatsApp."} <strong>O frete é pago à parte.</strong></p>{storeWhatsapp&&<><a className="button-whatsapp" href={`https://wa.me/${storeWhatsapp}?text=${encodeURIComponent(`Olá! Sou ${order.name}, pedido #${order.id.slice(0,8).toUpperCase()}. Meu endereço: ${order.address ?? order.neighborhood ?? ""}. Qual o valor do frete pelo Uber Moto?`)}`} target="_blank" rel="noopener noreferrer"><WhatsAppIcon/> Perguntar o valor do frete no WhatsApp</a><p className="uber-moto-number">WhatsApp da loja: <strong>{phoneLabel(storeWhatsapp)}</strong></p></>}</section>}
      {order.paidAt&&order.status!=="refunded"&&order.status!=="completed"&&<div className="status-highlight">Na entrega ou retirada, informe à equipe os quatro últimos dígitos do telefone usado no pedido. Seu pedido será finalizado após essa confirmação.</div>}
      {order.status==="refunded"&&<div className="status-highlight">A equipe registrou a devolução deste pedido. Se houver dúvida, entre em contato com a organização.</div>}{order.status==="expired"&&<><div className="status-highlight">Este pedido expirou porque o Pix não foi pago em até 30 minutos, e os itens voltaram para o cardápio. Se ainda quiser comprar, faça um novo pedido. Se você já pagou, fale com a gente no WhatsApp: o pagamento será confirmado.</div><div className="status-actions"><Link className="button button-yellow" href="/">Fazer novo pedido <ArrowRight size={18}/></Link></div></>}
      {storeWhatsapp&&<section className="status-contact" aria-labelledby="status-contact-title"><h3 id="status-contact-title">Precisa falar com a gente?</h3><p>Dúvida, mudança no pedido ou problema com o pagamento: chame a equipe no WhatsApp.</p><a className="button-whatsapp" href={`https://wa.me/${storeWhatsapp}?text=${encodeURIComponent(`Olá! Sou ${order.name}, pedido #${order.id.slice(0,8).toUpperCase()}.`)}`} target="_blank" rel="noopener noreferrer"><WhatsAppIcon/> Falar com a equipe no WhatsApp</a><p className="status-contact-number">WhatsApp da equipe: <strong>{phoneLabel(storeWhatsapp)}</strong></p></section>}
      {demo&&<p className="demo-badge" style={{marginTop:18}}>Ambiente de demonstração: nenhum Pix real é cobrado.</p>}{error&&<p className="form-error" role="alert">{error}</p>}</div></>}
    {!order&&error&&<p className="form-error">{error}</p>}</main></div>;
}
