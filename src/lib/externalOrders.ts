// OS abertas que vêm do outro sistema (outro Supabase): telefone para contato e conferência com o SmartOS.
// Só lógica pura (sem rede), para ser testada à parte.

import type { RoutePart, RouteStop } from "./data";
import type { SheetDef } from "./spreadsheetXml";

/**
 * Tipos de serviço do GSPN que o SmartOS não trabalha: ficam de fora da lista de OS abertas, da conferência e da montagem
 * de rota. CI = Carry-In (o cliente leva o aparelho à assistência). Para incluir/excluir um tipo, mude só esta lista.
 */
export const EXCLUDED_SERVICE_TYPES = ["CI"];

/** Filtro PostgREST (.or) que tira os tipos excluídos e mantém as OS sem tipo preenchido. */
export const serviceTypeFilter = (): string => `service_type.is.null,service_type.not.in.(${EXCLUDED_SERVICE_TYPES.join(",")})`;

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

/** Um celular digitado à mão (com ou sem máscara e 55). Inválido, fixo ou mais de um número = null. */
export function parseMobile(raw?: string | null): string | null {
    const phones = parsePhones(raw);
    return phones.length === 1 && isMobile(phones[0]) ? phones[0] : null;
}

/** Junta o celular adicionado à mão aos números do outro sistema, sem repetir. */
export function withManualPhone<T extends { phones: string[]; raw: string | null }>(found: T | undefined, manual: string) {
    const phones = found?.phones ?? [];
    return { ...found, raw: found?.raw ?? null, phones: phones.includes(manual) ? phones : [...phones, manual], manual };
}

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
    /** Garantia no GSPN (coluna in_out_warranty_flag): LP = em garantia, OW = fora de garantia. */
    warranty?: string;
    requestDate?: string;
    /** Último agendamento da OS no GSPN (texto como vem lá: "2/12/26", "30/11/2026", "00/00/0000" = sem). */
    appointmentDate?: string;
    /** Data da 1ª visita no GSPN (mesmo formato). */
    firstVisitDate?: string;
    /** Peças da OS no GSPN (até 10). */
    parts?: OrderPart[];
    phone?: string;
};

export type OrderPart = { code: string; description?: string; quantity?: number };

export type Situation = "sem_rota" | "em_rota" | "lancada";

export const SITUATION_LABEL: Record<Situation, string> = {
    sem_rota: "Sem rota nem atendimento",
    em_rota: "Em rota",
    lancada: "Atendimento lançado",
};

/** visitIso = data da visita no GSPN (último agendamento; sem ele, a 1ª visita). lateDays = dias de atraso (data já passou e a OS segue aberta); 0 = em dia; null = sem data. */
export type ReconciledOrder = OpenOrder & { situation: Situation; routeName?: string; visitIso: string | null; lateDays: number | null };

/**
 * Cruza as OS abertas no outro sistema com o SmartOS. Atendimento lançado vale mais que rota
 * (a OS já foi atendida aqui, mas continua aberta lá); depois vem "em rota"; sem nenhum dos dois, a OS está solta.
 * `launched`: números de OS com atendimento lançado. `inRoute`: número da OS -> nome da rota ativa onde está.
 */
export function reconcileOrders(
    open: OpenOrder[],
    launched: Iterable<string>,
    inRoute: Map<string, string>,
    now: Date = new Date(),
): { rows: ReconciledOrder[]; counts: Record<Situation, number> } {
    const today = localTodayIso(now);
    const done = new Set(Array.from(launched, normalizeOs));
    const routes = new Map(Array.from(inRoute, ([k, v]) => [normalizeOs(k), v]));
    const counts: Record<Situation, number> = { sem_rota: 0, em_rota: 0, lancada: 0 };
    const rows = open.map((o): ReconciledOrder => {
        const key = normalizeOs(o.os);
        const situation: Situation = done.has(key) ? "lancada" : routes.has(key) ? "em_rota" : "sem_rota";
        counts[situation]++;
        const visitIso = gspnVisitIso(o);
        return { ...o, situation, routeName: routes.get(key), visitIso, lateDays: lateDaysOf(visitIso, today) };
    });
    // Mais antigas primeiro dentro de cada situação (mais dias pendentes no topo).
    rows.sort((a, b) => (b.agingDays ?? -1) - (a.agingDays ?? -1));
    return { rows, counts };
}

