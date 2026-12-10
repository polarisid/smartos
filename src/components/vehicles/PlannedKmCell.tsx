"use client";

import { useQuery } from "@tanstack/react-query";
import { routeService } from "@/services/supabase/routeService";
import { useRouteKm } from "@/components/routes/RouteKmStat";
import { kmDivergence, KM_TOLERANCE_PCT } from "@/lib/kmDivergence";
import { cn } from "@/lib/utils";
import type { Route } from "@/lib/data";

const kmFmt = (n: number) => Math.round(n).toLocaleString("pt-BR");
const NO_ORDERS: never[] = [];

/** Km previsto da rota do registro e, com a chegada já lançada, a diferença para o km rodado. */
export function PlannedKmCell({ routeId, drivenKm }: { routeId?: string; drivenKm?: number }) {
    const { data: route, isLoading } = useQuery({
        queryKey: ["route-by-id", routeId],
        queryFn: () => routeService.getById(routeId!),
        enabled: !!routeId,
        staleTime: 30 * 60 * 1000,
    });
    if (!routeId) return <span className="text-muted-foreground">—</span>;
    if (isLoading) return <span className="text-xs text-muted-foreground">calculando…</span>;
    if (!route) return <span className="text-muted-foreground">—</span>;
    return <PlannedKm route={route} drivenKm={drivenKm} />;
}

function PlannedKm({ route, drivenKm }: { route: Route; drivenKm?: number }) {
    const { totalKm, isLoading } = useRouteKm(route, NO_ORDERS);
    if (isLoading) return <span className="text-xs text-muted-foreground">calculando…</span>;
    if (totalKm == null) return <span className="text-muted-foreground" title="Não foi possível calcular a distância da rota">—</span>;

    const d = drivenKm != null ? kmDivergence(drivenKm, totalKm) : null;
    return (
        <div className="flex flex-col items-end leading-tight">
            <span>{kmFmt(totalKm)} km</span>
            {d && (
                <span
                    className={cn(
                        "mt-0.5 rounded px-1.5 text-[10px] font-semibold",
                        d.level === "ok" && "text-emerald-700 dark:text-emerald-400",
                        d.level === "alerta" && "bg-amber-100 text-amber-800 dark:bg-amber-950 dark:text-amber-300",
                        d.level === "alto" && "bg-red-100 text-red-700 dark:bg-red-950 dark:text-red-300",
                    )}
                    title={`Rodado ${kmFmt(drivenKm!)} km x previsto ${kmFmt(totalKm)} km. Tolerância de ${KM_TOLERANCE_PCT}%.`}
                >
                    {d.level === "ok" ? "dentro do previsto" : `${d.diff > 0 ? "+" : ""}${kmFmt(d.diff)} km (${d.pct > 0 ? "+" : ""}${d.pct}%)`}
                </span>
            )}
        </div>
    );
}
