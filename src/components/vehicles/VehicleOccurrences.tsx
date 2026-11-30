"use client";

import { useEffect, useMemo, useState } from "react";
import { useQuery, useQueryClient } from "@tanstack/react-query";
import { format } from "date-fns";
import { AlertTriangle, FileSpreadsheet, Key, Search, Trash2, Wrench } from "lucide-react";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import { Card, CardContent, CardDescription, CardHeader, CardTitle } from "@/components/ui/card";
import { Dialog, DialogContent, DialogDescription, DialogFooter, DialogHeader, DialogTitle } from "@/components/ui/dialog";
import { AlertDialog, AlertDialogAction, AlertDialogCancel, AlertDialogContent, AlertDialogDescription, AlertDialogFooter, AlertDialogHeader, AlertDialogTitle } from "@/components/ui/alert-dialog";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from "@/components/ui/select";
import { Table, TableBody, TableCell, TableHead, TableHeader, TableRow } from "@/components/ui/table";
import { Textarea } from "@/components/ui/textarea";
import { useAuth } from "@/context/AuthContext";
import { useToast } from "@/hooks/use-toast";
import type { Vehicle, VehicleKmLog } from "@/lib/data";
import { downloadSpreadsheet } from "@/lib/spreadsheetXml";
import {
  OCCURRENCE_CATEGORIES, OCCURRENCE_SEVERITIES, OCCURRENCE_STATUSES, categoryLabel, filterOccurrences, occurrenceSummary, occurrencesSheet,
  possessionSummary, severityLabel, sortOccurrences, statusLabel, takenAtDate,
  type OccurrenceCategory, type OccurrenceSeverity, type OccurrenceStatus, type VehicleOccurrence,
} from "@/lib/vehicleOccurrences";
import { vehicleOccurrenceService } from "@/services/supabase/vehicleOccurrenceService";

const ALL = "all";
const kmFmt = (n: number) => n.toLocaleString("pt-BR");
const when = (iso?: string) => (iso ? format(new Date(iso), "dd/MM/yyyy HH:mm") : "—");
const SEVERITY_BADGE: Record<OccurrenceSeverity, string> = {
  alta: "bg-red-600/15 text-red-700 hover:bg-red-600/15 dark:text-red-400",
  media: "bg-amber-500/15 text-amber-700 hover:bg-amber-500/15 dark:text-amber-400",
  baixa: "bg-slate-500/15 text-slate-700 hover:bg-slate-500/15 dark:text-slate-300",
};
const STATUS_BADGE: Record<OccurrenceStatus, string> = {
  aberta: "bg-red-600/15 text-red-700 hover:bg-red-600/15 dark:text-red-400",
  em_analise: "bg-sky-500/15 text-sky-700 hover:bg-sky-500/15 dark:text-sky-300",
  resolvida: "bg-green-600/15 text-green-700 hover:bg-green-600/15 dark:text-green-400",
};

