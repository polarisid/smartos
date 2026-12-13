// A partir de quando o Dashboard precisa das OS. Só date-fns, para os testes carregarem direto.
import { startOfDay, startOfMonth, startOfWeek, startOfYear, subDays, subMonths, subWeeks, subYears } from "date-fns";

export type DashboardPeriod = "today" | "this_week" | "this_month" | "this_year" | "all_time";

/**
 * Cobre o período escolhido, o anterior (para o selo de variação) e as 8 semanas do gráfico.
 * `null` = tudo (só no "Total").
 */
export function dashboardSince(period: DashboardPeriod, now: Date): Date | null {
  if (period === "all_time") return null;
  const week = { weekStartsOn: 1 as const };
  const trend = subWeeks(startOfWeek(now, week), 7);
  const previous =
    period === "today" ? startOfDay(subDays(now, 1))
    : period === "this_week" ? subWeeks(startOfWeek(now, week), 1)
    : period === "this_month" ? subMonths(startOfMonth(now), 1)
    : subYears(startOfYear(now), 1);
  return previous < trend ? previous : trend;
}
