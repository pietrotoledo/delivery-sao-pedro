"use client";
import { availableComboDrinks, includesBurger } from "@/lib/menu-options";

import { useEffect, useMemo, useRef, useState } from "react";
import Image from "next/image";
import Link from "next/link";
import { ArrowLeft, ArrowRight, Check, MapPin, Minus, Plus, ShoppingBag, Truck } from "lucide-react";
import BrandAvatar from "@/components/brand-avatar";
import { BurgerRequirementNotice, focusBurgerRequirement, LastBurgerDialog } from "@/components/burger-requirement";
import WhatsAppField from "@/components/whatsapp-field";
import { brazilianMobileError } from "@/lib/phone";
import DeliveryAreas from "@/components/delivery-areas";
import { deliveryFeeFor, freeDeliveryAbove } from "@/lib/delivery-areas";
import DeliveryAddressFields, { type AddressLookupState } from "@/components/delivery-address-fields";
import { deliveryAddressError, emptyDeliveryAddress, formatDeliveryAddress } from "@/lib/delivery-address";
import { eventLocation, eventLocationMapUrl } from "@/lib/event-location";
import { eventDayText } from "@/lib/event-schedule";
import { externalPhoto } from "@/lib/product-images";
import DemoBanner from "@/components/demo-banner";
import DemoReceipt, { type DemoOrder } from "@/components/demo-receipt";
import { demoOrderCode, demoPublicData, priceLabel } from "@/lib/demo-mode";

