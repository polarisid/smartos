"use client";

import { useMemo } from "react";
import { useQuery } from "@tanstack/react-query";
import { AlarmClock } from "lucide-react";
import { Badge } from "@/components/ui/badge";
import { useAuth } from "@/context/AuthContext";
import { dueInfo, remindersForStops } from "@/lib/routeReminders";
import { routeReminderService } from "@/services/supabase/routeReminderService";
import { cn } from "@/lib/utils";
import type { RouteStop } from "@/lib/data";

/**
 * Aviso ao montar ou editar uma rota: lembretes em aberto cuja cidade é a de algum atendimento da rota (ou cuja OS está nela),
 * para aproveitar a viagem. Só admin/master (a tabela de lembretes é restrita a eles).
 */
export function RouteRemindersNotice({ stops, className }: { stops: RouteStop[]; className?: string }) {
  const { activeUnidadeId, appUser } = useAuth();
  const canRead = appUser?.role === "admin" || appUser?.role === "master";
  const { data: reminders = [] } = useQuery({
    queryKey: ["route-reminders", activeUnidadeId, appUser?.uid],
    queryFn: () => routeReminderService.getAll(activeUnidadeId),
    enabled: canRead && stops.length > 0,
    staleTime: 60 * 1000,
    retry: false,
  });
  const matches = useMemo(() => remindersForStops(reminders, stops), [reminders, stops]);
  if (!canRead || matches.length === 0) return null;

  return (
    <div className={cn("space-y-2 rounded-md border border-amber-300 bg-amber-50 px-3 py-2 text-xs text-amber-950 dark:border-amber-800 dark:bg-amber-950/30 dark:text-amber-100", className)}>
      <p className="flex items-center gap-1.5 font-semibold">
        <AlarmClock className="h-3.5 w-3.5 shrink-0" />
        {matches.length === 1 ? "1 lembrete para cidades desta rota" : `${matches.length} lembretes para cidades desta rota`}
      </p>
      <ul className="max-h-48 space-y-2 overflow-y-auto pr-1">
        {matches.map(({ reminder: r, osInRoute, cityOrders }) => {
          const due = dueInfo(r.dueDate, new Date());
          return (
            <li key={r.id} className="leading-snug">
              <div className="flex flex-wrap items-center gap-1.5">
                <span className="font-semibold">{r.title}</span>
                {r.category && <Badge variant="outline" className="px-1.5 py-0 text-[9px]">{r.category}</Badge>}
                {due.level !== "nenhum" && (
                  <span className={cn("rounded px-1.5 text-[10px] font-semibold", due.level === "vencido" || due.level === "hoje" ? "bg-red-600/15 text-red-700 dark:text-red-300" : "bg-amber-600/15")}>{due.label}</span>
                )}
                {osInRoute && <span className="rounded bg-emerald-600/15 px-1.5 text-[10px] font-semibold text-emerald-800 dark:text-emerald-300">OS já na rota</span>}
              </div>
              <div className="pl-3 text-amber-900/80 dark:text-amber-200/80">
                {[r.city, r.osNumber ? `OS ${r.osNumber}` : "", r.clientName].filter(Boolean).join(" · ")}
                {cityOrders.length > 0 && <div>Na mesma cidade desta rota: <span className="font-mono">{cityOrders.slice(0, 4).join(", ")}</span>{cityOrders.length > 4 ? ` +${cityOrders.length - 4}` : ""}</div>}
                {r.notes && <div className="whitespace-pre-line">{r.notes}</div>}
              </div>
            </li>
          );
        })}
      </ul>
    </div>
  );
}
