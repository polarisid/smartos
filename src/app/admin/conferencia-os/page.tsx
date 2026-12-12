"use client";

import { useMemo, useState } from "react";
import { format } from "date-fns";
import { AlertTriangle, ArrowDown, ArrowUp, ArrowUpDown, FileSpreadsheet, FilterX, Loader2, MessageCircle, Phone, RefreshCw, Search } from "lucide-react";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import { Card, CardContent, CardDescription, CardHeader, CardTitle } from "@/components/ui/card";
import { Input } from "@/components/ui/input";
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from "@/components/ui/select";
import { Tabs, TabsContent, TabsList, TabsTrigger } from "@/components/ui/tabs";
import { Table, TableBody, TableCell, TableHead, TableHeader, TableRow } from "@/components/ui/table";
import { useToast } from "@/hooks/use-toast";
import { useOpenOrders } from "@/hooks/useOpenOrders";
import {
  DATE_CHECK_LABEL, NO_VALUE, SITUATION_LABEL, activeFilterCount, checkStopDates, dateCheckSheet, facetCounts, formatPhone, isMobile, isoToBr, matchesOrderFilters, nextSort, parsePhones, partsText, reconciliationSheet, sortBy, telHref, whatsappHref,
  type DateCheckRow, type DateCheckStatus, type OrderFilters, type OrderPart, type ReconciledOrder, type Situation, type SortDir, type StopForCheck,
} from "@/lib/externalOrders";
import { downloadSpreadsheet } from "@/lib/spreadsheetXml";
import { cn } from "@/lib/utils";
import { ExternalOrderError } from "@/services/externalOrderService";
import { ListSkeleton } from "@/components/ui/list-skeleton";
import { AnimatedNumber } from "@/components/motion/AnimatedNumber";

const ALL = "all";
const PAGE = 200;
type SortState = { key: string; dir: SortDir } | null;
const SITUATION_RANK: Record<Situation, number> = { sem_rota: 0, em_rota: 1, lancada: 2 };
const DATE_RANK: Record<DateCheckStatus, number> = { diferente: 0, sem_data_rota: 1, sem_agendamento: 2, fora_do_gspn: 3, ok: 4 };
const OPEN_SORT: Record<string, (r: ReconciledOrder) => string | number | null | undefined> = {
  os: r => r.os, situacao: r => SITUATION_RANK[r.situation], status: r => r.status, agendamento: r => r.visitIso, dias: r => r.agingDays,
  cliente: r => r.customer, local: r => r.city, pecas: r => r.parts?.length ?? 0,
};
const DATE_SORT: Record<string, (r: DateCheckRow) => string | number | null | undefined> = {
  os: r => r.os, rota: r => r.routeName, dataRota: r => r.stopIso, agendamento: r => r.gspnIso, primeira: r => r.firstIso,
  diferenca: r => (r.diffDays == null ? null : Math.abs(r.diffDays)), situacao: r => DATE_RANK[r.status], atraso: r => r.lateDays, pecas: r => r.parts?.length ?? 0,
};

const SITUATION_BADGE: Record<Situation, string> = {
  sem_rota: "bg-red-600/15 text-red-700 hover:bg-red-600/15 dark:text-red-400",
  em_rota: "bg-sky-500/15 text-sky-700 hover:bg-sky-500/15 dark:text-sky-300",
  lancada: "bg-amber-500/15 text-amber-700 hover:bg-amber-500/15 dark:text-amber-400",
};

/**
 * Conferência das OS abertas no outro sistema com o SmartOS: quais estão soltas (sem rota nem atendimento),
 * quais estão em rota e quais já têm atendimento lançado mas seguem abertas lá.
 */
