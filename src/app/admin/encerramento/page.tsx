"use client";

import { useMemo, useState } from "react";
import { useQuery, useQueryClient } from "@tanstack/react-query";
import { endOfDay, format, startOfDay, subDays } from "date-fns";
import { AlertTriangle, Camera, CheckCircle2, ChevronDown, ClipboardCheck, Copy, Download, FileText, Loader2, PackageCheck, Search, Undo2 } from "lucide-react";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import { Card, CardContent, CardDescription, CardHeader, CardTitle } from "@/components/ui/card";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from "@/components/ui/select";
import { Table, TableBody, TableCell, TableHead, TableHeader, TableRow } from "@/components/ui/table";
import { useAuth } from "@/context/AuthContext";
import { useCodes, useTechnicians } from "@/hooks/queries";
import { useToast } from "@/hooks/use-toast";
import { copyToClipboard } from "@/lib/clipboard";
import {
  buildClosingSummary, buildServiceOrderText, closingPartsForOrder, findRecentDuplicates, indexStopsBySO, parseReplacedParts, warrantyTypeFor,
  type ClosingPart,
} from "@/lib/orderClosing";
import type { ServiceOrder, TechnicalReportPhoto } from "@/lib/data";
import { downloadPhotosZip, photoFileNames } from "@/lib/photoZip";
import { ToastAction } from "@/components/ui/toast";
import { orderClosingService, type OrderClosing } from "@/services/supabase/orderClosingService";
import { routeService } from "@/services/supabase/routeService";
import { serviceOrderService } from "@/services/supabase/serviceOrderService";
import { technicalReportService } from "@/services/supabase/technicalReportService";
import { downloadChecklistPdf } from "@/lib/technicalReportPdf";
import { ListSkeleton } from "@/components/ui/list-skeleton";

const SERVICE_TYPE_LABELS: Record<string, string> = {
  reparo_samsung: "Reparo Samsung",
  visita_orcamento_samsung: "Visita Orçamento",
  visita_assurant: "Visita Assurant",
  coleta_eco_rma: "Coleta Eco/RMA",
  instalacao_inicial: "Instalação Inicial",
};

// Tipo do serviço Samsung escolhido no lançamento ("Tipo de reparo") ou vindo da planilha da rota.
const WARRANTY_LABELS: Record<string, { label: string; className: string }> = {
  LP: { label: "LP · Em garantia", className: "bg-green-600/15 text-green-700 hover:bg-green-600/15 dark:text-green-400" },
  OW: { label: "OW · Fora de garantia", className: "bg-blue-600/15 text-blue-700 hover:bg-blue-600/15 dark:text-blue-400" },
  VOID: { label: "VOID · Exclusão", className: "bg-slate-500/15 text-slate-700 hover:bg-slate-500/15 dark:text-slate-300" },
};

const PAGE_SIZE = 25;
const NONE = "all";

type ClosingFilter = "pending" | "closed" | "all";

type Entry = {
  order: ServiceOrder;
  technicianName: string;
  parts: ClosingPart[];
  text: string;
  missingTracking: number;
  /** undefined = ainda carregando; [] = sem relatório fotográfico. */
  photos: TechnicalReportPhoto[] | undefined;
  /** Id do relatório mais novo da OS que usou checklist; undefined = sem checklist (ou ainda carregando). */
  checklistReportId: string | undefined;
  /** Tipo do serviço Samsung (LP, OW, VOID...); vazio quando não há. */
  warranty: string;
  /** Presente quando a OS já foi marcada como encerrada no sistema. */
  closing: OrderClosing | undefined;
  /** Outros lançamentos recentes da mesma OS com o mesmo status (possível envio duplicado). */
  duplicates: DuplicateInfo[];
};

type DuplicateInfo = {
  order: ServiceOrder;
  technicianName: string;
  differences: string[];
  closed: boolean;
};

/** "2 min antes", "3 h depois" - quanto o outro lançamento está distante deste. */
function relativeLaunch(thisDate: Date, otherDate: Date): string {
  const diffMin = Math.round((thisDate.getTime() - otherDate.getTime()) / 60000);
  const abs = Math.abs(diffMin);
  const span = abs < 1 ? "menos de 1 min" : abs < 60 ? `${abs} min` : `${Math.round(abs / 60)} h`;
  return `${span} ${diffMin >= 0 ? "antes" : "depois"}`;
}

