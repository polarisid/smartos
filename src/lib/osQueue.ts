// Conferência de OS como fila de trabalho: cada OS aberta no GSPN cai em UMA fila, a da próxima ação.
// Só lógica pura (imports relativos), para os testes carregarem direto.
import type { Route, ServiceOrder } from "./data";
import { gspnVisitIso, isoToBr, lateDaysOf, localTodayIso, normalizeOs, parseGspnDate, parsePhones, formatPhone, partsText, type OpenOrder } from "./externalOrders";
import type { SheetDef } from "./spreadsheetXml";

export type Queue = "rota" | "retorno" | "data" | "baixar" | "em_rota";

export const QUEUES: { key: Queue; label: string; hint: string }[] = [
    { key: "rota", label: "Colocar em rota", hint: "Abertas no GSPN, sem rota e sem atendimento. Selecione e crie a rota." },
    { key: "retorno", label: "Marcar retorno", hint: "Foram visitadas, ficaram pendentes e ainda não estão em uma rota nova." },
    { key: "data", label: "Acertar data", hint: "Em rota com um dia diferente do agendamento do GSPN: ajuste um dos dois." },
    { key: "baixar", label: "Baixar no GSPN", hint: "Finalizadas no SmartOS, ou com reparo concluído no GSPN, e ainda abertas lá." },
    { key: "em_rota", label: "Em rota", hint: "Já programadas. Nada a fazer agora." },
];

export const queueLabel = (q: Queue): string => QUEUES.find(x => x.key === q)!.label;

/** Status "Repair Completed" do GSPN: o reparo já foi feito, falta só baixar a OS (não vai para rota). */
export const isRepairCompleted = (status?: string | null): boolean => /repair\s*complete/i.test(status ?? "");

export type QueueRoute = { id: string; name: string; isDraft: boolean; stopIso: string | null; technicianName?: string };

export type QueueRow = OpenOrder & {
    queue: Queue;
    /** Data da visita no GSPN (último agendamento; sem ele, a 1ª visita). */
    visitIso: string | null;
    /** Dias desde a data do GSPN (0 = hoje ou futura; null = sem data). */
    lateDays: number | null;
    route: QueueRoute | null;
    /** Rota de entrega em que a OS consta (controle), se houver. */
    deliveryRouteName?: string;
    /** A rota de entrega acima ainda está ativa (não finalizada). */
    deliveryRouteActive?: boolean;
    /** Atendimentos lançados nesta abertura da OS, do mais recente para o mais antigo. */
    visits: ServiceOrder[];
};

const time = (v: Date | string | undefined | null) => (v ? new Date(v).getTime() : 0);

/** Atraso: o maior entre a data do GSPN e o dia da OS na rota (a rota só vale se for posterior ao último atendimento,
 *  então dia da rota já passado = visita que não aconteceu). Null só quando não há nenhuma das duas datas. */
const lateOf = (gspn: number | null, route: number | null): number | null =>
    gspn === null && route === null ? null : Math.max(gspn ?? 0, route ?? 0);

/**
 * `routes`: ativas e rascunhos. `orders`: atendimentos das OS abertas. Vale só o que foi lançado a partir do dia da
 * solicitação no GSPN (uma OS reaberta não herda o "finalizada" do ciclo anterior). Uma rota criada DEPOIS do último
 * atendimento é a tentativa atual: a OS volta a contar como "em rota".
 */
