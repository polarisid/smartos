"use client";

import { useEffect, useMemo, useState } from "react";
import { useQuery, useQueryClient } from "@tanstack/react-query";
import { format } from "date-fns";
import { AlertTriangle, CloudUpload, PackageMinus, Undo2, Wrench } from "lucide-react";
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
  pendingStockReturns, pendingStockWithdrawals, saveStockReturn, saveStockWithdrawal, subscribeStockQueue,
} from "@/lib/offlineStockQueue";
import { closedLabel, formatQty, heldLabel, kindLabel, parseQuantity, qtyWithUnit, stockErrorMessage, stockLevel, wholeDays, type StockMovement } from "@/lib/stock";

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
    const pending = pendingStockWithdrawals();
    const ids = new Set(pending.map(p => p.id));
    const out: StockMovement[] = [];
    for (const m of [...pending, ...serverMovements, ...openLoans]) {
      if (out.some(o => o.id === m.id)) continue;
      const back = returns.get(m.id);
      out.push(back && !m.closedAt ? { ...m, closedAt: back.closedAt, closedAs: "devolvida", closedNote: back.note } : m);
    }
    for (const id of returns.keys()) ids.add(id);
    return { movements: out, queuedIds: ids };
  }, [serverMovements, openLoans, tick]);

  const holding = useMemo(
    () => movements.filter(m => m.kind === "saida" && !m.closedAt && itemById.get(m.itemId)?.kind === "ferramenta"),
    [movements, itemById],
  );
  const recent = useMemo(() => movements.filter(m => m.kind === "saida").slice(0, 15), [movements]);

  const [itemId, setItemId] = useState("");
  const [qty, setQty] = useState("1");
  const [note, setNote] = useState("");
  const [saving, setSaving] = useState(false);
  const [returningId, setReturningId] = useState<string | null>(null);

  const item = itemById.get(itemId);
  const quantity = parseQuantity(qty);
  const shortStock = !!item && quantity !== undefined && quantity > item.stockQty;

  const refresh = () => {
    queryClient.invalidateQueries({ queryKey: ["stock-items"] });
    queryClient.invalidateQueries({ queryKey: ["stock-movements"] });
  };

  const withdraw = async () => {
    if (!item || !appUser) return;
    if (quantity === undefined) {
      toast({ variant: "destructive", title: "Quantidade inválida", description: "Informe um número maior que zero." });
      return;
    }
    setSaving(true);
    try {
      const r = await saveStockWithdrawal(
        { itemId: item.id, quantity, technicianId: appUser.uid, technicianName: appUser.name, note: note.trim() || undefined, createdByName: appUser.name },
        activeUnidadeId,
      );
      toast(r.queued
        ? { title: "Retirada guardada no aparelho", description: "Sem internet: ela será enviada sozinha quando a conexão voltar." }
        : { title: "Retirada registrada", description: `${qtyWithUnit(quantity, item.unit)} de ${item.name}.` });
      setQty("1");
      setNote("");
      setItemId("");
      if (!r.queued) refresh();
    } catch (e: any) {
      console.error("Error saving stock withdrawal:", e);
      toast({ variant: "destructive", title: "Não foi possível registrar", description: stockErrorMessage(e) ?? e?.message });
    } finally {
      setSaving(false);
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
        <p className="text-sm text-muted-foreground">Registre o que retirou do estoque e devolva as ferramentas. Funciona sem internet.</p>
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
                      Retirada {when(m.movedAt)} ({heldLabel(wholeDays(m.movedAt, now))})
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
          <CardTitle className="flex items-center gap-2 text-base"><PackageMinus className="h-4 w-4" /> Retirar do estoque</CardTitle>
          <CardDescription>A retirada fica registrada no seu nome.</CardDescription>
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
                Estoque no sistema: <span className={stockLevel(item) === "ok" ? "font-medium text-foreground" : "font-medium text-amber-600"}>{qtyWithUnit(item.stockQty, item.unit)}</span>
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
                    O sistema mostra só {formatQty(item.stockQty)} {item.unit}. A retirada é registrada mesmo assim e o administrador será avisado.
                  </p>
                )}
              </div>
              <div className="grid gap-2">
                <Label>Observação (opcional)</Label>
                <Textarea rows={2} value={note} onChange={e => setNote(e.target.value)} placeholder="Ex.: para a OS 123456" />
              </div>
              <Button className="h-12 text-base" disabled={saving || quantity === undefined} onClick={withdraw}>
                {saving ? "Registrando..." : "Registrar retirada"}
              </Button>
            </>
          )}
        </CardContent>
      </Card>

      {recent.length > 0 && (
        <Card>
          <CardHeader className="pb-3"><CardTitle className="text-base">Minhas últimas retiradas</CardTitle></CardHeader>
          <CardContent className="grid gap-2">
            {recent.map(m => {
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