/** Motoristas: quem está com cada veículo agora, últimas devoluções e as ocorrências registradas por eles. */
export function VehicleOccurrences({ vehicles, kmLogs }: { vehicles: Vehicle[]; kmLogs: VehicleKmLog[] }) {
  const { toast } = useToast();
  const { activeUnidadeId, appUser } = useAuth();
  const queryClient = useQueryClient();
  const keyBase = [activeUnidadeId, appUser?.uid];
  const enabled = !!appUser?.uid;

  const { data: occurrences = [], isLoading, error } = useQuery({
    queryKey: ["vehicle-occurrences", ...keyBase], queryFn: () => vehicleOccurrenceService.getAll(activeUnidadeId), enabled,
  });

  const vehicleById = useMemo(() => new Map(vehicles.map(v => [v.id, v])), [vehicles]);
  const plateOf = (id: string) => vehicleById.get(id)?.plate ?? "—";
  const [now, setNow] = useState(() => new Date());
  useEffect(() => {
    const i = setInterval(() => setNow(new Date()), 60000);
    return () => clearInterval(i);
  }, []);

  const inUse = useMemo(() => kmLogs.filter(l => l.odometerEnd == null).sort((a, b) => takenAtDate(a).getTime() - takenAtDate(b).getTime()), [kmLogs]);
  const returns = useMemo(
    () => kmLogs.filter(l => l.odometerEnd != null && (l.createdBy || l.returnNotes))
      .sort((a, b) => (b.returnedAt ?? b.logDate).localeCompare(a.returnedAt ?? a.logDate)).slice(0, 10),
    [kmLogs],
  );

  const [status, setStatus] = useState<OccurrenceStatus | "pendentes" | typeof ALL>("pendentes");
  const [vehicleFilter, setVehicleFilter] = useState(ALL);
  const [categoryFilter, setCategoryFilter] = useState(ALL);
  const [search, setSearch] = useState("");

  const summary = useMemo(() => occurrenceSummary(occurrences), [occurrences]);
  const visible = useMemo(
    () => sortOccurrences(filterOccurrences(occurrences, {
      status: status === ALL ? undefined : status,
      vehicleId: vehicleFilter === ALL ? undefined : vehicleFilter,
      category: categoryFilter === ALL ? undefined : (categoryFilter as OccurrenceCategory),
      search,
    }, plateOf)),
    // eslint-disable-next-line react-hooks/exhaustive-deps
    [occurrences, status, vehicleFilter, categoryFilter, search, vehicleById],
  );

  const refresh = () => queryClient.invalidateQueries({ queryKey: ["vehicle-occurrences"] });

  // ---- Tratar ----
  const [editing, setEditing] = useState<VehicleOccurrence | null>(null);
  const [newStatus, setNewStatus] = useState<OccurrenceStatus>("em_analise");
  const [note, setNote] = useState("");
  const [saving, setSaving] = useState(false);
  const [toDelete, setToDelete] = useState<VehicleOccurrence | null>(null);

  const openEdit = (o: VehicleOccurrence) => {
    setEditing(o);
    setNewStatus(o.status);
    setNote(o.resolutionNote ?? "");
  };
  const save = async () => {
    if (!editing) return;
    setSaving(true);
    try {
      await vehicleOccurrenceService.setStatus(editing.id, newStatus, { note, byName: appUser?.name });
      toast({ title: newStatus === "resolvida" ? "Ocorrência resolvida" : "Ocorrência atualizada" });
      setEditing(null);
      refresh();
    } catch (e: any) {
      console.error("Error updating occurrence:", e);
      toast({ variant: "destructive", title: "Erro ao salvar", description: e?.message });
    } finally {
      setSaving(false);
    }
  };
  const remove = async () => {
    if (!toDelete) return;
    try {
      await vehicleOccurrenceService.remove(toDelete.id);
      toast({ title: "Ocorrência apagada" });
      refresh();
    } catch (e: any) {
      console.error("Error deleting occurrence:", e);
      toast({ variant: "destructive", title: "Erro ao apagar", description: e?.message });
    } finally {
      setToDelete(null);
    }
  };

  const exportSheet = () => {
    if (visible.length === 0) {
      toast({ variant: "destructive", title: "Nada para exportar", description: "Ajuste os filtros." });
      return;
    }
    downloadSpreadsheet(`ocorrencias-veiculos-${format(new Date(), "yyyy-MM-dd")}`, [occurrencesSheet(visible, plateOf)]);
  };

  return (
    <div className="flex flex-col gap-4">
      {error && (
        <Card className="border-amber-500/50 bg-amber-500/10">
          <CardContent className="flex items-start gap-2 p-4 text-sm">
            <AlertTriangle className="mt-0.5 h-4 w-4 shrink-0 text-amber-600" />
            <span>Não foi possível carregar as ocorrências. Se ainda não rodou, execute a migration <code>40_driver_role.sql</code> no Supabase.</span>
          </CardContent>
        </Card>
      )}

      <div className="grid gap-4 lg:grid-cols-2">
        <Card>
          <CardHeader className="pb-3">
            <CardTitle className="flex items-center gap-2 text-base"><Key className="h-4 w-4" /> Em posse agora ({inUse.length})</CardTitle>
            <CardDescription>Veículos retirados e ainda não devolvidos.</CardDescription>
          </CardHeader>
          <CardContent>
            {inUse.length === 0 ? <p className="text-sm text-muted-foreground">Todos os veículos estão na base.</p> : (
              <Table>
                <TableHeader><TableRow><TableHead>Veículo</TableHead><TableHead>Com</TableHead><TableHead>Desde</TableHead><TableHead className="text-right">Km saída</TableHead></TableRow></TableHeader>
                <TableBody>
                  {inUse.map(l => (
                    <TableRow key={l.id}>
                      <TableCell className="font-mono font-semibold uppercase">{plateOf(l.vehicleId)}</TableCell>
                      <TableCell>{l.createdByName || "—"}</TableCell>
                      <TableCell className="whitespace-nowrap text-sm">{format(takenAtDate(l), "dd/MM HH:mm")} <span className="text-muted-foreground">({possessionSummary(l, now).label})</span></TableCell>
                      <TableCell className="text-right">{kmFmt(l.odometerStart)}</TableCell>
                    </TableRow>
                  ))}
                </TableBody>
              </Table>
            )}
          </CardContent>
        </Card>

        <Card>
          <CardHeader className="pb-3">
            <CardTitle className="text-base">Últimas devoluções</CardTitle>
            <CardDescription>Km final e observações feitas pelo motorista.</CardDescription>
          </CardHeader>
          <CardContent>
            {returns.length === 0 ? <p className="text-sm text-muted-foreground">Nenhuma devolução de motorista ainda.</p> : (
              <Table>
                <TableHeader><TableRow><TableHead>Veículo</TableHead><TableHead>Motorista</TableHead><TableHead className="text-right">Km rodado</TableHead><TableHead>Observação</TableHead></TableRow></TableHeader>
                <TableBody>
                  {returns.map(l => {
                    const s = possessionSummary(l, now);
                    return (
                      <TableRow key={l.id}>
                        <TableCell className="font-mono font-semibold uppercase">{plateOf(l.vehicleId)}</TableCell>
                        <TableCell className="text-sm">{l.createdByName || "—"}<span className="block text-xs text-muted-foreground">{when(l.returnedAt ?? undefined)}</span></TableCell>
                        <TableCell className="text-right">{s.km != null ? `${kmFmt(s.km)} km` : "—"}<span className="block text-xs text-muted-foreground">{s.label}</span></TableCell>
                        <TableCell className="max-w-[16rem] text-sm">{l.returnNotes || <span className="text-muted-foreground">—</span>}</TableCell>
                      </TableRow>
                    );
                  })}
                </TableBody>
              </Table>
            )}
          </CardContent>
        </Card>
      </div>

      <div className="grid grid-cols-2 gap-3 sm:grid-cols-4">
        {[
          { label: "Abertas", value: summary.open, cls: summary.open > 0 ? "text-red-600" : "" },
          { label: "Em análise", value: summary.inAnalysis, cls: "" },
          { label: "Urgentes (gravidade alta)", value: summary.urgent, cls: summary.urgent > 0 ? "text-red-600" : "" },
          { label: "Resolvidas", value: summary.resolved, cls: "text-green-700 dark:text-green-400" },
        ].map(k => (
          <Card key={k.label}><CardContent className="p-4"><p className="text-xs text-muted-foreground">{k.label}</p><p className={`text-2xl font-bold ${k.cls}`}>{k.value}</p></CardContent></Card>
        ))}
      </div>

      <Card>
        <CardHeader className="pb-3">
          <div className="flex flex-wrap items-center justify-between gap-2">
            <div>
              <CardTitle className="text-base">Ocorrências</CardTitle>
              <CardDescription>Registradas pelos motoristas durante o uso do veículo.</CardDescription>
            </div>
            <Button variant="outline" size="sm" onClick={exportSheet}><FileSpreadsheet className="mr-2 h-4 w-4" /> Exportar planilha</Button>
          </div>
          <div className="flex flex-wrap gap-2 pt-2">
            <Select value={status} onValueChange={v => setStatus(v as typeof status)}>
              <SelectTrigger className="w-[160px]"><SelectValue /></SelectTrigger>
              <SelectContent>
                <SelectItem value="pendentes">Pendentes</SelectItem>
                <SelectItem value={ALL}>Todas</SelectItem>
                {OCCURRENCE_STATUSES.map(s => <SelectItem key={s.value} value={s.value}>{s.label}</SelectItem>)}
              </SelectContent>
            </Select>
            <Select value={vehicleFilter} onValueChange={setVehicleFilter}>
              <SelectTrigger className="w-[160px]"><SelectValue placeholder="Veículo" /></SelectTrigger>
              <SelectContent>
                <SelectItem value={ALL}>Todos os veículos</SelectItem>
                {vehicles.map(v => <SelectItem key={v.id} value={v.id}>{v.plate}</SelectItem>)}
              </SelectContent>
            </Select>
            <Select value={categoryFilter} onValueChange={setCategoryFilter}>
              <SelectTrigger className="w-[190px]"><SelectValue placeholder="Tipo" /></SelectTrigger>
              <SelectContent>
                <SelectItem value={ALL}>Todos os tipos</SelectItem>
                {OCCURRENCE_CATEGORIES.map(c => <SelectItem key={c.value} value={c.value}>{c.label}</SelectItem>)}
              </SelectContent>
            </Select>
            <div className="relative min-w-[180px] flex-1">
              <Search className="absolute left-2.5 top-2.5 h-4 w-4 text-muted-foreground" />
              <Input className="pl-8" placeholder="Buscar placa, motorista, descrição..." value={search} onChange={e => setSearch(e.target.value)} />
            </div>
          </div>
        </CardHeader>
        <CardContent>
          {isLoading ? <p className="text-sm text-muted-foreground">Carregando...</p> : visible.length === 0 ? (
            <p className="py-6 text-center text-sm text-muted-foreground">{occurrences.length === 0 ? "Nenhuma ocorrência registrada." : "Nenhuma ocorrência com esses filtros."}</p>
          ) : (
            <Table>
              <TableHeader>
                <TableRow>
                  <TableHead>Quando</TableHead><TableHead>Veículo</TableHead><TableHead>Tipo</TableHead><TableHead>Descrição</TableHead><TableHead>Situação</TableHead><TableHead className="text-right">Ações</TableHead>
                </TableRow>
              </TableHeader>
              <TableBody>
                {visible.map(o => (
                  <TableRow key={o.id}>
                    <TableCell className="whitespace-nowrap text-sm">{when(o.occurredAt)}<span className="block text-xs text-muted-foreground">{o.createdByName || "—"}</span></TableCell>
                    <TableCell className="font-mono font-semibold uppercase">{plateOf(o.vehicleId)}{o.odometerKm != null && <span className="block font-sans text-xs font-normal normal-case text-muted-foreground">{kmFmt(o.odometerKm)} km</span>}</TableCell>
                    <TableCell className="text-sm">
                      {categoryLabel(o.category)}
                      <Badge className={`ml-2 ${SEVERITY_BADGE[o.severity]}`}>{severityLabel(o.severity)}</Badge>
                    </TableCell>
                    <TableCell className="max-w-[22rem] whitespace-normal text-sm">
                      {o.description}
                      {o.resolutionNote && <span className="mt-1 block text-xs text-muted-foreground">Solução: {o.resolutionNote}{o.resolvedByName ? ` (${o.resolvedByName})` : ""}</span>}
                    </TableCell>
                    <TableCell><Badge className={STATUS_BADGE[o.status]}>{statusLabel(o.status)}</Badge></TableCell>
                    <TableCell className="whitespace-nowrap text-right">
                      <Button variant="outline" size="sm" onClick={() => openEdit(o)}><Wrench className="mr-2 h-4 w-4" /> Tratar</Button>
                      <Button variant="ghost" size="icon" className="ml-1" onClick={() => setToDelete(o)} aria-label="Apagar ocorrência"><Trash2 className="h-4 w-4 text-destructive" /></Button>
                    </TableCell>
                  </TableRow>
                ))}
              </TableBody>
            </Table>
          )}
        </CardContent>
      </Card>

      <Dialog open={!!editing} onOpenChange={o => { if (!o) setEditing(null); }}>
        <DialogContent>
          <DialogHeader>
            <DialogTitle>Tratar ocorrência</DialogTitle>
            <DialogDescription>{editing ? `${plateOf(editing.vehicleId)} · ${categoryLabel(editing.category)} · ${editing.description}` : ""}</DialogDescription>
          </DialogHeader>
          <div className="grid gap-4">
            <div className="grid gap-2">
              <Label>Situação</Label>
              <Select value={newStatus} onValueChange={v => setNewStatus(v as OccurrenceStatus)}>
                <SelectTrigger><SelectValue /></SelectTrigger>
                <SelectContent>{OCCURRENCE_STATUSES.map(s => <SelectItem key={s.value} value={s.value}>{s.label}</SelectItem>)}</SelectContent>
              </Select>
            </div>
            <div className="grid gap-2">
              <Label htmlFor="occ-note">Solução / observação</Label>
              <Textarea id="occ-note" rows={3} placeholder="O que foi feito, quem resolveu, valor, oficina..." value={note} onChange={e => setNote(e.target.value)} />
              <p className="text-xs text-muted-foreground">Se virou conserto, registre também na aba Manutenção (histórico e custos).</p>
            </div>
          </div>
          <DialogFooter className="gap-2 sm:gap-0">
            <Button variant="outline" onClick={() => setEditing(null)}>Cancelar</Button>
            <Button onClick={save} disabled={saving}>{saving ? "Salvando..." : "Salvar"}</Button>
          </DialogFooter>
        </DialogContent>
      </Dialog>

      <AlertDialog open={!!toDelete} onOpenChange={o => { if (!o) setToDelete(null); }}>
        <AlertDialogContent>
          <AlertDialogHeader>
            <AlertDialogTitle>Apagar esta ocorrência?</AlertDialogTitle>
            <AlertDialogDescription>{toDelete ? `${plateOf(toDelete.vehicleId)} · ${categoryLabel(toDelete.category)}. ` : ""}Isso não pode ser desfeito.</AlertDialogDescription>
          </AlertDialogHeader>
          <AlertDialogFooter>
            <AlertDialogCancel>Cancelar</AlertDialogCancel>
            <AlertDialogAction onClick={remove}>Apagar</AlertDialogAction>
          </AlertDialogFooter>
        </AlertDialogContent>
      </AlertDialog>
    </div>
  );
}
