// Acompanhamento das OS abertas na Conferência de OS: tratativas, idade, filtros extras e os números do painel.
// Só lógica pura (imports relativos), para os testes carregarem direto.
import { isMobile, localTodayIso, normalizeOs, parseGspnDate, parsePhones, NO_VALUE } from "./externalOrders";
import { QUEUES, type Queue, type QueueRow } from "./osQueue";

// ---------------------------------------------------------------- Tratativas

export type TreatmentKind = "contato" | "sem_resposta" | "reagendado" | "aguardando_peca" | "aguardando_cliente" | "finalizada" | "outro";

export const TREATMENT_KINDS: { key: TreatmentKind; label: string }[] = [
    { key: "contato", label: "Falei com o cliente" },
    { key: "sem_resposta", label: "Tentei, sem resposta" },
    { key: "reagendado", label: "Visita reagendada" },
    { key: "aguardando_peca", label: "Aguardando peça" },
    { key: "aguardando_cliente", label: "Aguardando o cliente" },
    { key: "finalizada", label: "Ordem baixada / finalizada" },
    { key: "outro", label: "Outra providência" },
];

export const treatmentLabel = (k: TreatmentKind): string => TREATMENT_KINDS.find(x => x.key === k)?.label ?? k;

export type OsTreatment = {
    id: string;
    osNumber: string;
    kind: TreatmentKind;
    note?: string;
    /** "aaaa-mm-dd" */
    nextContactDate?: string;
    createdAt: Date;
    createdByName?: string;
};

/** Dias sem tratativa a partir dos quais uma OS que pede ação conta como "parada". */
export const STALE_DAYS = 3;

/** Filas em que a OS espera alguém agir (em rota já está programada). */
export const ACTION_QUEUES: Queue[] = ["rota", "retorno", "data", "baixar"];
export const needsAction = (q: Queue): boolean => ACTION_QUEUES.includes(q);

/** Tratativas por número de OS, da mais nova para a mais antiga. */
export function treatmentsByOs(list: OsTreatment[]): Map<string, OsTreatment[]> {
    const map = new Map<string, OsTreatment[]>();
    for (const t of list) {
        const key = normalizeOs(t.osNumber);
        const arr = map.get(key);
        if (arr) arr.push(t); else map.set(key, [t]);
    }
    map.forEach(arr => arr.sort((a, b) => b.createdAt.getTime() - a.createdAt.getTime()));
    return map;
}

const dayNumber = (iso: string) => Math.round(Date.UTC(+iso.slice(0, 4), +iso.slice(5, 7) - 1, +iso.slice(8, 10)) / 86_400_000);
const daysBetween = (fromIso: string, toIso: string) => dayNumber(toIso) - dayNumber(fromIso);

export type ContactState = {
    last?: OsTreatment;
    /** Dias desde a última tratativa (null = nunca tratada). */
    daysSince: number | null;
    /** A data de próximo contato da última tratativa chegou (hoje ou passou). */
    due: boolean;
    /** Pede ação e está sem tratativa há STALE_DAYS dias ou mais (ou nunca foi tratada). */
    stale: boolean;
};

/**
 * Situação de contato de uma OS. Vale só o que foi registrado nesta abertura (a partir da solicitação no GSPN):
 * uma OS reaberta não herda a tratativa do ciclo anterior.
 */
export function contactState(row: Pick<QueueRow, "queue"> & { requestIso?: string | null }, history: OsTreatment[] | undefined, now: Date = new Date()): ContactState {
    const today = localTodayIso(now);
    const last = (history || []).find(t => !row.requestIso || localTodayIso(t.createdAt) >= row.requestIso);
    const daysSince = last ? daysBetween(localTodayIso(last.createdAt), today) : null;
    const due = !!last?.nextContactDate && last.nextContactDate <= today;
    // Baixada/finalizada: não há mais o que cobrar; some do GSPN na próxima sincronização.
    const stale = needsAction(row.queue) && last?.kind !== "finalizada" && (daysSince === null || daysSince >= STALE_DAYS);
    return { last, daysSince, due, stale };
}

// ---------------------------------------------------------------- Idade e atraso

export type AgeBucket = "0_7" | "8_15" | "16_30" | "31_mais" | "sem";

export const AGE_BUCKETS: { key: AgeBucket; label: string }[] = [
    { key: "0_7", label: "0 a 7 dias" },
    { key: "8_15", label: "8 a 15 dias" },
    { key: "16_30", label: "16 a 30 dias" },
    { key: "31_mais", label: "Mais de 30 dias" },
    { key: "sem", label: "Sem data" },
];

