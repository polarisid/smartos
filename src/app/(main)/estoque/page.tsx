"use client";

import { useEffect, useMemo, useState } from "react";
import { useQuery, useQueryClient } from "@tanstack/react-query";
import { format } from "date-fns";
import { AlertTriangle, CloudUpload, PackagePlus, Undo2, Wrench, X } from "lucide-react";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import { Card, CardContent, CardDescription, CardHeader, CardTitle } from "@/components/ui/card";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from "@/components/ui/select";
import { Textarea } from "@/components/ui/textarea";
import { HelpTip } from "@/components/HelpTip";
import { NewBadge } from "@/components/NewBadge";
import { useAuth } from "@/context/AuthContext";
import { useToast } from "@/hooks/use-toast";
import { stockService } from "@/services/supabase/stockService";
import {
  cancelStockRequest, pendingStockRequests, pendingStockReturns, saveStockRequest, saveStockReturn, subscribeStockQueue,
} from "@/lib/offlineStockQueue";
import {
  REQUEST_LABELS, closedLabel, formatQty, heldLabel, kindLabel, parseQuantity, qtyWithUnit, sortRequests, stockErrorMessage, stockLevel, wholeDays,
  type StockMovement, type StockRequest,
} from "@/lib/stock";

const when = (iso?: string) => (iso ? format(new Date(iso), "dd/MM HH:mm") : "—");

