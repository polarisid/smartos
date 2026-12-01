// OS abertas que vêm do outro sistema (outro Supabase): telefone para contato e conferência com o SmartOS.
// Só lógica pura (sem rede), para ser testada à parte.

import type { SheetDef } from "./spreadsheetXml";

/** Número da OS só com dígitos (o outro sistema e o SmartOS às vezes diferem em espaços/zeros à esquerda). */
export function normalizeOs(s?: string | null): string {
    return String(s ?? "").replace(/\D/g, "").replace(/^0+/, "");
}

/**
 * Telefones de um texto (pode ter mais de um: "79 99999-0000 / 79 98888-1111"), só com DDD + número (10 ou 11 dígitos),
 * sem repetir. Tira o 55 do país e zeros à esquerda (ex.: 079...). Texto sem telefone válido devolve lista vazia.
 */
export function parsePhones(raw?: string | null): string[] {
    const out: string[] = [];
    for (const part of String(raw ?? "").split(/[;,/|]|\s+e\s+/i)) {
        let d = part.replace(/\D/g, "").replace(/^0+/, "");
        if ((d.length === 12 || d.length === 13) && d.startsWith("55")) d = d.slice(2);
        if ((d.length === 10 || d.length === 11) && !out.includes(d)) out.push(d);
    }
    return out;
}

/** "(79) 99999-0000" ou "(79) 3333-0000". */
export function formatPhone(national: string): string {
    const d = national.replace(/\D/g, "");
    if (d.length === 11) return `(${d.slice(0, 2)}) ${d.slice(2, 7)}-${d.slice(7)}`;
    if (d.length === 10) return `(${d.slice(0, 2)}) ${d.slice(2, 6)}-${d.slice(6)}`;
    return national;
}

export const telHref = (national: string): string => `tel:+55${national.replace(/\D/g, "")}`;

/** Link do WhatsApp (abre a conversa; a mensagem é opcional). Celular tem 11 dígitos; fixo (10) também abre, mas pode não ter WhatsApp. */
export function whatsappHref(national: string, message?: string): string {
    const base = `https://wa.me/55${national.replace(/\D/g, "")}`;
    return message ? `${base}?text=${encodeURIComponent(message)}` : base;
}

/** Celular tem 9 depois do DDD (11 dígitos). */
export const isMobile = (national: string): boolean => national.length === 11 && national[2] === "9";

export type OpenOrder = {
    os: string;
    status?: string;
    reason?: string;
    customer?: string;
    city?: string;
    neighborhood?: string;
    model?: string;
    agingDays?: number;
    engineer?: string;
    serviceType?: string;
    requestDate?: string;
    phone?: string;
};

export type Situation = "sem_rota" | "em_rota" | "lancada";

export const SITUATION_LABEL: Record<Situation, string> = {
    sem_rota: "Sem rota nem atendimento",
    em_rota: "Em rota",
    lancada: "Atendimento lançado",
};

export type ReconciledOrder = OpenOrder & { situation: Situation; routeName?: string };

/**
 * Cruza as OS abertas no outro sistema com o SmartOS. Atendimento lançado vale mais que rota
 * (a OS já foi atendida aqui, mas continua aberta lá); depois vem "em rota"; sem nenhum dos dois, a OS está solta.
 * `launched`: números de OS com atendimento lançado. `inRoute`: número da OS -> nome da rota ativa onde está.
 */
export function reconcileOrders(
    open: OpenOrder[],
    launched: Iterable<string>,
    inRoute: Map<string, string>,
): { rows: ReconciledOrder[]; counts: Record<Situation, number> } {
    const done = new Set(Array.from(launched, normalizeOs));
    const routes = new Map(Array.from(inRoute, ([k, v]) => [normalizeOs(k), v]));
    const counts: Record<Situation, number> = { sem_rota: 0, em_rota: 0, lancada: 0 };
    const rows = open.map((o): ReconciledOrder => {
        const key = normalizeOs(o.os);
        const situation: Situation = done.has(key) ? "lancada" : routes.has(key) ? "em_rota" : "sem_rota";
        counts[situation]++;
        return { ...o, situation, routeName: routes.get(key) };
    });
    // Mais antigas primeiro dentro de cada situação (mais dias pendentes no topo).
    rows.sort((a, b) => (b.agingDays ?? -1) - (a.agingDays ?? -1));
    return { rows, counts };
}

const SITUATION_TONE = { sem_rota: "red", em_rota: "blue", lancada: "amber" } as const;

export function reconciliationSheet(rows: ReconciledOrder[]): SheetDef {
    return {
        name: "OS abertas",
        headers: ["OS", "Situação no SmartOS", "Rota", "Status no outro sistema", "Motivo", "Dias pendente", "Cliente", "Telefone", "Cidade", "Bairro", "Modelo", "Técnico lá"],
        widths: [14, 24, 22, 22, 24, 12, 28, 18, 16, 18, 20, 22],
        rows: rows.map(r => ({
            values: [
                r.os, SITUATION_LABEL[r.situation], r.routeName ?? "", r.status ?? "", r.reason ?? "", r.agingDays ?? "",
                r.customer ?? "", parsePhones(r.phone).map(formatPhone).join(" / ") || (r.phone ?? ""), r.city ?? "", r.neighborhood ?? "", r.model ?? "", r.engineer ?? "",
            ],
            tone: SITUATION_TONE[r.situation],
        })),
    };
}
