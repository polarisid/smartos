
"use client";

import { useState, useEffect, useCallback, useMemo } from "react";
import { useForm } from "react-hook-form";
import { zodResolver } from "@hookform/resolvers/zod";
import * as z from "zod";
import { format } from "date-fns";
import { ptBR } from "date-fns/locale";
import { isWithinInterval, startOfDay, endOfDay, startOfMonth, endOfMonth, addMonths } from "date-fns";
import { type DateRange } from "react-day-picker";
import { Button } from "@/components/ui/button";
import { Card, CardHeader, CardTitle, CardDescription, CardContent } from "@/components/ui/card";
import { Table, TableBody, TableCell, TableHead, TableHeader, TableRow } from "@/components/ui/table";
import { Dialog, DialogContent, DialogHeader, DialogTitle, DialogDescription, DialogFooter } from "@/components/ui/dialog";
import {
  AlertDialog,
  AlertDialogAction,
  AlertDialogCancel,
  AlertDialogContent,
  AlertDialogDescription,
  AlertDialogFooter,
  AlertDialogHeader,
  AlertDialogTitle,
} from "@/components/ui/alert-dialog";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from "@/components/ui/select";
import { Switch } from "@/components/ui/switch";
import { Textarea } from "@/components/ui/textarea";
import { Badge } from "@/components/ui/badge";
import { Skeleton } from "@/components/ui/skeleton";
import { Edit, Trash2, Calendar as CalendarIcon, FilterX, Sparkles, Search, ChevronDown, Loader2, Camera, BarChart3, ChevronLeft, ChevronRight, Download, Link2Off, Link2 } from "lucide-react";
import { useQueryClient } from "@tanstack/react-query";
import Link from "next/link";
import { type ServiceOrder, type Technician } from "@/lib/data";
import { useToast } from "@/hooks/use-toast";

import { serviceOrderService } from "@/services/supabase/serviceOrderService";
import { technicalReportService } from "@/services/supabase/technicalReportService";
import { Popover, PopoverContent, PopoverTrigger } from "@/components/ui/popover";
import { Calendar } from "@/components/ui/calendar";
import { cn } from "@/lib/utils";
import { useTechnicians } from "@/hooks/queries";
import { useAuth } from "@/context/AuthContext";
import { ListSkeleton } from "@/components/ui/list-skeleton";
import { peekSearch, useSearchHandoff } from "@/lib/searchHandoff";
import { buildReorderReason, parseReorderReason } from "@/lib/pendingReason";
import { Checkbox } from "@/components/ui/checkbox";

const PAGE_SIZE = 20;

const formSchema = z.object({
  serviceOrderNumber: z.string().min(1, "Insira o número da OS."),
  serviceType: z.string().min(1, "Selecione o tipo de atendimento."),
  equipmentType: z.string().min(1, "Selecione o tipo de aparelho."),
  samsungRepairType: z.string().optional(),
  samsungBudgetApproved: z.boolean().optional(),
  samsungBudgetValue: z.string().optional(),
  symptomCode: z.string().optional(),
  repairCode: z.string().optional(),
  replacedPart: z.string().optional(),
  observations: z.string().optional(),
  defectFound: z.string().optional(),
  partsRequested: z.string().optional(),
  productCollectedOrInstalled: z.string().optional(),
  cleaningPerformed: z.boolean().optional(),
  samsungLpSurveyPerformed: z.boolean().optional(),
  // Atendimento finalizado ou pendência (motivo + detalhe, no mesmo formato do lançamento do técnico).
  isFinalized: z.boolean().optional(),
  pendingKind: z.string().optional(),
  pendingDetail: z.string().optional(),
  pendingDefective: z.boolean().optional(),
  pendingExtra: z.string().optional(),
});
type FormValues = z.infer<typeof formSchema>;

const PENDING_KINDS: Array<{ value: string; label: string; detailLabel?: string; detailPlaceholder?: string }> = [
  { value: "Peça nova com defeito", label: "Peça nova com defeito", detailLabel: "Qual peça está com defeito?", detailPlaceholder: "Código da peça" },
  { value: "Repedido", label: "Repedido", detailLabel: "Qual peça repedir?", detailPlaceholder: "Código da peça" },
  { value: "Remarcação", label: "Remarcação" },
  { value: "Ausente", label: "Ausente / cliente não estava" },
  { value: "Outro", label: "Outro", detailLabel: "Descreva o motivo", detailPlaceholder: "Ex.: cliente pediu para voltar na sexta" },
];

// "Repedido (BN44-1)" -> { kind: "Repedido", detail: "BN44-1" }. Texto que não segue o padrão vira "Outro" com o texto todo.
function parsePendingReason(raw?: string): { kind: string; detail: string; defective?: boolean; extra?: string } {
  const text = (raw || "").trim();
  if (!text) return { kind: "", detail: "" };
  const reorder = parseReorderReason(text);
  if (reorder) return { kind: "Repedido", detail: reorder.part, defective: reorder.defective, extra: reorder.extra };
  for (const k of PENDING_KINDS) {
    if (text === k.value) return { kind: k.value, detail: "" };
    if (text.startsWith(k.value + " (") && text.endsWith(")")) return { kind: k.value, detail: text.slice(k.value.length + 2, -1).trim() };
  }
  return { kind: "Outro", detail: text };
}

function buildPendingReason(kind: string, detail?: string, defective?: boolean, extra?: string): string {
  const d = (detail || "").trim();
  if (kind === "Repedido") return buildReorderReason({ part: d, defective, extra });
  return d && PENDING_KINDS.find(k => k.value === kind)?.detailLabel ? `${kind} (${d})` : kind;
}

const serviceTypeLabels: Record<string, string> = {
  reparo_samsung: "Reparo Samsung",
  visita_orcamento_samsung: "Visita Orçamento Samsung",
  visita_assurant: "Visita Assurant",
  coleta_eco_rma: "Coleta Eco /RMA",
  instalacao_inicial: "Instalação Inicial",
};

