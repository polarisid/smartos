"use client";

import { AlarmClock, ClipboardList, Clock, Hourglass, ListChecks, PhoneOff, Siren, UserCheck } from "lucide-react";
import { AnimatedNumber } from "@/components/motion/AnimatedNumber";
import { Card, CardContent, CardHeader, CardTitle } from "@/components/ui/card";
import { ListSkeleton } from "@/components/ui/list-skeleton";
import { QUEUES, type Queue } from "@/lib/osQueue";
import { AGE_BUCKETS, STALE_DAYS, treatmentLabel, type GroupStat, type OsTreatment, type TrackFilters, type TrackingSummary } from "@/lib/osTracking";
import { cn } from "@/lib/utils";

/** Para onde o clique leva: qual fila, com quais filtros, busca ou só atrasadas. */
export type Drill = { queue: Queue | "todas"; filters?: TrackFilters; search?: string; onlyLate?: boolean };

/** Visão de gestão das OS abertas: números do dia, idade por fila, quem tem mais OS e o que a equipe tratou. Tudo clica e abre a fila filtrada. */
export function TrackingPanel({ summary, treatments, isLoading, onDrill }: {
  summary: TrackingSummary; treatments: OsTreatment[]; isLoading: boolean; onDrill: (d: Drill) => void;
}) {
  if (isLoading) return <ListSkeleton rows={6} label="Montando o painel" />;
  const s = summary;
  const pct = (n: number) => (s.total ? Math.round((n / s.total) * 100) : 0);

  const tiles: { label: string; value: number; hint: string; icon: React.ElementType; alert?: boolean; drill: Drill; }[] = [
    { label: "Abertas no GSPN", value: s.total, hint: `${s.needAction} pedem ação`, icon: ListChecks, drill: { queue: "todas" } },
    { label: "Atrasadas", value: s.late, hint: `${pct(s.late)}% das abertas`, icon: Siren, alert: s.late > 0, drill: { queue: "todas", onlyLate: true } },
    { label: "Mais de 30 dias", value: s.over30, hint: `idade média ${s.avgAging ?? "—"} dia(s)`, icon: Hourglass, alert: s.over30 > 0, drill: { queue: "todas", filters: { age: "31_mais" } } },
    { label: "Nunca tratadas", value: s.neverTreated, hint: "pedem ação e ninguém registrou contato", icon: PhoneOff, alert: s.neverTreated > 0, drill: { queue: "todas", filters: { contact: "nunca", actionOnly: true } } },
    { label: `Paradas ${STALE_DAYS}+ dias`, value: s.stale, hint: "já tratadas, mas sem contato recente", icon: Clock, alert: s.stale > 0, drill: { queue: "todas", filters: { contact: "parada", actionOnly: true } } },
    { label: "Retornar contato", value: s.due, hint: "data de retorno hoje ou vencida", icon: AlarmClock, alert: s.due > 0, drill: { queue: "todas", filters: { contact: "retornar" } } },
    { label: "Tratativas hoje", value: s.treatedToday, hint: `${s.byUser.reduce((n, u) => n + u.week, 0)} nos últimos 7 dias`, icon: UserCheck, drill: { queue: "todas" } },
  ];

  const maxCell = Math.max(1, ...QUEUES.flatMap(q => AGE_BUCKETS.map(b => s.matrix[q.key][b.key])));

  return (
    <div className="flex flex-col gap-4">
      <div className="stagger-in grid grid-cols-2 gap-3 md:grid-cols-4 xl:grid-cols-7">
        {tiles.map(t => (
          <button
            key={t.label} type="button" onClick={() => onDrill(t.drill)}
            className="rounded-xl border bg-card p-4 text-left transition-all hover:border-primary/40 hover:shadow-sm active:scale-[0.98]"
          >
            <span className="flex items-center gap-1.5 text-xs font-medium text-muted-foreground">
              <t.icon className={cn("h-3.5 w-3.5", t.alert && "text-red-600 dark:text-red-400")} /> {t.label}
            </span>
            <span className="mt-1 block text-3xl font-bold tabular-nums"><AnimatedNumber value={t.value} /></span>
            <span className="mt-0.5 block text-xs text-muted-foreground">{t.hint}</span>
          </button>
        ))}
      </div>

      <Card>
        <CardHeader className="pb-2">
          <CardTitle className="text-base">Idade das OS por fila</CardTitle>
          <p className="text-xs text-muted-foreground">Dias desde a solicitação no GSPN. Quanto mais escuro, mais OS. Clique num número para abrir a fila filtrada.</p>
        </CardHeader>
        <CardContent className="overflow-x-auto">
          <table className="w-full min-w-[640px] border-separate border-spacing-[2px] text-sm">
            <thead>
              <tr>
                <th className="p-2 text-left text-xs font-medium text-muted-foreground">Fila</th>
                {AGE_BUCKETS.map(b => <th key={b.key} className="p-2 text-center text-xs font-medium text-muted-foreground">{b.label}</th>)}
                <th className="p-2 text-center text-xs font-medium text-muted-foreground">Total</th>
              </tr>
            </thead>
            <tbody>
              {QUEUES.map(q => {
                const total = AGE_BUCKETS.reduce((n, b) => n + s.matrix[q.key][b.key], 0);
                return (
                  <tr key={q.key}>
                    <td className="p-2 font-medium">
                      <button type="button" className="hover:underline" onClick={() => onDrill({ queue: q.key, filters: {} })}>{q.label}</button>
                    </td>
                    {AGE_BUCKETS.map(b => {
                      const n = s.matrix[q.key][b.key];
                      const alpha = n === 0 ? 0 : 0.12 + 0.78 * (n / maxCell);
                      return (
                        <td key={b.key} className="p-0">
                          <button
                            type="button" disabled={n === 0} onClick={() => onDrill({ queue: q.key, filters: { age: b.key } })}
                            title={`${q.label} · ${b.label}: ${n} OS`}
                            className={cn("h-10 w-full rounded-md text-center font-semibold tabular-nums transition-[filter] hover:brightness-110 disabled:cursor-default", n === 0 ? "bg-muted/40 text-muted-foreground/50" : alpha > 0.5 ? "text-primary-foreground" : "text-foreground")}
                            style={n > 0 ? { background: `hsl(var(--primary) / ${alpha.toFixed(2)})` } : undefined}
                          >
                            {n}
                          </button>
                        </td>
                      );
                    })}
                    <td className="p-2 text-center font-bold tabular-nums">{total}</td>
                  </tr>
                );
              })}
            </tbody>
          </table>
        </CardContent>
      </Card>

      <div className="grid gap-4 lg:grid-cols-3">
        <GroupCard title="Por técnico no GSPN" groups={s.byEngineer} onPick={g => onDrill({ queue: "todas", filters: { engineer: g.key } })} />
        <GroupCard title="Por cidade" groups={s.byCity} onPick={g => onDrill({ queue: "todas", search: g.label })} />
        <GroupCard title="Por status no GSPN" groups={s.byStatus} />
      </div>

      <div className="grid gap-4 lg:grid-cols-[1fr_2fr]">
        <Card>
          <CardHeader className="pb-2"><CardTitle className="text-base">Tratativas da equipe</CardTitle><p className="text-xs text-muted-foreground">Últimos 7 dias.</p></CardHeader>
          <CardContent>
            {s.byUser.length === 0 ? <p className="text-sm text-muted-foreground">Ninguém registrou tratativa na semana.</p> : (
              <table className="w-full text-sm">
                <thead><tr className="text-xs text-muted-foreground"><th className="pb-1 text-left font-medium">Pessoa</th><th className="pb-1 text-right font-medium">Hoje</th><th className="pb-1 text-right font-medium">7 dias</th></tr></thead>
                <tbody>{s.byUser.map(u => <tr key={u.name} className="border-t"><td className="py-1.5">{u.name}</td><td className="py-1.5 text-right tabular-nums">{u.today}</td><td className="py-1.5 text-right font-semibold tabular-nums">{u.week}</td></tr>)}</tbody>
              </table>
            )}
          </CardContent>
        </Card>
        <Card>
          <CardHeader className="pb-2"><CardTitle className="text-base">Últimas tratativas</CardTitle></CardHeader>
          <CardContent>
            {treatments.length === 0 ? <p className="text-sm text-muted-foreground">Nenhuma tratativa registrada ainda. Registre pelo botão <ClipboardList className="inline h-3.5 w-3.5" /> em cada OS da fila.</p> : (
              <ul className="divide-y text-sm">
                {treatments.slice(0, 12).map(t => (
                  <li key={t.id} className="flex flex-wrap items-baseline gap-x-2 py-1.5">
                    <button type="button" className="font-mono font-semibold hover:underline" onClick={() => onDrill({ queue: "todas", search: t.osNumber })}>{t.osNumber}</button>
                    <span className="font-medium">{treatmentLabel(t.kind)}</span>
                    {t.note && <span className="min-w-0 truncate text-muted-foreground">— {t.note}</span>}
                    <span className="ml-auto text-xs text-muted-foreground">{t.createdByName || "—"} · {t.createdAt.toLocaleString("pt-BR", { day: "2-digit", month: "2-digit", hour: "2-digit", minute: "2-digit" })}</span>
                  </li>
                ))}
              </ul>
            )}
          </CardContent>
        </Card>
      </div>
    </div>
  );
}

