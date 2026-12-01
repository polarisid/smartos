import type { RouteStop } from "@/lib/data";

/**
 * Paradas que ainda valem na rota. A OS realocada para outra rota continua gravada na rota de origem (histórico e
 * "Realocada" na edição), mas lá não é mais atendida nem conferida: quem lista OS/peças para conferir deve ignorá-la.
 */
export function activeStops<T extends { isReallocated?: boolean }>(stops: T[] | null | undefined): T[] {
    return (stops || []).filter(s => !s.isReallocated);
}

/** A rota sem as paradas realocadas (cópia: a rota original não é alterada). */
export function withoutReallocated<R extends { stops: RouteStop[] }>(route: R): R {
    return { ...route, stops: activeStops(route.stops) };
}

const pad = (n: number) => String(n).padStart(2, "0");

/**
 * Esta parada pertence ao dia (aaaa-mm-dd) da lista de OS do Planejamento?
 * Rota filha (criada a partir de uma rota de entrega) é atendida no dia da própria rota (ou no dia em que a OS foi
 * programada nela): a data de visita do GSPN não vale, senão a OS aparece também no dia antigo, mesmo já realocada.
 * As demais rotas seguem pela data de visita (rotas de vários dias, como as de interior, reúnem OS de dias diferentes).
 */
export function stopBelongsToDay(
    route: { parentRouteId?: string | null },
    stop: { plannedDay?: string; firstVisitDate?: string },
    routeDay: Date | null | undefined,
    dayIso: string,
    visitMatches: (firstVisitDate: string) => boolean,
): boolean {
    if (route.parentRouteId) {
        const planned = stop.plannedDay || (routeDay ? `${routeDay.getFullYear()}-${pad(routeDay.getMonth() + 1)}-${pad(routeDay.getDate())}` : "");
        return planned === dayIso;
    }
    return visitMatches((stop.firstVisitDate || "").trim());
}
