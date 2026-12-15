"use client";

import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import { useQuery } from "@tanstack/react-query";
import { format } from "date-fns";
import { AlertTriangle, Loader2, RefreshCw } from "lucide-react";
import { DatesView } from "@/components/conferencia/DatesView";
import { GspnFilters } from "@/components/conferencia/GspnFilters";
import { QueueView } from "@/components/conferencia/QueueView";
import { TrackingPanel, type Drill } from "@/components/conferencia/TrackingPanel";
import { TREATMENTS_KEY } from "@/components/conferencia/TreatmentDialog";
import { useAuth } from "@/context/AuthContext";
import { Button } from "@/components/ui/button";
import { Card, CardContent } from "@/components/ui/card";
import { Tabs, TabsContent, TabsList, TabsTrigger } from "@/components/ui/tabs";
import { useDeliveryRoutes, useTechnicians } from "@/hooks/queries";
import { useToast } from "@/hooks/use-toast";
import { useOpenOrders } from "@/hooks/useOpenOrders";
import { checkStopDates, matchesOrderFilters, type OrderFilters, type StopForCheck } from "@/lib/externalOrders";
import { buildQueue } from "@/lib/osQueue";
import { trackRows, trackingSummary, treatmentsByOs } from "@/lib/osTracking";
import { osTreatmentService } from "@/services/supabase/osTreatmentService";
import { ExternalOrderError } from "@/services/externalOrderService";

/**
 * Controle das OS abertas no GSPN: um painel de acompanhamento (idade, atraso, tratativas), a fila de trabalho
 * (colocar em rota, marcar retorno, acertar data, baixar no GSPN) e a conferência da data de cada parada.
 */
