"use client";

import { useMemo } from "react";
import { useQuery } from "@tanstack/react-query";
import { format } from "date-fns";
import { CalendarPlus, CheckCircle2, StickyNote } from "lucide-react";
import { Button } from "@/components/ui/button";
import { useAuth } from "@/context/AuthContext";
import { schedulesForRoute } from "@/lib/osSchedules";
import { cn } from "@/lib/utils";
import { SCHEDULES_KEY, osScheduleService } from "@/services/supabase/osScheduleService";
import type { RouteStop } from "@/lib/data";

const TURN_LABEL: Record<string, string> = { M: "Manhã", T: "Tarde", C: "Comercial" };

/**
 * Aviso ao montar ou editar uma rota: OS programadas na agenda de Atendimentos para o dia da rota, com a observação
 * de quem programou. Marca as que já estão na rota; onPull abre a busca do GSPN com as que faltam já marcadas.
 * Só admin/master (a tabela de programações é restrita a eles).
 */
export function ScheduledOrdersNotice({ day, stops, onPull, className }: {
  day?: Date;
  stops: RouteStop[];
  onPull?: (osNumbers: string[]) => void;
  className?: string;
}) {
  const { activeUnidadeId, appUser } = useAuth();
  const canRead = appUser?.role === "admin" || appUser?.role === "master";
  const key = day ? format(day, "yyyy-MM-dd") : "";
  const { data: schedules = [] } = useQuery({
    queryKey: [SCHEDULES_KEY, activeUnidadeId, appUser?.uid, "dia", key],
    queryFn: () => osScheduleService.getFrom(key, activeUnidadeId),
    enabled: canRead && !!key,
    staleTime: 60 * 1000,
    retry: false,
  });
  const matches = useMemo(() => schedulesForRoute(schedules, key, stops), [schedules, key, stops]);
  if (!canRead || !key || matches.length === 0) return null;
  const missing = matches.filter(m => !m.inRoute).map(m => m.schedule.osNumber);

  return (
    <div className={cn("space-y-2 rounded-md border border-violet-300 bg-violet-50 px-3 py-2 text-xs text-violet-950 dark:border-violet-800 dark:bg-violet-950/30 dark:text-violet-100", className)}>
      <div className="flex flex-wrap items-center justify-between gap-2">
        <p className="flex items-center gap-1.5 font-semibold">
          <CalendarPlus className="h-3.5 w-3.5 shrink-0" />
          {matches.length === 1 ? "1 OS programada" : `${matches.length} OS programadas`} para {format(day!, "dd/MM")} na agenda de Atendimentos
          {missing.length < matches.length && <span className="font-normal opacity-80">· {matches.length - missing.length} já na rota</span>}
        </p>
        {onPull && missing.length > 0 && (
          <Button type="button" size="sm" variant="outline" className="h-7 border-violet-400 bg-white/60 text-xs text-violet-900 hover:bg-white dark:bg-transparent dark:text-violet-100" onClick={() => onPull(missing)}>
            Buscar {missing.length === 1 ? "a OS" : `as ${missing.length} OS`} no GSPN
          </Button>
        )}
      </div>
      <ul className="max-h-48 space-y-1.5 overflow-y-auto pr-1">
        {matches.map(({ schedule: s, inRoute }) => (
          <li key={s.id} className="leading-snug">
            <div className="flex flex-wrap items-center gap-1.5">
              <span className="font-mono font-semibold">{s.osNumber}</span>
              {s.clientName && <span>{s.clientName}</span>}
              {s.turn && <span className="rounded bg-violet-600/15 px-1.5 text-[10px] font-semibold">{TURN_LABEL[s.turn] || s.turn}</span>}
              {inRoute && <span className="inline-flex items-center gap-0.5 rounded bg-emerald-600/15 px-1.5 text-[10px] font-semibold text-emerald-800 dark:text-emerald-300"><CheckCircle2 className="h-3 w-3" /> já na rota</span>}
            </div>
            <div className="pl-3 text-violet-900/80 dark:text-violet-200/80">
              {[s.city, s.neighborhood].filter(Boolean).join(" · ")}
              {s.note && <div className="flex items-start gap-1 whitespace-pre-line font-medium text-violet-950 dark:text-violet-100"><StickyNote className="mt-0.5 h-3 w-3 shrink-0" /> {s.note}</div>}
              <div className="text-[10px] opacity-70">Programado por {s.createdByName || "—"}</div>
            </div>
          </li>
        ))}
      </ul>
    </div>
  );
}