export function buildQueue(open: OpenOrder[], orders: ServiceOrder[], routes: Route[], deliveryRoutes: Route[] = [], now: Date = new Date()): QueueRow[] {
    const today = localTodayIso(now);

    const visitsByOs = new Map<string, ServiceOrder[]>();
    for (const order of orders) {
        if (order.ignoreInRoute) continue;
        const key = normalizeOs(order.serviceOrderNumber);
        const list = visitsByOs.get(key);
        if (list) list.push(order); else visitsByOs.set(key, [order]);
    }

    const routesByOs = new Map<string, { route: Route; stopIso: string | null }[]>();
    for (const route of routes) {
        if (route.isCanceled || route.kind === "delivery") continue;
        for (const stop of route.stops || []) {
            if (!stop.serviceOrder || stop.isReallocated) continue;
            const key = normalizeOs(stop.serviceOrder);
            const entry = { route, stopIso: parseGspnDate(stop.firstVisitDate) };
            const list = routesByOs.get(key);
            if (list) list.push(entry); else routesByOs.set(key, [entry]);
        }
    }

    // Rotas de entrega ativas primeiro: se a OS está numa ativa e numa já finalizada, vale a ativa.
    const deliveryByOs = new Map<string, { name: string; active: boolean }>();
    const deliveryOrdered = [...deliveryRoutes.filter(r => r.isActive !== false), ...deliveryRoutes.filter(r => r.isActive === false)];
    for (const route of deliveryOrdered) {
        if (route.isCanceled) continue;
        for (const stop of route.stops || []) {
            const key = normalizeOs(stop.serviceOrder);
            if (key && !stop.isReallocated && !deliveryByOs.has(key)) deliveryByOs.set(key, { name: route.name, active: route.isActive !== false });
        }
    }

    const rows = open.map((o): QueueRow => {
        const key = normalizeOs(o.os);
        const requestIso = parseGspnDate(o.requestDate);
        const visits = (visitsByOs.get(key) || [])
            .filter(v => !requestIso || localTodayIso(v.date) >= requestIso)
            .sort((a, b) => b.date.getTime() - a.date.getTime());
        const last = visits[0];

        // Publicada vale mais que rascunho; entre iguais, a mais nova.
        const entries = (routesByOs.get(key) || [])
            .filter(e => !last || time(e.route.createdAt) > last.date.getTime())
            .sort((a, b) => Number(!!a.route.isDraft) - Number(!!b.route.isDraft) || time(b.route.createdAt) - time(a.route.createdAt));
        const current = entries[0];

        const visitIso = gspnVisitIso(o);
        let queue: Queue;
        if (current) queue = visitIso && current.stopIso && current.stopIso !== visitIso ? "data" : "em_rota";
        else if (last) queue = last.isFinalized === false ? "retorno" : "baixar";
        else queue = isRepairCompleted(o.status) ? "baixar" : "rota";

        return {
            ...o,
            queue,
            visitIso,
            lateDays: lateOf(lateDaysOf(visitIso, today), lateDaysOf(current?.stopIso, today)),
            route: current
                ? { id: current.route.id, name: current.route.name, isDraft: !!current.route.isDraft, stopIso: current.stopIso, technicianName: current.route.technicianName }
                : null,
            deliveryRouteName: deliveryByOs.get(key)?.name,
            deliveryRouteActive: deliveryByOs.get(key)?.active,
            visits,
        };
    });
    return sortQueue(rows, "atraso");
}

export type QueueSort = "atraso" | "pendente" | "agendamento" | "cidade";

export const QUEUE_SORT_LABEL: Record<QueueSort, string> = {
    atraso: "Mais atrasadas",
    pendente: "Mais dias pendentes",
    agendamento: "Agendamento mais próximo",
    cidade: "Cidade",
};

export function sortQueue(rows: QueueRow[], sort: QueueSort): QueueRow[] {
    const late = (r: QueueRow) => r.lateDays ?? -1;
    const aging = (r: QueueRow) => r.agingDays ?? -1;
    const text = (v?: string | null) => v || "￿"; // vazio no fim
    return [...rows].sort((a, b) => {
        if (sort === "pendente") return aging(b) - aging(a) || late(b) - late(a);
        if (sort === "agendamento") return text(a.visitIso).localeCompare(text(b.visitIso)) || aging(b) - aging(a);
        if (sort === "cidade") return text(a.city?.toUpperCase()).localeCompare(text(b.city?.toUpperCase()), "pt-BR") || text(a.neighborhood).localeCompare(text(b.neighborhood), "pt-BR");
        return late(b) - late(a) || aging(b) - aging(a);
    });
}