export default function ConferenciaOsPage() {
  const { toast } = useToast();
  const { orders, rows, counts, routes, needUnidade, external, isLoading, isFetching, error, refetch } = useOpenOrders();

  const [situation, setSituation] = useState<Situation | typeof ALL>("sem_rota");
  const [search, setSearch] = useState("");
  const [limit, setLimit] = useState(PAGE);
  const [onlyLate, setOnlyLate] = useState(false);
  const [sortOpen, setSortOpen] = useState<SortState>(null);

  // Filtros do GSPN, valem para as duas abas: tipo de serviço, status, sub-status e peças.
  const [filters, setFilters] = useState<OrderFilters>({});
  const setFilter = (patch: Partial<OrderFilters>) => { setFilters(f => ({ ...f, ...patch })); setLimit(PAGE); setDateLimit(PAGE); };
  const typeFacets = useMemo(() => facetCounts(rows.map(r => r.serviceType)), [rows]);
  const statusFacets = useMemo(() => facetCounts(rows.map(r => r.status)), [rows]);
  const reasonFacets = useMemo(() => facetCounts(rows.map(r => r.reason)), [rows]);
  const rowsF = useMemo(() => rows.filter(r => matchesOrderFilters(filters, r)), [rows, filters]);
  const countsF = useMemo(() => {
    const c: Record<Situation, number> = { sem_rota: 0, em_rota: 0, lancada: 0 };
    rowsF.forEach(r => { c[r.situation]++; });
    return c;
  }, [rowsF]);

  const visible = useMemo(() => {
    const q = search.trim().toLowerCase();
    const digits = q.replace(/\D/g, "");
    return rowsF.filter(r => {
      if (situation !== ALL && r.situation !== situation) return false;
      if (onlyLate && !(r.lateDays && r.lateDays > 0)) return false;
      if (!q) return true;
      if ([r.os, r.customer, r.city, r.neighborhood, r.model, r.routeName].some(v => (v || "").toLowerCase().includes(q))) return true;
      return digits.length >= 4 && (r.phone || "").replace(/\D/g, "").includes(digits);
    });
  }, [rowsF, situation, search, onlyLate]);
  const sortedVisible = useMemo(() => (sortOpen && OPEN_SORT[sortOpen.key] ? sortBy(visible, OPEN_SORT[sortOpen.key], sortOpen.dir) : visible), [visible, sortOpen]);
  const lateCount = useMemo(() => rowsF.filter(r => (r.lateDays ?? 0) > 0).length, [rowsF]);

  const exportSheet = () => {
    if (visible.length === 0) {
      toast({ variant: "destructive", title: "Nada para exportar", description: "Ajuste os filtros." });
      return;
    }
    downloadSpreadsheet(`conferencia-os-${format(new Date(), "yyyy-MM-dd")}`, [reconciliationSheet(visible)]);
  };

  const errCode = error instanceof ExternalOrderError ? error.code : undefined;

  // ---- Datas das rotas x GSPN ----
  const [tab, setTab] = useState<"abertas" | "datas">("abertas");
  const [dateStatus, setDateStatus] = useState<DateCheckStatus | typeof ALL>("diferente");
  const [dateSearch, setDateSearch] = useState("");
  const [dateLimit, setDateLimit] = useState(PAGE);
  const [dateOnlyLate, setDateOnlyLate] = useState(false);
  const [sortDate, setSortDate] = useState<SortState>(null);
  const stopsToCheck = useMemo<StopForCheck[]>(() => {
    const out: StopForCheck[] = [];
    for (const r of routes) {
      if (r.isCanceled || r.kind === "delivery") continue;
      for (const st of r.stops || []) {
        if (!st.serviceOrder) continue;
        out.push({ os: st.serviceOrder, routeName: r.isDraft ? `${r.name} (rascunho)` : r.name, technicianName: r.technicianName, stopDate: st.firstVisitDate, city: st.city, consumer: st.consumerName });
      }
    }
    return out;
  }, [routes]);
  const dateCheck = useMemo(() => checkStopDates(stopsToCheck, orders), [stopsToCheck, orders]);
  // Os filtros do GSPN também valem aqui (a OS que não está no GSPN não tem tipo/status/peças: some quando há filtro ligado).
  const dateRowsF = useMemo(
    () => dateCheck.rows.filter(r => matchesOrderFilters(filters, { serviceType: r.serviceType, status: r.gspnStatus, reason: r.reason, parts: r.parts })),
    [dateCheck, filters],
  );
  const dateCountsF = useMemo(() => {
    const c: Record<DateCheckStatus, number> = { ok: 0, diferente: 0, sem_agendamento: 0, sem_data_rota: 0, fora_do_gspn: 0 };
    dateRowsF.forEach(r => { c[r.status]++; });
    return c;
  }, [dateRowsF]);
  const dateVisible = useMemo(() => {
    const q = dateSearch.trim().toLowerCase();
    return dateRowsF.filter(r => {
      if (dateStatus !== ALL && r.status !== dateStatus) return false;
      if (dateOnlyLate && !(r.lateDays && r.lateDays > 0)) return false;
      return !q || [r.os, r.routeName, r.technicianName, r.consumer, r.city].some(v => (v || "").toLowerCase().includes(q));
    });
  }, [dateRowsF, dateStatus, dateSearch, dateOnlyLate]);
  const sortedDate = useMemo(() => (sortDate && DATE_SORT[sortDate.key] ? sortBy(dateVisible, DATE_SORT[sortDate.key], sortDate.dir) : dateVisible), [dateVisible, sortDate]);
  const dateLateCount = useMemo(() => dateRowsF.filter(r => (r.lateDays ?? 0) > 0).length, [dateRowsF]);
  const exportDates = () => {
    if (dateVisible.length === 0) {
      toast({ variant: "destructive", title: "Nada para exportar", description: "Ajuste os filtros." });
      return;
    }
    downloadSpreadsheet(`datas-rotas-gspn-${format(new Date(), "yyyy-MM-dd")}`, [dateCheckSheet(dateVisible)]);
  };

  return (
    <div className="flex flex-col gap-6 p-4 sm:p-6">
      <div className="flex flex-wrap items-center justify-between gap-2">
        <div>
          <h1 className="text-2xl font-bold">Conferência de OS</h1>
          <p className="text-sm text-muted-foreground">OS abertas no outro sistema cruzadas com as rotas e os atendimentos do SmartOS.</p>
        </div>
        <div className="flex gap-2">
          <Button variant="outline" size="sm" disabled={isFetching || needUnidade} title="Lê as OS do GSPN e atualiza também a cópia local dos telefones" onClick={async () => {
            const r = await refetch();
            const cache = r.data?.cache;
            if (r.error) toast({ variant: "destructive", title: "Não foi possível atualizar", description: (r.error as Error).message });
            else if (cache) toast({ title: "Atualizado com o GSPN", description: `${cache.saved} OS e telefones guardados${cache.closed ? `; ${cache.closed} OS fechadas lá foram marcadas.` : "."}` });
            else toast({ variant: "destructive", title: "Lista atualizada, mas a cópia dos telefones não", description: "Confira se a migration 49 foi rodada." });
          }}>
            {isFetching ? <Loader2 className="mr-2 h-4 w-4 animate-spin" /> : <RefreshCw className="mr-2 h-4 w-4" />} Sincronizar com o GSPN
          </Button>
          <Button variant="outline" size="sm" onClick={tab === "datas" ? exportDates : exportSheet}><FileSpreadsheet className="mr-2 h-4 w-4" /> Exportar planilha</Button>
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
        <>
        <Card>
          <CardContent className="flex flex-wrap items-center gap-2 p-3">
            <FacetSelect label="Tipo de serviço" empty="(sem tipo)" width="w-[170px]" value={filters.serviceType} facets={typeFacets} onChange={v => setFilter({ serviceType: v })} />
            <FacetSelect label="Status" empty="(sem status)" width="w-[210px]" value={filters.status} facets={statusFacets} onChange={v => setFilter({ status: v })} />
            <FacetSelect label="Sub-status" empty="(sem sub-status)" width="w-[250px]" value={filters.reason} facets={reasonFacets} onChange={v => setFilter({ reason: v })} />
            <Select value={filters.parts ?? ALL} onValueChange={v => setFilter({ parts: v === ALL ? undefined : (v as "with" | "without") })}>
              <SelectTrigger className="w-[150px]"><SelectValue /></SelectTrigger>
              <SelectContent>
                <SelectItem value={ALL}>Peças: todas</SelectItem>
                <SelectItem value="with">Com peças</SelectItem>
                <SelectItem value="without">Sem peças</SelectItem>
              </SelectContent>
            </Select>
            <Input className="w-[200px]" placeholder="Código ou nome da peça" value={filters.partText ?? ""} onChange={e => setFilter({ partText: e.target.value })} />
            {activeFilterCount(filters) > 0 && (
              <Button variant="ghost" size="sm" onClick={() => setFilter({ serviceType: undefined, status: undefined, reason: undefined, parts: undefined, partText: undefined })}>
                <FilterX className="mr-1.5 h-4 w-4" /> Limpar filtros ({activeFilterCount(filters)})
              </Button>
            )}
          </CardContent>
        </Card>
        <Tabs value={tab} onValueChange={v => setTab(v as typeof tab)}>
          <TabsList>
            <TabsTrigger value="abertas">OS abertas</TabsTrigger>
            <TabsTrigger value="datas">Datas das rotas{dateCountsF.diferente > 0 ? ` (${dateCountsF.diferente})` : ""}</TabsTrigger>
          </TabsList>

          <TabsContent value="abertas" className="mt-4 flex flex-col gap-6">
          <div className="grid grid-cols-2 gap-3 lg:grid-cols-5">
            {[
              { label: "Abertas no outro sistema", value: rowsF.length, cls: "" },
              { label: SITUATION_LABEL.sem_rota, value: countsF.sem_rota, cls: countsF.sem_rota > 0 ? "text-red-600" : "" },
              { label: SITUATION_LABEL.em_rota, value: countsF.em_rota, cls: "" },
              { label: SITUATION_LABEL.lancada, value: countsF.lancada, cls: "text-amber-700 dark:text-amber-400" },
              { label: "Atrasadas (visita vencida)", value: lateCount, cls: lateCount > 0 ? "text-red-600" : "" },
            ].map(k => (
              <Card key={k.label}><CardContent className="p-4"><p className="text-xs text-muted-foreground">{k.label}</p><p className={`text-2xl font-bold ${k.cls}`}>{isLoading ? "…" : k.value}</p></CardContent></Card>
            ))}
          </div>

          <Card>
            <CardHeader className="pb-3">
              <CardTitle className="text-base">OS abertas</CardTitle>
              <CardDescription>
                &quot;Sem rota nem atendimento&quot; = a OS está aberta lá mas ainda não foi para uma rota nem atendida aqui.
                &quot;Atendimento lançado&quot; = já foi atendida aqui e continua aberta lá (confira se falta baixar).
                {external?.fetchedAt && <> Atualizado às {format(new Date(external.fetchedAt), "HH:mm")}.</>}
              </CardDescription>
              <div className="flex flex-wrap gap-2 pt-2">
                <Select value={situation} onValueChange={v => { setSituation(v as typeof situation); setLimit(PAGE); }}>
                  <SelectTrigger className="w-[230px]"><SelectValue /></SelectTrigger>
                  <SelectContent>
                    <SelectItem value={ALL}>Todas as situações</SelectItem>
                    {(Object.keys(SITUATION_LABEL) as Situation[]).map(s => <SelectItem key={s} value={s}>{SITUATION_LABEL[s]}</SelectItem>)}
                  </SelectContent>
                </Select>
                <Button variant={onlyLate ? "default" : "outline"} onClick={() => { setOnlyLate(v => !v); setLimit(PAGE); }} title="OS cuja data de visita no GSPN já passou e que seguem abertas">
                  Só atrasadas ({lateCount})
                </Button>
                <div className="relative min-w-[200px] flex-1">
                  <Search className="absolute left-2.5 top-2.5 h-4 w-4 text-muted-foreground" />
                  <Input className="pl-8" placeholder="Buscar OS, cliente, telefone, cidade..." value={search} onChange={e => { setSearch(e.target.value); setLimit(PAGE); }} />
                </div>
              </div>
            </CardHeader>
            <CardContent>
              {isLoading ? <ListSkeleton label="Carregando do outro sistema" /> : visible.length === 0 ? (
                <p className="py-6 text-center text-sm text-muted-foreground">Nenhuma OS com esses filtros.</p>
              ) : (
                <>
                  <p className="mb-2 text-xs text-muted-foreground">{visible.length} OS</p>
                  <Table>
                    <TableHeader>
                      <TableRow>
                        <SortHead label="OS" k="os" sort={sortOpen} onSort={k => setSortOpen(nextSort(sortOpen, k))} />
                        <SortHead label="No SmartOS" k="situacao" sort={sortOpen} onSort={k => setSortOpen(nextSort(sortOpen, k))} />
                        <SortHead label="Status lá" k="status" sort={sortOpen} onSort={k => setSortOpen(nextSort(sortOpen, k))} />
                        <SortHead label="Agendamento" k="agendamento" sort={sortOpen} onSort={k => setSortOpen(nextSort(sortOpen, k))} />
                        <SortHead label="Dias" k="dias" right sort={sortOpen} onSort={k => setSortOpen(nextSort(sortOpen, k))} />
                        <SortHead label="Cliente" k="cliente" sort={sortOpen} onSort={k => setSortOpen(nextSort(sortOpen, k))} />
                        <TableHead>Contato</TableHead>
                        <SortHead label="Local / modelo" k="local" sort={sortOpen} onSort={k => setSortOpen(nextSort(sortOpen, k))} />
                        <SortHead label="Peças" k="pecas" sort={sortOpen} onSort={k => setSortOpen(nextSort(sortOpen, k))} />
                      </TableRow>
                    </TableHeader>
                    <TableBody>
                      {sortedVisible.slice(0, limit).map(r => <OrderRow key={r.os} r={r} />)}
                    </TableBody>
                  </Table>
                  {visible.length > limit && (
                    <div className="pt-3 text-center"><Button variant="outline" size="sm" onClick={() => setLimit(l => l + PAGE)}>Mostrar mais ({visible.length - limit})</Button></div>
                  )}
                </>
              )}
            </CardContent>
          </Card>
          </TabsContent>

          <TabsContent value="datas" className="mt-4 flex flex-col gap-6">
            <div className="grid grid-cols-2 gap-3 lg:grid-cols-6">
              <Card><CardContent className="p-4"><p className="text-xs text-muted-foreground">Atrasadas (visita vencida)</p><p className={`text-2xl font-bold ${dateLateCount > 0 ? "text-red-600" : ""}`}>{isLoading ? "…" : <span className={`inline-block ${dateLateCount > 0 ? "attention-once" : ""}`}><AnimatedNumber value={dateLateCount} /></span>}</p></CardContent></Card>
              {(Object.keys(DATE_CHECK_LABEL) as DateCheckStatus[]).map(k => (
                <Card key={k}><CardContent className="p-4"><p className="text-xs text-muted-foreground">{DATE_CHECK_LABEL[k]}</p><p className={`text-2xl font-bold ${k === "diferente" && dateCountsF[k] > 0 ? "text-red-600" : ""}`}>{isLoading ? "…" : dateCountsF[k]}</p></CardContent></Card>
              ))}
            </div>
            <Card>
              <CardHeader className="pb-3">
                <CardTitle className="text-base">Data da parada na rota x agendamento no GSPN</CardTitle>
                <CardDescription>
                  Compara a data da visita de cada parada das rotas ativas com o último agendamento da OS no GSPN (sem agendamento, usa a 1ª visita).
                  &quot;Data diferente&quot; = reagendaram um dos lados depois que a rota foi montada: ajuste a rota ou o GSPN.
                </CardDescription>
                <div className="flex flex-wrap gap-2 pt-2">
                  <Select value={dateStatus} onValueChange={v => { setDateStatus(v as typeof dateStatus); setDateLimit(PAGE); }}>
                    <SelectTrigger className="w-[230px]"><SelectValue /></SelectTrigger>
                    <SelectContent>
                      <SelectItem value={ALL}>Todas as situações</SelectItem>
                      {(Object.keys(DATE_CHECK_LABEL) as DateCheckStatus[]).map(k => <SelectItem key={k} value={k}>{DATE_CHECK_LABEL[k]}</SelectItem>)}
                    </SelectContent>
                  </Select>
                  <Button variant={dateOnlyLate ? "default" : "outline"} onClick={() => { setDateOnlyLate(v => !v); setDateLimit(PAGE); }} title="Paradas cuja data de visita (a do GSPN; sem ela, a da rota) já passou e que seguem abertas no GSPN">
                    Só atrasadas ({dateLateCount})
                  </Button>
                  <div className="relative min-w-[200px] flex-1">
                    <Search className="absolute left-2.5 top-2.5 h-4 w-4 text-muted-foreground" />
                    <Input className="pl-8" placeholder="Buscar OS, rota, técnico, cliente..." value={dateSearch} onChange={e => { setDateSearch(e.target.value); setDateLimit(PAGE); }} />
                  </div>
                </div>
              </CardHeader>
              <CardContent>
                {isLoading ? <ListSkeleton label="Carregando do outro sistema" /> : dateVisible.length === 0 ? (
                  <p className="py-6 text-center text-sm text-muted-foreground">{stopsToCheck.length === 0 ? "Nenhuma OS em rotas ativas." : "Nenhuma parada com esses filtros."}</p>
                ) : (
                  <>
                    <p className="mb-2 text-xs text-muted-foreground">{dateVisible.length} parada(s)</p>
                    <Table>
                      <TableHeader>
                        <TableRow>
                          <SortHead label="OS" k="os" sort={sortDate} onSort={k => setSortDate(nextSort(sortDate, k))} />
                          <SortHead label="Rota" k="rota" sort={sortDate} onSort={k => setSortDate(nextSort(sortDate, k))} />
                          <SortHead label="Data na rota" k="dataRota" sort={sortDate} onSort={k => setSortDate(nextSort(sortDate, k))} />
                          <SortHead label="GSPN: agendamento" k="agendamento" sort={sortDate} onSort={k => setSortDate(nextSort(sortDate, k))} />
                          <SortHead label="GSPN: 1ª visita" k="primeira" sort={sortDate} onSort={k => setSortDate(nextSort(sortDate, k))} />
                          <SortHead label="Diferença" k="diferenca" right sort={sortDate} onSort={k => setSortDate(nextSort(sortDate, k))} />
                          <SortHead label="Situação" k="situacao" sort={sortDate} onSort={k => setSortDate(nextSort(sortDate, k))} />
                          <SortHead label="Atraso" k="atraso" sort={sortDate} onSort={k => setSortDate(nextSort(sortDate, k))} />
                          <SortHead label="Peças" k="pecas" sort={sortDate} onSort={k => setSortDate(nextSort(sortDate, k))} />
                        </TableRow>
                      </TableHeader>
                      <TableBody>
                        {sortedDate.slice(0, dateLimit).map((r, i) => <DateRow key={`${r.os}-${r.routeName}-${i}`} r={r} />)}
                      </TableBody>
                    </Table>
                    {dateVisible.length > dateLimit && (
                      <div className="pt-3 text-center"><Button variant="outline" size="sm" onClick={() => setDateLimit(l => l + PAGE)}>Mostrar mais ({dateVisible.length - dateLimit})</Button></div>
                    )}
                  </>
                )}
              </CardContent>
            </Card>
          </TabsContent>
        </Tabs>
        </>
      )}
    </div>
  );
}

