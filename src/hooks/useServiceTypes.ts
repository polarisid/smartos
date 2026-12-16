import { useCallback } from "react";
import { useQuery } from "@tanstack/react-query";
import { useAuth } from "@/context/AuthContext";
import type { RouteStop } from "@/lib/data";
import { normalizeOs } from "@/lib/externalOrders";
import { serviceTypeOf } from "@/lib/routeConfirmation";
import { externalOrderService } from "@/services/externalOrderService";

/**
 * Tipo de serviço (IH, RH...) de cada parada. Só consulta o GSPN quando alguma parada está sem o tipo (ex.: rota antiga
 * montada com as OS da nuvem); se a consulta falhar, essas paradas ficam sem tipo.
 */
export function useServiceTypes(stops: RouteStop[]) {
  const { activeUnidadeId, appUser } = useAuth();
  const missing = stops.some(s => !s.isReallocated && !String(s.ts || "").trim());
  const query = useQuery({
    queryKey: ["gspn-service-types", activeUnidadeId, appUser?.uid],
    queryFn: async () => Object.fromEntries(
      (await externalOrderService.getOpenOrders(activeUnidadeId)).orders.map(o => [normalizeOs(o.os), o.serviceType || ""])
    ) as Record<string, string>,
    enabled: missing && !!appUser?.uid,
    staleTime: 10 * 60 * 1000,
    retry: false,
  });
  const data = query.data;
  const of = useCallback((stop: RouteStop) => serviceTypeOf(stop, data), [data]);
  return { of, loading: query.isLoading };
}