export function ageBucket(agingDays?: number | null): AgeBucket {
    if (agingDays == null || Number.isNaN(agingDays)) return "sem";
    if (agingDays <= 7) return "0_7";
    if (agingDays <= 15) return "8_15";
    if (agingDays <= 30) return "16_30";
    return "31_mais";
}

export type LateBand = "em_dia" | "1_3" | "4_7" | "8_mais" | "sem_data";

export const LATE_BANDS: { key: LateBand; label: string }[] = [
    { key: "em_dia", label: "Em dia" },
    { key: "1_3", label: "Atrasada 1 a 3 dias" },
    { key: "4_7", label: "Atrasada 4 a 7 dias" },
    { key: "8_mais", label: "Atrasada 8 dias ou mais" },
    { key: "sem_data", label: "Sem agendamento" },
];

export function lateBand(lateDays: number | null): LateBand {
    if (lateDays == null) return "sem_data";
    if (lateDays <= 0) return "em_dia";
    if (lateDays <= 3) return "1_3";
    if (lateDays <= 7) return "4_7";
    return "8_mais";
}

// ---------------------------------------------------------------- Filtros extras

export type ContactFilter = "nunca" | "parada" | "retornar";

export const CONTACT_FILTERS: { key: ContactFilter; label: string }[] = [
    { key: "nunca", label: "Nunca tratadas" },
    { key: "parada", label: `Tratadas, sem contato há ${STALE_DAYS}+ dias` },
    { key: "retornar", label: "Retornar contato (hoje ou vencido)" },
];

export type TrackFilters = {
    /** Técnico no GSPN (NO_VALUE = sem técnico). */
    engineer?: string;
    /** Nome da rota (NO_VALUE = sem rota). */
    route?: string;
    late?: LateBand;
    age?: AgeBucket;
    contact?: ContactFilter;
    /** Vindo do painel: "nunca"/"parada" contam só as filas que pedem ação, como o número do painel. No filtro manual, todas as filas. */
    actionOnly?: boolean;
    noPhone?: boolean;
    noMobile?: boolean;
    /** Tipos de serviço do GSPN (IH, SH, RH...); vazio = todos. NO_VALUE = sem tipo. */
    serviceTypes?: string[];
    /** Garantia no GSPN (LP, OW...); vazio = todas. NO_VALUE = sem garantia informada. */
    warranties?: string[];
    /** Status no GSPN; vazio = todos. NO_VALUE = sem status. */
    statuses?: string[];
    /** Sub-status (reason) no GSPN; vazio = todos. NO_VALUE = sem sub-status. */
    reasons?: string[];
};

export const trackFilterCount = (f: TrackFilters): number =>
    [f.engineer, f.route, f.late, f.age, f.contact, f.noPhone || undefined, f.noMobile || undefined, f.serviceTypes?.length ? "x" : undefined,
        f.warranties?.length ? "x" : undefined, f.statuses?.length ? "x" : undefined, f.reasons?.length ? "x" : undefined].filter(v => v !== undefined && v !== "").length;

/** Linha da fila com o que o acompanhamento precisa já calculado. */
export type TrackedRow = QueueRow & { contact: ContactState; age: AgeBucket };

export function matchesTrackFilters(f: TrackFilters, r: TrackedRow): boolean {
    const blank = (v?: string | null) => (v ?? "").trim() || NO_VALUE;
    if (f.engineer && blank(r.engineer) !== f.engineer) return false;
    if (f.route && blank(r.route?.name) !== f.route) return false;
    if (f.late && lateBand(r.lateDays) !== f.late) return false;
    if (f.age && r.age !== f.age) return false;
    if ((f.contact === "nunca" || f.contact === "parada") && f.actionOnly && !needsAction(r.queue)) return false;
    if (f.contact === "nunca" && r.contact.last) return false;
    if (f.contact === "parada" && !(r.contact.last && r.contact.last.kind !== "finalizada" && (r.contact.daysSince ?? 0) >= STALE_DAYS)) return false;
    if (f.contact === "retornar" && !r.contact.due) return false;
    const phones = parsePhones(r.phone);
    if (f.noPhone && phones.length > 0) return false;
    if (f.noMobile && phones.some(isMobile)) return false;
    if (f.serviceTypes?.length && !f.serviceTypes.includes((r.serviceType ?? "").trim().toUpperCase() || NO_VALUE)) return false;
    if (f.warranties?.length && !f.warranties.includes((r.warranty ?? "").trim().toUpperCase() || NO_VALUE)) return false;
    if (f.statuses?.length && !f.statuses.includes(blank(r.status))) return false;
    if (f.reasons?.length && !f.reasons.includes(blank(r.reason))) return false;
    return true;
}