export default function EstoquePage() {
  const { toast } = useToast();
  const { activeUnidadeId, appUser } = useAuth();
  const queryClient = useQueryClient();
  const uid = appUser?.uid;
  const enabled = !!uid;
  const keyBase = [activeUnidadeId, uid];

  const [tick, setTick] = useState(0); // recalcula o que está guardado no aparelho
  useEffect(() => subscribeStockQueue(() => setTick(t => t + 1)), []);

  const { data: items = [], isLoading: loadingItems, error: itemsError } = useQuery({
    queryKey: ["stock-items", ...keyBase], queryFn: () => stockService.getItems(activeUnidadeId), enabled,
  });
  const { data: serverMovements = [] } = useQuery({
    queryKey: ["stock-movements", "mine", ...keyBase],
    queryFn: () => stockService.getMovements(activeUnidadeId, { technicianId: uid, limit: 200 }),
    enabled,
  });

  const { data: serverRequests = [] } = useQuery({
    queryKey: ["stock-requests", "mine", ...keyBase],
    queryFn: () => stockService.getRequests(activeUnidadeId, { technicianId: uid, limit: 100 }),
    enabled,
  });

  // Ferramentas ainda em posse, mesmo as retiradas há muito tempo (fora das últimas 200 movimentações).
  const { data: openLoans = [] } = useQuery({
    queryKey: ["stock-movements", "loans", ...keyBase], queryFn: () => stockService.getOpenLoans(activeUnidadeId, uid), enabled,
  });

  const activeItems = useMemo(() => items.filter(i => i.isActive).sort((a, b) => a.name.localeCompare(b.name, "pt-BR")), [items]);
  const itemById = useMemo(() => new Map(items.map(i => [i.id, i])), [items]);

  // Junta o que já está no servidor com o que ainda só existe neste aparelho (sem internet).
  const { movements, queuedIds } = useMemo(() => {
    void tick;
    const returns = pendingStockReturns();
    const ids = new Set<string>();
    const out: StockMovement[] = [];
    for (const m of [...serverMovements, ...openLoans]) {
      if (out.some(o => o.id === m.id)) continue;
      const back = returns.get(m.id);
      out.push(back && !m.closedAt ? { ...m, closedAt: back.closedAt, closedAs: "devolvida", closedNote: back.note } : m);
    }
    for (const id of returns.keys()) ids.add(id);
    return { movements: out, queuedIds: ids };
  }, [serverMovements, openLoans, tick]);

  const { requests, queuedRequestIds } = useMemo(() => {
    void tick;
    const pending = pendingStockRequests();
    const ids = new Set(pending.map(r => r.id));
    const merged: StockRequest[] = [...pending];
    for (const r of serverRequests) if (!ids.has(r.id)) merged.push(r);
    return { requests: sortRequests(merged).slice(0, 20), queuedRequestIds: ids };
  }, [serverRequests, tick]);

  const holding = useMemo(
    () => movements.filter(m => m.kind === "saida" && !m.closedAt && itemById.get(m.itemId)?.kind === "ferramenta"),
    [movements, itemById],
  );
  const received = useMemo(() => movements.filter(m => m.kind === "saida").slice(0, 10), [movements]);

  const [itemId, setItemId] = useState("");
  const [qty, setQty] = useState("1");
  const [note, setNote] = useState("");
  const [saving, setSaving] = useState(false);
  const [returningId, setReturningId] = useState<string | null>(null);
  const [cancelingId, setCancelingId] = useState<string | null>(null);

  const item = itemById.get(itemId);
  const quantity = parseQuantity(qty);
  const shortStock = !!item && quantity !== undefined && quantity > item.stockQty;

  const refresh = () => {
    queryClient.invalidateQueries({ queryKey: ["stock-items"] });
    queryClient.invalidateQueries({ queryKey: ["stock-movements"] });
    queryClient.invalidateQueries({ queryKey: ["stock-requests"] });
  };

  const request = async () => {
    if (!item || !appUser) return;
    if (quantity === undefined) {
      toast({ variant: "destructive", title: "Quantidade inválida", description: "Informe um número maior que zero." });
      return;
    }
    setSaving(true);
    try {
      const r = await saveStockRequest(
        { itemId: item.id, quantity, technicianId: appUser.uid, technicianName: appUser.name, note: note.trim() || undefined },
        activeUnidadeId,
      );
      toast(r.queued
        ? { title: "Pedido guardado no aparelho", description: "Sem internet: ele será enviado sozinho quando a conexão voltar." }
        : { title: "Pedido enviado", description: `${qtyWithUnit(quantity, item.unit)} de ${item.name}. O administrador vai entregar.` });
      setQty("1");
      setNote("");
      setItemId("");
      if (!r.queued) refresh();
    } catch (e: any) {
      console.error("Error saving stock request:", e);
      toast({ variant: "destructive", title: "Não foi possível enviar o pedido", description: stockErrorMessage(e) ?? e?.message });
    } finally {
      setSaving(false);
    }
  };

  const cancelRequest = async (id: string) => {
    setCancelingId(id);
    try {
      await cancelStockRequest(id);
      toast({ title: "Pedido cancelado" });
      refresh();
    } catch (e: any) {
      console.error("Error canceling stock request:", e);
      toast({ variant: "destructive", title: "Não foi possível cancelar", description: stockErrorMessage(e) ?? e?.message });
    } finally {
      setCancelingId(null);
    }
  };

  const giveBack = async (m: StockMovement) => {
    setReturningId(m.id);
    try {
      const r = await saveStockReturn(m.id, { byName: appUser?.name });
      toast(r.queued
        ? { title: "Devolução guardada no aparelho", description: "Será enviada sozinha quando houver internet." }
        : { title: "Devolução registrada" });
      if (!r.queued) refresh();
    } catch (e: any) {
      console.error("Error returning tool:", e);
      toast({ variant: "destructive", title: "Não foi possível devolver", description: stockErrorMessage(e) ?? e?.message });
    } finally {
      setReturningId(null);
    }
  };

  const now = new Date();

  return (
    <div className="mx-auto flex max-w-xl flex-col gap-4">
      <div>
        <h1 className="flex items-center gap-2 text-2xl font-bold"><Wrench className="h-6 w-6" /> Ferramentas e insumos <HelpTip topic="estoque-tecnico" /> <NewBadge until="2027-01-15" className="ml-1" /></h1>
        <p className="text-sm text-muted-foreground">Peça o material de que precisa e devolva as ferramentas. O administrador entrega. Funciona sem internet.</p>
      </div>

      {itemsError && (
        <Card className="border-amber-500/50 bg-amber-500/10">
          <CardContent className="flex items-start gap-2 p-4 text-sm">
            <AlertTriangle className="mt-0.5 h-4 w-4 shrink-0 text-amber-600" />
            <span>Não foi possível carregar os itens. Verifique a conexão ou peça ao administrador para conferir se o estoque está configurado.</span>
          </CardContent>
        </Card>
      )}

      {holding.length > 0 && (
        <Card>
          <CardHeader className="pb-3">
            <CardTitle className="text-base">Comigo agora ({holding.length})</CardTitle>
            <CardDescription>Ferramentas que você retirou e ainda não devolveu.</CardDescription>
          </CardHeader>
          <CardContent className="grid gap-2">
            {holding.map(m => {
              const it = itemById.get(m.itemId);
              return (
                <div key={m.id} className="flex items-center justify-between gap-2 rounded-lg border p-3">
                  <div className="min-w-0">
                    <p className="truncate font-medium">{it ? it.name : "Item removido"}{it ? ` · ${qtyWithUnit(m.quantity, it.unit)}` : ""}</p>
                    <p className="text-xs text-muted-foreground">
                      Recebida {when(m.movedAt)} ({heldLabel(wholeDays(m.movedAt, now))})
                      {queuedIds.has(m.id) && <span className="ml-1 inline-flex items-center gap-1 text-amber-600"><CloudUpload className="h-3 w-3" /> aguardando envio</span>}
                    </p>
                  </div>
                  <Button size="sm" variant="outline" disabled={returningId === m.id} onClick={() => giveBack(m)}>
                    <Undo2 className="mr-1 h-4 w-4" /> Devolver
                  </Button>
                </div>
              );
            })}
          </CardContent>
        </Card>
      )}

      <Card>
        <CardHeader className="pb-3">
          <CardTitle className="flex items-center gap-2 text-base"><PackagePlus className="h-4 w-4" /> Solicitar material</CardTitle>
          <CardDescription>O pedido vai para o administrador, que entrega e dá baixa no estoque.</CardDescription>
        </CardHeader>
        <CardContent className="grid gap-4">
          <div className="grid gap-2">
            <Label>Item</Label>
            <Select value={itemId} onValueChange={setItemId}>
              <SelectTrigger className="h-12 text-base"><SelectValue placeholder={loadingItems ? "Carregando..." : "Selecione o item"} /></SelectTrigger>
              <SelectContent>
                {activeItems.map(i => <SelectItem key={i.id} value={i.id}>{i.name} · {kindLabel(i.kind).toLowerCase()}</SelectItem>)}
              </SelectContent>
            </Select>
            {!loadingItems && !itemsError && activeItems.length === 0 && (
              <p className="text-sm text-muted-foreground">Nenhum item cadastrado. Peça ao administrador para cadastrar em &quot;Estoque&quot;.</p>
            )}
            {item && (
              <p className="text-sm text-muted-foreground">
                Estoque no almoxarifado: <span className={stockLevel(item) === "ok" ? "font-medium text-foreground" : "font-medium text-amber-600"}>{qtyWithUnit(item.stockQty, item.unit)}</span>
                {item.kind === "ferramenta" && " · devolva depois de usar"}
              </p>
            )}
          </div>

          {item && (
            <>
              <div className="grid gap-2">
                <Label>Quantidade ({item.unit})</Label>
                <Input inputMode="decimal" className="h-12 text-base" value={qty} onChange={e => setQty(e.target.value)} />
                {shortStock && (
                  <p className="flex items-start gap-1 text-sm text-amber-600">
                    <AlertTriangle className="mt-0.5 h-4 w-4 shrink-0" />
                    O sistema mostra só {formatQty(item.stockQty)} {item.unit}. O pedido é enviado mesmo assim; o administrador vê o saldo na hora de entregar.
                  </p>
                )}
              </div>
              <div className="grid gap-2">
                <Label>Observação (opcional)</Label>
                <Textarea rows={2} value={note} onChange={e => setNote(e.target.value)} placeholder="Ex.: para a OS 123456" />
              </div>
              <Button className="h-12 text-base" disabled={saving || quantity === undefined} onClick={request}>
                {saving ? "Enviando..." : "Enviar pedido"}
              </Button>
            </>
          )}
        </CardContent>
      </Card>

      {requests.length > 0 && (
        <Card>
          <CardHeader className="pb-3"><CardTitle className="text-base">Meus pedidos</CardTitle></CardHeader>
          <CardContent className="grid gap-2">
            {requests.map(r => {
              const it = itemById.get(r.itemId);
              return (
                <div key={r.id} className="flex items-start justify-between gap-2 border-b pb-2 text-sm last:border-0 last:pb-0">
                  <div className="min-w-0">
                    <p className="font-medium">{it ? it.name : "Item removido"} · {formatQty(r.quantity)} {it?.unit}</p>
                    <p className="text-xs text-muted-foreground">
                      {when(r.requestedAt)}{r.note ? ` · ${r.note}` : ""}
                      {r.status === "atendida" && r.deliveredQty !== undefined && r.deliveredQty !== r.quantity && ` · entregue ${formatQty(r.deliveredQty)} ${it?.unit ?? ""}`}
                      {r.status === "recusada" && r.handledNote && ` · motivo: ${r.handledNote}`}
                    </p>
                  </div>
                  <div className="flex shrink-0 flex-col items-end gap-1">
                    {queuedRequestIds.has(r.id)
                      ? <Badge variant="outline" className="border-amber-500/50 text-amber-600">aguardando envio</Badge>
                      : <Badge variant={r.status === "pendente" ? "outline" : r.status === "atendida" ? "secondary" : "destructive"}>{REQUEST_LABELS[r.status]}</Badge>}
                    {r.status === "pendente" && (
                      <Button size="sm" variant="ghost" className="h-7 px-2 text-xs" disabled={cancelingId === r.id} onClick={() => cancelRequest(r.id)}>
                        <X className="mr-1 h-3 w-3" /> Cancelar
                      </Button>
                    )}
                  </div>
                </div>
              );
            })}
          </CardContent>
        </Card>
      )}

      {received.length > 0 && (
        <Card>
          <CardHeader className="pb-3"><CardTitle className="text-base">Entregas que recebi</CardTitle></CardHeader>
          <CardContent className="grid gap-2">
            {received.map(m => {
              const it = itemById.get(m.itemId);
              return (
                <div key={m.id} className="flex items-start justify-between gap-2 border-b pb-2 text-sm last:border-0 last:pb-0">
                  <div className="min-w-0">
                    <p className="font-medium">{it ? it.name : "Item removido"} · {formatQty(m.quantity)} {it?.unit}</p>
                    <p className="text-xs text-muted-foreground">{when(m.movedAt)}{m.note ? ` · ${m.note}` : ""}</p>
                  </div>
                  <div className="shrink-0 text-right">
                    {queuedIds.has(m.id) && <Badge variant="outline" className="border-amber-500/50 text-amber-600">aguardando envio</Badge>}
                    {m.closedAs && <Badge variant="secondary">{closedLabel(m.closedAs)}</Badge>}
                  </div>
                </div>
              );
            })}
          </CardContent>
        </Card>
      )}
    </div>
  );
}