export default function OrderClosingPage() {
  const { toast } = useToast();
  const { activeUnidadeId, appUser } = useAuth();
  const queryClient = useQueryClient();
  const isMaster = appUser?.role === "master";
  const enabled = !!appUser?.uid;
  const keyBase = [activeUnidadeId, appUser?.uid];

  const [from, setFrom] = useState(() => format(subDays(new Date(), 6), "yyyy-MM-dd"));
  const [to, setTo] = useState(() => format(new Date(), "yyyy-MM-dd"));
  const [technicianId, setTechnicianId] = useState(NONE);
  const [search, setSearch] = useState("");
  const [closingFilter, setClosingFilter] = useState<ClosingFilter>("pending");
  const [onlyDuplicates, setOnlyDuplicates] = useState(false);
  const [onlyFinalized, setOnlyFinalized] = useState(true);
  const [onlyWithParts, setOnlyWithParts] = useState(false);
  const [onlyMissingTracking, setOnlyMissingTracking] = useState(false);
  const [visible, setVisible] = useState(PAGE_SIZE);

  const start = useMemo(() => startOfDay(new Date(`${from}T12:00:00`)), [from]);
  const end = useMemo(() => endOfDay(new Date(`${to}T12:00:00`)), [to]);
  const rangeOk = !Number.isNaN(start.getTime()) && !Number.isNaN(end.getTime()) && start <= end;

  const { data: orders = [], isLoading: loadingOrders, isError: errOrders } = useQuery({
    queryKey: ["closing-orders", ...keyBase, from, to],
    queryFn: () => serviceOrderService.getByDateRange(start, end, activeUnidadeId),
    enabled: enabled && rangeOk,
  });
  // OS do período e as OS de onde saíram peças emprestadas: só as rotas que as contêm interessam (de qualquer data).
  const routeOrderNumbers = useMemo(() => Array.from(new Set(orders.flatMap(o => [
    o.serviceOrderNumber,
    ...parseReplacedParts(o.replacedPart).map(p => p.fromOrder || ""),
  ]).filter(Boolean))).sort(), [orders]);
  // Rotas inclusive as de entrega: é nelas que ficam as peças e os códigos de rastreio.
  const { data: routes = [], isLoading: loadingRoutes, isError: errRoutes } = useQuery({
    queryKey: ["closing-routes", ...keyBase, routeOrderNumbers],
    queryFn: () => routeService.getByServiceOrders(routeOrderNumbers, activeUnidadeId),
    enabled: enabled && routeOrderNumbers.length > 0,
    staleTime: 2 * 60 * 1000,
  });
  // Fotos do relatório fotográfico de cada OS do período (carregam depois da lista, que aparece sem esperar).
  const { data: photosBySO } = useQuery({
    queryKey: ["closing-photos", ...keyBase, from, to, orders.length],
    queryFn: () => technicalReportService.getPhotosByServiceOrderNumbers(orders.map(o => o.serviceOrderNumber), activeUnidadeId),
    enabled: enabled && orders.length > 0,
    staleTime: 2 * 60 * 1000,
  });
  // Relatório (com checklist) mais novo de cada OS: habilita o botão "Baixar checklist".
  const { data: checklistBySO } = useQuery({
    queryKey: ["closing-checklists", ...keyBase, from, to, orders.length],
    queryFn: () => technicalReportService.getChecklistReportIdsByServiceOrderNumbers(orders.map(o => o.serviceOrderNumber), activeUnidadeId),
    enabled: enabled && orders.length > 0,
    staleTime: 2 * 60 * 1000,
  });
  // OS já encerradas no sistema. Se a tabela ainda não existe no banco (migração 30), a lista segue funcionando:
  // todas aparecem como pendentes e o botão de marcar avisa o motivo.
  const closingKey = ["closing-status", ...keyBase, from, to, orders.length];
  const { data: closings, isError: errClosings } = useQuery({
    queryKey: closingKey,
    queryFn: () => orderClosingService.getByOrderIds(orders.map(o => o.id)),
    enabled: enabled && orders.length > 0,
    retry: false,
  });
  const { data: technicians = [] } = useTechnicians();
  const { data: codes } = useCodes();

  const techName = useMemo(() => new Map(technicians.map(t => [t.id, t.name])), [technicians]);
  const stopsBySO = useMemo(() => indexStopsBySO(routes), [routes]);

  // Calculado sobre todas as OS do período (antes dos filtros), para o aviso não sumir ao filtrar.
  const duplicatesById = useMemo(() => findRecentDuplicates(orders), [orders]);

  const entries: Entry[] = useMemo(() => orders.map(order => {
    const parts = closingPartsForOrder(order, stopsBySO);
    const category = order.equipmentType as "TV/AV" | "DA";
    const technicianName = techName.get(order.technicianId) || "—";
    return {
      order,
      technicianName,
      parts,
      text: buildServiceOrderText(order, {
        technicianName,
        symptoms: codes?.symptomCodes?.[category],
        repairs: codes?.repairCodes?.[category],
      }),
      missingTracking: parts.filter(p => p.status === "usada" && !p.trackingCode).length,
      photos: photosBySO ? (photosBySO.get(order.serviceOrderNumber) ?? []) : undefined,
      checklistReportId: checklistBySO?.get(order.serviceOrderNumber),
      warranty: warrantyTypeFor(order, stopsBySO),
      closing: closings?.get(order.id),
      duplicates: (duplicatesById.get(order.id) || [])
        .sort((a, b) => a.order.date.getTime() - b.order.date.getTime())
        .map(d => ({
          order: d.order,
          technicianName: techName.get(d.order.technicianId) || "—",
          differences: d.differences,
          closed: !!closings?.get(d.order.id),
        })),
    };
  }), [orders, stopsBySO, techName, codes, photosBySO, closings, duplicatesById]);

  const filtered = useMemo(() => {
    const q = search.trim().toUpperCase();
    return entries.filter(e => {
      if (closingFilter === "pending" && e.closing) return false;
      if (closingFilter === "closed" && !e.closing) return false;
      if (onlyDuplicates && e.duplicates.length === 0) return false;
      if (onlyFinalized && e.order.isFinalized === false) return false;
      if (technicianId !== NONE && e.order.technicianId !== technicianId) return false;
      if (q && !e.order.serviceOrderNumber.toUpperCase().includes(q)) return false;
      if (onlyWithParts && !e.parts.some(p => p.status === "usada")) return false;
      if (onlyMissingTracking && e.missingTracking === 0) return false;
      return true;
    });
  }, [entries, closingFilter, onlyDuplicates, onlyFinalized, technicianId, search, onlyWithParts, onlyMissingTracking]);

  const totals = useMemo(() => ({
    orders: filtered.length,
    withParts: filtered.filter(e => e.parts.some(p => p.status === "usada")).length,
    missing: filtered.filter(e => e.missingTracking > 0).length,
    pending: filtered.filter(e => !e.closing).length,
    duplicates: filtered.filter(e => e.duplicates.length > 0).length,
  }), [filtered]);

  const setClosed = (orderId: string, closing: OrderClosing | null) => {
    queryClient.setQueryData<Map<string, OrderClosing>>(closingKey, prev => {
      const next = new Map(prev || []);
      if (closing) next.set(orderId, closing); else next.delete(orderId);
      return next;
    });
  };

  const unmark = async (orderId: string) => {
    try {
      await orderClosingService.unmarkClosed(orderId);
      setClosed(orderId, null);
      toast({ title: "Marcação removida", description: "A OS voltou para as pendentes de encerramento." });
    } catch (e) {
      console.error("Erro ao desmarcar encerramento:", e);
      toast({ variant: "destructive", title: "Não foi possível desmarcar" });
    }
  };

  const markClosed = async (entry: Entry) => {
    if (isMaster && !activeUnidadeId) {
      toast({ variant: "destructive", title: "Selecione uma unidade", description: "Escolha uma unidade no seletor no topo antes de marcar a OS como encerrada." });
      return;
    }
    try {
      await orderClosingService.markClosed(entry.order.id, appUser?.name, activeUnidadeId);
      setClosed(entry.order.id, { closedAt: new Date(), closedByName: appUser?.name });
      toast({
        title: `OS ${entry.order.serviceOrderNumber} marcada como encerrada`,
        action: <ToastAction altText="Desfazer" onClick={() => void unmark(entry.order.id)}>Desfazer</ToastAction>,
      });
    } catch (e: any) {
      console.error("Erro ao marcar encerramento:", e);
      const missingTable = e?.code === "42P01" || e?.code === "PGRST205" || /service_order_closings/.test(e?.message || "");
      toast({
        variant: "destructive",
        title: "Não foi possível marcar como encerrada",
        description: missingTable ? "A tabela de encerramentos ainda não existe no banco. Aplique a migração 30_service_order_closings.sql." : undefined,
      });
    }
  };

  const copy = async (text: string, what: string) => {
    const ok = await copyToClipboard(text);
    toast(ok ? { title: `${what} copiado!` } : { variant: "destructive", title: "Não foi possível copiar" });
  };

  const loading = loadingOrders || loadingRoutes;

  return (
    <div className="flex flex-col gap-6 p-4 sm:p-6">
      <div>
        <h1 className="flex items-center gap-2 text-2xl font-bold"><ClipboardCheck className="h-6 w-6" /> Encerramento de Ordens</h1>
        <p className="text-sm text-muted-foreground">
          Para cada OS lançada: o texto gerado pelo técnico, as peças usadas e os rastreios das peças, prontos para copiar.
        </p>
      </div>

      <Card>
        <CardContent className="grid gap-4 p-4 sm:grid-cols-2 lg:grid-cols-5">
          <div className="grid gap-2">
            <Label htmlFor="c-from">De</Label>
            <Input id="c-from" type="date" value={from} max={to} onChange={e => { setFrom(e.target.value); setVisible(PAGE_SIZE); }} />
          </div>
          <div className="grid gap-2">
            <Label htmlFor="c-to">Até</Label>
            <Input id="c-to" type="date" value={to} min={from} onChange={e => { setTo(e.target.value); setVisible(PAGE_SIZE); }} />
          </div>
          <div className="grid gap-2">
            <Label>Encerramento</Label>
            <Select value={closingFilter} onValueChange={v => { setClosingFilter(v as ClosingFilter); setVisible(PAGE_SIZE); }}>
              <SelectTrigger><SelectValue /></SelectTrigger>
              <SelectContent>
                <SelectItem value="pending">Pendentes de encerramento</SelectItem>
                <SelectItem value="closed">Já encerradas</SelectItem>
                <SelectItem value="all">Todas</SelectItem>
              </SelectContent>
            </Select>
          </div>
          <div className="grid gap-2">
            <Label>Técnico</Label>
            <Select value={technicianId} onValueChange={v => { setTechnicianId(v); setVisible(PAGE_SIZE); }}>
              <SelectTrigger><SelectValue /></SelectTrigger>
              <SelectContent>
                <SelectItem value={NONE}>Todos os técnicos</SelectItem>
                {technicians.map(t => <SelectItem key={t.id} value={t.id}>{t.name}</SelectItem>)}
              </SelectContent>
            </Select>
          </div>
          <div className="grid gap-2">
            <Label htmlFor="c-search">Nº da OS</Label>
            <div className="relative">
              <Search className="pointer-events-none absolute left-2.5 top-2.5 h-4 w-4 text-muted-foreground" />
              <Input id="c-search" className="pl-8" value={search} onChange={e => { setSearch(e.target.value); setVisible(PAGE_SIZE); }} placeholder="Buscar" />
            </div>
          </div>
          <div className="flex flex-wrap gap-x-6 gap-y-2 sm:col-span-2 lg:col-span-5">
            <label className="flex items-center gap-2 text-sm">
              <input type="checkbox" checked={onlyFinalized} onChange={e => { setOnlyFinalized(e.target.checked); setVisible(PAGE_SIZE); }} />
              Só atendimentos finalizados
            </label>
            <label className="flex items-center gap-2 text-sm">
              <input type="checkbox" checked={onlyWithParts} onChange={e => { setOnlyWithParts(e.target.checked); setVisible(PAGE_SIZE); }} />
              Só com peças usadas
            </label>
            <label className="flex items-center gap-2 text-sm">
              <input type="checkbox" checked={onlyDuplicates} onChange={e => { setOnlyDuplicates(e.target.checked); setVisible(PAGE_SIZE); }} />
              Só possíveis duplicadas
            </label>
            <label className="flex items-center gap-2 text-sm">
              <input type="checkbox" checked={onlyMissingTracking} onChange={e => { setOnlyMissingTracking(e.target.checked); setVisible(PAGE_SIZE); }} />
              Só com rastreio pendente
            </label>
          </div>
        </CardContent>
      </Card>

      {!rangeOk ? (
        <p className="text-sm text-destructive">Período inválido: a data inicial deve ser anterior à final.</p>
      ) : errOrders || errRoutes ? (
        <p className="text-sm text-destructive">Não foi possível carregar as ordens de serviço.</p>
      ) : loading ? (
        <ListSkeleton label="Carregando ordens" />
      ) : (
        <>
          <p className="text-sm text-muted-foreground">
            <span className="font-semibold text-foreground">{totals.orders}</span> OS · <span className="font-semibold text-foreground">{totals.pending}</span> pendentes de encerramento · <span className="font-semibold text-foreground">{totals.withParts}</span> com peças usadas
            {totals.missing > 0 && <> · <span className="font-semibold text-amber-600">{totals.missing} com rastreio pendente</span></>}
            {totals.duplicates > 0 && <> · <span className="font-semibold text-amber-600">{totals.duplicates} com possível envio duplicado</span></>}
          </p>

          {errClosings && (
            <p className="rounded-md border border-amber-500/40 bg-amber-500/10 p-3 text-sm text-amber-700 dark:text-amber-400">
              Não foi possível ler quais OS já foram encerradas (aplique a migração 30_service_order_closings.sql no banco). Por enquanto todas aparecem como pendentes.
            </p>
          )}

          {filtered.length === 0 ? (
            <div className="rounded-lg border border-dashed py-10 text-center text-sm text-muted-foreground">
              {closingFilter === "pending" && entries.some(e => e.closing) ? "Nenhuma OS pendente neste período. Mude o filtro para ver as já encerradas." : "Nenhuma OS encontrada neste período."}
            </div>
          ) : (
            <div className="flex flex-col gap-4">
              {filtered.slice(0, visible).map(e => (
                <OrderCard key={e.order.id} entry={e} onCopy={copy} onMarkClosed={() => void markClosed(e)} onUnmark={() => void unmark(e.order.id)} />
              ))}
              {filtered.length > visible && (
                <Button variant="outline" className="self-center" onClick={() => setVisible(v => v + PAGE_SIZE)}>
                  Mostrar mais ({filtered.length - visible} restantes)
                </Button>
              )}
            </div>
          )}
        </>
      )}
    </div>
  );
}

