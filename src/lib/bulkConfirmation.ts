// Envio da confirmação de visita para a rota toda: quem recebe e por que alguém fica de fora.
// Só lógica pura (sem rede), para ser testada à parte.

import type { RouteStop } from "./data";
import { isMobile, parsePhones } from "./externalOrders";
import { chatwootTemplateValues, messageStatusOf, serviceTypeOf, visitKindOf, type VisitKind } from "./routeConfirmation";

export type BulkPhone = { telefone: string | null; telefones: string[] } | null | undefined;

export type BulkRow = {
    os: string;
    name: string;
    /** Celular que vai receber (DDD + número), o primeiro celular da OS. */
    phone: string | null;
    date: string;
    period: string;
    /** Tipo de serviço (IH, RH...); "" = não informado. */
    serviceType: string;
    /** Aviso sugerido pela parada (visita técnica ou coleta/troca). */
    kind: VisitKind;
    /** Por que fica de fora; null = pode enviar. */
    skip: null | "realocada" | "ja_enviada" | "confirmada" | "sem_celular" | "falta_data" | "repetida";
};

export const BULK_SKIP_LABEL: Record<NonNullable<BulkRow["skip"]>, string> = {
    realocada: "realocada para outra rota",
    ja_enviada: "mensagem já enviada",
    confirmada: "já confirmada",
    sem_celular: "sem celular na OS",
    falta_data: "falta data ou período na parada",
    repetida: "OS repetida na rota",
};

/** Linhas do envio em massa, na ordem da rota. `phones` = telefones por OS (undefined = ainda carregando). */
export function bulkRows(stops: RouteStop[], phones: Record<string, BulkPhone>, typeOf: (stop: RouteStop) => string = serviceTypeOf): BulkRow[] {
    const seen = new Set<string>();
    return stops.map(stop => {
        const os = String(stop.serviceOrder || "").trim();
        const [, date, period] = chatwootTemplateValues(stop).map(v => v.value);
        const data = phones[os];
        const list = data ? parsePhones(data.telefones?.length ? data.telefones.join(" / ") : data.telefone) : [];
        const phone = list.find(isMobile) ?? null;
        const status = messageStatusOf(stop);
        const serviceType = typeOf(stop);
        const skip: BulkRow["skip"] =
            stop.isReallocated ? "realocada"
            : seen.has(os) ? "repetida"
            : status === "confirmed" ? "confirmada"
            : status === "sent" ? "ja_enviada"
            : !date || !period ? "falta_data"
            : !phone ? "sem_celular"
            : null;
        seen.add(os);
        return { os, name: stop.consumerName || "", phone, date: date || "", period: period || "", serviceType, kind: visitKindOf(stop, serviceType), skip };
    }).filter(r => r.os);
}