type Product = { id: string; name: string; price: number; category: string; description: string; imageUrl: string | null; stock: number | null; ingredients: string[] };
type PublicData = { menu: Product[]; capacity: number; paid: number; burgersLeft?: number; paused: boolean; whatsappNotifications?: boolean; emailNotifications?: boolean; currentDay?: string };
export default function Checkout({ initialItems, demo = false }: { initialItems: string; demo?: boolean }) {
  // Na demonstração os preços ficam escondidos, nada vai para o servidor e os links ficam dentro de /demo.
  const money = (cents: number) => priceLabel(cents, demo);
  const home = demo ? "/demo" : "/";
  const [demoOrder, setDemoOrder] = useState<DemoOrder | null>(null);
  const submitting = useRef(false);
  const pendingAttempt = useRef<{payload:string;key:string} | null>(null);
  const [data, setData] = useState<PublicData | null>(null);
  const eventDay = eventDayText(data?.currentDay);
  const [quantities, setQuantities] = useState<Record<string, number>>(() => {
    const initial: Record<string, number> = {};
    for (const entry of initialItems.split(",")) {
      const [id, count] = entry.split(":");
      const quantity = Number(count);
      if (id && Number.isInteger(quantity) && quantity > 0 && quantity <= 20) initial[id] = quantity;
    }
    return initial;
  });
  const availableDrinks = availableComboDrinks(data?.menu ?? []);
  const [loadError, setLoadError] = useState(false);
  const [method, setMethod] = useState<"pickup" | "delivery" | null>(null);
  const [name, setName] = useState("");
  const [phone, setPhone] = useState("");
  const [email, setEmail] = useState("");
  const [whatsappOptIn, setWhatsappOptIn] = useState(false);
  const [deliveryAddress, setDeliveryAddress] = useState(emptyDeliveryAddress);
  const [addressLookupState, setAddressLookupState] = useState<AddressLookupState>("idle");
  const { neighborhood } = deliveryAddress;
  const [notes, setNotes] = useState("");
  const [removals, setRemovals] = useState<Record<string, string[][]>>({});
  const [comboDrinks, setComboDrinks] = useState<Record<string, string[]>>({});
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState("");
  const [invalidTarget, setInvalidTarget] = useState("");
  const [pendingRemoval, setPendingRemoval] = useState<string | null>(null);

  useEffect(() => {
    const load = demo ? Promise.resolve(demoPublicData as PublicData) : fetch("/api/public")
      .then(response => { if (!response.ok) throw new Error("Cardápio indisponível"); return response.json() as Promise<PublicData>; });
    load
      .then(result => {
        try {
          const saved = window.sessionStorage.getItem("blueckyardigans-removals");
          if (saved) {
            const parsed = JSON.parse(saved) as Record<string, string[][]>;
            setRemovals(Object.fromEntries(result.menu.filter(product => includesBurger(product)).map(product => [product.id, Array.isArray(parsed[product.id]) ? parsed[product.id].slice(0, 20).map(unit => Array.isArray(unit) ? unit.filter(ingredient => product.ingredients.includes(ingredient)) : []) : []])));
          }
        } catch { /* O pedido continua disponível sem personalizações salvas. */ }
        try {
          const savedDrinks = JSON.parse(window.sessionStorage.getItem("blueckyardigans-combo-drinks") ?? "{}");
          setComboDrinks(Object.fromEntries(result.menu.filter(product => product.category === "combo").map(product => [product.id, Array.isArray(savedDrinks[product.id]) ? savedDrinks[product.id].slice(0, 20).map((drink: unknown) => typeof drink === "string" && availableComboDrinks(result.menu).some(option => option.value === drink) ? drink : "") : []])));
        } catch { /* O cliente pode escolher novamente as bebidas. */ }
        setData(result);
        setQuantities(current => Object.fromEntries(result.menu.map(product => [product.id, Math.max(0, Math.min(20, product.stock ?? 20, current[product.id] ?? 0))])));
      })
      .catch(() => setLoadError(true));
  }, [demo]);

  const selected = useMemo(() => data?.menu.filter(product => (quantities[product.id] ?? 0) > 0) ?? [], [data, quantities]);
  const burgerCount = selected.reduce((sum, product) => sum + (includesBurger(product) ? quantities[product.id] : 0), 0);
  const itemCount = selected.reduce((sum, product) => sum + quantities[product.id], 0);
  const subtotal = selected.reduce((sum, product) => sum + product.price * quantities[product.id], 0);
  const quotedFee = method === "delivery" ? deliveryFeeFor(neighborhood, subtotal) ?? 0 : 0;
  const deliveryFee = quotedFee === "combinar" ? null : quotedFee;
  const total = subtotal + (deliveryFee ?? 0);
  // No celular o resumo fica no fim da página: a barra fixa mostra o total até o resumo aparecer na tela.
  const [summaryVisible, setSummaryVisible] = useState(false);
  useEffect(() => {
    const summary = data ? document.querySelector(".checkout-summary") : null;
    if (!summary || typeof IntersectionObserver === "undefined") return;
    const observer = new IntersectionObserver(([entry]) => setSummaryVisible(entry.isIntersecting), { rootMargin: "0px 0px -35% 0px" });
    observer.observe(summary);
    return () => observer.disconnect();
  }, [data]);
  const areaFee = method === "delivery" && neighborhood ? deliveryFeeFor(neighborhood) : null;
  const freeByMinimum = areaFee !== null && areaFee !== 0 && subtotal > freeDeliveryAbove;
  const getProduct = (id: string) => data?.menu.find(product => product.id === id);
  useEffect(() => {
    if (!data) return;
    const items = data.menu.filter(product => quantities[product.id] > 0).map(product => `${product.id}:${quantities[product.id]}`).join(",");
    window.history.replaceState(null, "", `${demo ? "/demo" : ""}/checkout?items=${encodeURIComponent(items)}`);
    try { window.sessionStorage.setItem("blueckyardigans-cart", JSON.stringify(quantities)); }
    catch { /* Os itens continuam disponíveis pela URL do checkout. */ }
  }, [quantities, data, demo]);

  useEffect(() => {
    if (!data) return;
    try { window.sessionStorage.setItem("blueckyardigans-removals", JSON.stringify(removals)); }
    catch { /* As personalizações continuam nesta página. */ }
  }, [removals, data]);

  useEffect(() => {
    if (!data) return;
    try { window.sessionStorage.setItem("blueckyardigans-combo-drinks", JSON.stringify(comboDrinks)); }
    catch { /* As escolhas continuam nesta tela. */ }
  }, [comboDrinks, data]);

  function change(id: string, delta: number) {
    const product = getProduct(id);
    if (!product || data?.paused || busy) return;
    if (delta < 0 && includesBurger(product) && quantities[id] === 1 && burgerCount === 1) {
      setPendingRemoval(id);
      return;
    }
    applyQuantityChange(id, delta);
  }

  function applyQuantityChange(id: string, delta: number) {
    const product = getProduct(id);
    if (!product || data?.paused || busy) return;
    setQuantities(current => ({ ...current, [id]: Math.max(0, Math.min(20, product.stock ?? 20, (current[id] ?? 0) + delta)) }));
    if (delta < 0) {
      const remaining = Math.max(0, (quantities[id] ?? 0) + delta);
      setRemovals(current => ({ ...current, [id]: (current[id] ?? []).slice(0, remaining) }));
      if (product.category === "combo") setComboDrinks(current => ({ ...current, [id]: (current[id] ?? []).slice(0, remaining) }));
    }
  }

  function toggleRemoval(id: string, unitIndex: number, ingredient: string) {
    if (!getProduct(id)?.ingredients.includes(ingredient)) return;
    setRemovals(current => {
      const units = [...(current[id] ?? [])];
      const chosen = units[unitIndex] ?? [];
      units[unitIndex] = chosen.includes(ingredient) ? chosen.filter(value => value !== ingredient) : [...chosen, ingredient];
      return { ...current, [id]: units };
    });
  }


  function requestCompletion(message: string, selector: string) {
    setError(message);
    setInvalidTarget(selector);
    const target = document.querySelector<HTMLElement>(selector);
    if (!target) return;
    target.focus({ preventScroll: true });
    target.scrollIntoView({ behavior: window.matchMedia("(prefers-reduced-motion: reduce)").matches ? "instant" : "smooth", block: "center" });
  }

  async function submit(event: React.FormEvent<HTMLFormElement>) {
    event.preventDefault();
    if (submitting.current || data?.paused) return;
    setError("");
    setInvalidTarget("");
    if (!data) return;
    if (burgerCount < 1) { requestCompletion("Inclua pelo menos um hambúrguer, avulso ou no combo, para finalizar o pedido.", "#burger-requirement a"); return; }
    if (!method) { requestCompletion("Escolha retirada ou entrega antes de continuar.", ".method-options button"); return; }
    if (name.trim().length < 3) { requestCompletion("Informe um nome com pelo menos 3 caracteres.", "#checkout-name"); return; }
    const form = event.currentTarget;
    for (const selector of ["#checkout-name", "#checkout-phone", "#checkout-email"]) {
      const field = form.querySelector<HTMLInputElement>(selector);
      if (field && (!field.checkValidity() || !field.value.trim())) {
        requestCompletion(field.validationMessage || "Preencha este campo para continuar.", selector); return;
      }
      if (selector === "#checkout-phone") {
        const phoneError = brazilianMobileError(phone);
        if (phoneError) { requestCompletion(phoneError, selector); return; }
      }
    }
    if (method === "delivery") {
      if (addressLookupState === "loading") { requestCompletion("Aguarde a consulta do CEP ou escolha preencher sem CEP.", "#delivery-cep"); return; }
      if (addressLookupState === "blocked") { requestCompletion("Confira o CEP ou escolha retirada: este CEP fica fora da nossa cobertura.", "#delivery-cep"); return; }
      const invalidAddressField = form.querySelector<HTMLElement & { validationMessage: string }>(".checkout-address input:invalid, .checkout-address select:invalid");
      if (invalidAddressField) { requestCompletion(invalidAddressField.validationMessage, `#${invalidAddressField.id}`); return; }
      const addressError = deliveryAddressError(deliveryAddress);
      if (addressError) { requestCompletion(addressError, "#delivery-street"); return; }
    }
    const missingDrink = document.querySelector<HTMLElement>(".combo-drink-choices select:invalid");
    if (missingDrink || selected.some(product => product.category === "combo" && Array.from({length: quantities[product.id]}, (_, index) => comboDrinks[product.id]?.[index]).some(drink => !drink || !availableDrinks.some(option => option.value === drink)))) {
      requestCompletion("Escolha a bebida de cada combo antes de continuar.", missingDrink ? `#${missingDrink.id}` : ".combo-drink-choices select"); return;
    }
    if (!whatsappOptIn) {
      requestCompletion("Confirme que o número tem WhatsApp e autorize os avisos deste pedido para continuar.", "#checkout-whatsapp-consent"); return;
    }
    if (demo) {
      // Demonstração: mostra a tela do Pix sem criar pedido nem cobrar.
      setDemoOrder({ code: demoOrderCode(), name: name.trim(), method, lines: selected.map(product => ({ name: product.name, quantity: quantities[product.id] })) });
      window.scrollTo({ top: 0, behavior: window.matchMedia("(prefers-reduced-motion: reduce)").matches ? "auto" : "smooth" });
      return;
    }
    submitting.current = true;
    setBusy(true);
    try {
      const items = selected.map(product => ({ id: product.id, quantity: quantities[product.id], unitDrinks: product.category === "combo" ? Array.from({length: quantities[product.id]}, (_, index) => comboDrinks[product.id]?.[index] ?? "") : [], unitRemovals: includesBurger(product) ? Array.from({ length: quantities[product.id] }, (_, index) => removals[product.id]?.[index] ?? []) : [] }));
      const payload = JSON.stringify({ name: name.trim(), phone, email, method, neighborhood, address: method === "delivery" ? formatDeliveryAddress(deliveryAddress) : "", ...(method === "delivery" ? { deliveryAddress } : {}), notes, whatsappOptIn, items, expectedSubtotal: subtotal, expectedDeliveryFee: deliveryFee });
      let attempt = pendingAttempt.current;
      try {
        const saved = window.sessionStorage.getItem("blueckyardigans-order-attempt");
        if (saved) attempt = JSON.parse(saved) as {payload:string;key:string};
      } catch { /* A tentativa continua disponível nesta página. */ }
      if (!attempt || attempt.payload !== payload) attempt = { payload, key: crypto.randomUUID() };
      pendingAttempt.current = attempt;
      try { window.sessionStorage.setItem("blueckyardigans-order-attempt", JSON.stringify(attempt)); }
      catch { /* A chave permanece disponível enquanto a página estiver aberta. */ }
      const response = await fetch("/api/orders", {
        method: "POST", headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ ...JSON.parse(payload), requestKey: attempt.key }),
      });
      const result = await response.json() as { id?: string; error?: string; paymentUrl?: string };
      if (!response.ok || !result.id) throw new Error(result.error || "Não foi possível criar o pedido.");
      try { window.sessionStorage.removeItem("blueckyardigans-combo-drinks"); window.sessionStorage.removeItem("blueckyardigans-cart"); window.sessionStorage.removeItem("blueckyardigans-removals"); window.sessionStorage.removeItem("blueckyardigans-order-attempt"); } catch { /* O pedido já foi criado. */ }
      window.location.assign(`/pedido/${result.id}${result.paymentUrl ? "?abrir-pix=1" : ""}`);
    } catch (failure) {
      setError(failure instanceof Error ? failure.message : "Não foi possível criar o pedido.");
      setBusy(false);
      submitting.current = false;
    }
  }

  const burgerSuggestions = data?.menu.filter(product => includesBurger(product) && product.stock !== 0 && !quantities[product.id]) ?? [];
  const sideSuggestions = data?.menu.filter(product => product.category === "side" && product.stock !== 0 && !quantities[product.id]) ?? [];
  const drinkSuggestions = data?.menu.filter(product => product.category === "drink" && product.stock !== 0 && !quantities[product.id]).sort((a, b) => (a.id === "coke" ? -1 : b.id === "coke" ? 1 : 0)) ?? [];
  const showSuggestions = burgerSuggestions.length > 0 || sideSuggestions.length > 0 || drinkSuggestions.length > 0;

  function fillExample() {
    setName("Maria Exemplo");
    setPhone("(83) 99912-3456");
    setEmail("maria@exemplo.com");
    setMethod("pickup");
    setWhatsappOptIn(true);
    setError("");
    setInvalidTarget("");
  }

  if (demo && demoOrder) return <div className="checkout-page is-demo">
    <DemoBanner page="checkout" />
    <header className="topbar wrap checkout-topbar"><Link className="brand" href={home}><BrandAvatar /><span>BLUECKYARDIGANS</span></Link><Link className="checkout-back" href={home}><ArrowLeft size={17} /> Voltar ao cardápio</Link></header>
    <main className="checkout-main wrap"><DemoReceipt order={demoOrder} onRestart={() => setDemoOrder(null)} /></main>
  </div>;

  return <div className={`checkout-page${demo ? " is-demo" : ""}`}>
    {demo && <DemoBanner page="checkout" />}
    {pendingRemoval && <LastBurgerDialog onCancel={() => setPendingRemoval(null)} onConfirm={() => { applyQuantityChange(pendingRemoval, -1); setPendingRemoval(null); focusBurgerRequirement(); }} />}
    <header className="topbar wrap checkout-topbar"><Link className="brand" href={home}><BrandAvatar /><span>BLUECKYARDIGANS</span></Link><Link className="checkout-back" href={home} onClick={() => window.sessionStorage.setItem("blueckyardigans-scroll-target", "cardapio")}><ArrowLeft size={17} /> Voltar ao cardápio</Link></header>
    <main className="checkout-main wrap">
      <div className="checkout-heading"><Image className="checkout-pablo" src="/pablo/pablo-dancando.webp" width={186} height={245} sizes="110px" alt="" /><span className="checkout-step">Cardápio <span>›</span> Checkout <span>›</span> Acompanhar pedido</span><h1>Confira e finalize seu pedido.</h1><p>Adicione o que faltar, informe seus dados e veja o total antes de seguir para o Pix.</p><p className="cause-note">Toda a renda vai para a compra de alimentos para instituições carentes.</p></div>
      {loadError && <div className="checkout-alert" role="alert">Não foi possível carregar o cardápio. <button type="button" onClick={() => window.location.reload()}>Tentar novamente</button></div>}
      {!data && !loadError && <p role="status">Carregando checkout...</p>}
      {data && <div className="checkout-grid">
        <div className="checkout-flow">
          {showSuggestions && <section className="checkout-panel checkout-suggestions" aria-labelledby="suggestions-title"><div className="checkout-panel-heading"><span className="checkout-panel-number">01</span><div><h2 id="suggestions-title">Complete seu pedido</h2><p>Adicione hambúrgueres, acompanhamentos, bebidas e docinhos.</p></div></div><div className="suggestion-grid">
            {burgerSuggestions.map(product => <div className={`suggestion ${product.imageUrl ? "" : "suggestion-text"}`} key={product.id}>{product.imageUrl && <Image src={product.imageUrl} unoptimized={externalPhoto(product.imageUrl)} width={76} height={76} alt="" />}<div><strong>{product.name}</strong><span>{money(product.price)}</span></div><button type="button" onClick={() => change(product.id, 1)} disabled={data.paused || burgerCount >= 20} aria-label={`Adicionar ${product.name}`}><Plus size={17} /> Adicionar</button></div>)}
            {sideSuggestions.map(product => <div className={`suggestion ${product.imageUrl ? "" : "suggestion-text"}`} key={product.id}>{product.imageUrl && <Image src={product.imageUrl} unoptimized={externalPhoto(product.imageUrl)} width={76} height={76} alt="" />}<div><strong>{product.name}</strong><span>{money(product.price)}</span></div><button type="button" onClick={() => change(product.id, 1)} disabled={data.paused} aria-label={`Adicionar ${product.name}`}><Plus size={17} /> Adicionar</button></div>)}
            {drinkSuggestions.map(product => <div className={`suggestion ${product.imageUrl ? "" : "suggestion-text"}`} key={product.id}>{product.imageUrl && <Image src={product.imageUrl} unoptimized={externalPhoto(product.imageUrl)} width={76} height={76} alt="" />}<div><strong>{product.name}</strong><span>{money(product.price)}</span></div><button type="button" onClick={() => change(product.id, 1)} disabled={data.paused} aria-label={`Adicionar ${product.name}`}><Plus size={17} /> Adicionar</button></div>)}
          </div></section>}
          <form id="checkout-form" noValidate onSubmit={submit} onChange={() => { setError(""); setInvalidTarget(""); }}>
            <section className="checkout-panel"><div className="checkout-panel-heading"><span className="checkout-panel-number">{showSuggestions ? "02" : "01"}</span><div><h2>Como vai receber?</h2><p>Escolha a opção mais conveniente.</p></div></div><div className="method-options" data-incomplete={invalidTarget === ".method-options button" || undefined}><button type="button" className={method === "pickup" ? "selected" : ""} aria-pressed={method === "pickup"} onClick={() => { setMethod("pickup"); setError(""); setInvalidTarget(""); }}><MapPin size={20} /><span>Vou retirar<small>{eventDay.numeric} · das 18h às 22h</small></span>{method === "pickup" && <Check size={17} />}</button><button type="button" className={method === "delivery" ? "selected" : ""} aria-pressed={method === "delivery"} onClick={() => { setMethod("delivery"); setError(""); setInvalidTarget(""); }}><Truck size={20} /><span>Quero entrega<small>{eventDay.numeric} · a partir das 19h</small></span>{method === "delivery" && <Check size={17} />}</button></div>{method === "pickup" ? <p className="checkout-help">Retirada no <strong>{eventLocation.name}</strong>, {eventLocation.address}, em {eventDay.short}, das 18h às 22h. <a className="pickup-map-link" href={eventLocationMapUrl} target="_blank" rel="noopener noreferrer">Ver localização no Google Maps</a></p> : method === "delivery" ? <p className="checkout-help">As entregas começam em {eventDay.short}, às 19h. A taxa do bairro selecionado já está incluída no total.</p> : <p className="checkout-help">Selecione retirada ou entrega para continuar com o pedido.</p>}{invalidTarget === ".method-options button" && <p className="form-error" role="alert">{error}</p>}{method === "delivery" && <DeliveryAreas day={data?.currentDay} hidePrices={demo} />}</section>
            <section className="checkout-panel"><div className="checkout-panel-heading"><span className="checkout-panel-number">{showSuggestions ? "03" : "02"}</span><div><h2>Seus dados</h2><p>Usaremos estes dados para identificar seu pedido.</p></div></div>{demo && <button type="button" className="demo-fill" onClick={fillExample}>Preencher com dados de exemplo</button>}<div className="fields"><label>Nome completo<input id="checkout-name" aria-invalid={invalidTarget === "#checkout-name" || undefined} value={name} onChange={event => setName(event.target.value)} autoComplete="name" placeholder="Seu nome" aria-describedby="checkout-name-help" required minLength={3} maxLength={100} /><small id="checkout-name-help">Mínimo de 3 caracteres (exigência do pagamento).</small></label><WhatsAppField value={phone} onChange={setPhone} /><label>E-mail<input id="checkout-email" aria-invalid={invalidTarget === "#checkout-email" || undefined} value={email} onChange={event => setEmail(event.target.value)} type="email" autoComplete="email" placeholder="voce@exemplo.com" required maxLength={254} /></label></div>{method === "delivery" && <DeliveryAddressFields value={deliveryAddress} onChange={setDeliveryAddress} onLookupState={setAddressLookupState} />}{invalidTarget.startsWith("#") && !invalidTarget.startsWith("#combo-") && <p id="checkout-contact-error" className="form-error" role="alert">{error}</p>}{data.emailNotifications && <p className="checkout-contact-note">Enviaremos o link Pix e as atualizações do pedido para o e-mail informado.</p>}<label className="checkout-whatsapp-consent"><input id="checkout-whatsapp-consent" type="checkbox" checked={whatsappOptIn} aria-invalid={invalidTarget === "#checkout-whatsapp-consent" || undefined} aria-describedby={invalidTarget === "#checkout-whatsapp-consent" ? "checkout-contact-error" : undefined} onChange={event => setWhatsappOptIn(event.target.checked)} required /> Quero receber o link Pix, as atualizações deste pedido e os lembretes deste evento pelo WhatsApp. (Obrigatório)</label><p className="checkout-privacy-note">Usamos seus dados para preparar o pedido, processar o pagamento e organizar o recebimento. Consulte a <Link href="/privacidade">Política de Privacidade</Link>, os <Link href="/cookies">cookies</Link> e os <Link href="/termos">Termos de compra</Link>. Os avisos pelo WhatsApp são usados só para este pedido e para os lembretes deste evento.</p><details className="notes-details"><summary>Adicionar observação <span>opcional</span></summary><label htmlFor="checkout-notes">Observações do pedido</label><textarea id="checkout-notes" value={notes} onChange={event => setNotes(event.target.value)} placeholder="Alguma informação para a equipe?" rows={2} maxLength={300} /></details></section>
          </form>
        </div>
        <aside className="checkout-summary checkout-panel" aria-label="Resumo do pedido">
          <div className="checkout-panel-heading"><ShoppingBag size={23} /><div><h2>Seu pedido</h2><p>{itemCount} {itemCount === 1 ? "item" : "itens"}</p></div></div>
          <div className="checkout-lines">{selected.length ? selected.map(product => <div className={`checkout-line ${product.imageUrl ? "" : "checkout-line-text"}`} key={product.id}>
            {product.imageUrl && <Image src={product.imageUrl} unoptimized={externalPhoto(product.imageUrl)} width={60} height={60} alt="" />}
            <div><strong>{product.name}</strong><span>{money(product.price)} cada</span><div className="checkout-stepper"><button type="button" onClick={() => change(product.id, -1)} aria-label={`Diminuir ${product.name}`} disabled={data.paused}><Minus size={15} /></button><b>{quantities[product.id]}</b><button type="button" onClick={() => change(product.id, 1)} aria-label={`Aumentar ${product.name}`} disabled={data.paused || quantities[product.id] >= Math.min(20, product.stock ?? 20) || (includesBurger(product) && burgerCount >= 20)}><Plus size={15} /></button></div></div>
            <strong>{money(product.price * quantities[product.id])}</strong>
            {product.category === "combo" && <div className="combo-drink-choices">{Array.from({length: quantities[product.id]}, (_, index) => <label key={index}>Bebida do combo {index + 1}<select id={`combo-drink-${product.id}-${index}`} aria-invalid={invalidTarget === `#combo-drink-${product.id}-${index}` || undefined} form="checkout-form" required value={comboDrinks[product.id]?.[index] ?? ""} disabled={data.paused} onChange={event => { setError(""); setInvalidTarget(""); const drink = event.target.value; setComboDrinks(current => { const drinks = [...(current[product.id] ?? [])]; drinks[index] = drink; return {...current, [product.id]: drinks}; }); }}><option value="" disabled>Escolha sua bebida</option>{availableDrinks.map(drink => <option key={drink.id} value={drink.value}>{drink.label}</option>)}</select><small>Incluído no valor do combo.</small></label>)}</div>}
            {includesBurger(product) && <div className="burger-units">{Array.from({ length: quantities[product.id] }, (_, index) => <details className="burger-customization" key={index}>
              <summary>Personalizar hambúrguer {index + 1}{removals[product.id]?.[index]?.length ? ` · sem ${removals[product.id][index].join(", ").toLowerCase()}` : ""}</summary>
              {product.ingredients.length ? <><p>Retire ingredientes desta unidade:</p>{product.ingredients.map(ingredient => <label key={ingredient}><input type="checkbox" checked={removals[product.id]?.[index]?.includes(ingredient) ?? false} onChange={() => toggleRemoval(product.id, index, ingredient)} disabled={data.paused} /> Sem {ingredient === "Maionese" ? "maionese artesanal" : ingredient.toLowerCase()}</label>)}</> : <p>Sem ingredientes cadastrados para edição.</p>}
            </details>)}</div>}
          </div>) : <p className="checkout-empty">Seu carrinho está vazio. <Link href={home} onClick={() => window.sessionStorage.setItem("blueckyardigans-scroll-target", "hamburgueres")}>Escolha um hambúrguer</Link>.</p>}</div>
          {burgerCount === 0 && <BurgerRequirementNotice href={home} onChoose={() => window.sessionStorage.setItem("blueckyardigans-scroll-target", "hamburgueres")} />}<Link className="checkout-edit" href={home} onClick={() => window.sessionStorage.setItem("blueckyardigans-scroll-target", "cardapio")}>Adicionar mais itens do cardápio</Link><div className="checkout-total"><span>Subtotal</span><strong>{money(subtotal)}</strong></div>{method === "delivery" && <div className="checkout-total checkout-delivery-fee"><span>Entrega · {neighborhood || "selecione o bairro"}</span><strong>{!neighborhood ? "A calcular" : deliveryFee === null ? "A combinar no WhatsApp" : deliveryFee === 0 ? "Grátis" : money(deliveryFee)}</strong></div>}{areaFee !== null && areaFee !== 0 && !demo && <p className={`checkout-free-hint${freeByMinimum ? " is-free" : ""}`} aria-live="polite">{freeByMinimum ? "Frete grátis! Seu pedido passou de R$ 60,00." : `Frete grátis para todos os bairros em pedidos acima de R$ 60,00. Faltam ${money(freeDeliveryAbove - subtotal + 1)}.`}</p>}{deliveryFee === null && <p className="checkout-fee-note">A taxa de entrega deste bairro é combinada com o motoboy pelo WhatsApp e paga à parte.</p>}<div className="checkout-total" aria-live="polite"><span>Total</span><strong>{money(total)}</strong></div>{data.burgersLeft === 0 ? <div className="notice">Os hambúrgueres esgotaram. Obrigado pelo interesse!</div> : data.burgersLeft !== undefined && burgerCount > data.burgersLeft ? <div className="notice">Restam apenas {data.burgersLeft} {data.burgersLeft === 1 ? "hambúrguer" : "hambúrgueres"}. Diminua a quantidade para finalizar.</div> : null}{data.paused && <div className="notice">Os pedidos estão pausados no momento.</div>}{error && <p className="form-error" role="alert">{error}</p>}<button className="button button-yellow checkout-submit" type="submit" form="checkout-form" disabled={busy || data.paused}>{busy ? "Preparando pagamento..." : demo ? "Ver o Pix de demonstração" : "Prosseguir para pagamento"}<ArrowRight size={18} /></button><p className="checkout-submit-note">{method ? "O n\u00famero do pedido aparece na pr\u00f3xima tela." : "Ao continuar, indicaremos se falta alguma informa\u00e7\u00e3o."}</p>
        </aside>
      </div>}
    </main>
    {data && itemCount > 0 && !summaryVisible && <div className="checkout-mobile-bar" role="region" aria-label="Total do pedido">
      <span><small>{itemCount} {itemCount === 1 ? "item" : "itens"}</small><strong>{money(total)}</strong></span>
      <button type="button" onClick={() => document.querySelector(".checkout-summary")?.scrollIntoView({ behavior: window.matchMedia("(prefers-reduced-motion: reduce)").matches ? "auto" : "smooth", block: "start" })}>Ver pedido e finalizar <ArrowRight size={17} /></button>
    </div>}
  </div>;
}