const DATE_BADGE: Record<DateCheckStatus, string> = {
  ok: "bg-green-600/15 text-green-700 hover:bg-green-600/15 dark:text-green-400",
  diferente: "bg-red-600/15 text-red-700 hover:bg-red-600/15 dark:text-red-400",
  sem_agendamento: "bg-amber-500/15 text-amber-700 hover:bg-amber-500/15 dark:text-amber-400",
  sem_data_rota: "bg-amber-500/15 text-amber-700 hover:bg-amber-500/15 dark:text-amber-400",
  fora_do_gspn: "bg-sky-500/15 text-sky-700 hover:bg-sky-500/15 dark:text-sky-300",
};

const gspnShow = (v?: string) => (!v || v.trim() === "00/00/0000" ? "—" : v);

function DateRow({ r }: { r: DateCheckRow }) {
  return (
    <TableRow>
      <TableCell className="font-mono font-semibold">{r.os}{r.serviceType && <span className="ml-1.5 font-sans text-[10px] font-normal text-muted-foreground">{r.serviceType}</span>}<span className="block font-sans text-xs font-normal text-muted-foreground">{r.consumer}</span></TableCell>
      <TableCell className="text-sm">{r.routeName}{r.technicianName && <span className="block text-xs text-muted-foreground">{r.technicianName}</span>}</TableCell>
      <TableCell className="whitespace-nowrap">{r.stopDate?.trim() || "—"}</TableCell>
      <TableCell className={`whitespace-nowrap ${r.gspnField === "agendamento" ? "font-semibold" : "text-muted-foreground"}`}>{gspnShow(r.appointment)}</TableCell>
      <TableCell className={`whitespace-nowrap ${r.gspnField === "primeira_visita" ? "font-semibold" : "text-muted-foreground"}`}>{gspnShow(r.firstVisit)}</TableCell>
      <TableCell className="whitespace-nowrap text-right">{r.diffDays == null ? "—" : r.diffDays === 0 ? "0" : `${r.diffDays > 0 ? "+" : ""}${r.diffDays} dia(s)`}</TableCell>
      <TableCell><Badge className={DATE_BADGE[r.status]}>{DATE_CHECK_LABEL[r.status]}</Badge>{r.gspnStatus && <span className="mt-1 block text-xs text-muted-foreground">{r.gspnStatus}{r.reason ? ` · ${r.reason}` : ""}</span>}</TableCell>
      <TableCell className="whitespace-nowrap text-sm">{r.lateDays ? <LateBadge days={r.lateDays} /> : <span className="text-muted-foreground">—</span>}</TableCell>
      <PartsCell parts={r.parts} />
    </TableRow>
  );
}

