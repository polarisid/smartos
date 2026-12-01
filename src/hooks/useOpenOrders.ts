"use client";

import { useMemo } from "react";
import { useQuery } from "@tanstack/react-query";
import { useAuth } from "@/context/AuthContext";
import { useActiveRoutes } from "@/hooks/queries";
import { reconcileOrders } from "@/lib/externalOrders";
import { externalOrderService } from "@/services/externalOrderService";
import { serviceOrderService } from "@/services/supabase/serviceOrderService";

/**
 * OS abertas no GSPN (outro sistema) cruzadas com o SmartOS: quais estão soltas, em rota ou com atendimento lançado.
 * Usado pela Conferência de OS e pelo seletor "Buscar da nuvem" ao montar rota (withStops traz a parada pronta de cada OS).
 */
export function useOpenOrders(opts?: { withStops?: boolean }) {
  const { activeUnidadeId, appUser } = useAuth();
  const withStops = !!opts?.withStops;
  const keyBase = [activeUnidadeId, appUser?.uid];
  const needUnidade = appUser?.role === "master" && !activeUnidadeId;

  const external = useQuery({
    queryKey: ["external-open-orders", ...keyBase, withStops],
    queryFn: () => externalOrderService.getOpenOrders(activeUnidadeId, { withStops }),
    enabled: !!appUser?.uid && !needUnidade,
    staleTime: 2 * 60 * 1000,
    retry: false,
  });
  const orders = external.data?.orders;

  // Atendimentos já lançados no SmartOS para essas OS (em lotes, pelo serviço).
  const numbers = useMemo(() => (orders ?? []).map(o => o.os), [orders]);
  const launchedQuery = useQuery({
    queryKey: ["external-launched", ...keyBase, numbers.length, external.data?.fetchedAt],
    queryFn: async () => (await serviceOrderService.getByNumbers(numbers)).map(o => o.serviceOrderNumber),
    enabled: numbers.length > 0,
    staleTime: 2 * 60 * 1000,
  });
  const launched = launchedQuery.data ?? [];

  const routesQuery = useActiveRoutes();
  const routes = routesQuery.data ?? [];

  const inRoute = useMemo(() => {
    const m = new Map<string, string>();
    for (const r of routes) {
      if (r.isDraft || r.isCanceled || r.kind === "delivery") continue;
      for (const s of r.stops || []) if (s.serviceOrder && !m.has(s.serviceOrder)) m.set(s.serviceOrder, r.name);
    }
    return m;
  }, [routes]);

  const { rows, counts } = useMemo(() => reconcileOrders(orders ?? [], launched, inRoute), [orders, launched, inRoute]);

  return {
    external: external.data,
    stops: external.data?.stops,
    orders: orders ?? [],
    rows,
    counts,
    routes,
    needUnidade,
    isLoading: external.isLoading,
    isFetching: external.isFetching,
    error: external.error,
    refetch: external.refetch,
  };
}