const SITUATION_TONE = { sem_rota: "red", em_rota: "blue", lancada: "amber" } as const;

export function reconciliationSheet(rows: ReconciledOrder[]): SheetDef {
    return {
        name: "OS abertas",
        headers: ["OS", "Situação no SmartOS", "Rota", "Tipo de serviço", "Status no outro sistema", "Sub-status", "Dias pendente", "Cliente", "Telefone", "Cidade", "Bairro", "Modelo", "Peças", "Técnico lá", "Agendamento (GSPN)", "Atraso (dias)"],
        widths: [14, 24, 22, 12, 22, 26, 12, 28, 18, 16, 18, 20, 30, 22, 18, 12],
        rows: rows.map(r => ({
            values: [
                r.os, SITUATION_LABEL[r.situation], r.routeName ?? "", r.serviceType ?? "", r.status ?? "", r.reason ?? "", r.agingDays ?? "",
                r.customer ?? "", parsePhones(r.phone).map(formatPhone).join(" / ") || (r.phone ?? ""), r.city ?? "", r.neighborhood ?? "", r.model ?? "", partsText(r.parts), r.engineer ?? "", isoToBr(r.visitIso), r.lateDays ? r.lateDays : "",
            ],
            tone: SITUATION_TONE[r.situation],
        })),
    };
}

/** Quanto tempo o telefone guardado no SmartOS vale sem ir conferir no outro sistema (a rotina diária também atualiza). */
export const CONTACT_FRESH_MS = 2 * 24 * 60 * 60 * 1000;

/** Telefone guardado ainda serve? OS já fechada lá não muda mais; as abertas valem por 2 dias. */
export function isContactFresh(entry: { closed?: boolean; syncedAt: number }, now: number = Date.now()): boolean {
    return !!entry.closed || now - entry.syncedAt < CONTACT_FRESH_MS;
}

/** OS que estavam abertas na cópia e já não aparecem entre as abertas do outro sistema: devem ser marcadas como fechadas. */
export function osToClose(cachedOpen: string[], currentOpen: Iterable<string>): string[] {
    const now = new Set(currentOpen);
    return cachedOpen.filter(os => !now.has(os));
}

// ---------------------------------------------------------------------------------------------------------------------
// Datas do GSPN x datas das paradas nas rotas

/** Data do GSPN ("dd/mm/aaaa" ou "d/m/aa", às vezes "00/00/0000" = sem data) como "aaaa-mm-dd". Inválida ou vazia = null. */
export function parseGspnDate(text?: string | null): string | null {
    const m = /(\d{1,2})\/(\d{1,2})\/(\d{2,4})/.exec(String(text ?? ""));
    if (!m) return null;
    const day = Number(m[1]);
    const month = Number(m[2]);
    const year = m[3].length <= 2 ? 2000 + Number(m[3]) : Number(m[3]);
    if (!day || !month || month > 12 || day > 31 || year < 2000) return null;
    const d = new Date(Date.UTC(year, month - 1, day));
    if (d.getUTCMonth() !== month - 1 || d.getUTCDate() !== day) return null;
    return `${year}-${String(month).padStart(2, "0")}-${String(day).padStart(2, "0")}`;
}

/** Hoje (data local do aparelho) como "aaaa-mm-dd". */
export function localTodayIso(now: Date = new Date()): string {
    return `${now.getFullYear()}-${String(now.getMonth() + 1).padStart(2, "0")}-${String(now.getDate()).padStart(2, "0")}`;
}

/** Data da visita no GSPN: o último agendamento; sem ele, a 1ª visita. */
export function gspnVisitIso(o: { appointmentDate?: string; firstVisitDate?: string }): string | null {
    return parseGspnDate(o.appointmentDate) ?? parseGspnDate(o.firstVisitDate);
}