function OrderRow({ r }: { r: ReconciledOrder }) {
  const phones = parsePhones(r.phone);
  return (
    <TableRow>
      <TableCell className="font-mono font-semibold">{r.os}{r.serviceType && <span className="block font-sans text-[10px] font-normal text-muted-foreground">{r.serviceType}</span>}</TableCell>
      <TableCell>
        <Badge className={SITUATION_BADGE[r.situation]}>{SITUATION_LABEL[r.situation]}</Badge>
        {r.routeName && <span className="mt-1 block text-xs text-muted-foreground">{r.routeName}</span>}
      </TableCell>
      <TableCell className="text-sm">{r.status || "—"}{r.reason && <span className="block text-xs text-muted-foreground">{r.reason}</span>}</TableCell>
      <TableCell className="whitespace-nowrap text-sm">{r.visitIso ? isoToBr(r.visitIso) : <span className="text-muted-foreground">—</span>}<LateBadge days={r.lateDays} /></TableCell>
      <TableCell className="text-right">{r.agingDays ?? "—"}</TableCell>
      <TableCell className="max-w-[14rem] whitespace-normal text-sm">{r.customer || "—"}</TableCell>
      <TableCell className="whitespace-nowrap text-sm">
        {phones.length === 0 ? <span className="text-muted-foreground">{r.phone || "—"}</span> : phones.map(p => (
          <div key={p} className="flex items-center gap-1">
            <span className="font-mono">{formatPhone(p)}</span>
            <Button asChild variant="ghost" size="icon" className="h-7 w-7"><a href={telHref(p)} aria-label="Ligar"><Phone className="h-3.5 w-3.5" /></a></Button>
            {isMobile(p) && <Button asChild variant="ghost" size="icon" className="h-7 w-7"><a href={whatsappHref(p)} target="_blank" rel="noopener noreferrer" aria-label="WhatsApp"><MessageCircle className="h-3.5 w-3.5" /></a></Button>}
          </div>
        ))}
      </TableCell>
      <TableCell className="whitespace-normal text-sm">{[r.city, r.neighborhood].filter(Boolean).join(" · ") || "—"}{r.model && <span className="block text-xs text-muted-foreground">{r.model}</span>}</TableCell>
      <PartsCell parts={r.parts} />
    </TableRow>
  );
}

