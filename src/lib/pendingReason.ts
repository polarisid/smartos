// O motivo da pendência é gravado num texto só (service_orders.pending_reason). A montagem e a leitura do
// repedido ficam aqui, para a tela do técnico, a edição no admin e quem procura peça com defeito lerem igual.
// Formato: "Repedido (CÓDIGO) · Peça nova com defeito · Outra peça: duto de secagem" (cada trecho é opcional).

const DEFECT = "Peça nova com defeito";
const REORDER = /^Repedido(?: \((.*?)\))?( · Peça nova com defeito)?(?: · Outra peça: ([\s\S]*))?$/;

export type ReorderReason = { part: string; defective: boolean; extra: string };

const oneLine = (v?: string | null) => (v ?? "").replace(/\s+/g, " ").trim();

export function buildReorderReason({ part, defective, extra }: { part?: string; defective?: boolean; extra?: string }): string {
    const code = oneLine(part);
    const other = oneLine(extra);
    let text = code ? `Repedido (${code})` : "Repedido";
    // Sem a peça escolhida não há o que marcar como defeituosa.
    if (defective && code) text += ` · ${DEFECT}`;
    if (other) text += ` · Outra peça: ${other}`;
    return text;
}

export function parseReorderReason(raw?: string | null): ReorderReason | null {
    const m = (raw ?? "").trim().match(REORDER);
    return m ? { part: (m[1] ?? "").trim(), defective: !!m[2], extra: (m[3] ?? "").trim() } : null;
}

/** O trecho da pendência onde procurar os códigos das peças que vieram com defeito ("" quando nenhuma). */
export function defectivePartsText(raw?: string | null): string {
    const text = (raw ?? "").trim();
    const reorder = parseReorderReason(text);
    if (reorder) return reorder.defective ? reorder.part : "";
    return text.toLowerCase().includes(DEFECT.toLowerCase()) ? text : "";
}

/** Como a pendência aparece no texto da OS: o código ganha o rótulo "Peça:". */
export function pendingLabel(raw?: string | null): string {
    const text = (raw ?? "").trim();
    const reorder = parseReorderReason(text);
    if (reorder) return reorder.part ? text.replace("Repedido (", "Repedido (Peça: ") : text;
    const m = text.match(/^(Peça nova com defeito) \((.+)\)$/);
    return m ? `${m[1]} (Peça: ${m[2]})` : text;
}