/** Dias de atraso da data em relação a hoje: 0 se é hoje ou futura, null se não há data. */
export function lateDaysOf(iso: string | null | undefined, todayIso: string): number | null {
    if (!iso) return null;
    const diff = dayNumber(todayIso) - dayNumber(iso);
    return diff > 0 ? diff : 0;
}

/** "aaaa-mm-dd" -> "dd/mm/aaaa". */
export const isoToBr = (iso?: string | null): string => (iso ? iso.split("-").reverse().join("/") : "");

const dayNumber = (iso: string) => Math.round(Date.parse(`${iso}T00:00:00Z`) / 86400000);

export type DateCheckStatus = "ok" | "diferente" | "sem_agendamento" | "sem_data_rota" | "fora_do_gspn";

export const DATE_CHECK_LABEL: Record<DateCheckStatus, string> = {
    ok: "Bate com o GSPN",
    diferente: "Data diferente",
    sem_agendamento: "Sem data no GSPN",
    sem_data_rota: "Sem data na rota",
    fora_do_gspn: "Não está aberta no GSPN",
};

export type StopForCheck = { os: string; routeName: string; routeDate?: string; technicianName?: string; stopDate?: string; city?: string; consumer?: string };

export type DateCheckRow = StopForCheck & {
    stopIso: string | null;
    gspnIso: string | null;
    /** Dias de atraso: a data da visita (a do GSPN; sem ela, a da rota) já passou e a OS segue aberta no GSPN. 0 = em dia; null = sem data ou fora do GSPN. */
    lateDays: number | null;
    /** Data da 1ª visita no GSPN (aaaa-mm-dd), para ordenar. */
    firstIso: string | null;
    /** Qual data do GSPN foi usada na comparação: o último agendamento; se não houver, a 1ª visita. */
    gspnField: "agendamento" | "primeira_visita" | null;
    appointment?: string;
    firstVisit?: string;
    gspnStatus?: string;
    /** Tipo de serviço, sub-status e peças da OS no GSPN (para filtrar). */
    serviceType?: string;
    reason?: string;
    parts?: OrderPart[];
    /** Dias de diferença (rota menos GSPN): positivo = a rota está depois do que está no GSPN. */
    diffDays: number | null;
    status: DateCheckStatus;
};

/**
 * Confere a data de cada parada das rotas com o GSPN. Vale o último agendamento do GSPN; sem ele, a data da 1ª visita.
 * "Sem data no GSPN" não é erro de data, mas mostra OS que está na rota e ainda não foi agendada lá.
 */
export function checkStopDates(stops: StopForCheck[], open: OpenOrder[], now: Date = new Date()): { rows: DateCheckRow[]; counts: Record<DateCheckStatus, number> } {
    const today = localTodayIso(now);
    const byOs = new Map(open.map(o => [normalizeOs(o.os), o]));
    const counts: Record<DateCheckStatus, number> = { ok: 0, diferente: 0, sem_agendamento: 0, sem_data_rota: 0, fora_do_gspn: 0 };
    const rows = stops.map((st): DateCheckRow => {
        const g = byOs.get(normalizeOs(st.os));
        const stopIso = parseGspnDate(st.stopDate);
        const appIso = parseGspnDate(g?.appointmentDate);
        const firstIso = parseGspnDate(g?.firstVisitDate);
        const gspnIso = appIso ?? firstIso;
        const gspnField = appIso ? "agendamento" : firstIso ? "primeira_visita" : null;
        let status: DateCheckStatus;
        if (!g) status = "fora_do_gspn";
        else if (!gspnIso) status = "sem_agendamento";
        else if (!stopIso) status = "sem_data_rota";
        else status = stopIso === gspnIso ? "ok" : "diferente";
        counts[status]++;
        return {
            ...st, stopIso, gspnIso, gspnField, appointment: g?.appointmentDate, firstVisit: g?.firstVisitDate, gspnStatus: g?.status, serviceType: g?.serviceType, reason: g?.reason, parts: g?.parts,
            diffDays: stopIso && gspnIso ? dayNumber(stopIso) - dayNumber(gspnIso) : null, status,
            firstIso, lateDays: g ? lateDaysOf(gspnIso ?? stopIso, today) : null,
        };
    });
    // Diferentes primeiro (maior diferença no topo), depois os sem data, e por último o que bate.
    const rank: Record<DateCheckStatus, number> = { diferente: 0, sem_data_rota: 1, sem_agendamento: 2, fora_do_gspn: 3, ok: 4 };
    rows.sort((a, b) => rank[a.status] - rank[b.status] || Math.abs(b.diffDays ?? 0) - Math.abs(a.diffDays ?? 0));
    return { rows, counts };
}

