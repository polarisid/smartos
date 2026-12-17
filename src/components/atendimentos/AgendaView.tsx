"use client";

import { useMemo, useState, type ReactNode } from "react";
import { useQueryClient } from "@tanstack/react-query";
import { addDays, addMonths, addWeeks, endOfMonth, endOfWeek, format, isSameMonth, startOfMonth, startOfWeek } from "date-fns";
import { ptBR } from "date-fns/locale";
import { CalendarDays, CalendarOff, CalendarPlus, ChevronLeft, ChevronRight, Plus, StickyNote, Trash2 } from "lucide-react";
import { Button } from "@/components/ui/button";
import { useToast } from "@/hooks/use-toast";
import { normalizeOs, type OsSchedule } from "@/lib/osSchedules";
import { cn } from "@/lib/utils";
import { SCHEDULES_KEY, osScheduleService } from "@/services/supabase/osScheduleService";
import { ScheduleDialog } from "./ScheduleDialog";

// ─── Agenda dos atendimentos: as OS no dia previsto de atendimento, por mês, por semana ou por rota ─────
// Também mostra as OS programadas à mão para um dia (ainda sem rota), com a observação para quem for roteirizar.

export type AgendaItem = {
    so: string;
    name: string;
    city: string;
    neighborhood: string;
    turn: string;
    technician: string;
    /** Identifica a rota (vazio = sem rota, ex.: só programada). */
    routeKey: string;
    routeName: string;
    status: string;
    plannedDay: string;          // AAAA-MM-DD ("" = sem dia previsto)
    tatNow: number | null;
    tatProjected: number | null;
    /** Detalhe da situação (ex.: quem lançou o atendimento que finalizou a OS). */
    statusNote?: string;
    /** Programação feita na agenda para este dia. */
    schedule?: OsSchedule;
};

type Mode = "mes" | "semana" | "rotas";
const MODES: Array<{ v: Mode; label: string }> = [{ v: "mes", label: "Mês" }, { v: "semana", label: "Semana" }, { v: "rotas", label: "Rotas" }];
const MODE_KEY = "smartos_atendimentos_agenda_mode";
const NONE = "__sem_dia__";
const WEEK = { weekStartsOn: 1 as const };
const MAX_IN_CELL = 3;
export const PROGRAMMED = "Programada";

// Cor de cada situação (mesma leitura dos selos da tabela).
const TONE: Record<string, { dot: string; chip: string }> = {
    "Finalizada": { dot: "bg-emerald-500", chip: "border-emerald-300 bg-emerald-50 text-emerald-800 dark:border-emerald-800 dark:bg-emerald-950/40 dark:text-emerald-200" },
    "Pendência": { dot: "bg-red-500", chip: "border-red-300 bg-red-50 text-red-800 dark:border-red-800 dark:bg-red-950/40 dark:text-red-200" },
    "Atrasada": { dot: "bg-orange-500", chip: "border-orange-400 bg-orange-100 text-orange-900 dark:border-orange-800 dark:bg-orange-950/50 dark:text-orange-200" },
    "Em rota": { dot: "bg-blue-500", chip: "border-blue-300 bg-blue-50 text-blue-800 dark:border-blue-800 dark:bg-blue-950/40 dark:text-blue-200" },
    "Com dia": { dot: "bg-amber-500", chip: "border-amber-300 bg-amber-50 text-amber-900 dark:border-amber-800 dark:bg-amber-950/40 dark:text-amber-200" },
    "Rascunho": { dot: "bg-amber-400", chip: "border-amber-300 bg-amber-50 text-amber-900 dark:border-amber-800 dark:bg-amber-950/40 dark:text-amber-200" },
    [PROGRAMMED]: { dot: "bg-violet-500", chip: "border-dashed border-violet-400 bg-violet-50 text-violet-900 dark:border-violet-700 dark:bg-violet-950/40 dark:text-violet-200" },
};
const toneOf = (st: string) => TONE[st] ?? { dot: "bg-slate-400", chip: "border-border bg-muted/50 text-foreground" };
const LEGEND = [PROGRAMMED, "Em rota", "Com dia", "Rascunho", "Atrasada", "Pendência", "Finalizada"];
const TURN_ORDER: Record<string, number> = { M: 0, T: 1, C: 2 };

