"use client";

import { useEffect, useMemo, useRef, useState } from "react";
import { FileUp, ListPlus, X } from "lucide-react";
import { contactsToText, parseContactFile, parseContactList, type BroadcastContact, type ParsedList } from "@/lib/broadcast-text";

type Check = { inList: string[]; otherLists: Record<string, string[]>; sent: string[]; queued: string[]; optouts: string[] };
type Props = { listId?: string; busy: boolean; disabled?: boolean; label: string; submitLabel: (count: number) => string; onSubmit: (text: string) => Promise<boolean | void> };

const prettyPhone = (p: string) => p.replace(/^55(\d{2})(\d{4,5})(\d{4})$/, "($1) $2-$3");
const plural = (n: number, one: string, many: string) => `${n} ${n === 1 ? one : many}`;

// Planilha salva no Excel em português costuma vir em Windows-1252, não em UTF-8.
async function readText(file: File) {
  const bytes = await file.arrayBuffer();
  try { return new TextDecoder("utf-8", { fatal: true }).decode(bytes); }
  catch { return new TextDecoder("windows-1252").decode(bytes); }
}

function merge(a: ParsedList | null, b: ParsedList): ParsedList {
  if (!a) return b;
  const seen = new Set(a.contacts.map(c => c.phone));
  const extra = b.contacts.filter(c => !seen.has(c.phone));
  return { contacts: [...a.contacts, ...extra], invalid: [...a.invalid, ...b.invalid], duplicates: a.duplicates + b.duplicates + b.contacts.length - extra.length };
}

