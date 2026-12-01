// Dados completos de uma parada (OS) de rota para a tela de detalhes: monta só os campos preenchidos,
// com endereço e previsão já formatados. A planilha traz muita coisa que o resumo do cartão não mostra.

import type { RouteStop } from "./data";

export type StopDetailField = { label: string; value: string; mono?: boolean; wide?: boolean };

const STOP_TYPE_LABEL = { padrao: "Padrão", coleta: "Coleta", entrega: "Entrega" } as const;
const COLLECTION_LABEL = { reparo: "Reparo", rma: "RMA", eco: "ECO", descarte: "Descarte" } as const;

const clean = (v?: string | null) => (v ?? "").toString().trim();
// Data "vazia" da planilha (00/00/0000)
const isEmptyDate = (v: string) => !v || /^0{1,2}\/0{1,2}\/0{2,4}$/.test(v);

export function stopDetailFields(stop: RouteStop): StopDetailField[] {
    const city = [clean(stop.city), clean(stop.state).toUpperCase()].filter(Boolean).join(" / ");
    const address = [clean(stop.addressDetails), clean(stop.neighborhood), city].filter(Boolean).join(", ");
    const visit = clean(stop.firstVisitDate);
    const forecast = [isEmptyDate(visit) ? "" : visit, clean(stop.turn)].filter(Boolean).join(" - ");

    const fields: StopDetailField[] = [
        { label: "Cliente", value: clean(stop.consumerName), wide: true },
        { label: "Endereço", value: address, wide: true },
        { label: "CEP", value: clean(stop.zipCode), mono: true },
        { label: "Produto", value: [clean(stop.model), clean(stop.productType)].filter(Boolean).join(" · "), wide: true },
        { label: "ASC Job", value: clean(stop.ascJobNumber), mono: true },
        { label: "TS", value: clean(stop.ts) },
        { label: "Garantia", value: clean(stop.warrantyType) },
        { label: "Tipo da parada", value: STOP_TYPE_LABEL[stop.stopType || "padrao"] },
        { label: "Tipo de coleta", value: stop.collectionType ? COLLECTION_LABEL[stop.collectionType] : "" },
        { label: "Previsão", value: forecast },
        { label: "Solicitada em", value: clean(stop.requestDate) },
        { label: "TAT", value: clean(stop.tat) },
        { label: "Status ASC", value: clean(stop.statusComment), wide: true },
        { label: "Peça trocada", value: clean(stop.replacedPart), wide: true },
        { label: "Observações", value: clean(stop.observations), wide: true },
        { label: "Anotação da equipe", value: clean(stop.deliveryNote), wide: true },
    ];
    return fields.filter(f => f.value);
}

/** Peças da parada em texto curto, uma por linha: "CÓDIGO x2 · descrição (rastreio XYZ)". */
export function stopPartLines(stop: RouteStop): string[] {
    return (stop.parts || []).map(p => {
        const desc = clean(p.description);
        const track = clean(p.trackingCode);
        return `${p.code} x${p.quantity}${desc ? ` · ${desc}` : ""}${track ? ` (rastreio ${track})` : ""}`;
    });
}