const dayKey = (d: Date) => format(d, "yyyy-MM-dd");
const fromKey = (k: string) => new Date(k + "T12:00:00");
const cap = (t: string) => t.charAt(0).toUpperCase() + t.slice(1);

function loadMode(): Mode {
    try { const m = localStorage.getItem(MODE_KEY); return m === "semana" || m === "rotas" ? m : "mes"; } catch { return "mes"; }
}

const byTechTurn = (a: AgendaItem, b: AgendaItem) =>
    (a.status === PROGRAMMED ? 0 : 1) - (b.status === PROGRAMMED ? 0 : 1) ||
    a.technician.localeCompare(b.technician, "pt-BR") ||
    (TURN_ORDER[a.turn.toUpperCase()] ?? 9) - (TURN_ORDER[b.turn.toUpperCase()] ?? 9) ||
    a.city.localeCompare(b.city, "pt-BR");

/** Junta as programações às OS da agenda: no mesmo dia, a programação vira uma anotação da OS; senão, entra como "Programada". */
function mergeSchedules(items: AgendaItem[], schedules: OsSchedule[]): AgendaItem[] {
    const sameDay = new Map<string, number>();
    items.forEach((i, idx) => { if (i.plannedDay) sameDay.set(normalizeOs(i.so) + "|" + i.plannedDay, idx); });
    const out = [...items];
    schedules.forEach(s => {
        const idx = sameDay.get(normalizeOs(s.osNumber) + "|" + s.day);
        if (idx !== undefined) { out[idx] = { ...out[idx], schedule: s }; return; }
        out.push({
            so: s.osNumber, name: s.clientName || "", city: s.city || "", neighborhood: s.neighborhood || "", turn: s.turn || "",
            technician: "", routeKey: "", routeName: "", status: PROGRAMMED, plannedDay: s.day, tatNow: null, tatProjected: null, schedule: s,
        });
    });
    return out;
}