const DATE_TONE = { ok: "green", diferente: "red", sem_agendamento: "amber", sem_data_rota: "amber", fora_do_gspn: "blue" } as const;

export function dateCheckSheet(rows: DateCheckRow[]): SheetDef {
    return {
        name: "Datas rota x GSPN",
        headers: ["OS", "Rota", "Técnico", "Data na rota", "Agendamento no GSPN", "1ª visita no GSPN", "Diferença (dias)", "Situação", "Tipo de serviço", "Status no GSPN", "Sub-status", "Peças", "Cliente", "Cidade", "Atraso (dias)"],
        widths: [14, 24, 20, 14, 18, 16, 14, 24, 12, 22, 26, 30, 28, 16, 12],
        rows: rows.map(r => ({
            values: [r.os, r.routeName, r.technicianName ?? "", r.stopDate ?? "", r.appointment ?? "", r.firstVisit ?? "", r.diffDays ?? "", DATE_CHECK_LABEL[r.status], r.serviceType ?? "", r.gspnStatus ?? "", r.reason ?? "", partsText(r.parts), r.consumer ?? "", r.city ?? "", r.lateDays ? r.lateDays : ""],
            tone: DATE_TONE[r.status],
        })),
    };
}

// ---------------------------------------------------------------------------------------------------------------------
// Roteirizar com as OS que já estão no GSPN (nuvem): linha da tabela do outro sistema -> parada da rota

/** Peças de uma linha da tabela asc_* (colunas parts_no01..10), sem repetir o código. */
export function gspnParts(row: Record<string, unknown>): OrderPart[] {
    const text = (k: string) => String(row[k] ?? "").trim();
    const parts: OrderPart[] = [];
    for (let i = 1; i <= 10; i++) {
        const n = String(i).padStart(2, "0");
        const code = text(`parts_no${n}`);
        if (!code || parts.some(p => p.code === code)) continue;
        const qty = parseInt(text(`quantity${n}`), 10);
        parts.push({ code, description: text(`parts_description_${n}`), quantity: !isNaN(qty) && qty > 0 ? qty : 1 });
    }
    return parts;
}

/** Linha da tabela asc_* do outro sistema como a rota espera (mesmos campos que a planilha colada preenche). */
export function gspnRowToStop(row: Record<string, unknown>): RouteStop {
    const text = (k: string) => String(row[k] ?? "").trim();
    const parts: RoutePart[] = gspnParts(row).map(p => ({ code: p.code, description: p.description ?? "", quantity: p.quantity ?? 1, trackingCode: "" }));
    // Data da visita: o último agendamento; sem ele, a 1ª visita (como "dd/mm/aaaa", o formato que a rota usa).
    const visitIso = parseGspnDate(text("asc_last_appointment_date")) ?? parseGspnDate(text("col_1st_visit_date"));
    return {
        serviceOrder: text("service_order_no"),
        ascJobNumber: text("asc_job_no"),
        consumerName: text("nome_cliente"),
        city: text("cidade"),
        neighborhood: text("bairro"),
        state: text("estado"),
        zipCode: text("cep"),
        model: text("model"),
        turn: "",
        tat: text("pending_aging_days"),
        requestDate: text("request_date"),
        firstVisitDate: isoToBr(visitIso),
        ts: text("service_type"),
        warrantyType: text("in_out_warranty_flag"),
        productType: text("service_product_description") || text("service_product_code"),
        statusComment: text("status_comment"),
        parts,
        stopType: "padrao",
    } as RouteStop;
}