function OrderCard({ entry, onCopy, onMarkClosed, onUnmark }: { entry: Entry; onCopy: (text: string, what: string) => void; onMarkClosed: () => void; onUnmark: () => void }) {
  const { order, technicianName, parts, text, missingTracking, photos, closing, duplicates, warranty, checklistReportId } = entry;
  const used = parts.filter(p => p.status === "usada");
  const notUsed = parts.filter(p => p.status === "nao_usada");

  return (
    <Card>
      <CardHeader className="flex flex-row flex-wrap items-start justify-between gap-2 pb-3">
        <div>
          <CardTitle className="flex flex-wrap items-center gap-2 font-mono text-lg">
            {order.serviceOrderNumber}
            <Button variant="ghost" size="icon" className="h-7 w-7" title="Copiar nº da OS" onClick={() => onCopy(order.serviceOrderNumber, "Nº da OS")}>
              <Copy className="h-3.5 w-3.5" />
            </Button>
            {order.isFinalized === false && <Badge variant="secondary">Pendência</Badge>}
            {duplicates.length > 0 && (
              <Badge className="bg-amber-500/15 text-amber-700 hover:bg-amber-500/15 dark:text-amber-400">
                <AlertTriangle className="mr-1 h-3 w-3" /> Possível envio duplicado
              </Badge>
            )}
            {closing && (
              <Badge className="bg-green-600/15 text-green-700 hover:bg-green-600/15 dark:text-green-400">
                <CheckCircle2 className="mr-1 h-3 w-3" /> Encerrada em {format(closing.closedAt, "dd/MM HH:mm")}{closing.closedByName ? ` por ${closing.closedByName}` : ""}
              </Badge>
            )}
            {missingTracking > 0 && (
              <Badge className="bg-amber-500/15 text-amber-700 hover:bg-amber-500/15 dark:text-amber-400">
                <AlertTriangle className="mr-1 h-3 w-3" /> {missingTracking} rastreio pendente
              </Badge>
            )}
          </CardTitle>
          <CardDescription>
            {format(order.date, "dd/MM/yyyy HH:mm")} · {technicianName} · {order.equipmentType}
          </CardDescription>
          <div className="mt-1.5 flex flex-wrap items-center gap-1.5">
            <Badge variant="outline">{SERVICE_TYPE_LABELS[order.serviceType] || order.serviceType}</Badge>
            {warranty && (
              <Badge className={WARRANTY_LABELS[warranty]?.className ?? "bg-primary/10 text-primary hover:bg-primary/10"}>
                {WARRANTY_LABELS[warranty]?.label ?? warranty}
              </Badge>
            )}
          </div>
        </div>
        <div className="flex flex-wrap items-center gap-2">
          {closing ? (
            <Button size="sm" variant="ghost" onClick={onUnmark}>
              <Undo2 className="mr-2 h-4 w-4" /> Desfazer encerramento
            </Button>
          ) : (
            <Button size="sm" variant="outline" onClick={onMarkClosed}>
              <CheckCircle2 className="mr-2 h-4 w-4" /> Marcar como encerrada
            </Button>
          )}
          <Button size="sm" onClick={() => onCopy(buildClosingSummary(text, parts), "Texto e peças")}>
            <Copy className="mr-2 h-4 w-4" /> Copiar tudo
          </Button>
        </div>
      </CardHeader>

      <CardContent className="grid gap-4 lg:grid-cols-2">
        {duplicates.length > 0 && (
          <div className="rounded-md border border-amber-500/40 bg-amber-500/10 p-3 text-sm text-amber-800 dark:text-amber-300 lg:col-span-2">
            <p className="flex items-center gap-1.5 font-semibold"><AlertTriangle className="h-4 w-4" /> Esta OS foi lançada mais de uma vez em curto intervalo</p>
            <ul className="mt-1 list-disc space-y-0.5 pl-5">
              {duplicates.map(d => (
                <li key={d.order.id}>
                  Também lançada em {format(d.order.date, "dd/MM HH:mm")} por {d.technicianName} ({relativeLaunch(order.date, d.order.date)})
                  {" — "}
                  {d.differences.length > 0 ? `muda: ${d.differences.join(", ")}` : "conteúdo idêntico"}
                  {d.closed ? " — o outro lançamento já está marcado como encerrado" : ""}.
                </li>
              ))}
            </ul>
          </div>
        )}
        <div className="grid content-start gap-2">
          <div className="flex items-center justify-between">
            <p className="text-sm font-medium">Texto do técnico</p>
            <Button variant="ghost" size="sm" onClick={() => onCopy(text, "Texto")}><Copy className="mr-1.5 h-3.5 w-3.5" /> Copiar texto</Button>
          </div>
          <pre className="whitespace-pre-wrap rounded-md border bg-muted/40 p-3 font-sans text-sm">{text}</pre>
        </div>

        <div className="grid content-start gap-2">
          <p className="flex items-center gap-1.5 text-sm font-medium"><PackageCheck className="h-4 w-4" /> Peças usadas e rastreio</p>
          {used.length === 0 ? (
            <p className="rounded-md border border-dashed p-3 text-sm text-muted-foreground">
              Nenhuma peça usada nesta OS{notUsed.length > 0 ? ` (a rota tem ${notUsed.length} peça(s) não usada(s))` : ""}.
            </p>
          ) : (
            <Table>
              <TableHeader>
                <TableRow>
                  <TableHead>Peça</TableHead>
                  <TableHead className="text-right">Qtd</TableHead>
                  <TableHead>Rastreio</TableHead>
                </TableRow>
              </TableHeader>
              <TableBody>
                {used.map(p => (
                  <TableRow key={p.code}>
                    <TableCell>
                      <p className="font-mono text-sm">{p.code}</p>
                      <p className="text-xs text-muted-foreground">{p.borrowedFrom ? "Da OS " + p.borrowedFrom + (p.description ? " · " + p.description : "") : (p.description || (p.fromRoute ? "" : "Fora das peças da rota"))}</p>
                      {p.defective && <p className="text-xs font-semibold text-destructive">Peça nova com defeito</p>}
                    </TableCell>
                    <TableCell className="text-right">{p.quantity}</TableCell>
                    <TableCell>
                      {p.trackingCode ? (
                        <span className="inline-flex items-center gap-1 font-mono text-sm">
                          {p.trackingCode}
                          <Button variant="ghost" size="icon" className="h-6 w-6" title="Copiar rastreio" onClick={() => onCopy(p.trackingCode!, "Rastreio")}>
                            <Copy className="h-3 w-3" />
                          </Button>
                        </span>
                      ) : (
                        <span className="text-xs font-semibold text-amber-600">não informado</span>
                      )}
                    </TableCell>
                  </TableRow>
                ))}
              </TableBody>
            </Table>
          )}
          {notUsed.length > 0 && used.length > 0 && (
            <details className="text-sm">
              <summary className="cursor-pointer text-muted-foreground">{notUsed.length} peça(s) da rota não usada(s)</summary>
              <ul className="mt-1 space-y-0.5 pl-4 text-xs text-muted-foreground">
                {notUsed.map(p => (
                  <li key={p.code}><span className="font-mono">{p.code}</span>{p.description ? ` - ${p.description}` : ""}{p.trackingCode ? ` · rastreio ${p.trackingCode}` : ""}</li>
                ))}
              </ul>
            </details>
          )}
        </div>

        <PhotosSection serviceOrderNumber={order.serviceOrderNumber} photos={photos} checklistReportId={checklistReportId} />
      </CardContent>
    </Card>
  );
}