/** Agrupa mantendo a ordem interna; cidades com mais OS primeiro (é onde vale montar rota). */
export function groupByCity<T extends QueueRow>(rows: T[]): { city: string; rows: T[] }[] {
    const map = new Map<string, { city: string; rows: T[] }>();
    for (const row of rows) {
        const city = (row.city || "").trim();
        const key = city.toUpperCase();
        const group = map.get(key);
        if (group) group.rows.push(row); else map.set(key, { city: city || "Sem cidade", rows: [row] });
    }
    return Array.from(map.values()).sort((a, b) => b.rows.length - a.rows.length || a.city.localeCompare(b.city, "pt-BR"));
}

/** Mesma busca da fila, sobre as OS como vêm do GSPN (usada pela busca do topo). */
export function queueSearchRows<T extends OpenOrder>(orders: T[], term: string): T[] {
    return orders.filter(o => matchesQueueSearch(o, term));
}

export function matchesQueueSearch(row: OpenOrder & { route?: { name: string } | null }, term: string): boolean {
    const q = term.trim().toLowerCase();
    if (!q) return true;
    if ([row.os, row.customer, row.city, row.neighborhood, row.model, row.route?.name].some(v => (v || "").toLowerCase().includes(q))) return true;
    const digits = q.replace(/\D/g, "");
    return digits.length >= 4 && (row.phone || "").replace(/\D/g, "").includes(digits);
}

const routeDayPassed = (row: QueueRow): boolean => !!row.route?.stopIso && row.route.stopIso < localTodayIso(new Date());

/** O que aconteceu / o que falta, em uma linha. `dayOf` formata a data do atendimento. */
export function queueSummary(row: QueueRow): string {
    const last = row.visits[0];
    const day = (d: Date) => isoToBr(localTodayIso(d));
    const scheduled = row.visitIso ? `agendada no GSPN para ${isoToBr(row.visitIso)}` : "sem agendamento no GSPN";
    if (row.queue === "baixar") return last ? `Finalizada em ${day(last.date)}` : "Reparo concluído no GSPN · falta baixar";
    if (row.queue === "retorno") return `Pendência em ${day(last.date)}${last.pendingReason ? `: ${last.pendingReason}` : ""}`;
    if (row.queue === "data") return `Na rota: ${isoToBr(row.route!.stopIso)} · no GSPN: ${isoToBr(row.visitIso)}${routeDayPassed(row) ? " · o dia da rota já passou" : ""}`;
    if (row.queue === "em_rota") return `${row.route!.stopIso ? `Visita em ${isoToBr(row.route!.stopIso)}${routeDayPassed(row) ? " (já passou, sem atendimento lançado)" : ""}` : "Sem dia na rota"}${row.visitIso ? "" : " · sem agendamento no GSPN"}`;
    return `Sem rota · ${scheduled}`;
}

export function queueSheet(rows: QueueRow[]): SheetDef {
    const tone = { rota: "red", retorno: "amber", data: "amber", baixar: "green", em_rota: "blue" } as const;
    return {
        name: "Tracking de OS",
        headers: ["OS", "Tipo de serviço", "Garantia (Warranty)", "Fila", "Situação", "Rota", "Data na rota", "Rota de entrega (ativa)", "Agendamento (GSPN)", "Atraso (dias)", "Dias pendente", "Status no GSPN", "Sub-status", "Cliente", "Telefone", "Cidade", "Bairro", "Modelo", "Peças"],
        widths: [14, 10, 12, 18, 46, 24, 14, 28, 18, 12, 12, 22, 26, 28, 18, 16, 18, 20, 30],
        rows: rows.map(r => ({
            values: [
                r.os, r.serviceType ?? "", r.warranty ?? "", queueLabel(r.queue), queueSummary(r), r.route?.name ?? "", isoToBr(r.route?.stopIso), r.deliveryRouteActive ? r.deliveryRouteName ?? "" : "", isoToBr(r.visitIso), r.lateDays ? r.lateDays : "", r.agingDays ?? "",
                r.status ?? "", r.reason ?? "", r.customer ?? "", parsePhones(r.phone).map(formatPhone).join(" / ") || (r.phone ?? ""), r.city ?? "", r.neighborhood ?? "", r.model ?? "", partsText(r.parts),
            ],
            tone: tone[r.queue],
        })),
    };
}
