// OS programadas: uma OS separada para um dia (com turno e observação) na agenda de Atendimentos.
// Quem monta a rota daquele dia vê a anotação e pode puxar a OS do GSPN.

export type OsSchedule = {
    id: string;
    osNumber: string;
    /** "yyyy-MM-dd" */
    day: string;
    turn?: string;
    clientName?: string;
    city?: string;
    neighborhood?: string;
    note?: string;
    createdAt: Date;
    createdByName?: string;
};

export const normalizeOs = (os?: string | null): string => (os || "").replace(/\s/g, "").toUpperCase();

const TURN_ORDER: Record<string, number> = { M: 0, T: 1, C: 2 };

/** Programações de um dia, na ordem do turno (manhã, tarde, comercial, sem turno) e depois da cidade. */
export function schedulesForDay<T extends Pick<OsSchedule, "day" | "turn" | "city">>(list: T[], day: string): T[] {
    return list
        .filter(s => s.day === day)
        .sort((a, b) =>
            (TURN_ORDER[(a.turn || "").toUpperCase()] ?? 9) - (TURN_ORDER[(b.turn || "").toUpperCase()] ?? 9) ||
            (a.city || "").localeCompare(b.city || "", "pt-BR"));
}

export type ScheduleMatch<T> = { schedule: T; inRoute: boolean };

/** Programações do dia da rota, marcando as que já estão entre as paradas (paradas realocadas não contam). */
export function schedulesForRoute<T extends Pick<OsSchedule, "day" | "turn" | "city" | "osNumber">>(
    list: T[],
    day: string,
    stops: { serviceOrder?: string; isReallocated?: boolean }[],
): ScheduleMatch<T>[] {
    const inStops = new Set(stops.filter(s => !s.isReallocated).map(s => normalizeOs(s.serviceOrder)).filter(Boolean));
    return schedulesForDay(list, day).map(schedule => ({ schedule, inRoute: inStops.has(normalizeOs(schedule.osNumber)) }));
}

/** OS já programada para o dia (para não duplicar). */
export const isScheduled = (list: Pick<OsSchedule, "day" | "osNumber">[], os: string, day: string): boolean =>
    list.some(s => s.day === day && normalizeOs(s.osNumber) === normalizeOs(os));