export default function ConferenciaOsPage() {
  const { toast } = useToast();
  const { orders, launchedOrders, routes, needUnidade, external, isLoading, isLoadingSmartOs, isFetching, error, refetch } = useOpenOrders();
  const { data: deliveryRoutes = [] } = useDeliveryRoutes();
  const { data: technicians = [] } = useTechnicians();
  const { activeUnidadeId, appUser } = useAuth();
  const treatmentsQuery = useQuery({
    queryKey: [TREATMENTS_KEY, activeUnidadeId, appUser?.uid],
    queryFn: () => osTreatmentService.getRecent(activeUnidadeId),
    enabled: !!appUser?.uid && !needUnidade,
    staleTime: 60 * 1000,
    retry: false,
  });
  const treatments = useMemo(() => treatmentsQuery.data ?? [], [treatmentsQuery.data]);
  const treatmentMap = useMemo(() => treatmentsByOs(treatments), [treatments]);
  const [tab, setTab] = useState("painel");
  const [focus, setFocus] = useState<(Drill & { n: number }) | undefined>();
  const drill = (d: Drill) => { setFocus(f => ({ ...d, n: (f?.n ?? 0) + 1 })); setTab("fila"); };
  // O clique no painel costuma vir do meio da página: volta para o topo da fila aberta.
  const topRef = useRef<HTMLDivElement>(null);
  useEffect(() => {
    const el = topRef.current;
    if (!focus || !el) return;
    // Só na vertical: scrollIntoView também rolaria para o lado quando a barra do topo é mais larga que a tela.
    window.scrollTo({ top: Math.max(0, el.getBoundingClientRect().top + window.scrollY - 64), left: window.scrollX, behavior: "smooth" });
  }, [focus]);
  const loading = isLoading || isLoadingSmartOs;

  // Filtros do GSPN: valem para as duas visões.
  const [filters, setFilters] = useState<OrderFilters>({});

  const queue = useMemo(() => buildQueue(orders, launchedOrders, routes, deliveryRoutes), [orders, launchedOrders, routes, deliveryRoutes]);
  const queueRows = useMemo(() => trackRows(queue.filter(r => matchesOrderFilters(filters, r)), treatmentMap), [queue, filters, treatmentMap]);
  const summary = useMemo(() => trackingSummary(queueRows, treatments), [queueRows, treatments]);
  const technicianName = useCallback((id: string) => technicians.find(t => t.id === id)?.name, [technicians]);

  // ---- Datas das rotas x GSPN ----
  const stopsToCheck = useMemo<StopForCheck[]>(() => {
    const out: StopForCheck[] = [];
    for (const r of routes) {
      if (r.isCanceled || r.kind === "delivery") continue;
      for (const st of r.stops || []) {
        if (!st.serviceOrder || st.isReallocated) continue;
        out.push({ os: st.serviceOrder, routeName: r.isDraft ? `${r.name} (rascunho)` : r.name, technicianName: r.technicianName, stopDate: st.firstVisitDate, city: st.city, consumer: st.consumerName });
      }
    }
    return out;
  }, [routes]);
  const dateCheck = useMemo(() => checkStopDates(stopsToCheck, orders), [stopsToCheck, orders]);
  // A OS que não está no GSPN não tem tipo/status/peças: some quando há filtro ligado.
  const dateRows = useMemo(
    () => dateCheck.rows.filter(r => matchesOrderFilters(filters, { serviceType: r.serviceType, status: r.gspnStatus, reason: r.reason, parts: r.parts })),
    [dateCheck, filters],
  );
  const differentDates = useMemo(() => dateRows.filter(r => r.status === "diferente").length, [dateRows]);

  const errCode = error instanceof ExternalOrderError ? error.code : undefined;

  const sync = async () => {
    const r = await refetch();
    const cache = r.data?.cache;
    if (r.error) toast({ variant: "destructive", title: "Não foi possível atualizar", description: (r.error as Error).message });
    else if (cache) toast({ title: "Atualizado com o GSPN", description: `${cache.saved} OS e telefones guardados${cache.closed ? `; ${cache.closed} OS fechadas lá foram marcadas.` : "."}` });
    else toast({ variant: "destructive", title: "Lista atualizada, mas a cópia dos telefones não", description: "Confira se a migration 49 foi rodada." });
  };

  return (
    <div ref={topRef} className="flex flex-col gap-4 p-4 sm:p-6">
      <div className="flex flex-wrap items-center justify-between gap-2">
        <div>
          <h1 className="text-2xl font-bold">Conferência de OS</h1>
          <p className="text-sm text-muted-foreground">
            O que fazer com cada OS aberta no GSPN{!loading && !error && !needUnidade ? `: ${queue.length} abertas` : ""}
            {external?.fetchedAt ? `, atualizado às ${format(new Date(external.fetchedAt), "HH:mm")}` : ""}.
          </p>
        </div>
        <div className="flex gap-2">
          {!error && !needUnidade && <GspnFilters rows={queue} value={filters} onChange={setFilters} />}
          <Button variant="outline" size="sm" disabled={isFetching || needUnidade} title="Lê as OS do GSPN e atualiza também a cópia local dos telefones" onClick={sync}>
            {isFetching ? <Loader2 className="animate-spin" /> : <RefreshCw />} Sincronizar com o GSPN
          </Button>
        </div>
      </div>

      {needUnidade && (
        <Card><CardContent className="p-4 text-sm">Selecione uma unidade no seletor no topo para ver as OS dela.</CardContent></Card>
      )}

      {error && (
        <Card className="border-amber-500/50 bg-amber-500/10">
          <CardContent className="flex items-start gap-2 p-4 text-sm">
            <AlertTriangle className="mt-0.5 h-4 w-4 shrink-0 text-amber-600" />
            <span>
              {errCode === "not_configured" ? <>A integração não está configurada no servidor. Defina <code>OTHER_SUPABASE_URL</code> e <code>OTHER_SUPABASE_SERVICE_KEY</code> (no <code>.env.local</code> e na Vercel) e faça um novo deploy.</>
                : errCode === "no_asc" ? <>Esta unidade ainda não tem a assistência vinculada ao outro sistema. Rode a migration <code>48_unidade_asc_code.sql</code> e confira o campo <code>asc_code</code> da unidade.</>
                : (error as Error).message}
            </span>
          </CardContent>
        </Card>
      )}

      {!error && !needUnidade && (
        <Tabs value={tab} onValueChange={setTab}>
          {treatmentsQuery.error && (
            <p className="mb-2 text-sm text-amber-700 dark:text-amber-400">
              Não foi possível ler as tratativas ({(treatmentsQuery.error as Error).message}). Confira se a migration <code>58_os_treatments.sql</code> foi rodada.
            </p>
          )}
          <TabsList>
            <TabsTrigger value="painel">Painel</TabsTrigger>
            <TabsTrigger value="fila">O que fazer</TabsTrigger>
            <TabsTrigger value="datas">Datas das rotas{differentDates > 0 ? ` (${differentDates})` : ""}</TabsTrigger>
          </TabsList>
          <TabsContent value="painel" className="mt-4">
            <TrackingPanel summary={summary} treatments={treatments} isLoading={loading} onDrill={drill} />
          </TabsContent>
          <TabsContent value="fila" className="mt-4" forceMount hidden={tab !== "fila"}>
            <QueueView rows={queueRows} isLoading={loading} technicianName={technicianName} treatments={treatmentMap} focus={focus} />
          </TabsContent>
          <TabsContent value="datas" className="mt-4">
            <DatesView rows={dateRows} isLoading={loading} hasStops={stopsToCheck.length > 0} />
          </TabsContent>
        </Tabs>
      )}
    </div>
  );
}
