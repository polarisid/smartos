/**
 * Relatórios de Coleta e de Troca RMA.
 *  - Produto antigo (do cliente): frontal, traseira e etiqueta serial (a etiqueta é lida para preencher modelo e série).
 *  - Kit novo (só na troca, quando houver): frontal, traseira e serial do kit.
 *  - Documentos: nota fiscal e carta de troca, cada um em foto ou PDF.
 * Um PDF anexado é guardado como um item da mesma lista de fotos, na mesma categoria, só que com arquivo .pdf.
 *
 * As categorias antigas "rma_novo"/"rma_antigo" (relatórios feitos antes dessa versão) continuam sendo exibidas.
 */

export const RMA_NEW_CATEGORY = "rma_novo";
export const RMA_OLD_CATEGORY = "rma_antigo";

export const RMA_CATEGORY_LABELS: Record<string, string> = {
    [RMA_NEW_CATEGORY]: "Produto novo",
    [RMA_OLD_CATEGORY]: "Produto antigo",
};

/** Categorias do relatório RMA, na ordem em que aparecem. */
export const RMA_CATEGORIES = [RMA_NEW_CATEGORY, RMA_OLD_CATEGORY];

export type PhotoSlotDef = { key: string; label: string };

/** Fotos pedidas do produto antigo (coleta e troca RMA). */
export const OLD_PRODUCT_SLOTS: PhotoSlotDef[] = [
    { key: "antigo_frontal", label: "Frontal" },
    { key: "antigo_traseira", label: "Traseira" },
    { key: "antigo_serial", label: "Serial" },
];
/** Fotos do kit novo (troca RMA, quando houver). */
export const NEW_PRODUCT_SLOTS: PhotoSlotDef[] = [
    { key: "novo_frontal", label: "Frontal" },
    { key: "novo_traseira", label: "Traseira" },
    { key: "novo_serial", label: "Serial" },
];
export const OLD_SERIAL_CATEGORY = "antigo_serial";
export const NEW_SERIAL_CATEGORY = "novo_serial";
export const INVOICE_CATEGORY = "nota_fiscal";
export const EXCHANGE_LETTER_CATEGORY = "carta_troca";

/** Documentos que aceitam foto ou PDF. */
export const DOCUMENT_CATEGORIES = [INVOICE_CATEGORY, EXCHANGE_LETTER_CATEGORY];

/** Nomes das categorias da coleta/troca, para telas, ZIP e avisos. */
export const EXCHANGE_CATEGORY_LABELS: Record<string, string> = {
    ...RMA_CATEGORY_LABELS,
    ...Object.fromEntries(OLD_PRODUCT_SLOTS.map(s => [s.key, `Produto antigo - ${s.label}`])),
    ...Object.fromEntries(NEW_PRODUCT_SLOTS.map(s => [s.key, `Kit novo - ${s.label}`])),
    [INVOICE_CATEGORY]: "Nota fiscal",
    [EXCHANGE_LETTER_CATEGORY]: "Carta de troca",
};

/** A categoria é de coleta/troca RMA (e não de reparo/visita)? Inclui as categorias antigas do RMA. */
export const isRmaCategory = (category: string) => Object.prototype.hasOwnProperty.call(EXCHANGE_CATEGORY_LABELS, category);

export type ReportKind = "reparo" | "visita" | "rma" | "coleta";

/** A foto/PDF pertence ao tipo de relatório? Ao trocar o tipo, o que era de outro tipo não segue junto. */
export function categoryBelongsToType(category: string, type: ReportKind | undefined): boolean {
    if (type === "rma") return isRmaCategory(category);
    if (type === "coleta") return category === INVOICE_CATEGORY || OLD_PRODUCT_SLOTS.some(s => s.key === category);
    return !isRmaCategory(category);
}

/** Limite de um PDF anexado (o envio acontece por sinal de celular e o PDF vai junto do relatório). */
export const MAX_PDF_ATTACHMENT_BYTES = 15 * 1024 * 1024;

type MaybeFile = { type?: string; name?: string } | null | undefined;

/** O item é um PDF anexado (e não uma foto)? Vale para o arquivo local e para o já enviado (pelo caminho/endereço). */
export function isPdfAttachment(item: { path?: string; url?: string; file?: MaybeFile }): boolean {
    if (item.file) return item.file.type === "application/pdf" || /\.pdf$/i.test(item.file.name || "");
    const where = (item.path || item.url || "").split("?")[0];
    return /\.pdf$/i.test(where);
}

/** Nome para mostrar de um PDF anexado: o do arquivo local, ou o final do caminho no armazenamento. */
export function attachmentDisplayName(item: { path?: string; url?: string; file?: MaybeFile }): string {
    if (item.file?.name) return item.file.name;
    const last = (item.path || item.url || "").split("?")[0].split("/").pop() || "documento.pdf";
    try { return decodeURIComponent(last); } catch { return last; }
}
