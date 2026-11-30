// Convites por WhatsApp: leitura da lista colada e montagem das mensagens. Sem dependências do servidor,
// para a tela do painel mostrar a mesma prévia que o envio vai usar.

export type BroadcastContact = { phone: string; name: string };
export type ParsedList = { contacts: BroadcastContact[]; invalid: string[]; duplicates: number };

export const optOutFooter = "Se preferir não receber esse tipo de mensagem, é só me avisar 🙏";
// Um envio grande só leva mais dias: o ritmo e o teto diário seguram a velocidade.
export const broadcastLimits = { contacts: 2000, versions: 3, messageLength: 1500 } as const;

/** Número brasileiro no formato do WhatsApp (55 + DDD + número), ou null se não der para entender. */
export function normalizePhone(raw: string) {
  let digits = raw.replace(/\D/g, "").replace(/^0+/, "");
  if (digits.length === 10 || digits.length === 11) digits = `55${digits}`;
  if (!/^55[1-9]\d{9,10}$/.test(digits)) return null;
  // Celular salvo no formato antigo, sem o 9 da frente: (83) 9876-5432 é o mesmo WhatsApp que (83) 99876-5432.
  if (digits.length === 12 && /[6-9]/.test(digits[4])) digits = `${digits.slice(0, 4)}9${digits.slice(4)}`;
  return digits;
}

export function firstName(raw: string) {
  const word = raw.trim().split(/[\s,;]+/)[0] ?? "";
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

// ---------- Arquivos de contatos (.csv do Google Contatos, Excel, celular; .vcf) ----------

/** Lê CSV com aspas. O separador (vírgula, ponto e vírgula ou tab) é o que mais aparece na primeira linha. */
export function parseCsv(text: string) {
  const firstLine = text.slice(0, text.search(/\r?\n|$/));
  const counts = [",", ";", "\t"].map(sep => [sep, firstLine.split(sep).length] as const);
  const sep = counts.sort((a, b) => b[1] - a[1])[0][0];
  const rows: string[][] = [];
  let row: string[] = [], cell = "", quoted = false;
  for (let i = 0; i < text.length; i++) {
    const ch = text[i];
    if (quoted) {
      if (ch === '"' && text[i + 1] === '"') { cell += '"'; i++; }
      else if (ch === '"') quoted = false;
      else cell += ch;
    } else if (ch === '"' && !cell) quoted = true;
    else if (ch === sep) { row.push(cell.trim()); cell = ""; }
    else if (ch === "\n" || ch === "\r") {
      if (ch === "\r" && text[i + 1] === "\n") i++;
      row.push(cell.trim()); cell = "";
      if (row.some(Boolean)) rows.push(row);
      row = [];
    } else cell += ch;
  }
  row.push(cell.trim());
  if (row.some(Boolean)) rows.push(row);
  return rows;
}

// Uma célula pode ter vários números ("83 99999-0000 ::: 83 3222-0000" no Google). Prefere o celular.
function bestPhone(cells: string[]) {
  const found = cells.flatMap(cell => cell.split(/:::|\s\/\s|\|/)).map(part => part.trim()).filter(part => part.replace(/\D/g, "").length >= 10)
    .map(normalizePhone).filter((phone): phone is string => Boolean(phone));
  return found.find(phone => phone.length === 13) ?? found[0] ?? null;
}

const phoneHeader = /phone|telefone|celular|fone|whats|mobile|n[uú]mero|contato/i;
const notPhoneHeader = /label|type|tipo|r[oó]tulo/i;
const firstNameHeader = /^(first name|given name|primeiro nome|nome pr[oó]prio)$/i;
const nameHeader = /^(name|nome|display name|full name|nome completo|nome de exibi[cç][aã]o|contato)$/i;
const lastNameHeader = /^(last name|family name|sobrenome)$/i;

function fromRows(rows: string[][]): ParsedList {
  const contacts: BroadcastContact[] = [], invalid: string[] = [], seen = new Set<string>();
  let duplicates = 0;
  const header = rows[0] ?? [];
  const hasHeader = header.some(cell => phoneHeader.test(cell) || nameHeader.test(cell)) && !bestPhone(header);
  const phoneCols = hasHeader ? header.flatMap((cell, i) => phoneHeader.test(cell) && !notPhoneHeader.test(cell) && !nameHeader.test(cell) ? [i] : []) : [];
  // Colunas de nome em ordem de preferência: primeiro nome, nome completo, sobrenome.
  const nameCols = hasHeader ? [firstNameHeader, nameHeader, lastNameHeader].flatMap(re => header.flatMap((cell, i) => re.test(cell.trim()) ? [i] : [])) : [];
  for (const row of hasHeader ? rows.slice(1) : rows) {
    const phone = bestPhone(phoneCols.length ? phoneCols.map(i => row[i] ?? "") : row);
    if (!phone) { invalid.push(row.filter(Boolean).join(", ").slice(0, 60)); continue; }
    if (seen.has(phone)) { duplicates++; continue; }
    seen.add(phone);
    const nameCell = nameCols.length ? nameCols.map(i => row[i] ?? "").find(Boolean) ?? "" : row.find(cell => cell && cell.replace(/\D/g, "").length < 6 && /\p{L}/u.test(cell)) ?? "";
    contacts.push({ phone, name: firstName(nameCell) });
  }
  return { contacts, invalid, duplicates };
}

/** Cartões de contato (.vcf) exportados do celular: nome (FN ou N) e os telefones (TEL). */
function parseVcf(text: string): ParsedList {
  const unfolded = text.replace(/\r?\n[ \t]/g, "");
  const rows: string[][] = [];
  for (const card of unfolded.split(/BEGIN:VCARD/i).slice(1)) {
    const lines = card.split(/\r?\n/);
    const value = (line: string) => line.slice(line.indexOf(":") + 1).trim();
    const fn = lines.find(line => /^FN[;:]/i.test(line));
    const n = lines.find(line => /^N[;:]/i.test(line));
    const name = fn ? value(fn) : n ? (value(n).split(";")[1] || value(n).split(";")[0]) : "";
    const phones = lines.filter(line => /^(item\d+\.)?TEL[;:]/i.test(line)).map(value);
    rows.push([name.replace(/\\,/g, " "), phones.join(" ::: ")]);
  }
  return fromRows(rows);
}

/** Lê um arquivo de contatos: .vcf, .csv ou texto colado (uma pessoa por linha). */
export function parseContactFile(text: string, fileName = "") {
  if (/\.vcf$/i.test(fileName) || /^\s*BEGIN:VCARD/i.test(text)) return parseVcf(text);
  const rows = parseCsv(text.replace(/^﻿/, ""));
  return fromRows(rows);
}

/** Linhas "Nome, telefone" para mandar ao servidor, que lê de novo com parseContactList. */
export function contactsToText(contacts: BroadcastContact[]) {
  return contacts.map(c => c.name ? `${c.name.replace(/[;,\t]/g, " ")}, ${c.phone}` : c.phone).join("\n");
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
