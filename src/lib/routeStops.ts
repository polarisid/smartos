import type { RouteStop } from "@/lib/data";
import { parseGspnDate } from "./externalOrders";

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

/**
 * Coloca a OS na rota. Se ela já tinha saído desta rota (marcada como realocada) e está voltando, a marca de
 * realocada some: a parada volta no lugar dela, sem ficar duplicada nem com o aviso "realocada desta rota".
 * Se a OS não estava na rota, entra no fim.
 */
export function putStopBack<T extends { serviceOrder?: string; isReallocated?: boolean; reallocatedToRouteName?: string }>(stops: T[] | null | undefined, stop: T): T[] {
    const list = stops || [];
    const back = { ...stop, isReallocated: false, reallocatedToRouteName: undefined } as T;
    const i = list.findIndex(s => s.isReallocated && s.serviceOrder === stop.serviceOrder);
    if (i < 0) return [...list, back];
    return list.flatMap((s, j) => (j === i ? [back] : s.isReallocated && s.serviceOrder === stop.serviceOrder ? [] : [s]));
}

/** Tira marcas de "realocada" de OS que já voltaram e estão ativas na mesma rota (gravadas antes desta correção). */
export function dropStaleReallocated<T extends { serviceOrder?: string; isReallocated?: boolean }>(stops: T[] | null | undefined): T[] {
    const list = stops || [];
    const active = new Set(list.filter(s => !s.isReallocated).map(s => s.serviceOrder));
    return list.filter(s => !s.isReallocated || !active.has(s.serviceOrder));
}

const pad = (n: number) => String(n).padStart(2, "0");
const isoOf = (d: Date) => `${d.getFullYear()}-${pad(d.getMonth() + 1)}-${pad(d.getDate())}`;

/** Data de visita gravada na parada ("dd/mm/aaaa", "d/m/aa" ou "aaaa-mm-dd") como "aaaa-mm-dd"; "" se não houver. */
function visitIso(text?: string): string {
    const t = String(text ?? "").trim();
    if (/^\d{4}-\d{2}-\d{2}/.test(t)) return t.slice(0, 10);
    return parseGspnDate(t) ?? "";
}

type DatedStop = { serviceOrder?: string; firstVisitDate?: string; isReallocated?: boolean };

/**
 * OS cuja data de visita foi alterada nesta gravação (antes -> depois), com a data nova em "aaaa-mm-dd".
 * Só OS que já estavam na rota: a que acabou de entrar traz a data do GSPN, que não é uma programação.
 * Realocadas e datas que não dá para entender ficam de fora.
 */
export function changedVisitDays(before: DatedStop[], after: DatedStop[]): Map<string, string> {
    const old = new Map<string, string>();
    for (const s of before) if (s.serviceOrder && !s.isReallocated) old.set(s.serviceOrder, visitIso(s.firstVisitDate));
    const out = new Map<string, string>();
    for (const s of after) {
        if (!s.serviceOrder || s.isReallocated || !old.has(s.serviceOrder)) continue;
        const iso = visitIso(s.firstVisitDate);
        if (iso && iso !== old.get(s.serviceOrder)) out.set(s.serviceOrder, iso);
    }
    return out;
}

/** OS (número) -> nomes das rotas para onde ela foi realocada, juntando as marcas de todas as rotas. */
export function reallocationTargets(
    routes: { stops?: { serviceOrder?: string; isReallocated?: boolean; reallocatedToRouteName?: string }[] }[],
): Map<string, string[]> {
    const out = new Map<string, string[]>();
    for (const r of routes) {
        for (const s of r.stops || []) {
            if (!s.isReallocated || !s.serviceOrder || !s.reallocatedToRouteName) continue;
            out.set(s.serviceOrder, [...(out.get(s.serviceOrder) || []), s.reallocatedToRouteName]);
        }
    }
    return out;
}

/** A OS chegou nesta rota por realocação? (a marca pode trazer o motivo depois do nome: "Rota (motivo)") */
export function wasReallocatedInto(targets: Map<string, string[]>, routeName: string, serviceOrder: string): boolean {
    return (targets.get(serviceOrder) || []).some(t => t === routeName || t.startsWith(routeName + " ("));
}

/**
 * Esta parada pertence ao dia (aaaa-mm-dd) da lista de OS do Planejamento?
 * Rota comum segue a data de visita (rotas de vários dias, como as de interior, reúnem OS de dias diferentes).
 * Rota filha (criada a partir de uma rota de entrega) e OS que chegou por realocação valem pelos dias DA ROTA onde
 * estão agora: o dia programado e a data de visita só contam se caírem entre a saída e a chegada dela. A OS realocada
 * leva junto as datas antigas, e sem isto ela continuaria aparecendo no dia de onde saiu.
 */
export function stopBelongsToDay(
    route: { parentRouteId?: string | null; arrivalDate?: Date | string | null },
    stop: { plannedDay?: string; firstVisitDate?: string },
    routeDay: Date | null | undefined,
    dayIso: string,
    reallocatedIn = false,
): boolean {
    return stopVisitDay(route, stop, routeDay, reallocatedIn) === dayIso;
}

/** Dia (aaaa-mm-dd) em que a OS está planejada para atendimento nesta rota, pela regra acima; "" se não houver. */
export function stopVisitDay(
    route: { parentRouteId?: string | null; arrivalDate?: Date | string | null },
    stop: { plannedDay?: string; firstVisitDate?: string },
    routeDay: Date | null | undefined,
    reallocatedIn = false,
): string {
    const visit = visitIso(stop.firstVisitDate);
    if (!route.parentRouteId && !reallocatedIn) return visit;
    if (!routeDay) return "";
    const first = isoOf(routeDay);
    const arrival = route.arrivalDate ? new Date(route.arrivalDate) : null;
    const last = arrival && !isNaN(arrival.getTime()) && isoOf(arrival) > first ? isoOf(arrival) : first;
    const own = [stop.plannedDay, visit].find(d => !!d && d >= first && d <= last);
    return own || first;
}

/**
 * Paradas cujo número de OS contém o termo, separadas entre rotas abertas (ativas e rascunhos) e antigas/inativas
 * (da mais nova para a mais antiga). `history` é o que veio da busca no banco: rota já presente em `listed` não repete.
 */
export function matchStopsByOrder<
    R extends { id: string; isActive?: boolean; isDraft?: boolean; createdAt?: Date | string; stops?: { serviceOrder?: string }[] },
>(listed: R[], history: R[], term: string) {
    type Match = { route: R; stop: NonNullable<R["stops"]>[number] };
    const open: Match[] = [];
    const old: Match[] = [];
    const wanted = term.trim();
    if (!wanted) return { open, old };
    const known = new Set(listed.map(r => r.id));
    for (const route of [...listed, ...history.filter(r => !known.has(r.id))]) {
        for (const stop of route.stops || []) {
            if (stop.serviceOrder?.includes(wanted)) (route.isActive || route.isDraft ? open : old).push({ route, stop });
        }
    }
    const created = (r: R) => (r.createdAt ? new Date(r.createdAt).getTime() : 0);
    old.sort((a, b) => created(b.route) - created(a.route));
    return { open, old };
}