export function trackRows(rows: QueueRow[], byOs: Map<string, OsTreatment[]>, now: Date = new Date()): TrackedRow[] {
    return rows.map(r => ({
        ...r,
        age: ageBucket(r.agingDays),
        contact: contactState({ queue: r.queue, requestIso: parseGspnDate(r.requestDate) }, byOs.get(normalizeOs(r.os)), now),
    }));
}

// ---------------------------------------------------------------- Painel

export type GroupStat = { key: string; label: string; total: number; late: number; over30: number; stale: number };

export type TrackingSummary = {
    total: number;
    needAction: number;
    late: number;
    over30: number;
    avgAging: number | null;
    neverTreated: number;
    /** Pedem ação, já foram tratadas e estão sem tratativa há STALE_DAYS+ dias. */
    stale: number;
    due: number;
    treatedToday: number;
    /** fila -> faixa de idade -> quantidade */
    matrix: Record<Queue, Record<AgeBucket, number>>;
    byEngineer: GroupStat[];
    byCity: GroupStat[];
    byStatus: GroupStat[];
    /** Tratativas por pessoa nos últimos 7 dias. */
    byUser: { name: string; today: number; week: number }[];
};

function groupStats(rows: TrackedRow[], keyOf: (r: TrackedRow) => string | undefined, empty: string): GroupStat[] {
    const map = new Map<string, GroupStat>();
    for (const r of rows) {
        const raw = (keyOf(r) || "").trim();
        const key = raw ? raw.toUpperCase() : NO_VALUE;
        let g = map.get(key);
        if (!g) { g = { key: raw ? raw : NO_VALUE, label: raw || empty, total: 0, late: 0, over30: 0, stale: 0 }; map.set(key, g); }
        g.total++;
        if ((r.lateDays ?? 0) > 0) g.late++;
        if (r.age === "31_mais") g.over30++;
        if (r.contact.stale) g.stale++;
    }
    return Array.from(map.values()).sort((a, b) => b.total - a.total || a.label.localeCompare(b.label, "pt-BR"));
}

export function trackingSummary(rows: TrackedRow[], treatments: OsTreatment[], now: Date = new Date()): TrackingSummary {
    const today = localTodayIso(now);
    const matrix = Object.fromEntries(QUEUES.map(q => [q.key, Object.fromEntries(AGE_BUCKETS.map(b => [b.key, 0]))])) as TrackingSummary["matrix"];
    let late = 0, over30 = 0, agingSum = 0, agingN = 0, neverTreated = 0, stale = 0, due = 0, needAction = 0;
    for (const r of rows) {
        matrix[r.queue][r.age]++;
        if ((r.lateDays ?? 0) > 0) late++;
        if (r.age === "31_mais") over30++;
        if (r.agingDays != null) { agingSum += r.agingDays; agingN++; }
        if (needsAction(r.queue)) {
            needAction++;
            if (!r.contact.last) neverTreated++;
        }
        // Paradas: já tiveram tratativa e esfriaram (as nunca tratadas têm o próprio número).
        if (r.contact.stale && r.contact.last) stale++;
        if (r.contact.due) due++;
    }

    const users = new Map<string, { name: string; today: number; week: number }>();
    let treatedToday = 0;
    for (const t of treatments) {
        const days = daysBetween(localTodayIso(t.createdAt), today);
        if (days < 0 || days >= 7) continue;
        const name = t.createdByName || "Sem nome";
        let u = users.get(name);
        if (!u) { u = { name, today: 0, week: 0 }; users.set(name, u); }
        u.week++;
        if (days === 0) { u.today++; treatedToday++; }
    }

    return {
        total: rows.length,
        needAction,
        late,
        over30,
        avgAging: agingN ? Math.round(agingSum / agingN) : null,
        neverTreated,
        stale,
        due,
        treatedToday,
        matrix,
        byEngineer: groupStats(rows, r => r.engineer, "Sem técnico"),
        byCity: groupStats(rows, r => r.city, "Sem cidade"),
        byStatus: groupStats(rows, r => r.status, "Sem status"),
        byUser: Array.from(users.values()).sort((a, b) => b.week - a.week || a.name.localeCompare(b.name, "pt-BR")),
    };
}
