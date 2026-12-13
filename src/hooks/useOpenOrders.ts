"use client";

import { useMemo } from "react";
import { useQuery } from "@tanstack/react-query";
import { useAuth } from "@/context/AuthContext";
import { useActiveRoutes, useDraftRoutes } from "@/hooks/queries";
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
  const orderList = useMemo(() => orders ?? [], [orders]);

  // Atendimentos já lançados no SmartOS para essas OS (em lotes, pelo serviço).
  const numbers = useMemo(() => (orders ?? []).map(o => o.os), [orders]);
  const launchedQuery = useQuery({
    queryKey: ["external-launched-orders", ...keyBase, numbers.length, external.data?.fetchedAt],
    queryFn: () => serviceOrderService.getByNumbers(numbers),
    enabled: numbers.length > 0,
    staleTime: 2 * 60 * 1000,
  });
  const launchedOrders = useMemo(() => launchedQuery.data ?? [], [launchedQuery.data]);
  const launched = useMemo(() => launchedOrders.map(o => o.serviceOrderNumber), [launchedOrders]);

  // Rotas ativas e também as em rascunho: a OS que já está num rascunho não está "solta" (aparece como "Em rota", com "(rascunho)").
  const routesQuery = useActiveRoutes();
  const draftsQuery = useDraftRoutes();
  const routes = useMemo(() => {
    const active = routesQuery.data ?? [];
    const seen = new Set(active.map(r => r.id));
    return [...active, ...(draftsQuery.data ?? []).filter(r => !seen.has(r.id))];
  }, [routesQuery.data, draftsQuery.data]);

  const inRoute = useMemo(() => {
    const m = new Map<string, string>();
    // Rotas ativas primeiro: se a OS está numa ativa e num rascunho, vale a ativa.
    const ordered = [...routes.filter(r => !r.isDraft), ...routes.filter(r => r.isDraft)];
    for (const r of ordered) {
      if (r.isCanceled || r.kind === "delivery") continue;
      const label = r.isDraft ? `${r.name} (rascunho)` : r.name;
      for (const s of r.stops || []) if (s.serviceOrder && !m.has(s.serviceOrder)) m.set(s.serviceOrder, label);
    }
    return m;
  }, [routes]);

  const { rows, counts } = useMemo(() => reconcileOrders(orders ?? [], launched, inRoute), [orders, launched, inRoute]);

  return {
    external: external.data,
    stops: external.data?.stops,
    orders: orderList,
    rows,
    counts,
    routes,
    launchedOrders,
    needUnidade,
    isLoading: external.isLoading,
    /** Atendimentos e rotas daqui ainda chegando: sem eles toda OS pareceria solta. */
    isLoadingSmartOs: launchedQuery.isLoading || routesQuery.isLoading || draftsQuery.isLoading,
    isFetching: external.isFetching,
    error: external.error,
    refetch: external.refetch,
  };
}