/** Colar números ou importar .csv/.vcf, ver os repetidos (no arquivo, nesta lista, em outras listas, em envios) e só então salvar. */
export default function BroadcastImport({ listId, busy, disabled, label, submitLabel, onSubmit }: Props) {
  const [text, setText] = useState("");
  const [file, setFile] = useState<{ name: string; parsed: ParsedList } | null>(null);
  const [fileError, setFileError] = useState("");
  const [checked, setChecked] = useState<{ key: string; value: Check } | null>(null);
  const [checking, setChecking] = useState(false);
  const [skipOthers, setSkipOthers] = useState(false);
  const [skipSent, setSkipSent] = useState(false);
  const input = useRef<HTMLInputElement>(null);

  const parsed = useMemo(() => merge(file?.parsed ?? null, parseContactList(text)), [file, text]);
  const phonesKey = parsed.contacts.map(c => c.phone).join(",");
  const check = checked?.key === phonesKey ? checked.value : null;

  useEffect(() => {
    if (!phonesKey) return;
    const controller = new AbortController();
    const timer = window.setTimeout(async () => {
      setChecking(true);
      try {
        const response = await fetch("/api/admin/broadcasts/check", { method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify({ phones: phonesKey.split(","), listId }), signal: controller.signal });
        if (response.ok) setChecked({ key: phonesKey, value: await response.json() as Check });
      } catch { /* sem conferência, ainda dá para salvar */ }
      finally { if (!controller.signal.aborted) setChecking(false); }
    }, 450);
    return () => { controller.abort(); window.clearTimeout(timer); };
  }, [phonesKey, listId]);

  const view = useMemo(() => {
    const inList = new Set(check?.inList), contacted = new Set([...(check?.sent ?? []), ...(check?.queued ?? [])]), optouts = new Set(check?.optouts);
    const fresh = parsed.contacts.filter(c => !inList.has(c.phone));
    const inOthers = fresh.filter(c => check?.otherLists[c.phone]);
    const sent = fresh.filter(c => contacted.has(c.phone));
    const blocked = fresh.filter(c => optouts.has(c.phone));
    const byList = new Map<string, number>();
    inOthers.forEach(c => check?.otherLists[c.phone]?.forEach(name => byList.set(name, (byList.get(name) ?? 0) + 1)));
    const final = fresh.filter(c => !optouts.has(c.phone) && !(skipOthers && check?.otherLists[c.phone]) && !(skipSent && contacted.has(c.phone)));
    const flagged: (BroadcastContact & { why: string[] })[] = parsed.contacts.flatMap(c => {
      const why = [inList.has(c.phone) && "já está nesta lista", check?.otherLists[c.phone] && `em ${check.otherLists[c.phone].join(", ")}`,
        check?.sent.includes(c.phone) && "já recebeu convite", check?.queued.includes(c.phone) && "na fila de outro envio", optouts.has(c.phone) && "pediu para não receber"].filter((w): w is string => Boolean(w));
      return why.length ? [{ ...c, why }] : [];
    });
    return { inList: parsed.contacts.length - fresh.length, inOthers: inOthers.length, sent: sent.length, blocked: blocked.length, byList: [...byList], final, flagged };
  }, [parsed, check, skipOthers, skipSent]);

  async function pick(chosen: File | undefined) {
    setFileError("");
    if (!chosen) return;
    if (chosen.size > 5_000_000) { setFileError("Arquivo grande demais (máximo 5 MB)."); return; }
    try {
      const result = parseContactFile(await readText(chosen), chosen.name);
      if (!result.contacts.length) { setFileError(`Não achei telefones em "${chosen.name}". Confira se o arquivo tem uma coluna de telefone.`); return; }
      setFile({ name: chosen.name, parsed: result });
    } catch { setFileError("Não foi possível ler esse arquivo."); }
    finally { if (input.current) input.current.value = ""; }
  }

  async function submit() {
    const ok = await onSubmit(contactsToText(view.final));
    if (ok !== false) { setText(""); setFile(null); setChecked(null); }
  }

  const hasInput = parsed.contacts.length > 0 || parsed.invalid.length > 0;
  return <div className="broadcast-import">
    <label className="broadcast-field">{label}<textarea rows={3} value={text} onChange={e => setText(e.target.value)} placeholder={"Maria Silva, (83) 99876-5432\nJoão, 83 98888-7777"} /></label>
    <div className="broadcast-import-file">
      <input ref={input} type="file" accept=".csv,.vcf,.txt,text/csv,text/vcard,text/plain" hidden onChange={e => pick(e.target.files?.[0])} />
      <button type="button" className="broadcast-test" onClick={() => input.current?.click()}><FileUp size={15} /> Importar contatos (.csv ou .vcf)</button>
      {file && <span className="broadcast-file-chip">{file.name} · {plural(file.parsed.contacts.length, "número", "números")}<button type="button" title="Tirar arquivo" onClick={() => setFile(null)}><X size={13} /></button></span>}
      <small>Funciona com o CSV do Google Contatos, planilha do Excel com coluna de nome e telefone, e contatos exportados do celular (.vcf).</small>
    </div>
    {fileError && <p className="broadcast-error">{fileError}</p>}

    {hasInput && <div className="broadcast-review" aria-live="polite">
      <p className="broadcast-review-total"><b>{parsed.contacts.length}</b> {parsed.contacts.length === 1 ? "número válido" : "números válidos"}{checking && <small> · conferindo repetidos…</small>}</p>
      <ul>
        {parsed.duplicates > 0 && <li>{plural(parsed.duplicates, "repetido", "repetidos")} no próprio arquivo ou texto <small>(já juntei)</small></li>}
        {view.inList > 0 && <li>{plural(view.inList, "já está", "já estão")} nesta lista <small>(não entram de novo)</small></li>}
        {view.inOthers > 0 && <li className="is-flag">{plural(view.inOthers, "está", "estão")} em outra lista: {view.byList.map(([name, n]) => `${name} (${n})`).join(", ")}
          <label className="broadcast-check"><input type="checkbox" checked={skipOthers} onChange={e => setSkipOthers(e.target.checked)} /> Não colocar quem já está em outra lista</label></li>}
        {view.sent > 0 && <li className="is-flag">{plural(view.sent, "já recebeu", "já receberam")} convite ou {view.sent === 1 ? "está" : "estão"} na fila de outro envio
          <label className="broadcast-check"><input type="checkbox" checked={skipSent} onChange={e => setSkipSent(e.target.checked)} /> Não colocar quem já recebeu</label></li>}
        {view.blocked > 0 && <li>{plural(view.blocked, "pediu", "pediram")} para não receber <small>(ficam de fora)</small></li>}
        {parsed.invalid.length > 0 && <li className="is-warn"><details><summary>{plural(parsed.invalid.length, "linha", "linhas")} sem telefone válido</summary><small>{parsed.invalid.slice(0, 30).join(" · ")}{parsed.invalid.length > 30 ? " …" : ""}</small></details></li>}
      </ul>
      {view.flagged.length > 0 && <details className="broadcast-review-flagged"><summary>Ver os {view.flagged.length} repetidos</summary>
        <div className="broadcast-recipients"><table><tbody>{view.flagged.slice(0, 200).map(c => <tr key={c.phone}><td>{c.name || "—"}</td><td>{prettyPhone(c.phone)}</td><td><small>{c.why.join(" · ")}</small></td></tr>)}</tbody></table></div>
      </details>}
    </div>}
    <button type="button" className="admin-primary" disabled={busy || disabled || (hasInput ? !view.final.length : Boolean(listId))} onClick={submit}><ListPlus size={16} /> {submitLabel(view.final.length)}</button>
  </div>;
}