function FacetSelect({ label, empty, width, value, facets, onChange }: {
  label: string; empty: string; width: string; value?: string; facets: { value: string; count: number }[]; onChange: (v?: string) => void;
}) {
  return (
    <Select value={value ?? ALL} onValueChange={v => onChange(v === ALL ? undefined : v)}>
      <SelectTrigger className={width}><SelectValue placeholder={label} /></SelectTrigger>
      <SelectContent>
        <SelectItem value={ALL}>{label}: todos</SelectItem>
        {facets.map(f => <SelectItem key={f.value} value={f.value}>{f.value === NO_VALUE ? empty : f.value} ({f.count})</SelectItem>)}
      </SelectContent>
    </Select>
  );
}

function PartsCell({ parts }: { parts?: OrderPart[] }) {
  if (!parts || parts.length === 0) return <TableCell className="text-sm text-muted-foreground">—</TableCell>;
  const shown = parts.slice(0, 2);
  return (
    <TableCell className="whitespace-nowrap font-mono text-xs" title={partsText(parts)}>
      {shown.map(p => <span key={p.code} className="block">{p.code}{p.quantity && p.quantity > 1 ? ` (x${p.quantity})` : ""}</span>)}
      {parts.length > shown.length && <span className="block font-sans text-muted-foreground">+{parts.length - shown.length} peça(s)</span>}
    </TableCell>
  );
}

function SortHead({ label, k, sort, onSort, right }: { label: string; k: string; sort: SortState; onSort: (k: string) => void; right?: boolean }) {
  const active = sort?.key === k;
  return (
    <TableHead className={right ? "text-right" : undefined} aria-sort={active ? (sort!.dir === "asc" ? "ascending" : "descending") : "none"}>
      <button type="button" onClick={() => onSort(k)} title="Clique para ordenar" className={cn("inline-flex items-center gap-1 hover:text-foreground", right && "flex-row-reverse", active && "font-semibold text-foreground")}>
        {label}
        {active ? (sort!.dir === "asc" ? <ArrowUp className="h-3 w-3" /> : <ArrowDown className="h-3 w-3" />) : <ArrowUpDown className="h-3 w-3 opacity-40" />}
      </button>
    </TableHead>
  );
}

function LateBadge({ days }: { days: number | null }) {
  if (!days || days <= 0) return null;
  return <span className="mt-1 block"><Badge className="bg-red-600/15 text-red-700 hover:bg-red-600/15 dark:text-red-400">Atrasada {days} dia(s)</Badge></span>;
}