/** O que mostrar quando o banco recusa ou não responde a tempo. */
const dbErrorText = (e: any): string =>
  e?.code === '57014' ? "O banco demorou demais para responder. Tente de novo em instantes." : e?.message || "Tente de novo.";

export default function ServiceOrdersPage() {
  const { toast } = useToast();
  const queryClient = useQueryClient();
  const { data: technicians } = useTechnicians();
  // Master com uma unidade escolhida no seletor do topo vê só as OS dela (sem escolha, vê todas).
  const { activeUnidadeId } = useAuth();

  // Data state
  const [serviceOrders, setServiceOrders] = useState<(ServiceOrder & { technicianName?: string })[]>([]);
  const [isLoading, setIsLoading] = useState(true);
  const [isLoadingMore, setIsLoadingMore] = useState(false);
  const [isSearching, setIsSearching] = useState(false);
  const [hasMore, setHasMore] = useState(true);
  const [lastDoc, setLastDoc] = useState<any>(null);
  const [surveyFilter, setSurveyFilter] = useState<'all' | 'completed' | 'pending'>('all');
  const [reportedOrders, setReportedOrders] = useState<Set<string>>(new Set());

  const filteredServiceOrders = useMemo(() => {
    return serviceOrders.filter(order => {
      if (surveyFilter === 'all') return true;
      const surveyApplies = order.samsungRepairType === 'LP' && order.isFinalized !== false;
      const hasSurvey = surveyApplies && order.observations?.includes('[Pesquisa LP realizada: Sim]');
      if (surveyFilter === 'completed') return hasSurvey;
      if (surveyFilter === 'pending') {
        return surveyApplies && !order.observations?.includes('[Pesquisa LP realizada: Sim]');
      }
      return true;
    });
  }, [serviceOrders, surveyFilter]);

  // Search state
  const [searchTerm, setSearchTerm] = useState(() => peekSearch("/admin/service-orders") ?? "");
  const [searchInput, setSearchInput] = useState(searchTerm);

  // Dialog state
  const [isSubmitting, setIsSubmitting] = useState(false);
  const [isFormDialogOpen, setIsFormDialogOpen] = useState(false);
  const [isDeleteDialogOpen, setIsDeleteDialogOpen] = useState(false);
  const [selectedOrder, setSelectedOrder] = useState<ServiceOrder | null>(null);

  const form = useForm<FormValues>({ resolver: zodResolver(formSchema) });
  const watchedServiceType = form.watch("serviceType");

  // Build techMap safely without causing infinite loops
  const techMap = useMemo(() => {
    const map: Record<string, string> = {};
    if (technicians) {
      technicians.forEach(t => { map[t.id] = t.name; });
    }
    return map;
  }, [technicians]);

  // ── Relatório mensal (limpezas + valor aprovado por técnico) ──
  const [isReportOpen, setIsReportOpen] = useState(false);
  const [reportMonth, setReportMonth] = useState<Date>(startOfMonth(new Date()));
  const [reportOrders, setReportOrders] = useState<ServiceOrder[]>([]);
  const [reportLoading, setReportLoading] = useState(false);

  const loadMonthlyReport = useCallback(async (month: Date) => {
    setReportLoading(true);
    try {
      const orders = await serviceOrderService.getByDateRange(startOfMonth(month), endOfMonth(month), activeUnidadeId);
      setReportOrders(orders);
    } catch (e) {
      console.error("Erro ao carregar relatório mensal:", e);
      toast({ variant: "destructive", title: "Erro", description: "Não foi possível carregar o relatório do mês." });
    } finally {
      setReportLoading(false);
    }
  }, [toast, activeUnidadeId]);

  const openMonthlyReport = () => {
    const m = startOfMonth(new Date());
    setReportMonth(m);
    setIsReportOpen(true);
    loadMonthlyReport(m);
  };

  const changeReportMonth = (delta: number) => {
    const m = startOfMonth(addMonths(reportMonth, delta));
    setReportMonth(m);
    loadMonthlyReport(m);
  };

  const reportRows = useMemo(() => {
    const map: Record<string, { name: string; cleanings: number; approved: number; approvedCount: number }> = {};
    reportOrders.forEach(o => {
      const techId = o.technicianId || 'sem';
      const name = techMap[techId] || (o as any).technicianName || 'Sem técnico';
      if (!map[techId]) map[techId] = { name, cleanings: 0, approved: 0, approvedCount: 0 };
      if (o.cleaningPerformed) map[techId].cleanings++;
      if (o.serviceType === 'visita_orcamento_samsung' && o.samsungBudgetApproved && o.samsungBudgetValue) {
        map[techId].approved += o.samsungBudgetValue;
        map[techId].approvedCount++;
      }
    });
    return Object.values(map)
      .filter(r => r.cleanings > 0 || r.approved > 0)
      .sort((a, b) => b.approved - a.approved || b.cleanings - a.cleanings);
  }, [reportOrders, techMap]);

  const reportTotals = useMemo(() => ({
    cleanings: reportRows.reduce((s, r) => s + r.cleanings, 0),
    approved: reportRows.reduce((s, r) => s + r.approved, 0),
    approvedCount: reportRows.reduce((s, r) => s + r.approvedCount, 0),
  }), [reportRows]);

  // Orçamentos aprovados do mês, para auditoria e download.
  const approvedOrders = useMemo(() => {
    return reportOrders
      .filter(o => o.serviceType === 'visita_orcamento_samsung' && o.samsungBudgetApproved && o.samsungBudgetValue)
      .map(o => ({
        serviceOrderNumber: o.serviceOrderNumber,
        date: o.date,
        techName: techMap[o.technicianId || ''] || (o as any).technicianName || 'Sem técnico',
        value: o.samsungBudgetValue || 0,
      }))
      .sort((a, b) => b.date.getTime() - a.date.getTime());
  }, [reportOrders, techMap]);

  const formatBRL = (n: number) => n.toLocaleString('pt-BR', { style: 'currency', currency: 'BRL' });

  const exportApprovedCSV = () => {
    if (approvedOrders.length === 0) return;
    const esc = (v: string | number) => {
      const s = String(v);
      return /[";\n]/.test(s) ? `"${s.replace(/"/g, '""')}"` : s;
    };
    const header = ['Nº OS', 'Data', 'Técnico', 'Valor Aprovado (R$)'];
    const rows = approvedOrders.map(o => [
      o.serviceOrderNumber,
      format(o.date, 'dd/MM/yyyy'),
      o.techName,
      o.value.toFixed(2).replace('.', ','),
    ]);
    const csv = [header, ...rows].map(r => r.map(esc).join(';')).join('\n');
    // BOM para o Excel reconhecer acentos; separador ';' (padrão pt-BR).
    const blob = new Blob(['﻿' + csv], { type: 'text/csv;charset=utf-8;' });
    const url = URL.createObjectURL(blob);
    const a = document.createElement('a');
    a.href = url;
    a.download = `orcamentos-aprovados-${format(reportMonth, 'yyyy-MM')}.csv`;
    document.body.appendChild(a);
    a.click();
    a.remove();
    URL.revokeObjectURL(url);
  };

  const loadReportedFlags = useCallback(async (orderNumbers: string[]) => {
    try {
      const found = await technicalReportService.getServiceOrderNumbersWithReports(orderNumbers);
      setReportedOrders(prev => new Set([...prev, ...found]));
    } catch (e) {
      // Não bloqueia a listagem se essa checagem falhar - botão fica desabilitado.
    }
  }, []);

  const loadInitialOrders = useCallback(async (map: Record<string, string>) => {
    setIsLoading(true);
    try {
      const data = await serviceOrderService.getPaginated(PAGE_SIZE, 0, undefined, activeUnidadeId);
      const orders = data.orders.map(o => ({
          ...o,
          technicianName: map[o.technicianId] || "N/A",
      }));
      setServiceOrders(orders);
      setLastDoc(data.lastDoc);
      setHasMore(data.hasMore);
      loadReportedFlags(orders.map(o => o.serviceOrderNumber));
    } catch (e) {
      toast({ variant: "destructive", title: "Erro ao carregar OS", description: dbErrorText(e) });
    } finally {
      setIsLoading(false);
    }
  }, [toast, loadReportedFlags, activeUnidadeId]);

  useEffect(() => {
    // Com uma busca em andamento, recarregar (ex.: nomes dos técnicos chegaram) repete a busca.
    if (searchTerm) runSearch(searchTerm);
    else loadInitialOrders(techMap);
  }, [techMap, activeUnidadeId]);

  // --- LOAD MORE (pagination) ---
  const handleLoadMore = async () => {
    if (!lastDoc || isLoadingMore) return;
    setIsLoadingMore(true);
    try {
      const data = await serviceOrderService.getPaginated(PAGE_SIZE, lastDoc, undefined, activeUnidadeId);
      const newOrders = data.orders.map(o => ({
          ...o,
          technicianName: techMap[o.technicianId] || "N/A",
      }));
      setServiceOrders(prev => [...prev, ...newOrders]);
      setLastDoc(data.lastDoc);
      setHasMore(data.hasMore);
      loadReportedFlags(newOrders.map(o => o.serviceOrderNumber));
    } catch (e) {
      toast({ variant: "destructive", title: "Erro ao carregar mais OS", description: dbErrorText(e) });
    } finally {
      setIsLoadingMore(false);
    }
  };

  // --- BUSCA DIRETA NO BANCO ---
  const runSearch = async (value: string) => {
    const term = value.trim();
    if (!term) {
      setSearchTerm("");
      loadInitialOrders(techMap);
      return;
    }
    setSearchTerm(term);
    setIsSearching(true);
    try {
      const results = await serviceOrderService.searchByNumber(term, activeUnidadeId);
      const mappedResults = results.map(o => ({
          ...o,
          technicianName: techMap[o.technicianId] || "N/A",
      }));
      setServiceOrders(mappedResults);
      setHasMore(false); // disable "load more" during search
      setLastDoc(null);
      loadReportedFlags(mappedResults.map(o => o.serviceOrderNumber));
    } catch (e) {
      toast({ variant: "destructive", title: "Erro na busca", description: dbErrorText(e) });
    } finally {
      setIsSearching(false);
      // A tela pode ter aberto direto numa busca, sem a carga inicial.
      setIsLoading(false);
    }
  };

  const handleSearch = () => runSearch(searchInput);

  // Termo vindo da busca do topo.
  useSearchHandoff("/admin/service-orders", term => { setSearchInput(term); runSearch(term); });

  const handleKeyDown = (e: React.KeyboardEvent) => {
    if (e.key === "Enter") handleSearch();
  };

  // --- EDIT / DELETE ---
  const handleOpenEditDialog = (order: ServiceOrder) => {
    setSelectedOrder(order);
    const isSurveyYes = order.observations?.includes('[Pesquisa LP realizada: Sim]') || false;
    const cleanObs = order.observations
      ?.replace(/\n?\[Pesquisa LP realizada: (Sim|Não)\]/g, "")
      .trim() || "";

    form.reset({
      serviceOrderNumber: order.serviceOrderNumber,
      serviceType: order.serviceType,
      equipmentType: order.equipmentType,
      samsungRepairType: order.samsungRepairType || "",
      samsungBudgetApproved: order.samsungBudgetApproved || false,
      samsungBudgetValue: order.samsungBudgetValue?.toString() || "",
      symptomCode: order.symptomCode || "",
      repairCode: order.repairCode || "",
      replacedPart: order.replacedPart || "",
      observations: cleanObs,
      defectFound: order.defectFound || "",
      partsRequested: order.partsRequested || "",
      productCollectedOrInstalled: order.productCollectedOrInstalled || "",
      cleaningPerformed: order.cleaningPerformed || false,
      samsungLpSurveyPerformed: isSurveyYes,
      isFinalized: order.isFinalized !== false,
      pendingKind: parsePendingReason(order.pendingReason).kind,
      pendingDetail: parsePendingReason(order.pendingReason).detail,
      pendingDefective: !!parsePendingReason(order.pendingReason).defective,
      pendingExtra: parsePendingReason(order.pendingReason).extra || "",
    });
    setIsFormDialogOpen(true);
  };

  // Desconsidera (ou volta a considerar) este lançamento na rota: o registro fica, mas não conta como
  // atendimento da parada (progresso, mapa, previsão, uso de peças).
  const handleToggleIgnoreInRoute = async (order: ServiceOrder) => {
    const next = !order.ignoreInRoute;
    try {
      await serviceOrderService.setIgnoreInRoute(order.id, next);
      setServiceOrders(prev => prev.map(o => (o.id === order.id ? { ...o, ignoreInRoute: next } : o)));
      queryClient.invalidateQueries({ queryKey: ["service-orders"] });
      queryClient.invalidateQueries({ queryKey: ["routes"] });
      toast({
        title: next ? "Lançamento desconsiderado na rota" : "Lançamento voltou a valer na rota",
        description: next
          ? "O registro continua aqui, mas a OS não conta mais como atendida na rota."
          : "A OS volta a contar como atendida na rota.",
      });
    } catch (e: any) {
      toast({ variant: "destructive", title: "Não foi possível alterar", description: e?.message || "Tente novamente." });
    }
  };

  const handleOpenDeleteDialog = (order: ServiceOrder) => {
    setSelectedOrder(order);
    setIsDeleteDialogOpen(true);
  };

  const handleSave = async (data: FormValues) => {
    if (!selectedOrder) return;
    const { isFinalized: finalizedValue, pendingKind, pendingDetail, pendingDefective, pendingExtra, ...fields } = data;
    const finalized = finalizedValue !== false;
    if (!finalized && !pendingKind) {
      toast({ variant: "destructive", title: "Informe o motivo da pendência." });
      return;
    }
    if (!finalized && pendingKind === "Outro" && !(pendingDetail || "").trim()) {
      toast({ variant: "destructive", title: "Descreva o motivo da pendência." });
      return;
    }
    if (!finalized && pendingKind === "Repedido" && pendingDefective && !(pendingDetail || "").trim()) {
      toast({ variant: "destructive", title: "Informe qual peça veio com defeito." });
      return;
    }
    setIsSubmitting(true);
    try {
      const finalObs = (data.samsungRepairType === 'LP' && data.samsungLpSurveyPerformed)
        ? `${data.observations || ''}\n[Pesquisa LP realizada: Sim]`.trim()
        : data.observations || '';

      const updatedData: Partial<ServiceOrder> = {
        ...fields,
        isFinalized: finalized,
        pendingReason: finalized ? "" : buildPendingReason(pendingKind || "", pendingDetail, pendingDefective, pendingExtra),
        equipmentType: data.equipmentType as "TV/AV" | "DA",
        serviceType: data.serviceType as any,
        samsungBudgetValue: data.samsungBudgetValue ? parseFloat(data.samsungBudgetValue) : 0,
        observations: finalObs,
      };
      await serviceOrderService.update(selectedOrder.id, updatedData);
      setServiceOrders(prev => prev.map(o => o.id === selectedOrder.id ? { ...o, ...updatedData, technicianName: o.technicianName } : o));
      // A situação (finalizada/pendência) alimenta o progresso das rotas e as demais listas de OS.
      queryClient.invalidateQueries({ queryKey: ["service-orders"] });
      queryClient.invalidateQueries({ queryKey: ["routes"] });
      toast({ title: "OS atualizada com sucesso!" });
      setIsFormDialogOpen(false);
    } catch (e) {
      toast({ variant: "destructive", title: "Erro ao Salvar" });
    } finally {
      setIsSubmitting(false);
    }
  };

  const handleDelete = async () => {
    if (!selectedOrder) return;
    setIsSubmitting(true);
    try {
      await serviceOrderService.remove(selectedOrder.id);
      setServiceOrders(prev => prev.filter(o => o.id !== selectedOrder.id));
      toast({ title: "OS excluída com sucesso!" });
      setIsDeleteDialogOpen(false);
      setSelectedOrder(null);
    } catch (e) {
      toast({ variant: "destructive", title: "Erro ao Excluir" });
    } finally {
      setIsSubmitting(false);
    }
  };

  return (
    <>
      <div className="flex flex-col gap-6 p-4 sm:p-6">
        <div className="flex items-center justify-between">
          <h1 className="text-2xl font-bold">Gerenciar Ordens de Serviço</h1>
        </div>

        {/* Search bar */}
        <Card>
          <CardHeader>
            <CardTitle>Buscar OS</CardTitle>
            <CardDescription>
              Digite o número da OS para buscar diretamente no banco de dados.
            </CardDescription>
          </CardHeader>
          <CardContent>
            <div className="flex flex-col md:flex-row gap-4">
              <div className="flex flex-1 gap-2">
                <div className="relative flex-1">
                  <Search className="absolute left-3 top-1/2 -translate-y-1/2 h-4 w-4 text-muted-foreground" />
                  <Input
                    placeholder="Número da OS (ex: 4801234567)"
                    className="pl-9"
                    value={searchInput}
                    onChange={e => setSearchInput(e.target.value)}
                    onKeyDown={handleKeyDown}
                  />
                </div>
                <Button onClick={handleSearch} disabled={isSearching}>
                  {isSearching ? <Loader2 className="h-4 w-4 animate-spin mr-2" /> : <Search className="h-4 w-4 mr-2" />}
                  Buscar
                </Button>
                {searchTerm && (
                  <Button variant="outline" onClick={() => {
                    setSearchInput("");
                    setSearchTerm("");
                    loadInitialOrders(techMap);
                  }}>
                    <FilterX className="h-4 w-4 mr-2" /> Limpar
                  </Button>
                )}
              </div>
              
              <div className="flex items-center gap-2 min-w-[260px]">
                <Label htmlFor="survey-filter" className="text-xs shrink-0 font-bold">Pesquisa LP:</Label>
                <Select value={surveyFilter} onValueChange={(v: any) => setSurveyFilter(v)}>
                  <SelectTrigger id="survey-filter" className="h-10 text-sm">
                    <SelectValue placeholder="Filtrar por pesquisa..." />
                  </SelectTrigger>
                  <SelectContent>
                    <SelectItem value="all">Todas as OSs</SelectItem>
                    <SelectItem value="completed">Com Pesquisa Realizada</SelectItem>
                    <SelectItem value="pending">Pesquisa LP Pendente</SelectItem>
                  </SelectContent>
                </Select>
              </div>
            </div>
            {searchTerm && (
              <p className="text-sm text-muted-foreground mt-2">
                Mostrando resultados para: <span className="font-mono font-semibold">{searchTerm}</span>
              </p>
            )}
          </CardContent>
        </Card>

        {/* Table */}
        <Card>
          <CardHeader>
            <div className="flex flex-wrap items-center justify-between gap-2">
              <div>
                <CardTitle>Atendimentos Registrados</CardTitle>
                <CardDescription>
                  {searchTerm
                    ? `${filteredServiceOrders.length} resultado(s) encontrado(s)`
                    : surveyFilter !== 'all'
                      ? `Exibindo ${filteredServiceOrders.length} OSs correspondentes ao filtro (de ${serviceOrders.length} carregadas)`
                      : `Exibindo as ${serviceOrders.length} OSs mais recentes`}
                </CardDescription>
              </div>
              <div className="flex items-center gap-2">
                <Button variant="outline" size="sm" onClick={openMonthlyReport} className="gap-1.5">
                  <BarChart3 className="h-4 w-4" /> Relatório do mês
                </Button>
                {!searchTerm && (
                  <Badge variant="outline" className="text-xs hidden sm:inline-flex">
                    Mais recentes primeiro
                  </Badge>
                )}
              </div>
            </div>
          </CardHeader>
          <CardContent>
            {isLoading ? (
              <div className="space-y-2">
                {[...Array(8)].map((_, i) => <Skeleton key={i} className="h-12 w-full rounded-lg" />)}
              </div>
            ) : (
              <>
                <Table>
                  <TableHeader>
                    <TableRow>
                      <TableHead>Nº da OS</TableHead>
                      <TableHead>Data</TableHead>
                      <TableHead>Técnico</TableHead>
                      <TableHead>Atendimento</TableHead>
                      <TableHead>Valor Aprovado</TableHead>
                      <TableHead className="text-center">Limpeza</TableHead>
                      <TableHead className="text-right">Ações</TableHead>
                    </TableRow>
                  </TableHeader>
                  <TableBody>
                    {filteredServiceOrders.length > 0 ? filteredServiceOrders.map(order => (
                      <TableRow key={order.id}>
                        <TableCell className="font-mono">{order.serviceOrderNumber}</TableCell>
                        <TableCell>
                          {format(order.date, 'dd/MM/yyyy')}
                          <span className="text-muted-foreground text-xs ml-1.5">{format(order.date, 'HH:mm')}</span>
                        </TableCell>
                        <TableCell>{order.technicianName}</TableCell>
                        <TableCell>
                          <div className="flex flex-col gap-1.5 items-start">
                            <span className="font-semibold text-slate-800 dark:text-slate-200">
                              {serviceTypeLabels[order.serviceType] || order.serviceType}
                              {order.samsungRepairType ? ` - ${order.samsungRepairType}` : ''}
                            </span>
                            {order.isFinalized === false && (
                              <Badge variant="outline" className="border-red-300 bg-red-50 text-red-700 dark:border-red-900 dark:bg-red-950/40 dark:text-red-300 text-[10px] px-1.5 py-0 whitespace-normal text-left" title="Atendimento não finalizado">
                                Pendência{order.pendingReason ? `: ${order.pendingReason}` : ""}
                              </Badge>
                            )}
                            {order.ignoreInRoute && (
                              <Badge variant="outline" className="border-amber-300 bg-amber-50 text-amber-700 dark:border-amber-800 dark:bg-amber-950/40 dark:text-amber-300 text-[10px] px-1.5 py-0" title="Registro mantido, mas não conta como atendimento na rota">
                                Fora da rota
                              </Badge>
                            )}
                            {order.samsungRepairType === 'LP' && order.isFinalized !== false && (
                              <div>
                                {order.observations?.includes('[Pesquisa LP realizada: Sim]') ? (
                                  <Badge className="bg-green-50 hover:bg-green-50 text-green-700 dark:bg-green-950/40 dark:text-green-300 text-[10px] px-1.5 py-0 border-green-200">
                                    ✓ Pesquisa Realizada
                                  </Badge>
                                ) : (
                                  <Badge variant="destructive" className="bg-rose-50 hover:bg-rose-50 text-rose-700 dark:bg-rose-955/20 dark:text-rose-300 text-[10px] px-1.5 py-0 border-rose-200">
                                    ⚠ Pesquisa Pendente
                                  </Badge>
                                )}
                              </div>
                            )}
                          </div>
                        </TableCell>
                        <TableCell>
                          {order.samsungBudgetApproved && order.samsungBudgetValue ? (
                            <span className="font-mono text-green-600">
                              {order.samsungBudgetValue.toLocaleString('pt-BR', { style: 'currency', currency: 'BRL' })}
                            </span>
                          ) : '-'}
                        </TableCell>
                        <TableCell className="text-center">
                          {order.cleaningPerformed && <Sparkles className="h-5 w-5 text-yellow-500 mx-auto" />}
                        </TableCell>
                        <TableCell className="text-right">
                          {reportedOrders.has(order.serviceOrderNumber) ? (
                            <Button variant="outline" size="sm" asChild>
                              <Link href={`/report-view/${encodeURIComponent(order.serviceOrderNumber)}`} target="_blank">
                                <Camera className="mr-2 h-4 w-4" /> Ver Relatório
                              </Link>
                            </Button>
                          ) : (
                            <Button variant="outline" size="sm" disabled title="Nenhum relatório fotográfico gerado para esta OS">
                              <Camera className="mr-2 h-4 w-4" /> Ver Relatório
                            </Button>
                          )}
                          <Button
                            variant="outline"
                            size="sm"
                            className={`ml-2 ${order.ignoreInRoute ? "border-amber-300 text-amber-700 dark:text-amber-300" : ""}`}
                            onClick={() => handleToggleIgnoreInRoute(order)}
                            title={order.ignoreInRoute
                              ? "Este lançamento está fora da rota. Clique para voltar a contar como atendimento."
                              : "Mantém o registro, mas a rota deixa de considerar esta OS como atendida."}
                          >
                            {order.ignoreInRoute ? <Link2 className="mr-2 h-4 w-4" /> : <Link2Off className="mr-2 h-4 w-4" />}
                            {order.ignoreInRoute ? "Considerar na rota" : "Desconsiderar na rota"}
                          </Button>
                          <Button variant="outline" size="sm" className="ml-2" onClick={() => handleOpenEditDialog(order)}>
                            <Edit className="mr-2 h-4 w-4" /> Editar
                          </Button>
                          <Button variant="destructive" size="sm" className="ml-2" onClick={() => handleOpenDeleteDialog(order)}>
                            <Trash2 className="mr-2 h-4 w-4" /> Excluir
                          </Button>
                        </TableCell>
                      </TableRow>
                    )) : (
                      <TableRow>
                        <TableCell colSpan={7} className="text-center h-24 text-muted-foreground">
                          {searchTerm ? "Nenhuma OS encontrada para este número." : surveyFilter !== 'all' ? "Nenhuma ordem de serviço corresponde a este filtro de pesquisa." : "Nenhuma ordem de serviço registrada."}
                        </TableCell>
                      </TableRow>
                    )}
                  </TableBody>
                </Table>

                {/* Load More Button */}
                {!searchTerm && hasMore && (
                  <div className="flex justify-center mt-6">
                    <Button
                      variant="outline"
                      onClick={handleLoadMore}
                      disabled={isLoadingMore}
                      className="gap-2"
                    >
                      {isLoadingMore
                        ? <Loader2 className="h-4 w-4 animate-spin" />
                        : <ChevronDown className="h-4 w-4" />}
                      {isLoadingMore ? "Carregando..." : "Ver mais"}
                    </Button>
                  </div>
                )}

                {!searchTerm && !hasMore && serviceOrders.length > 0 && (
                  <p className="text-center text-xs text-muted-foreground mt-4">
                    Todos os registros foram carregados ({serviceOrders.length} no total).
                  </p>
                )}
              </>
            )}
          </CardContent>
        </Card>
      </div>

      {/* Edit Dialog */}
      <Dialog open={isFormDialogOpen} onOpenChange={setIsFormDialogOpen}>
        <DialogContent className="sm:max-w-2xl max-h-[90vh] overflow-y-auto">
          <DialogHeader>
            <DialogTitle>Editar Ordem de Serviço</DialogTitle>
            <DialogDescription>
              Editando OS nº <span className="font-mono">{selectedOrder?.serviceOrderNumber}</span>
            </DialogDescription>
          </DialogHeader>
          <form onSubmit={form.handleSubmit(handleSave)} className="grid gap-4 py-4">
            <div className="grid grid-cols-1 sm:grid-cols-2 gap-4">
              <div className="space-y-2">
                <Label htmlFor="serviceOrderNumber">Nº da OS</Label>
                <Input id="serviceOrderNumber" {...form.register("serviceOrderNumber")} />
              </div>
              <div className="space-y-2">
                <Label htmlFor="equipmentType">Tipo de Aparelho</Label>
                <Select value={form.watch('equipmentType')} onValueChange={(v) => form.setValue('equipmentType', v)}>
                  <SelectTrigger><SelectValue /></SelectTrigger>
                  <SelectContent>
                    <SelectItem value="TV/AV">TV/AV</SelectItem>
                    <SelectItem value="DA">DA (Linha Branca)</SelectItem>
                  </SelectContent>
                </Select>
              </div>
            </div>
            <div className="space-y-2">
              <Label htmlFor="serviceType">Tipo de Atendimento</Label>
              <Select value={watchedServiceType} onValueChange={(v) => form.setValue('serviceType', v)}>
                <SelectTrigger><SelectValue /></SelectTrigger>
                <SelectContent>
                  <SelectItem value="reparo_samsung">Reparo Samsung</SelectItem>
                  <SelectItem value="visita_orcamento_samsung">Visita Orçamento Samsung</SelectItem>
                  <SelectItem value="visita_assurant">Visita Assurant</SelectItem>
                  <SelectItem value="coleta_eco_rma">Coleta Eco /RMA</SelectItem>
                  <SelectItem value="instalacao_inicial">Instalação Inicial</SelectItem>
                </SelectContent>
              </Select>
            </div>

            {watchedServiceType === 'reparo_samsung' && (
              <div className="space-y-4 pl-4 border-l-2 border-primary/50">
                <div className="space-y-2">
                  <Label>Sub-tipo Reparo Samsung</Label>
                  <Select value={form.watch('samsungRepairType')} onValueChange={(v) => form.setValue('samsungRepairType', v)}>
                    <SelectTrigger><SelectValue placeholder="LP / OW / VOID" /></SelectTrigger>
                    <SelectContent>
                      <SelectItem value="LP">LP - Em Garantia</SelectItem>
                      <SelectItem value="OW">OW - Fora de garantia</SelectItem>
                      <SelectItem value="VOID">VOID - Exclusão</SelectItem>
                    </SelectContent>
                  </Select>
                </div>
                {form.watch('samsungRepairType') === 'LP' && (
                  <div className="flex items-center justify-between rounded-lg border p-4 bg-amber-50/50 dark:bg-amber-955/10 border-amber-200 dark:border-amber-900">
                    <div className="space-y-0.5">
                      <Label htmlFor="admin-lp-survey" className="font-bold text-amber-800 dark:text-amber-400">
                        Pesquisa LP Realizada?
                      </Label>
                      <p className="text-xs text-amber-600 dark:text-amber-500">
                        Marque se o técnico concluiu a pesquisa Medallia Contigo.
                      </p>
                    </div>
                    <Switch 
                      id="admin-lp-survey" 
                      checked={form.watch('samsungLpSurveyPerformed') || false} 
                      onCheckedChange={(c) => form.setValue('samsungLpSurveyPerformed', c)} 
                    />
                  </div>
                )}
              </div>
            )}

            {watchedServiceType === 'visita_orcamento_samsung' && (
              <div className="space-y-4 rounded-lg border p-4">
                <div className="flex items-center justify-between">
                  <Label>Orçamento Aprovado?</Label>
                  <Switch checked={form.watch('samsungBudgetApproved')} onCheckedChange={(c) => form.setValue('samsungBudgetApproved', c)} />
                </div>
                {form.watch('samsungBudgetApproved') && (
                  <div className="space-y-2">
                    <Label htmlFor="samsungBudgetValue">Valor (R$)</Label>
                    <Input id="samsungBudgetValue" type="number" {...form.register('samsungBudgetValue')} />
                  </div>
                )}
              </div>
            )}

            {['coleta_eco_rma', 'instalacao_inicial'].includes(watchedServiceType) && (
              <div className="space-y-2">
                <Label>Produto Coletado/Instalado</Label>
                <Input {...form.register('productCollectedOrInstalled')} />
              </div>
            )}

            {watchedServiceType === 'visita_assurant' ? (
              <>
                <div className="space-y-2">
                  <Label>Defeito Constatado</Label>
                  <Input {...form.register('defectFound')} />
                </div>
                <div className="space-y-2">
                  <Label>Peças Solicitadas</Label>
                  <Input {...form.register('partsRequested')} />
                </div>
              </>
            ) : !['coleta_eco_rma', 'instalacao_inicial'].includes(watchedServiceType) ? (
              <>
                <div className="space-y-2">
                  <Label>Código de Sintoma</Label>
                  <Input {...form.register('symptomCode')} />
                </div>
                <div className="space-y-2">
                  <Label>Código de Reparo</Label>
                  <Input {...form.register('repairCode')} />
                </div>
              </>
            ) : null}

            <div className={cn("space-y-3 rounded-lg border p-4", form.watch('isFinalized') === false && "border-amber-300 bg-amber-50/60 dark:border-amber-900 dark:bg-amber-950/20")}>
              <div className="flex items-center justify-between gap-3">
                <div className="space-y-0.5">
                  <Label htmlFor="admin-finalized" className="font-semibold">Atendimento finalizado?</Label>
                  <p className="text-xs text-muted-foreground">Desmarque para registrar como atendimento não finalizado (pendência).</p>
                </div>
                <Switch id="admin-finalized" checked={form.watch('isFinalized') !== false} onCheckedChange={(c) => form.setValue('isFinalized', c)} />
              </div>
              {form.watch('isFinalized') === false && (
                <div className="space-y-3">
                  <div className="space-y-2">
                    <Label className="text-amber-700 dark:text-amber-300">Motivo da pendência</Label>
                    <Select value={form.watch('pendingKind') || undefined} onValueChange={(v) => form.setValue('pendingKind', v)}>
                      <SelectTrigger><SelectValue placeholder="Selecione o motivo..." /></SelectTrigger>
                      <SelectContent>
                        {PENDING_KINDS.map(k => <SelectItem key={k.value} value={k.value}>{k.label}</SelectItem>)}
                      </SelectContent>
                    </Select>
                  </div>
                  {PENDING_KINDS.find(k => k.value === form.watch('pendingKind'))?.detailLabel && (
                    <div className="space-y-2">
                      <Label>{PENDING_KINDS.find(k => k.value === form.watch('pendingKind'))?.detailLabel}</Label>
                      <Input placeholder={PENDING_KINDS.find(k => k.value === form.watch('pendingKind'))?.detailPlaceholder} {...form.register('pendingDetail')} />
                    </div>
                  )}
                  {form.watch('pendingKind') === 'Repedido' && (
                    <>
                      <label className="flex cursor-pointer items-center gap-2 text-sm">
                        <Checkbox checked={!!form.watch('pendingDefective')} onCheckedChange={(c) => form.setValue('pendingDefective', c === true)} />
                        Essa peça veio nova com defeito
                      </label>
                      <div className="space-y-2">
                        <Label>Outra peça</Label>
                        <Input placeholder="Ex.: duto de secagem" {...form.register('pendingExtra')} />
                      </div>
                    </>
                  )}
                </div>
              )}
            </div>

            <div className="space-y-2">
              <Label>Peça Trocada (Opcional)</Label>
              <Input {...form.register('replacedPart')} />
            </div>
            <div className="space-y-2">
              <Label>Observações (Opcional)</Label>
              <Textarea {...form.register('observations')} />
            </div>

            <div className="flex items-center space-x-2 rounded-lg border p-4">
              <Switch id="cleaning-performed" checked={form.watch('cleaningPerformed')} onCheckedChange={(c) => form.setValue('cleaningPerformed', c)} />
              <Label htmlFor="cleaning-performed">Foi realizada limpeza nesta OS?</Label>
            </div>

            <DialogFooter>
              <Button variant="outline" type="button" onClick={() => setIsFormDialogOpen(false)}>Cancelar</Button>
              <Button type="submit" disabled={isSubmitting}>
                {isSubmitting ? 'Salvando...' : 'Salvar Alterações'}
              </Button>
            </DialogFooter>
          </form>
        </DialogContent>
      </Dialog>

      {/* Delete Dialog */}
      <AlertDialog open={isDeleteDialogOpen} onOpenChange={setIsDeleteDialogOpen}>
        <AlertDialogContent>
          <AlertDialogHeader>
            <AlertDialogTitle>Você tem certeza?</AlertDialogTitle>
            <AlertDialogDescription>
              Esta ação não pode ser desfeita. Isso excluirá permanentemente a OS
              <span className="font-bold font-mono mx-1">{selectedOrder?.serviceOrderNumber}</span>.
            </AlertDialogDescription>
          </AlertDialogHeader>
          <AlertDialogFooter>
            <AlertDialogCancel>Cancelar</AlertDialogCancel>
            <AlertDialogAction
              onClick={handleDelete}
              className="bg-destructive hover:bg-destructive/90"
              disabled={isSubmitting}
            >
              {isSubmitting ? 'Excluindo...' : 'Sim, excluir'}
            </AlertDialogAction>
          </AlertDialogFooter>
        </AlertDialogContent>
      </AlertDialog>

      <Dialog open={isReportOpen} onOpenChange={setIsReportOpen}>
        <DialogContent className="max-w-2xl">
          <DialogHeader>
            <DialogTitle className="flex items-center gap-2">
              <BarChart3 className="h-5 w-5 text-primary" /> Relatório do Mês
            </DialogTitle>
            <DialogDescription>
              Limpezas realizadas e valor de orçamentos aprovados por técnico.
            </DialogDescription>
          </DialogHeader>

          <div className="flex items-center justify-between gap-2">
            <Button variant="outline" size="icon" className="h-8 w-8" onClick={() => changeReportMonth(-1)} disabled={reportLoading}>
              <ChevronLeft className="h-4 w-4" />
            </Button>
            <span className="text-sm font-semibold capitalize">
              {format(reportMonth, "MMMM 'de' yyyy", { locale: ptBR })}
            </span>
            <Button
              variant="outline"
              size="icon"
              className="h-8 w-8"
              onClick={() => changeReportMonth(1)}
              disabled={reportLoading || startOfMonth(addMonths(reportMonth, 1)) > startOfMonth(new Date())}
            >
              <ChevronRight className="h-4 w-4" />
            </Button>
          </div>

          {reportLoading ? (
            <ListSkeleton label="Carregando ordens" />
          ) : reportRows.length === 0 ? (
            <div className="py-10 text-center text-sm text-muted-foreground">
              Nenhuma limpeza ou orçamento aprovado neste mês.
            </div>
          ) : (
            <div className="border rounded-lg overflow-hidden max-h-[55vh] overflow-y-auto">
              <Table>
                <TableHeader className="sticky top-0 bg-muted/80 backdrop-blur">
                  <TableRow>
                    <TableHead>Técnico</TableHead>
                    <TableHead className="text-center">Limpezas</TableHead>
                    <TableHead className="text-right">Valor Aprovado</TableHead>
                  </TableRow>
                </TableHeader>
                <TableBody>
                  {reportRows.map((r, i) => (
                    <TableRow key={i}>
                      <TableCell className="font-medium">{r.name}</TableCell>
                      <TableCell className="text-center">
                        <span className="inline-flex items-center gap-1 font-mono">
                          <Sparkles className="h-3.5 w-3.5 text-primary" /> {r.cleanings}
                        </span>
                      </TableCell>
                      <TableCell className="text-right font-mono font-semibold text-emerald-600 dark:text-emerald-400">
                        {r.approved > 0 ? formatBRL(r.approved) : '—'}
                        {r.approvedCount > 0 && (
                          <span className="text-[10px] text-muted-foreground font-normal ml-1">({r.approvedCount})</span>
                        )}
                      </TableCell>
                    </TableRow>
                  ))}
                </TableBody>
                <tfoot className="border-t bg-muted/40">
                  <TableRow>
                    <TableCell className="font-bold">Total</TableCell>
                    <TableCell className="text-center font-mono font-bold">{reportTotals.cleanings}</TableCell>
                    <TableCell className="text-right font-mono font-bold text-emerald-600 dark:text-emerald-400">{formatBRL(reportTotals.approved)}</TableCell>
                  </TableRow>
                </tfoot>
              </Table>
            </div>
          )}

          {!reportLoading && approvedOrders.length > 0 && (
            <details className="rounded-lg border">
              <summary className="flex items-center justify-between gap-2 px-3 py-2 cursor-pointer select-none text-sm font-semibold">
                <span>Auditar orçamentos aprovados ({approvedOrders.length})</span>
                <Button
                  type="button"
                  size="sm"
                  variant="outline"
                  className="gap-1.5"
                  onClick={(e) => { e.preventDefault(); exportApprovedCSV(); }}
                >
                  <Download className="h-4 w-4" /> Baixar CSV
                </Button>
              </summary>
              <div className="border-t max-h-[40vh] overflow-y-auto">
                <Table>
                  <TableHeader className="sticky top-0 bg-muted/80 backdrop-blur">
                    <TableRow>
                      <TableHead>Nº OS</TableHead>
                      <TableHead>Data</TableHead>
                      <TableHead>Técnico</TableHead>
                      <TableHead className="text-right">Valor</TableHead>
                    </TableRow>
                  </TableHeader>
                  <TableBody>
                    {approvedOrders.map((o, i) => (
                      <TableRow key={i}>
                        <TableCell className="font-mono">{o.serviceOrderNumber}</TableCell>
                        <TableCell className="text-muted-foreground">{format(o.date, 'dd/MM/yyyy')}</TableCell>
                        <TableCell>{o.techName}</TableCell>
                        <TableCell className="text-right font-mono font-semibold text-emerald-600 dark:text-emerald-400">{formatBRL(o.value)}</TableCell>
                      </TableRow>
                    ))}
                  </TableBody>
                </Table>
              </div>
            </details>
          )}
        </DialogContent>
      </Dialog>
    </>
  );
}
