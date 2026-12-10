"use client";

import { useMemo, useState } from "react";
import { useQuery, useQueryClient } from "@tanstack/react-query";
import { format } from "date-fns";
import { AlertTriangle, ArrowDownToLine, ArrowUpFromLine, Check, FileSpreadsheet, Package, Pencil, Plus, Search, SlidersHorizontal, Trash2, Undo2, XCircle } from "lucide-react";
import { AlertDialog, AlertDialogAction, AlertDialogCancel, AlertDialogContent, AlertDialogDescription, AlertDialogFooter, AlertDialogHeader, AlertDialogTitle } from "@/components/ui/alert-dialog";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import { Card, CardContent, CardDescription, CardHeader, CardTitle } from "@/components/ui/card";
import { Input } from "@/components/ui/input";
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from "@/components/ui/select";
import { Table, TableBody, TableCell, TableHead, TableHeader, TableRow } from "@/components/ui/table";
import { Tabs, TabsContent, TabsList, TabsTrigger } from "@/components/ui/tabs";
import { StockCloseDialog, StockItemDialog, StockMoveDialog, StockRefuseDialog, type ItemFormResult, type MoveMode, type MoveResult } from "@/components/stock/StockDialogs";
import { HelpTip } from "@/components/HelpTip";
import { NewBadge } from "@/components/NewBadge";
import { useAuth } from "@/context/AuthContext";
import { useToast } from "@/hooks/use-toast";
import { useTechnicians } from "@/hooks/queries";
import { downloadSpreadsheet } from "@/lib/spreadsheetXml";
import {
  CONSUMPTION_LABELS, LEVEL_LABELS, MOVEMENT_LABELS, REQUEST_LABELS, closedLabel, consumptionReport, consumptionSheet, consumptionSince, filterItems,
  filterMovements, formatQty, heldByTechnician, heldLabel, heldSheet, heldTools, kindLabel, movementTotals, movementsSheet, qtyWithUnit,
  sortItems, sortRequests, stockErrorMessage, stockLevel, stockSheet, stockSummary, usageRuleLabel,
  type ConsumptionState, type MovementKind, type StockItem, type StockKind, type StockLevel, type StockMovement, type StockRequest,
} from "@/lib/stock";
import { serviceOrderService } from "@/services/supabase/serviceOrderService";
import { routeService } from "@/services/supabase/routeService";
import { stockService } from "@/services/supabase/stockService";

const ALL = "all";
const NEW_UNTIL = "2027-01-15";
const when = (iso?: string) => (iso ? format(new Date(iso), "dd/MM/yyyy HH:mm") : "—");
const LEVEL_BADGE: Record<StockLevel, string> = {
  negativo: "bg-red-600/15 text-red-700 hover:bg-red-600/15 dark:text-red-400",
  zerado: "bg-red-600/15 text-red-700 hover:bg-red-600/15 dark:text-red-400",
  baixo: "bg-amber-500/15 text-amber-700 hover:bg-amber-500/15 dark:text-amber-400",
  ok: "bg-green-600/15 text-green-700 hover:bg-green-600/15 dark:text-green-400",
};
const STATE_BADGE: Record<ConsumptionState, string> = {
  trocar: "bg-red-600/15 text-red-700 hover:bg-red-600/15 dark:text-red-400",
  atencao: "bg-amber-500/15 text-amber-700 hover:bg-amber-500/15 dark:text-amber-400",
  ok: "bg-green-600/15 text-green-700 hover:bg-green-600/15 dark:text-green-400",
  sem_meta: "bg-slate-500/15 text-slate-700 hover:bg-slate-500/15 dark:text-slate-300",
};

