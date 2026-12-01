"use client";

import { useMemo, useState } from "react";
import { format } from "date-fns";
import { AlertTriangle, FileSpreadsheet, Loader2, MessageCircle, Phone, RefreshCw, Search } from "lucide-react";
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
  DATE_CHECK_LABEL, SITUATION_LABEL, checkStopDates, dateCheckSheet, formatPhone, isMobile, parsePhones, reconciliationSheet, telHref, whatsappHref,
  type DateCheckRow, type DateCheckStatus, type ReconciledOrder, type Situation, type StopForCheck,
} from "@/lib/externalOrders";
import { downloadSpreadsheet } from "@/lib/spreadsheetXml";
import { ExternalOrderError } from "@/services/externalOrderService";

const ALL = "all";
const PAGE = 200;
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
  const [statusFilter, setStatusFilter] = useState(ALL);
  const [search, setSearch] = useState("");
  const [limit, setLimit] = useState(PAGE);

  const statuses = useMemo(() => Array.from(new Set(rows.map(r => r.status).filter((s): s is string => !!s))).sort(), [rows]);
  const visible = useMemo(() => {
    const q = search.trim().toLowerCase();
    const digits = q.replace(/\D/g, "");
    return rows.filter(r => {
      if (situation !== ALL && r.situation !== situation) return false;
      if (statusFilter !== ALL && r.status !== statusFilter) return false;
      if (!q) return true;
      if ([r.os, r.customer, r.city, r.neighborhood, r.model, r.routeName].some(v => (v || "").toLowerCase().includes(q))) return true;
      return digits.length >= 4 && (r.phone || "").replace(/\D/g, "").includes(digits);
    });
  }, [rows, situation, statusFilter, search]);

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
  const stopsToCheck = useMemo<StopForCheck[]>(() => {
    const out: StopForCheck[] = [];
    for (const r of routes) {
      if (r.isDraft || r.isCanceled || r.kind === "delivery") continue;
      for (const st of r.stops || []) {
        if (!st.serviceOrder) continue;
        out.push({ os: st.serviceOrder, routeName: r.name, technicianName: r.technicianName, stopDate: st.firstVisitDate, city: st.city, consumer: st.consumerName });
      }
    }
    return out;
  }, [routes]);
  const dateCheck = useMemo(() => checkStopDates(stopsToCheck, orders), [stopsToCheck, orders]);
  const dateVisible = useMemo(() => {
    const q = dateSearch.trim().toLowerCase();
    return dateCheck.rows.filter(r => {
      if (dateStatus !== ALL && r.status !== dateStatus) return false;
      return !q || [r.os, r.routeName, r.technicianName, r.consumer, r.city].some(v => (v || "").toLowerCase().includes(q));
    });
  }, [dateCheck, dateStatus, dateSearch]);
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
        <Tabs value={tab} onValueChange={v => setTab(v as typeof tab)}>
          <TabsList>
            <TabsTrigger value="abertas">OS abertas</TabsTrigger>
            <TabsTrigger value="datas">Datas das rotas{dateCheck.counts.diferente > 0 ? ` (${dateCheck.counts.diferente})` : ""}</TabsTrigger>
          </TabsList>

          <TabsContent value="abertas" className="mt-4 flex flex-col gap-6">
          <div className="grid grid-cols-2 gap-3 lg:grid-cols-4">
            {[
              { label: "Abertas no outro sistema", value: rows.length, cls: "" },
              { label: SITUATION_LABEL.sem_rota, value: counts.sem_rota, cls: counts.sem_rota > 0 ? "text-red-600" : "" },
              { label: SITUATION_LABEL.em_rota, value: counts.em_rota, cls: "" },
              { label: SITUATION_LABEL.lancada, value: counts.lancada, cls: "text-amber-700 dark:text-amber-400" },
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
                <Select value={statusFilter} onValueChange={v => { setStatusFilter(v); setLimit(PAGE); }}>
                  <SelectTrigger className="w-[210px]"><SelectValue placeholder="Status no outro sistema" /></SelectTrigger>
                  <SelectContent>
                    <SelectItem value={ALL}>Todos os status</SelectItem>
                    {statuses.map(s => <SelectItem key={s} value={s}>{s}</SelectItem>)}
                  </SelectContent>
                </Select>
                <div className="relative min-w-[200px] flex-1">
                  <Search className="absolute left-2.5 top-2.5 h-4 w-4 text-muted-foreground" />
                  <Input className="pl-8" placeholder="Buscar OS, cliente, telefone, cidade..." value={search} onChange={e => { setSearch(e.target.value); setLimit(PAGE); }} />
                </div>
              </div>
            </CardHeader>
            <CardContent>
              {isLoading ? <p className="text-sm text-muted-foreground">Carregando do outro sistema...</p> : visible.length === 0 ? (
                <p className="py-6 text-center text-sm text-muted-foreground">Nenhuma OS com esses filtros.</p>
              ) : (
                <>
                  <p className="mb-2 text-xs text-muted-foreground">{visible.length} OS</p>
                  <Table>
                    <TableHeader>
                      <TableRow>
                        <TableHead>OS</TableHead><TableHead>No SmartOS</TableHead><TableHead>Status lá</TableHead>
                        <TableHead className="text-right">Dias</TableHead><TableHead>Cliente</TableHead><TableHead>Contato</TableHead><TableHead>Local / modelo</TableHead>
                      </TableRow>
                    </TableHeader>
                    <TableBody>
                      {visible.slice(0, limit).map(r => <OrderRow key={r.os} r={r} />)}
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
            <div className="grid grid-cols-2 gap-3 lg:grid-cols-5">
              {(Object.keys(DATE_CHECK_LABEL) as DateCheckStatus[]).map(k => (
                <Card key={k}><CardContent className="p-4"><p className="text-xs text-muted-foreground">{DATE_CHECK_LABEL[k]}</p><p className={`text-2xl font-bold ${k === "diferente" && dateCheck.counts[k] > 0 ? "text-red-600" : ""}`}>{isLoading ? "…" : dateCheck.counts[k]}</p></CardContent></Card>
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
                  <div className="relative min-w-[200px] flex-1">
                    <Search className="absolute left-2.5 top-2.5 h-4 w-4 text-muted-foreground" />
                    <Input className="pl-8" placeholder="Buscar OS, rota, técnico, cliente..." value={dateSearch} onChange={e => { setDateSearch(e.target.value); setDateLimit(PAGE); }} />
                  </div>
                </div>
              </CardHeader>
              <CardContent>
                {isLoading ? <p className="text-sm text-muted-foreground">Carregando do outro sistema...</p> : dateVisible.length === 0 ? (
                  <p className="py-6 text-center text-sm text-muted-foreground">{stopsToCheck.length === 0 ? "Nenhuma OS em rotas ativas." : "Nenhuma parada com esses filtros."}</p>
                ) : (
                  <>
                    <p className="mb-2 text-xs text-muted-foreground">{dateVisible.length} parada(s)</p>
                    <Table>
                      <TableHeader>
                        <TableRow>
                          <TableHead>OS</TableHead><TableHead>Rota</TableHead><TableHead>Data na rota</TableHead>
                          <TableHead>GSPN: agendamento</TableHead><TableHead>GSPN: 1ª visita</TableHead><TableHead className="text-right">Diferença</TableHead><TableHead>Situação</TableHead>
                        </TableRow>
                      </TableHeader>
                      <TableBody>
                        {dateVisible.slice(0, dateLimit).map((r, i) => <DateRow key={`${r.os}-${r.routeName}-${i}`} r={r} />)}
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
      <TableCell className="font-mono font-semibold">{r.os}<span className="block font-sans text-xs font-normal text-muted-foreground">{r.consumer}</span></TableCell>
      <TableCell className="text-sm">{r.routeName}{r.technicianName && <span className="block text-xs text-muted-foreground">{r.technicianName}</span>}</TableCell>
      <TableCell className="whitespace-nowrap">{r.stopDate?.trim() || "—"}</TableCell>
      <TableCell className={`whitespace-nowrap ${r.gspnField === "agendamento" ? "font-semibold" : "text-muted-foreground"}`}>{gspnShow(r.appointment)}</TableCell>
      <TableCell className={`whitespace-nowrap ${r.gspnField === "primeira_visita" ? "font-semibold" : "text-muted-foreground"}`}>{gspnShow(r.firstVisit)}</TableCell>
      <TableCell className="whitespace-nowrap text-right">{r.diffDays == null ? "—" : r.diffDays === 0 ? "0" : `${r.diffDays > 0 ? "+" : ""}${r.diffDays} dia(s)`}</TableCell>
      <TableCell><Badge className={DATE_BADGE[r.status]}>{DATE_CHECK_LABEL[r.status]}</Badge>{r.gspnStatus && <span className="mt-1 block text-xs text-muted-foreground">{r.gspnStatus}</span>}</TableCell>
    </TableRow>
  );
}

function OrderRow({ r }: { r: ReconciledOrder }) {
  const phones = parsePhones(r.phone);
  return (
    <TableRow>
      <TableCell className="font-mono font-semibold">{r.os}</TableCell>
      <TableCell>
        <Badge className={SITUATION_BADGE[r.situation]}>{SITUATION_LABEL[r.situation]}</Badge>
        {r.routeName && <span className="mt-1 block text-xs text-muted-foreground">{r.routeName}</span>}
      </TableCell>
      <TableCell className="text-sm">{r.status || "—"}{r.reason && <span className="block text-xs text-muted-foreground">{r.reason}</span>}</TableCell>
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
    </TableRow>
  );
}