function GroupCard({ title, groups, onPick }: { title: string; groups: GroupStat[]; onPick?: (g: GroupStat) => void }) {
  const top = groups.slice(0, 8);
  const max = Math.max(1, ...top.map(g => g.total));
  return (
    <Card>
      <CardHeader className="pb-2"><CardTitle className="text-base">{title}</CardTitle></CardHeader>
      <CardContent>
        {top.length === 0 ? <p className="text-sm text-muted-foreground">Sem OS.</p> : (
          <ul className="space-y-2.5">
            {top.map(g => {
              const Wrap = onPick ? "button" : "div";
              return (
                <li key={g.key}>
                  <Wrap {...(onPick ? { type: "button" as const, onClick: () => onPick(g) } : {})} className={cn("block w-full text-left", onPick && "group")}>
                    <span className="flex items-baseline justify-between gap-2 text-sm">
                      <span className={cn("truncate", onPick && "group-hover:underline")}>{g.label}</span>
                      <span className="shrink-0 tabular-nums"><b>{g.total}</b>{g.late > 0 && <span className="ml-1.5 text-xs text-red-700 dark:text-red-400">{g.late} atrasada(s)</span>}</span>
                    </span>
                    <span className="mt-1 block h-1.5 overflow-hidden rounded-full bg-muted">
                      <span className="block h-full rounded-full bg-primary" style={{ width: `${(g.total / max) * 100}%` }} />
                    </span>
                  </Wrap>
                </li>
              );
            })}
            {groups.length > top.length && <li className="text-xs text-muted-foreground">+ {groups.length - top.length} outros</li>}
          </ul>
        )}
      </CardContent>
    </Card>
  );
}