export default function AdminEstoquePage() {
  const { toast } = useToast();
  const { activeUnidadeId, appUser } = useAuth();
  const queryClient = useQueryClient();
  const enabled = !!appUser?.uid;
  const keyBase = [activeUnidadeId, appUser?.uid];

  const { data: items = [], isLoading: loadingItems, error: itemsError } = useQuery({
    queryKey: ["stock-items", ...keyBase], queryFn: () => stockService.getItems(activeUnidadeId), enabled,
  });
  const { data: movements = [], isLoading: loadingMovements } = useQuery({
    queryKey: ["stock-movements", "all", ...keyBase], queryFn: () => stockService.getMovements(activeUnidadeId), enabled,
  });
  const { data: loans = [] } = useQuery({
    queryKey: ["stock-movements", "loans", ...keyBase], queryFn: () => stockService.getOpenLoans(activeUnidadeId), enabled,
  });
  const { data: requests = [] } = useQuery({
    queryKey: ["stock-requests", "all", ...keyBase], queryFn: () => stockService.getRequests(activeUnidadeId), enabled,
  });
  const { data: technicians = [] } = useTechnicians();
  const sortedRequests = useMemo(() => sortRequests(requests), [requests]);
  const pendingRequests = requests.filter(r => r.status === "pendente").length;

  const itemById = useMemo(() => new Map(items.map(i => [i.id, i])), [items]);
  const itemName = (id: string) => itemById.get(id)?.name ?? "Item removido";
  const itemUnit = (id: string) => itemById.get(id)?.unit ?? "";

  const refresh = () => {
    queryClient.invalidateQueries({ queryKey: ["stock-items"] });
    queryClient.invalidateQueries({ queryKey: ["stock-movements"] });
    queryClient.invalidateQueries({ queryKey: ["stock-requests"] });
  };

  // ---- Estoque ----
  const [search, setSearch] = useState("");
  const [kindFilter, setKindFilter] = useState<StockKind | typeof ALL>(ALL);
  const [onlyAlerts, setOnlyAlerts] = useState(false);
  const [showInactive, setShowInactive] = useState(false);
  const summary = useMemo(() => stockSummary(items), [items]);
  const visibleItems = useMemo(
    () => sortItems(filterItems(items, { search, kind: kindFilter === ALL ? undefined : kindFilter, onlyAlerts, includeInactive: showInactive })),
    [items, search, kindFilter, onlyAlerts, showInactive],
  );

  const [itemDialog, setItemDialog] = useState<{ item: StockItem | null } | null>(null);
  const [moveDialog, setMoveDialog] = useState<{ mode: MoveMode; item: StockItem; request?: StockRequest } | null>(null);
  const [refuseRequest, setRefuseRequest] = useState<StockRequest | null>(null);
  const [closeDialog, setCloseDialog] = useState<{ movement: StockMovement; as: "devolvida" | "baixada" } | null>(null);
  const [itemToDelete, setItemToDelete] = useState<StockItem | null>(null);
  const [movementToDelete, setMovementToDelete] = useState<StockMovement | null>(null);
  const [saving, setSaving] = useState(false);

  const fail = (title: string, e: any) => {
    console.error(title, e);
    toast({ variant: "destructive", title, description: stockErrorMessage(e) ?? e?.message });
  };

  const saveItem = async ({ input, initialQty }: ItemFormResult) => {
    setSaving(true);
    try {
      const editing = itemDialog?.item;
      if (editing) {
        await stockService.updateItem(editing.id, input);
        toast({ title: "Item atualizado" });
      } else {
        const id = await stockService.createItem(input, activeUnidadeId);
        if (initialQty) {
          try {
            await stockService.createMovement({ itemId: id, kind: "entrada", quantity: initialQty, note: "Estoque inicial", createdByName: appUser?.name }, activeUnidadeId);
          } catch (e: any) {
            fail("Item criado, mas o estoque inicial não foi lançado", e);
          }
        }
        toast({ title: "Item cadastrado" });
      }
      setItemDialog(null);
      refresh();
    } catch (e: any) {
      fail("Erro ao salvar o item", e);
    } finally {
      setSaving(false);
    }
  };

  const saveMove = async (r: MoveResult) => {
    if (!moveDialog) return;
    setSaving(true);
    try {
      const req = moveDialog.request;
      // Atendendo um pedido, a saída usa o id do pedido: se a segunda etapa falhar e você tentar de novo, não duplica.
      await stockService.createMovement({
        ...(req ? { id: req.id } : {}),
        itemId: moveDialog.item.id, kind: moveDialog.mode, quantity: r.quantity, technicianId: r.technicianId,
        technicianName: r.technicianName, note: r.note, createdByName: appUser?.name,
      }, activeUnidadeId);
      if (req) await stockService.resolveRequest(req.id, "atendida", { byName: appUser?.name, deliveredQty: r.quantity });
      toast({ title: req ? "Pedido entregue" : moveDialog.mode === "entrada" ? "Entrada registrada" : moveDialog.mode === "saida" ? "Entrega registrada" : "Ajuste registrado" });
      setMoveDialog(null);
      refresh();
    } catch (e: any) {
      fail("Erro ao registrar", e);
    } finally {
      setSaving(false);
    }
  };

  const saveRefuse = async (reason: string) => {
    if (!refuseRequest) return;
    setSaving(true);
    try {
      await stockService.resolveRequest(refuseRequest.id, "recusada", { byName: appUser?.name, note: reason });
      toast({ title: "Pedido recusado" });
      setRefuseRequest(null);
      refresh();
    } catch (e: any) {
      fail("Erro ao recusar o pedido", e);
    } finally {
      setSaving(false);
    }
  };

  const saveClose = async (note: string) => {
    if (!closeDialog) return;
    setSaving(true);
    try {
      await stockService.closeMovement(closeDialog.movement.id, closeDialog.as, { note, byName: appUser?.name });
      toast({ title: closeDialog.as === "devolvida" ? "Devolução registrada" : "Baixa registrada" });
      setCloseDialog(null);
      refresh();
    } catch (e: any) {
      fail("Erro ao encerrar a saída", e);
    } finally {
      setSaving(false);
    }
  };

  const removeItem = async () => {
    if (!itemToDelete) return;
    try {
      await stockService.removeItem(itemToDelete.id);
      toast({ title: "Item apagado" });
      refresh();
    } catch (e: any) {
      fail("Erro ao apagar o item", e);
    } finally {
      setItemToDelete(null);
    }
  };

  const removeMovement = async () => {
    if (!movementToDelete) return;
    try {
      await stockService.removeMovement(movementToDelete.id);
      toast({ title: "Lançamento apagado", description: "O estoque foi corrigido." });
      refresh();
    } catch (e: any) {
      fail("Erro ao apagar o lançamento", e);
    } finally {
      setMovementToDelete(null);
    }
  };

  // ---- Em posse ----
  const [now] = useState(() => new Date());
  const held = useMemo(() => heldTools(items, loans, now), [items, loans, now]);
  const heldGroups = useMemo(() => heldByTechnician(held), [held]);

  // ---- Consumo ----
  const since = useMemo(() => consumptionSince(items, movements), [items, movements]);
  const { data: orders = [], isLoading: loadingOrders } = useQuery({
    queryKey: ["stock-consumption-orders", ...keyBase, since?.toISOString() ?? null],
    queryFn: () => serviceOrderService.getAll(activeUnidadeId, since!),
    enabled: enabled && !!since,
  });
  // Insumos que dão baixa por peça lançada na rota precisam das rotas dos técnicos.
  const usesRoutes = items.some(i => i.kind === "insumo" && !!i.usePartCode);
  const { data: routes = [], isLoading: loadingRoutes } = useQuery({
    queryKey: ["stock-consumption-routes", ...keyBase, since?.toISOString() ?? null],
    queryFn: () => routeService.getAll(activeUnidadeId, { since: since! }),
    enabled: enabled && !!since && usesRoutes,
  });
  const consumption = useMemo(() => consumptionReport(items, movements, orders, routes), [items, movements, orders, routes]);
  const consumptionAlerts = consumption.filter(r => r.state === "trocar" || r.state === "atencao").length;

  // ---- Histórico ----
  const [hItem, setHItem] = useState(ALL);
  const [hTech, setHTech] = useState(ALL);
  const [hKind, setHKind] = useState<MovementKind | typeof ALL>(ALL);
  const [hFrom, setHFrom] = useState("");
  const [hTo, setHTo] = useState("");
  const [hSearch, setHSearch] = useState("");
  const history = useMemo(
    () => filterMovements(movements, {
      itemId: hItem === ALL ? undefined : hItem,
      technicianId: hTech === ALL ? undefined : hTech,
      kind: hKind === ALL ? undefined : hKind,
      from: hFrom || undefined, to: hTo || undefined, search: hSearch,
    }, itemName),
    // eslint-disable-next-line react-hooks/exhaustive-deps
    [movements, hItem, hTech, hKind, hFrom, hTo, hSearch, itemById],
  );
  const totals = useMemo(() => movementTotals(history), [history]);
  // Técnicos para o filtro: quem recebeu algo (mesmo que o cadastro tenha mudado) + o cadastro atual.
  const techOptions = useMemo(() => {
    const map = new Map<string, string>();
    technicians.forEach(t => map.set(t.id, t.name));
    movements.forEach(m => { if (m.technicianId && !map.has(m.technicianId)) map.set(m.technicianId, m.technicianName || "—"); });
    return [...map.entries()].map(([id, name]) => ({ id, name })).sort((a, b) => a.name.localeCompare(b.name, "pt-BR"));
  }, [technicians, movements]);

  const exportSheet = () => {
    if (items.length === 0) {
      toast({ variant: "destructive", title: "Nada para exportar", description: "Cadastre itens primeiro." });
      return;
    }
    downloadSpreadsheet(`ferramentas-insumos-${format(new Date(), "yyyy-MM-dd")}`, [
      stockSheet(items), heldSheet(held), consumptionSheet(consumption), movementsSheet(history, itemName, itemUnit),
    ]);
  };

  return (
    <div className="flex flex-col gap-6 p-4 sm:p-6">
      <div className="flex flex-wrap items-center justify-between gap-2">
        <div>
          <h1 className="flex items-center gap-2 text-2xl font-bold"><Package className="h-6 w-6" /> Ferramentas e Insumos <HelpTip topic="estoque" /> <NewBadge until={NEW_UNTIL} className="ml-1" /></h1>
          <p className="text-sm text-muted-foreground">Estoque, entregas aos técnicos, ferramentas em posse e consumo.</p>
        </div>
        <div className="flex gap-2">
          <Button variant="outline" onClick={exportSheet}><FileSpreadsheet className="mr-2 h-4 w-4" /> Exportar planilha</Button>
          <Button onClick={() => setItemDialog({ item: null })}><Plus className="mr-2 h-4 w-4" /> Novo item</Button>
        </div>
      </div>

      {itemsError && (
        <Card className="border-amber-500/50 bg-amber-500/10">
          <CardContent className="flex items-start gap-2 p-4 text-sm">
            <AlertTriangle className="mt-0.5 h-4 w-4 shrink-0 text-amber-600" />
            <span>Não foi possível carregar o estoque. Se ainda não rodou, execute a migration <code>41_stock_tools_supplies.sql</code> no Supabase.</span>
          </CardContent>
        </Card>
      )}

      <div className="grid grid-cols-2 gap-3 sm:grid-cols-4">
        {[
          { label: "Itens ativos", value: summary.active, cls: "" },
          { label: "Abaixo do mínimo", value: summary.low, cls: summary.low > 0 ? "text-amber-600" : "" },
          { label: "Zerados / negativos", value: summary.zero + summary.negative, cls: summary.zero + summary.negative > 0 ? "text-red-600" : "" },
          { label: "Ferramentas em posse", value: held.length, cls: "" },
        ].map(k => (
          <Card key={k.label}><CardContent className="p-4"><p className="text-xs text-muted-foreground">{k.label}</p><p className={`text-2xl font-bold ${k.cls}`}>{k.value}</p></CardContent></Card>
        ))}
      </div>

      <Tabs defaultValue="stock">
        <TabsList className="flex h-auto flex-wrap">
          <TabsTrigger value="stock">Estoque</TabsTrigger>
          <TabsTrigger value="requests">Pedidos{pendingRequests > 0 ? ` (${pendingRequests})` : ""}</TabsTrigger>
          <TabsTrigger value="held">Em posse{held.length > 0 ? ` (${held.length})` : ""}</TabsTrigger>
          <TabsTrigger value="consumption">Consumo{consumptionAlerts > 0 ? ` (${consumptionAlerts})` : ""}</TabsTrigger>
          <TabsTrigger value="history">Histórico</TabsTrigger>
        </TabsList>

        {/* ───────── Estoque ───────── */}
        <TabsContent value="stock" className="mt-4">
          <Card>
            <CardHeader className="pb-3">
              <CardTitle className="text-base">Estoque atual</CardTitle>
              <CardDescription>Itens com alerta aparecem primeiro. A entrega é sempre registrada, mesmo acima do saldo.</CardDescription>
              <div className="flex flex-wrap items-center gap-2 pt-2">
                <div className="relative min-w-[180px] flex-1">
                  <Search className="absolute left-2.5 top-2.5 h-4 w-4 text-muted-foreground" />
                  <Input className="pl-8" placeholder="Buscar item..." value={search} onChange={e => setSearch(e.target.value)} />
                </div>
                <Select value={kindFilter} onValueChange={v => setKindFilter(v as typeof kindFilter)}>
                  <SelectTrigger className="w-[160px]"><SelectValue /></SelectTrigger>
                  <SelectContent>
                    <SelectItem value={ALL}>Todos os tipos</SelectItem>
                    <SelectItem value="ferramenta">Ferramentas</SelectItem>
                    <SelectItem value="insumo">Insumos</SelectItem>
                  </SelectContent>
                </Select>
                <Button variant={onlyAlerts ? "default" : "outline"} size="sm" onClick={() => setOnlyAlerts(v => !v)}>Só alertas</Button>
                <Button variant={showInactive ? "default" : "outline"} size="sm" onClick={() => setShowInactive(v => !v)}>Mostrar inativos</Button>
              </div>
            </CardHeader>
            <CardContent>
              {loadingItems ? <p className="text-sm text-muted-foreground">Carregando...</p> : visibleItems.length === 0 ? (
                <p className="py-6 text-center text-sm text-muted-foreground">{items.length === 0 ? "Nenhum item cadastrado. Use \"Novo item\"." : "Nenhum item com esses filtros."}</p>
              ) : (
                <Table>
                  <TableHeader>
                    <TableRow>
                      <TableHead>Item</TableHead><TableHead>Tipo</TableHead><TableHead className="text-right">Estoque</TableHead><TableHead className="text-right">Mínimo</TableHead><TableHead>Situação</TableHead><TableHead className="text-right">Ações</TableHead>
                    </TableRow>
                  </TableHeader>
                  <TableBody>
                    {visibleItems.map(i => {
                      const level = stockLevel(i);
                      const rule = usageRuleLabel(i);
                      return (
                        <TableRow key={i.id} className={i.isActive ? "" : "opacity-60"}>
                          <TableCell>
                            <p className="font-medium">{i.name}{!i.isActive && <span className="ml-2 text-xs text-muted-foreground">(inativo)</span>}</p>
                            {rule && <p className="text-xs text-muted-foreground">Consumo: {rule}</p>}
                          </TableCell>
                          <TableCell className="text-sm">{kindLabel(i.kind)}</TableCell>
                          <TableCell className="text-right font-semibold">{qtyWithUnit(i.stockQty, i.unit)}</TableCell>
                          <TableCell className="text-right text-sm text-muted-foreground">{i.minQty > 0 ? formatQty(i.minQty) : "—"}</TableCell>
                          <TableCell><Badge className={LEVEL_BADGE[level]}>{LEVEL_LABELS[level]}</Badge></TableCell>
                          <TableCell className="text-right">
                            <div className="flex flex-wrap justify-end gap-1">
                              <Button size="sm" variant="outline" disabled={!i.isActive} onClick={() => setMoveDialog({ mode: "saida", item: i })}><ArrowUpFromLine className="mr-1 h-3.5 w-3.5" /> Entregar</Button>
                              <Button size="sm" variant="outline" onClick={() => setMoveDialog({ mode: "entrada", item: i })}><ArrowDownToLine className="mr-1 h-3.5 w-3.5" /> Entrada</Button>
                              <Button size="icon" variant="ghost" className="h-8 w-8" title="Ajuste de inventário" onClick={() => setMoveDialog({ mode: "ajuste", item: i })}><SlidersHorizontal className="h-4 w-4" /></Button>
                              <Button size="icon" variant="ghost" className="h-8 w-8" title="Editar" onClick={() => setItemDialog({ item: i })}><Pencil className="h-4 w-4" /></Button>
                              <Button size="icon" variant="ghost" className="h-8 w-8 text-destructive" title="Apagar" onClick={() => setItemToDelete(i)}><Trash2 className="h-4 w-4" /></Button>
                            </div>
                          </TableCell>
                        </TableRow>
                      );
                    })}
                  </TableBody>
                </Table>
              )}
            </CardContent>
          </Card>
        </TabsContent>

        {/* ───────── Pedidos dos técnicos ───────── */}
        <TabsContent value="requests" className="mt-4">
          <Card>
            <CardHeader className="pb-3">
              <CardTitle className="text-base">Pedidos de material</CardTitle>
              <CardDescription>O técnico pede pelo celular; você entrega (a entrega dá baixa no estoque e fica no nome dele) ou recusa.</CardDescription>
            </CardHeader>
            <CardContent>
              {sortedRequests.length === 0 ? <p className="py-6 text-center text-sm text-muted-foreground">Nenhum pedido até agora.</p> : (
                <Table>
                  <TableHeader>
                    <TableRow>
                      <TableHead>Pedido em</TableHead><TableHead>Técnico</TableHead><TableHead>Item</TableHead><TableHead className="text-right">Qtd.</TableHead><TableHead>Observação</TableHead><TableHead>Situação</TableHead><TableHead className="text-right">Ação</TableHead>
                    </TableRow>
                  </TableHeader>
                  <TableBody>
                    {sortedRequests.map(r => {
                      const it = itemById.get(r.itemId);
                      return (
                        <TableRow key={r.id}>
                          <TableCell className="whitespace-nowrap text-sm">{when(r.requestedAt)}</TableCell>
                          <TableCell className="font-medium">{r.technicianName || "—"}</TableCell>
                          <TableCell>{it ? it.name : "Item removido"}{it && it.stockQty < r.quantity && r.status === "pendente" && <span className="block text-xs text-amber-600">Estoque: {qtyWithUnit(it.stockQty, it.unit)}</span>}</TableCell>
                          <TableCell className="text-right">{formatQty(r.quantity)} {it?.unit}</TableCell>
                          <TableCell className="max-w-[16rem] text-sm text-muted-foreground">{r.handledNote ? `${r.note ? `${r.note} · ` : ""}${r.status === "recusada" ? "Motivo: " : ""}${r.handledNote}` : r.note}</TableCell>
                          <TableCell>
                            <Badge variant={r.status === "pendente" ? "default" : r.status === "atendida" ? "secondary" : "outline"}>{REQUEST_LABELS[r.status]}</Badge>
                            {r.status !== "pendente" && r.handledAt && <span className="block text-xs text-muted-foreground">{when(r.handledAt)}{r.handledByName ? ` · ${r.handledByName}` : ""}</span>}
                          </TableCell>
                          <TableCell className="text-right">
                            {r.status === "pendente" && (
                              <div className="flex justify-end gap-1">
                                <Button size="sm" disabled={!it?.isActive} onClick={() => it && setMoveDialog({ mode: "saida", item: it, request: r })}><Check className="mr-1 h-3.5 w-3.5" /> Entregar</Button>
                                <Button size="sm" variant="outline" className="text-destructive" onClick={() => setRefuseRequest(r)}><XCircle className="mr-1 h-3.5 w-3.5" /> Recusar</Button>
                              </div>
                            )}
                          </TableCell>
                        </TableRow>
                      );
                    })}
                  </TableBody>
                </Table>
              )}
            </CardContent>
          </Card>
        </TabsContent>

        {/* ───────── Em posse ───────── */}
        <TabsContent value="held" className="mt-4">
          <Card>
            <CardHeader className="pb-3">
              <CardTitle className="text-base">Quem está com cada ferramenta</CardTitle>
              <CardDescription>Ferramentas retiradas e ainda não devolvidas. Perdida ou danificada? Dê baixa.</CardDescription>
            </CardHeader>
            <CardContent>
              {heldGroups.length === 0 ? <p className="py-6 text-center text-sm text-muted-foreground">Nenhuma ferramenta em posse de técnico.</p> : (
                <div className="grid gap-4">
                  {heldGroups.map(g => (
                    <div key={g.technicianId} className="rounded-lg border">
                      <p className="border-b bg-muted/40 px-3 py-2 text-sm font-semibold">{g.technicianName} <span className="font-normal text-muted-foreground">· {g.items.length} {g.items.length === 1 ? "ferramenta" : "ferramentas"}</span></p>
                      <Table>
                        <TableBody>
                          {g.items.map(h => (
                            <TableRow key={h.movement.id}>
                              <TableCell className="font-medium">{h.item.name} <span className="text-muted-foreground">· {qtyWithUnit(h.movement.quantity, h.item.unit)}</span></TableCell>
                              <TableCell className="whitespace-nowrap text-sm">{when(h.movement.movedAt)} <span className={h.days >= 30 ? "font-semibold text-amber-600" : "text-muted-foreground"}>({heldLabel(h.days)})</span></TableCell>
                              <TableCell className="max-w-[16rem] text-sm text-muted-foreground">{h.movement.note}</TableCell>
                              <TableCell className="text-right">
                                <div className="flex justify-end gap-1">
                                  <Button size="sm" variant="outline" onClick={() => setCloseDialog({ movement: h.movement, as: "devolvida" })}><Undo2 className="mr-1 h-3.5 w-3.5" /> Devolvida</Button>
                                  <Button size="sm" variant="outline" className="text-destructive" onClick={() => setCloseDialog({ movement: h.movement, as: "baixada" })}><XCircle className="mr-1 h-3.5 w-3.5" /> Dar baixa</Button>
                                </div>
                              </TableCell>
                            </TableRow>
                          ))}
                        </TableBody>
                      </Table>
                    </div>
                  ))}
                </div>
              )}
            </CardContent>
          </Card>
        </TabsContent>

        {/* ───────── Consumo ───────── */}
        <TabsContent value="consumption" className="mt-4">
          <Card>
            <CardHeader className="pb-3">
              <CardTitle className="text-base">Consumo por técnico</CardTitle>
              <CardDescription>
                Para insumos com regra de consumo (cadastro do item): reparos feitos, ou peças lançadas na rota do técnico, desde a última entrega, comparados com o que a entrega deveria render.
              </CardDescription>
            </CardHeader>
            <CardContent>
              {!items.some(i => i.kind === "insumo" && usageRuleLabel(i)) ? (
                <p className="py-6 text-center text-sm text-muted-foreground">Nenhum insumo com regra de consumo. Edite o item (ex.: fita de open cell) e informe como contar o consumo (reparos feitos ou código de peça na rota) e quantos usos cada unidade rende.</p>
              ) : consumption.length === 0 ? (
                <p className="py-6 text-center text-sm text-muted-foreground">Ainda não há entregas dos insumos com regra de consumo.</p>
              ) : loadingOrders || (usesRoutes && loadingRoutes) ? <p className="text-sm text-muted-foreground">Contando os reparos e as peças das rotas...</p> : (
                <Table>
                  <TableHeader>
                    <TableRow>
                      <TableHead>Técnico</TableHead><TableHead>Insumo</TableHead><TableHead>Última entrega</TableHead><TableHead className="text-right">Usos desde a entrega</TableHead><TableHead className="text-right">Restam</TableHead><TableHead>Situação</TableHead><TableHead className="text-right">Ação</TableHead>
                    </TableRow>
                  </TableHeader>
                  <TableBody>
                    {consumption.map(r => (
                      <TableRow key={`${r.itemId}|${r.technicianId}`}>
                        <TableCell className="font-medium">{r.technicianName}</TableCell>
                        <TableCell>{r.itemName}</TableCell>
                        <TableCell className="whitespace-nowrap text-sm">{when(r.lastDeliveryAt)}<span className="block text-xs text-muted-foreground">{qtyWithUnit(r.deliveredQty, r.unit)}</span></TableCell>
                        <TableCell className="text-right font-semibold">{r.repairs}{r.capacity !== undefined && <span className="font-normal text-muted-foreground"> de {formatQty(r.capacity)}</span>}</TableCell>
                        <TableCell className="text-right">{r.remaining !== undefined ? formatQty(r.remaining) : "—"}</TableCell>
                        <TableCell><Badge className={STATE_BADGE[r.state]}>{CONSUMPTION_LABELS[r.state]}</Badge></TableCell>
                        <TableCell className="text-right">
                          <Button size="sm" variant="outline" disabled={!itemById.get(r.itemId)?.isActive} onClick={() => { const it = itemById.get(r.itemId); if (it) setMoveDialog({ mode: "saida", item: it }); }}>
                            <ArrowUpFromLine className="mr-1 h-3.5 w-3.5" /> Entregar
                          </Button>
                        </TableCell>
                      </TableRow>
                    ))}
                  </TableBody>
                </Table>
              )}
            </CardContent>
          </Card>
        </TabsContent>

        {/* ───────── Histórico ───────── */}
        <TabsContent value="history" className="mt-4">
          <Card>
            <CardHeader className="pb-3">
              <div className="flex flex-wrap items-center justify-between gap-2">
                <div>
                  <CardTitle className="text-base">Histórico de movimentações</CardTitle>
                  <CardDescription>
                    {history.length} lançamento(s) · saíram {formatQty(totals.out)} · entraram {formatQty(totals.in)} (soma das quantidades, de unidades diferentes se não filtrar por item)
                  </CardDescription>
                </div>
              </div>
              <div className="flex flex-wrap gap-2 pt-2">
                <Select value={hItem} onValueChange={setHItem}>
                  <SelectTrigger className="w-[180px]"><SelectValue placeholder="Item" /></SelectTrigger>
                  <SelectContent>
                    <SelectItem value={ALL}>Todos os itens</SelectItem>
                    {[...items].sort((a, b) => a.name.localeCompare(b.name, "pt-BR")).map(i => <SelectItem key={i.id} value={i.id}>{i.name}</SelectItem>)}
                  </SelectContent>
                </Select>
                <Select value={hTech} onValueChange={setHTech}>
                  <SelectTrigger className="w-[180px]"><SelectValue placeholder="Técnico" /></SelectTrigger>
                  <SelectContent>
                    <SelectItem value={ALL}>Todos os técnicos</SelectItem>
                    {techOptions.map(t => <SelectItem key={t.id} value={t.id}>{t.name}</SelectItem>)}
                  </SelectContent>
                </Select>
                <Select value={hKind} onValueChange={v => setHKind(v as typeof hKind)}>
                  <SelectTrigger className="w-[150px]"><SelectValue placeholder="Movimento" /></SelectTrigger>
                  <SelectContent>
                    <SelectItem value={ALL}>Todos os tipos</SelectItem>
                    {(Object.keys(MOVEMENT_LABELS) as MovementKind[]).map(k => <SelectItem key={k} value={k}>{MOVEMENT_LABELS[k]}</SelectItem>)}
                  </SelectContent>
                </Select>
                <Input type="date" className="w-[150px]" value={hFrom} onChange={e => setHFrom(e.target.value)} aria-label="De" />
                <Input type="date" className="w-[150px]" value={hTo} onChange={e => setHTo(e.target.value)} aria-label="Até" />
                <div className="relative min-w-[160px] flex-1">
                  <Search className="absolute left-2.5 top-2.5 h-4 w-4 text-muted-foreground" />
                  <Input className="pl-8" placeholder="Buscar..." value={hSearch} onChange={e => setHSearch(e.target.value)} />
                </div>
              </div>
            </CardHeader>
            <CardContent>
              {loadingMovements ? <p className="text-sm text-muted-foreground">Carregando...</p> : history.length === 0 ? (
                <p className="py-6 text-center text-sm text-muted-foreground">{movements.length === 0 ? "Nenhuma movimentação registrada." : "Nenhum lançamento com esses filtros."}</p>
              ) : (
                <Table>
                  <TableHeader>
                    <TableRow>
                      <TableHead>Quando</TableHead><TableHead>Movimento</TableHead><TableHead>Item</TableHead><TableHead className="text-right">Qtd</TableHead><TableHead>Técnico</TableHead><TableHead>Observação</TableHead><TableHead>Situação</TableHead><TableHead className="text-right"> </TableHead>
                    </TableRow>
                  </TableHeader>
                  <TableBody>
                    {history.map(m => (
                      <TableRow key={m.id}>
                        <TableCell className="whitespace-nowrap text-sm">{when(m.movedAt)}{m.createdByName && m.createdByName !== m.technicianName && <span className="block text-xs text-muted-foreground">por {m.createdByName}</span>}</TableCell>
                        <TableCell>
                          <Badge variant="secondary" className={m.kind === "entrada" ? "bg-green-600/15 text-green-700 dark:text-green-400" : ""}>{MOVEMENT_LABELS[m.kind]}</Badge>
                        </TableCell>
                        <TableCell className="font-medium">{itemName(m.itemId)}</TableCell>
                        <TableCell className="whitespace-nowrap text-right">{m.kind === "ajuste" && m.quantity > 0 ? "+" : ""}{qtyWithUnit(m.quantity, itemUnit(m.itemId))}</TableCell>
                        <TableCell className="text-sm">{m.technicianName || "—"}</TableCell>
                        <TableCell className="max-w-[16rem] text-sm">{m.note || <span className="text-muted-foreground">—</span>}{m.closedNote && <span className="block text-xs text-muted-foreground">Encerramento: {m.closedNote}</span>}</TableCell>
                        <TableCell className="text-sm">
                          {m.closedAs
                            ? <span className={m.closedAs === "baixada" ? "font-medium text-destructive" : ""}>{closedLabel(m.closedAs)}<span className="block text-xs text-muted-foreground">{when(m.closedAt)}</span></span>
                            : m.kind === "saida" && itemById.get(m.itemId)?.kind === "ferramenta" ? <Badge className="bg-sky-500/15 text-sky-700 hover:bg-sky-500/15 dark:text-sky-300">em posse</Badge> : <span className="text-muted-foreground">—</span>}
                        </TableCell>
                        <TableCell className="text-right">
                          <Button size="icon" variant="ghost" className="h-8 w-8 text-destructive" title="Apagar lançamento" onClick={() => setMovementToDelete(m)}><Trash2 className="h-4 w-4" /></Button>
                        </TableCell>
                      </TableRow>
                    ))}
                  </TableBody>
                </Table>
              )}
            </CardContent>
          </Card>
        </TabsContent>
      </Tabs>

      <StockItemDialog open={!!itemDialog} item={itemDialog?.item ?? null} saving={saving} onClose={() => setItemDialog(null)} onSave={saveItem} />
      <StockMoveDialog
        open={!!moveDialog} mode={moveDialog?.mode ?? "entrada"} item={moveDialog?.item ?? null} technicians={technicians}
        preset={moveDialog?.request ? { technicianId: moveDialog.request.technicianId, quantity: moveDialog.request.quantity, note: moveDialog.request.note } : null}
        saving={saving} onClose={() => setMoveDialog(null)} onSave={saveMove}
      />
      <StockRefuseDialog
        open={!!refuseRequest} saving={saving} onClose={() => setRefuseRequest(null)} onSave={saveRefuse}
        description={refuseRequest ? `${refuseRequest.technicianName || "Técnico"} pediu ${formatQty(refuseRequest.quantity)} de ${itemName(refuseRequest.itemId)}.` : ""}
      />
      <StockCloseDialog
        open={!!closeDialog} as={closeDialog?.as ?? "devolvida"} saving={saving} onClose={() => setCloseDialog(null)} onSave={saveClose}
        description={closeDialog ? `${itemName(closeDialog.movement.itemId)} · ${closeDialog.movement.technicianName ?? "—"}.` : ""}
      />

      <AlertDialog open={!!itemToDelete} onOpenChange={o => { if (!o) setItemToDelete(null); }}>
        <AlertDialogContent>
          <AlertDialogHeader>
            <AlertDialogTitle>Apagar &quot;{itemToDelete?.name}&quot;?</AlertDialogTitle>
            <AlertDialogDescription>Só é possível apagar itens sem histórico. Se o item já teve movimentação, desative-o em &quot;Editar&quot;.</AlertDialogDescription>
          </AlertDialogHeader>
          <AlertDialogFooter>
            <AlertDialogCancel>Cancelar</AlertDialogCancel>
            <AlertDialogAction onClick={removeItem}>Apagar</AlertDialogAction>
          </AlertDialogFooter>
        </AlertDialogContent>
      </AlertDialog>

      <AlertDialog open={!!movementToDelete} onOpenChange={o => { if (!o) setMovementToDelete(null); }}>
        <AlertDialogContent>
          <AlertDialogHeader>
            <AlertDialogTitle>Apagar este lançamento?</AlertDialogTitle>
            <AlertDialogDescription>
              {movementToDelete ? `${MOVEMENT_LABELS[movementToDelete.kind]} de ${qtyWithUnit(movementToDelete.quantity, itemUnit(movementToDelete.itemId))} — ${itemName(movementToDelete.itemId)}. ` : ""}
              Use só para corrigir um lançamento errado: o estoque volta ao que era antes dele.
            </AlertDialogDescription>
          </AlertDialogHeader>
          <AlertDialogFooter>
            <AlertDialogCancel>Cancelar</AlertDialogCancel>
            <AlertDialogAction onClick={removeMovement}>Apagar</AlertDialogAction>
          </AlertDialogFooter>
        </AlertDialogContent>
      </AlertDialog>
    </div>
  );
}