export function AgendaView({ items: routeItems, schedules, schedulesError, renderStatus }: {
    items: AgendaItem[];
    schedules: OsSchedule[];
    /** A tabela de programações não respondeu (ex.: migration 60 ainda não aplicada). */
    schedulesError?: boolean;
    renderStatus: (i: AgendaItem) => ReactNode;
}) {
    const { toast } = useToast();
    const queryClient = useQueryClient();
    const todayKey = dayKey(new Date());
    const [mode, setModeState] = useState<Mode>(() => (typeof window === "undefined" ? "mes" : loadMode()));
    const [anchor, setAnchor] = useState<Date>(() => new Date());
    const [selected, setSelected] = useState<string>(todayKey);
    const [scheduleDay, setScheduleDay] = useState<string | null>(null);
    const setMode = (m: Mode) => { setModeState(m); try { localStorage.setItem(MODE_KEY, m); } catch { /* ok */ } };

    const items = useMemo(() => mergeSchedules(routeItems, schedules), [routeItems, schedules]);

    const byDay = useMemo(() => {
        const m = new Map<string, AgendaItem[]>();
        items.forEach(i => {
            const k = i.plannedDay || NONE;
            const list = m.get(k);
            if (list) list.push(i); else m.set(k, [i]);
        });
        m.forEach(list => list.sort(byTechTurn));
        return m;
    }, [items]);

    const days = useMemo(() => {
        const start = mode === "mes" ? startOfWeek(startOfMonth(anchor), WEEK) : startOfWeek(anchor, WEEK);
        const end = mode === "mes" ? endOfWeek(endOfMonth(anchor), WEEK) : endOfWeek(anchor, WEEK);
        const out: Date[] = [];
        for (let d = start; d <= end; d = addDays(d, 1)) out.push(d);
        return out;
    }, [anchor, mode]);
    const dayKeys = useMemo(() => days.map(dayKey), [days]);

    const inRange = useMemo(() => {
        const keys = new Set(dayKeys);
        return items.filter(i => i.plannedDay && keys.has(i.plannedDay) && (mode !== "mes" || isSameMonth(fromKey(i.plannedDay), anchor)));
    }, [items, dayKeys, mode, anchor]);
    const programmedInRange = inRange.filter(i => i.schedule).length;
    const noDay = byDay.get(NONE) ?? [];
    const lateBefore = useMemo(() => items.filter(i => i.status === "Atrasada" && i.plannedDay && i.plannedDay < (dayKeys[0] ?? "")).length, [items, dayKeys]);
    const busiest = useMemo(() => {
        let best: { key: string; n: number } | null = null;
        days.forEach(d => {
            const k = dayKey(d);
            if (mode === "mes" && !isSameMonth(d, anchor)) return;
            const n = byDay.get(k)?.length ?? 0;
            if (n > 0 && (!best || n > best.n)) best = { key: k, n };
        });
        return best as { key: string; n: number } | null;
    }, [days, byDay, mode, anchor]);

    // Visão por rotas: uma linha por rota com OS na semana; as programadas sem rota ficam numa linha própria no topo.
    const routeRows = useMemo(() => {
        if (mode !== "rotas") return [];
        const rows = new Map<string, { key: string; name: string; technician: string; byDay: Map<string, AgendaItem[]>; total: number }>();
        inRange.forEach(i => {
            const key = i.routeKey || PROGRAMMED;
            let row = rows.get(key);
            if (!row) {
                row = { key, name: i.routeKey ? i.routeName : "Programadas (sem rota)", technician: i.technician, byDay: new Map(), total: 0 };
                rows.set(key, row);
            }
            const list = row.byDay.get(i.plannedDay);
            if (list) list.push(i); else row.byDay.set(i.plannedDay, [i]);
            row.total++;
        });
        rows.forEach(r => r.byDay.forEach(list => list.sort(byTechTurn)));
        return [...rows.values()].sort((a, b) =>
            (a.key === PROGRAMMED ? 0 : 1) - (b.key === PROGRAMMED ? 0 : 1) ||
            a.technician.localeCompare(b.technician, "pt-BR") || a.name.localeCompare(b.name, "pt-BR"));
    }, [mode, inRange]);

    const step = (dir: 1 | -1) => setAnchor(a => (mode === "mes" ? addMonths(a, dir) : addWeeks(a, dir)));
    const goToday = () => { setAnchor(new Date()); setSelected(todayKey); };
    const title = mode === "mes"
        ? cap(format(anchor, "MMMM 'de' yyyy", { locale: ptBR }))
        : format(days[0], "dd/MM") + " a " + format(days[days.length - 1], "dd/MM/yyyy");
    const pick = (k: string) => { setSelected(k); if (k !== NONE) setAnchor(fromKey(k)); };

    const selectedList = byDay.get(selected) ?? [];
    const selectedTitle = selected === NONE ? "Sem dia previsto" : cap(format(fromKey(selected), "EEEE, dd 'de' MMMM", { locale: ptBR }));

    const removeSchedule = async (s: OsSchedule) => {
        if (!window.confirm("Remover a programação da OS " + s.osNumber + " para " + s.day.split("-").reverse().join("/") + "?")) return;
        try {
            await osScheduleService.remove(s.id);
            await queryClient.invalidateQueries({ queryKey: [SCHEDULES_KEY] });
            toast({ title: "Programação removida" });
        } catch (e: any) {
            toast({ variant: "destructive", title: "Não foi possível remover", description: e?.message || String(e) });
        }
    };

    const chip = (i: AgendaItem, full = false) => (
        <div key={i.so + i.routeKey} className={cn("rounded border px-1.5 py-1 text-[11px] leading-tight", toneOf(i.status).chip)}
            title={[i.so, i.name, i.city, i.technician, i.routeName, i.statusNote || "", i.schedule?.note ? "Obs.: " + i.schedule.note : ""].filter(Boolean).join("\n")}>
            <div className="flex items-center justify-between gap-1">
                <span className="font-mono font-semibold">{i.so}</span>
                <span className="flex items-center gap-1">
                    {i.schedule && i.status !== PROGRAMMED && <CalendarPlus className="h-3 w-3 text-violet-600 dark:text-violet-300" />}
                    {i.schedule?.note && <StickyNote className="h-3 w-3 opacity-70" />}
                    {i.turn && <span className="text-[10px] font-bold opacity-70">{i.turn}</span>}
                </span>
            </div>
            <p className="truncate">{i.name || "—"}</p>
            {full && <p className="truncate opacity-70">{[i.city, i.neighborhood].filter(Boolean).join(" · ")}</p>}
        </div>
    );

    return (
        <div className="space-y-3">
            {/* Barra da agenda */}
            <div className="flex flex-wrap items-center gap-2 rounded-lg border p-2.5">
                <div className="inline-flex rounded-md border p-0.5">
                    {MODES.map(m => (
                        <button key={m.v} type="button" onClick={() => setMode(m.v)}
                            className={cn("rounded px-2.5 py-1 text-xs font-medium", mode === m.v ? "bg-primary text-primary-foreground" : "text-muted-foreground hover:text-foreground")}>
                            {m.label}
                        </button>
                    ))}
                </div>
                <div className="flex items-center gap-1">
                    <Button size="icon" variant="outline" className="h-8 w-8" onClick={() => step(-1)} aria-label="Anterior"><ChevronLeft className="h-4 w-4" /></Button>
                    <Button size="sm" variant="outline" className="h-8 text-xs" onClick={goToday}>Hoje</Button>
                    <Button size="icon" variant="outline" className="h-8 w-8" onClick={() => step(1)} aria-label="Próximo"><ChevronRight className="h-4 w-4" /></Button>
                </div>
                <h2 className="text-base font-semibold">{title}</h2>
                <span className="text-xs text-muted-foreground">
                    {inRange.length} atendimento{inRange.length === 1 ? "" : "s"} no período
                    {programmedInRange > 0 && <> · {programmedInRange} programado{programmedInRange === 1 ? "" : "s"}</>}
                    {busiest && <> · dia mais cheio: <button type="button" className="font-semibold text-foreground hover:underline" onClick={() => pick(busiest.key)}>{format(fromKey(busiest.key), "dd/MM")} ({busiest.n})</button></>}
                </span>
                <div className="ml-auto flex flex-wrap items-center gap-1.5">
                    {lateBefore > 0 && (
                        <span className="rounded-md border border-orange-300 bg-orange-50 px-2 py-1 text-xs font-medium text-orange-800 dark:border-orange-800 dark:bg-orange-950/40 dark:text-orange-200"
                            title="Atrasadas com dia previsto antes do período mostrado">
                            {lateBefore} atrasada{lateBefore === 1 ? "" : "s"} antes deste período
                        </span>
                    )}
                    <Button size="sm" variant={selected === NONE ? "default" : "outline"} className="h-8 gap-1.5 text-xs" onClick={() => setSelected(NONE)} disabled={noDay.length === 0}>
                        <CalendarOff className="h-3.5 w-3.5" /> Sem dia previsto ({noDay.length})
                    </Button>
                    <Button size="sm" className="h-8 gap-1.5 text-xs" onClick={() => setScheduleDay(selected === NONE ? todayKey : selected)}>
                        <CalendarPlus className="h-3.5 w-3.5" /> Programar atendimento
                    </Button>
                </div>
            </div>
            {schedulesError && (
                <p className="rounded-md border border-amber-300 bg-amber-50 px-3 py-2 text-xs text-amber-900 dark:border-amber-800 dark:bg-amber-950/30 dark:text-amber-100">
                    Não foi possível carregar as OS programadas. Se for a primeira vez, rode a migration 60_os_schedules.sql no Supabase.
                </p>
            )}

            <div className="flex flex-wrap items-center gap-3 px-1 text-[11px] text-muted-foreground">
                {LEGEND.map(st => (
                    <span key={st} className="inline-flex items-center gap-1"><span className={cn("h-2 w-2 rounded-full", toneOf(st).dot)} /> {st}</span>
                ))}
                <span className="inline-flex items-center gap-1"><StickyNote className="h-3 w-3" /> com observação</span>
            </div>

            {mode === "mes" && (
                <div className="overflow-x-auto rounded-lg border">
                    <div className="grid min-w-[760px] grid-cols-7">
                        {days.slice(0, 7).map(d => (
                            <div key={d.toISOString()} className="border-b bg-muted/40 px-2 py-1.5 text-[11px] font-semibold uppercase tracking-wider text-muted-foreground">
                                {format(d, "EEE", { locale: ptBR })}
                            </div>
                        ))}
                        {days.map(d => {
                            const k = dayKey(d);
                            const list = byDay.get(k) ?? [];
                            const outside = !isSameMonth(d, anchor);
                            const counts = statusCounts(list);
                            return (
                                <div key={k} role="button" tabIndex={0} onClick={() => setSelected(k)} onKeyDown={e => { if (e.key === "Enter") setSelected(k); }}
                                    className={cn(
                                        "group flex min-h-[112px] cursor-pointer flex-col gap-1 border-b border-r p-1.5 text-left transition-colors hover:bg-muted/40 [&:nth-child(7n)]:border-r-0",
                                        outside && "bg-muted/20 text-muted-foreground",
                                        selected === k && "bg-primary/10 ring-2 ring-inset ring-primary",
                                    )}>
                                    <div className="flex items-center justify-between gap-1">
                                        <span className={cn("flex h-6 w-6 items-center justify-center rounded-full text-xs font-semibold", k === todayKey && "bg-primary text-primary-foreground")}>
                                            {format(d, "d")}
                                        </span>
                                        <span className="flex items-center gap-1">
                                            <button type="button" title="Programar atendimento neste dia"
                                                className="rounded p-0.5 text-muted-foreground opacity-0 hover:bg-violet-100 hover:text-violet-700 focus:opacity-100 group-hover:opacity-100 dark:hover:bg-violet-950"
                                                onClick={e => { e.stopPropagation(); setSelected(k); setScheduleDay(k); }}>
                                                <Plus className="h-3.5 w-3.5" />
                                            </button>
                                            {list.length > 0 && <span className="text-xs font-bold tabular-nums">{list.length}</span>}
                                        </span>
                                    </div>
                                    {list.length > 0 && (
                                        <div className="flex h-1.5 w-full gap-px overflow-hidden rounded-full" title={counts.map(([st, n]) => st + ": " + n).join("\n")}>
                                            {counts.map(([st, n]) => <span key={st} className={toneOf(st).dot} style={{ flexGrow: n }} />)}
                                        </div>
                                    )}
                                    {list.slice(0, MAX_IN_CELL).map(i => (
                                        <span key={i.so + i.routeKey} className={cn("flex items-center gap-1 truncate rounded border px-1 py-0.5 text-[10px] leading-tight", toneOf(i.status).chip)}
                                            title={[i.so, i.name, i.city, i.technician, i.statusNote || "", i.schedule?.note ? "Obs.: " + i.schedule.note : ""].filter(Boolean).join(" · ")}>
                                            {i.schedule?.note && <StickyNote className="h-2.5 w-2.5 shrink-0" />}
                                            <span className="font-mono font-semibold">{i.so.slice(-4)}</span> <span className="truncate">{i.name}</span>
                                        </span>
                                    ))}
                                    {list.length > MAX_IN_CELL && <span className="text-[10px] font-medium text-muted-foreground">+{list.length - MAX_IN_CELL} mais</span>}
                                </div>
                            );
                        })}
                    </div>
                </div>
            )}

            {mode === "semana" && (
                <div className="overflow-x-auto rounded-lg border">
                    <div className="grid min-w-[980px] grid-cols-7">
                        {days.map(d => {
                            const k = dayKey(d);
                            const list = byDay.get(k) ?? [];
                            return (
                                <div key={k} className={cn("flex flex-col border-r last:border-r-0", selected === k && "bg-primary/5")}>
                                    <div className={cn("flex items-start justify-between border-b px-2 py-1.5", k === todayKey ? "bg-primary text-primary-foreground" : "bg-muted/40")}>
                                        <button type="button" onClick={() => setSelected(k)} className="text-left">
                                            <span className="block text-[11px] font-semibold uppercase tracking-wider">{format(d, "EEE dd/MM", { locale: ptBR })}</span>
                                            <span className="text-xs tabular-nums opacity-80">{list.length} OS</span>
                                        </button>
                                        <button type="button" title="Programar atendimento neste dia" className="rounded p-0.5 opacity-70 hover:opacity-100" onClick={() => { setSelected(k); setScheduleDay(k); }}>
                                            <Plus className="h-3.5 w-3.5" />
                                        </button>
                                    </div>
                                    <div className="flex max-h-[60vh] flex-col gap-1 overflow-y-auto p-1.5">
                                        {list.length === 0 && <span className="py-4 text-center text-[11px] text-muted-foreground">—</span>}
                                        {groupByTech(list).map(([tech, rows]) => (
                                            <div key={tech} className="space-y-1">
                                                <p className="truncate pt-1 text-[10px] font-bold uppercase tracking-wider text-muted-foreground" title={tech}>{tech} · {rows.length}</p>
                                                {rows.map(i => chip(i, true))}
                                            </div>
                                        ))}
                                    </div>
                                </div>
                            );
                        })}
                    </div>
                </div>
            )}

            {mode === "rotas" && (
                <div className="max-h-[70vh] overflow-auto rounded-lg border">
                    <table className="w-full min-w-[1100px] border-collapse text-xs">
                        <thead className="sticky top-0 z-20">
                            <tr>
                                <th className="sticky left-0 z-30 w-[230px] min-w-[230px] border-b border-r bg-muted px-2 py-1.5 text-left text-[11px] font-semibold uppercase tracking-wider text-muted-foreground">Rota · técnico</th>
                                {days.map(d => {
                                    const k = dayKey(d);
                                    return (
                                        <th key={k} className={cn("border-b border-r px-2 py-1.5 text-left last:border-r-0", k === todayKey ? "bg-primary text-primary-foreground" : "bg-muted")}>
                                            <div className="flex items-start justify-between">
                                                <button type="button" onClick={() => setSelected(k)} className="text-left">
                                                    <span className="block text-[11px] font-semibold uppercase tracking-wider">{format(d, "EEE dd/MM", { locale: ptBR })}</span>
                                                    <span className="text-[11px] font-normal tabular-nums opacity-80">{byDay.get(k)?.length ?? 0} OS</span>
                                                </button>
                                                <button type="button" title="Programar atendimento neste dia" className="rounded p-0.5 opacity-70 hover:opacity-100" onClick={() => { setSelected(k); setScheduleDay(k); }}>
                                                    <Plus className="h-3.5 w-3.5" />
                                                </button>
                                            </div>
                                        </th>
                                    );
                                })}
                            </tr>
                        </thead>
                        <tbody>
                            {routeRows.length === 0 && (
                                <tr><td colSpan={8} className="px-3 py-10 text-center text-sm text-muted-foreground">Nenhuma rota com atendimento previsto nesta semana.</td></tr>
                            )}
                            {routeRows.map(r => (
                                <tr key={r.key} className="border-b align-top last:border-b-0">
                                    <td className={cn("sticky left-0 z-10 w-[230px] min-w-[230px] border-r px-2 py-1.5", r.key === PROGRAMMED ? "bg-violet-50 dark:bg-violet-950/40" : "bg-background")}>
                                        <p className="line-clamp-2 font-semibold" title={r.name}>{r.name}</p>
                                        {r.technician && <p className="text-[11px] text-muted-foreground">{r.technician}</p>}
                                        <p className="text-[11px] tabular-nums text-muted-foreground">{r.total} OS na semana</p>
                                    </td>
                                    {dayKeys.map(k => {
                                        const list = r.byDay.get(k) ?? [];
                                        return (
                                            <td key={k} className={cn("border-r px-1 py-1 last:border-r-0", selected === k && "bg-primary/5")}>
                                                <div className="flex max-h-56 flex-col gap-1 overflow-y-auto">
                                                    {list.map(i => chip(i))}
                                                </div>
                                            </td>
                                        );
                                    })}
                                </tr>
                            ))}
                        </tbody>
                    </table>
                </div>
            )}

            {/* Lista do dia escolhido */}
            <div className="rounded-lg border">
                <div className="flex flex-wrap items-center gap-2 border-b px-3 py-2">
                    <CalendarDays className="h-4 w-4 text-muted-foreground" />
                    <h3 className="text-sm font-semibold">{selectedTitle}</h3>
                    <span className="text-xs text-muted-foreground">{selectedList.length} atendimento{selectedList.length === 1 ? "" : "s"}</span>
                    {selected !== NONE && (
                        <Button size="sm" variant="outline" className="h-7 gap-1 text-xs" onClick={() => setScheduleDay(selected)}>
                            <Plus className="h-3.5 w-3.5" /> Programar neste dia
                        </Button>
                    )}
                    {selectedList.length > 0 && (
                        <span className="ml-auto flex flex-wrap gap-2 text-[11px] text-muted-foreground">
                            {statusCounts(selectedList).map(([st, n]) => (
                                <span key={st} className="inline-flex items-center gap-1"><span className={cn("h-2 w-2 rounded-full", toneOf(st).dot)} /> {st} {n}</span>
                            ))}
                        </span>
                    )}
                </div>
                {selectedList.length === 0 ? (
                    <p className="px-3 py-6 text-center text-sm text-muted-foreground">Nenhum atendimento previsto para este dia com os filtros atuais.</p>
                ) : (
                    <div className="max-h-[50vh] overflow-auto">
                        <table className="w-full border-collapse text-xs">
                            <thead className="sticky top-0 bg-muted text-left text-[11px] uppercase tracking-wider text-muted-foreground">
                                <tr>
                                    {["Técnico", "Turno", "OS", "Cliente", "Cidade / bairro", "Situação", "TAT atual", "TAT proj.", "Rota", "Programação", ""].map((h, n) => <th key={n} className="whitespace-nowrap px-2 py-1.5 font-semibold">{h}</th>)}
                                </tr>
                            </thead>
                            <tbody>
                                {selectedList.map(i => (
                                    <tr key={i.so + i.routeKey} className={cn("border-t align-top hover:bg-muted/40", i.status === PROGRAMMED && "bg-violet-50/60 dark:bg-violet-950/20")}>
                                        <td className="whitespace-nowrap px-2 py-1.5 font-medium">{i.technician || "—"}</td>
                                        <td className="px-2 py-1.5">{i.turn || "—"}</td>
                                        <td className="px-2 py-1.5 font-mono font-semibold">{i.so}</td>
                                        <td className="max-w-[220px] truncate px-2 py-1.5" title={i.name}>{i.name || "—"}</td>
                                        <td className="whitespace-nowrap px-2 py-1.5">{[i.city, i.neighborhood].filter(Boolean).join(" · ") || "—"}</td>
                                        <td className="max-w-[280px] px-2 py-1.5">
                                            {renderStatus(i)}
                                            {i.statusNote && i.status === "Finalizada" && <p className="mt-0.5 whitespace-normal text-[10px] leading-snug text-muted-foreground">{i.statusNote}</p>}
                                        </td>
                                        <td className="px-2 py-1.5 tabular-nums">{i.tatNow ?? "—"}</td>
                                        <td className="px-2 py-1.5 tabular-nums">{i.tatProjected ?? "—"}</td>
                                        <td className="max-w-[220px] truncate px-2 py-1.5 text-muted-foreground" title={i.routeName}>{i.routeName || "Ainda sem rota"}</td>
                                        <td className="min-w-[200px] max-w-[320px] px-2 py-1.5">
                                            {i.schedule ? (
                                                <div className="space-y-0.5">
                                                    {i.schedule.note && <p className="whitespace-pre-line text-violet-900 dark:text-violet-200">{i.schedule.note}</p>}
                                                    <p className="text-[10px] text-muted-foreground">
                                                        {i.schedule.createdByName || "—"} · {i.schedule.createdAt.toLocaleString("pt-BR", { day: "2-digit", month: "2-digit", hour: "2-digit", minute: "2-digit" })}
                                                    </p>
                                                </div>
                                            ) : <span className="text-muted-foreground">—</span>}
                                        </td>
                                        <td className="px-1 py-1">
                                            {i.schedule && (
                                                <Button size="icon" variant="ghost" className="h-7 w-7 text-muted-foreground hover:text-red-600" title="Remover programação" onClick={() => removeSchedule(i.schedule!)}>
                                                    <Trash2 className="h-3.5 w-3.5" />
                                                </Button>
                                            )}
                                        </td>
                                    </tr>
                                ))}
                            </tbody>
                        </table>
                    </div>
                )}
            </div>

            <ScheduleDialog open={scheduleDay !== null} onOpenChange={o => { if (!o) setScheduleDay(null); }} day={scheduleDay ?? todayKey} existing={schedules} />
        </div>
    );
}

function statusCounts(list: AgendaItem[]): Array<[string, number]> {
    const m = new Map<string, number>();
    list.forEach(i => m.set(i.status, (m.get(i.status) || 0) + 1));
    const order = (st: string) => { const i = LEGEND.indexOf(st); return i < 0 ? 99 : i; };
    return Array.from(m.entries()).sort((a, b) => order(a[0]) - order(b[0]));
}

function groupByTech(list: AgendaItem[]): Array<[string, AgendaItem[]]> {
    const m = new Map<string, AgendaItem[]>();
    list.forEach(i => {
        const k = i.status === PROGRAMMED ? "Programadas" : i.technician || "Sem técnico";
        const g = m.get(k);
        if (g) g.push(i); else m.set(k, [i]);
    });
    return Array.from(m.entries());
}