// ---------------------------------------------------------------------------------------------------------------------
// Filtros da Conferência: tipo de serviço, status, sub-status (motivo) e peças

/** Valor especial dos filtros para "campo vazio" (ex.: OS sem sub-status). */
export const NO_VALUE = "__none";

export type OrderFilters = {
    serviceType?: string;
    status?: string;
    /** Sub-status (coluna "reason" do GSPN). */
    reason?: string;
    /** "with" = só OS que têm peças; "without" = só as sem peças. */
    parts?: "with" | "without";
    /** Código ou descrição de peça (parte do texto, sem diferenciar maiúscula). */
    partText?: string;
};

export type FilterFields = { serviceType?: string; status?: string; reason?: string; parts?: OrderPart[] };

/** "BN94-1234A (x2)" de cada peça, separado por vírgula, para planilha e tela. */
export function partsText(parts?: OrderPart[]): string {
    return (parts ?? []).map(p => (p.quantity && p.quantity > 1 ? `${p.code} (x${p.quantity})` : p.code)).join(", ");
}

const same = (wanted: string | undefined, actual: string | undefined): boolean => {
    if (!wanted) return true;
    const a = (actual ?? "").trim();
    return wanted === NO_VALUE ? a === "" : a === wanted;
};

export function matchesOrderFilters(f: OrderFilters, o: FilterFields): boolean {
    if (!same(f.serviceType, o.serviceType) || !same(f.status, o.status) || !same(f.reason, o.reason)) return false;
    const n = o.parts?.length ?? 0;
    if (f.parts === "with" && n === 0) return false;
    if (f.parts === "without" && n > 0) return false;
    const q = (f.partText ?? "").trim().toLowerCase();
    if (q && !(o.parts ?? []).some(p => p.code.toLowerCase().includes(q) || (p.description ?? "").toLowerCase().includes(q))) return false;
    return true;
}

/** Valores distintos de um campo com a quantidade de OS de cada um (maior primeiro; vazio vira NO_VALUE). */
export function facetCounts(values: Array<string | undefined>): { value: string; count: number }[] {
    const map = new Map<string, number>();
    for (const v of values) {
        const k = (v ?? "").trim() || NO_VALUE;
        map.set(k, (map.get(k) ?? 0) + 1);
    }
    return Array.from(map, ([value, count]) => ({ value, count })).sort((a, b) => b.count - a.count || a.value.localeCompare(b.value));
}

/** Quantos filtros estão ligados (para o botão "Limpar filtros"). */
export function activeFilterCount(f: OrderFilters): number {
    return [f.serviceType, f.status, f.reason, f.parts, (f.partText ?? "").trim()].filter(Boolean).length;
}

// ---------------------------------------------------------------------------------------------------------------------
// Ordenação por coluna

export type SortDir = "asc" | "desc";

/** Ordena por um valor (texto ou número). Vazio vai sempre para o fim, nos dois sentidos. Estável. */
export function sortBy<T>(rows: T[], get: (row: T) => string | number | null | undefined, dir: SortDir): T[] {
    const sign = dir === "asc" ? 1 : -1;
    return rows
        .map((row, i) => ({ row, i, v: get(row) }))
        .sort((a, b) => {
            const ae = a.v === null || a.v === undefined || a.v === "";
            const be = b.v === null || b.v === undefined || b.v === "";
            if (ae || be) return ae && be ? a.i - b.i : ae ? 1 : -1;
            const c = typeof a.v === "number" && typeof b.v === "number"
                ? a.v - b.v
                : String(a.v).localeCompare(String(b.v), "pt-BR", { numeric: true, sensitivity: "base" });
            return c !== 0 ? sign * c : a.i - b.i;
        })
        .map(x => x.row);
}

/** Clique no cabeçalho: sem ordem -> crescente -> decrescente -> sem ordem. */
export function nextSort<K extends string>(current: { key: K; dir: SortDir } | null, key: K): { key: K; dir: SortDir } | null {
    if (!current || current.key !== key) return { key, dir: "asc" };
    return current.dir === "asc" ? { key, dir: "desc" } : null;
}
