// Convites por WhatsApp: leitura da lista colada e montagem das mensagens. Sem dependências do servidor,
// para a tela do painel mostrar a mesma prévia que o envio vai usar.

export type BroadcastContact = { phone: string; name: string };
export type ParsedList = { contacts: BroadcastContact[]; invalid: string[]; duplicates: number };

export const optOutFooter = "Se preferir não receber esse tipo de mensagem, é só me avisar 🙏";
export const broadcastLimits = { contacts: 500, versions: 3, messageLength: 1500 } as const;

/** Número brasileiro no formato do WhatsApp (55 + DDD + número), ou null se não der para entender. */
export function normalizePhone(raw: string) {
  let digits = raw.replace(/\D/g, "").replace(/^0+/, "");
  if (digits.length === 10 || digits.length === 11) digits = `55${digits}`;
  return /^55[1-9]\d{9,10}$/.test(digits) ? digits : null;
}

export function firstName(raw: string) {
  const word = raw.trim().split(/\s+/)[0] ?? "";
  if (!/^[\p{L}'-]{2,30}$/u.test(word)) return "";
  return word[0].toLocaleUpperCase("pt-BR") + word.slice(1).toLocaleLowerCase("pt-BR");
}

/** Uma pessoa por linha: "Nome, telefone", "telefone, Nome" ou só o telefone (vírgula, ponto e vírgula ou tab). */
export function parseContactList(text: string): ParsedList {
  const contacts: BroadcastContact[] = [], invalid: string[] = [], seen = new Set<string>();
  let duplicates = 0;
  for (const line of text.split(/\r?\n/)) {
    if (!line.trim()) continue;
    const parts = line.split(/[;,\t]/).map(part => part.trim()).filter(Boolean);
    const phonePart = parts.find(part => part.replace(/\D/g, "").length >= 10);
    const phone = phonePart ? normalizePhone(phonePart) : null;
    if (!phone) { invalid.push(line.trim().slice(0, 60)); continue; }
    if (seen.has(phone)) { duplicates++; continue; }
    seen.add(phone);
    contacts.push({ phone, name: firstName(parts.find(part => part !== phonePart) ?? "") });
  }
  return { contacts, invalid, duplicates };
}

/** Troca {nome} pelo primeiro nome. Sem nome, some junto com a vírgula: "Oi, {nome}!" vira "Oi!". */
export function fillMessage(template: string, name: string, footer: boolean) {
  const text = (name ? template.replace(/\{nome\}/gi, name) : template.replace(/,?[ \t]*\{nome\}/gi, "")).trim();
  return footer ? `${text}\n\n${optOutFooter}` : text;
}

export function messageFor(versions: string[], index: number, name: string, footer: boolean) {
  return fillMessage(versions[index % versions.length], name, footer);
}

export const defaultBroadcastVersions = [
  "Oi, {nome}! Tudo bem? 😊\n\nNessa *quarta, 2 de dezembro*, o EJC da Igreja São Pedro Pescador vai fazer a *Noite do Hambúrguer* 🍔 Toda a renda vai para a compra de alimentos para instituições carentes ❤️\n\nHambúrguer artesanal por R$ 25 ou combo com batata e refri por R$ 35. Entrega a partir das 19h (frete grátis acima de R$ 60) ou retirada no Valle Verzasca, em Manaíra.\n\nSe puder ajudar, o pedido é por aqui: https://delivery-sao-pedro.pietroct21.workers.dev",
  "Olá, {nome}! Como vai?\n\nVai ter a *Noite do Hambúrguer* do EJC da São Pedro Pescador nessa *quarta (2/12)* 🍔 Tudo o que arrecadarmos vira alimento para instituições carentes ❤️\n\nO hambúrguer sai por R$ 25 e o combo com batata e refri por R$ 35, com entrega a partir das 19h ou retirada no Valle Verzasca.\n\nDá pra pedir e pagar no Pix por aqui: https://delivery-sao-pedro.pietroct21.workers.dev",
];