function PhotosSection({ serviceOrderNumber, photos, checklistReportId }: { serviceOrderNumber: string; photos: TechnicalReportPhoto[] | undefined; checklistReportId: string | undefined }) {
  const { toast } = useToast();
  const [checklistBusy, setChecklistBusy] = useState(false);

  // Baixa só o checklist preenchido (PDF separado). Busca o relatório completo: o checklist usa série, observações e assinatura.
  const downloadChecklist = async () => {
    if (!checklistReportId) return;
    setChecklistBusy(true);
    try {
      const report = await technicalReportService.getById(checklistReportId);
      if (!report) { toast({ variant: "destructive", title: "Relatório não encontrado" }); return; }
      const result = await downloadChecklistPdf(report);
      if (result === "modelo-removido") toast({ variant: "destructive", title: "Modelo de checklist não encontrado", description: "O modelo usado neste relatório foi removido." });
      else if (result === "ok") toast({ title: "Checklist baixado!", description: `OS ${serviceOrderNumber}.` });
    } catch (e: any) {
      console.error("Erro ao gerar o checklist:", e);
      toast({ variant: "destructive", title: "Não foi possível gerar o checklist", description: e?.message });
    } finally {
      setChecklistBusy(false);
    }
  };
  const [progress, setProgress] = useState<{ done: number; total: number } | null>(null);
  // Começa recolhido: as miniaturas só carregam quando o admin clica em "Ver fotos".
  const [showPhotos, setShowPhotos] = useState(false);
  const count = photos?.length ?? 0;
  const sortedPhotos = useMemo(() => (photos ? photoFileNames(serviceOrderNumber, photos) : []), [photos, serviceOrderNumber]);

  const download = async () => {
    if (!photos || photos.length === 0) return;
    setProgress({ done: 0, total: photos.length });
    try {
      const r = await downloadPhotosZip(serviceOrderNumber, photos, (done, total) => setProgress({ done, total }));
      if (r.downloaded === 0) toast({ variant: "destructive", title: "Não foi possível baixar as fotos" });
      else if (r.failed > 0) toast({ variant: "destructive", title: "ZIP baixado com falhas", description: `${r.failed} foto(s) não puderam ser baixadas e ficaram de fora.` });
      else toast({ title: "ZIP baixado!", description: `${r.downloaded} foto(s) da OS ${serviceOrderNumber}.` });
    } catch (e) {
      console.error("Erro ao gerar o ZIP de fotos:", e);
      toast({ variant: "destructive", title: "Não foi possível gerar o ZIP" });
    } finally {
      setProgress(null);
    }
  };

  return (
    <div className="rounded-md border p-3 lg:col-span-2">
    <div className="flex flex-wrap items-center justify-between gap-2">
      <p className="flex items-center gap-1.5 text-sm font-medium">
        <Camera className="h-4 w-4" /> Fotos{count > 0 ? ` (${count})` : ""}
        {photos === undefined && <span className="text-xs font-normal text-muted-foreground">carregando...</span>}
        {photos !== undefined && count === 0 && <span className="text-xs font-normal text-muted-foreground">sem relatório fotográfico para esta OS</span>}
      </p>
      <div className="flex flex-wrap items-center gap-2">
        {count > 0 && (
          <Button variant="ghost" size="sm" onClick={() => setShowPhotos(v => !v)} aria-expanded={showPhotos}>
            <ChevronDown className={`mr-2 h-4 w-4 transition-transform ${showPhotos ? "rotate-180" : ""}`} /> {showPhotos ? "Ocultar fotos" : "Ver fotos"}
          </Button>
        )}
        <Button variant="outline" size="sm" onClick={downloadChecklist} disabled={!checklistReportId || checklistBusy} title={checklistReportId ? "Baixa só o checklist preenchido (PDF separado)" : "Esta OS não tem relatório com checklist"}>
          {checklistBusy ? <Loader2 className="mr-2 h-4 w-4 animate-spin" /> : <ClipboardCheck className="mr-2 h-4 w-4" />} Baixar checklist
        </Button>
        <Button variant="outline" size="sm" onClick={download} disabled={count === 0 || progress !== null}>
          {progress ? (
            <><Loader2 className="mr-2 h-4 w-4 animate-spin" /> Baixando {progress.done}/{progress.total}</>
          ) : (
            <><Download className="mr-2 h-4 w-4" /> Baixar fotos (ZIP)</>
          )}
        </Button>
      </div>
    </div>
    {showPhotos && count > 0 && (
      <div className="mt-3 grid grid-cols-[repeat(auto-fill,minmax(88px,1fr))] gap-2">
        {sortedPhotos.map(({ photo, filename }) => {
          const name = photo.label || filename.replace(/^[^_]*_/, "").replace(/\.\w+$/, "").replace(/_/g, " ");
          const isPdf = /\.pdf$/i.test(photo.path || photo.url);
          return (
            <a key={photo.path || photo.url} href={photo.url} target="_blank" rel="noreferrer" title={`${name} (abrir em tamanho grande)`}
              className="group relative block aspect-square overflow-hidden rounded-md border bg-muted">
              {isPdf ? (
                <span className="flex h-full w-full flex-col items-center justify-center gap-1 text-muted-foreground"><FileText className="h-6 w-6" /><span className="text-[10px]">PDF</span></span>
              ) : (
                // eslint-disable-next-line @next/next/no-img-element
                <img src={photo.path ? technicalReportService.thumbnailUrl(photo.path) : photo.url} alt={name} loading="lazy" decoding="async"
                  className="h-full w-full object-cover transition-transform group-hover:scale-105" />
              )}
              <span className="absolute inset-x-0 bottom-0 truncate bg-black/55 px-1 py-0.5 text-[10px] text-white">{name}</span>
            </a>
          );
        })}
      </div>
    )}
    </div>
  );
}
