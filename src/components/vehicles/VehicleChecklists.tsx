"use client";

import { useMemo, useState } from "react";
import { useQuery } from "@tanstack/react-query";
import { format } from "date-fns";
import { Camera, ImageOff } from "lucide-react";
import { Button } from "@/components/ui/button";
import { Card, CardContent, CardDescription, CardHeader, CardTitle } from "@/components/ui/card";
import { Dialog, DialogContent, DialogDescription, DialogHeader, DialogTitle } from "@/components/ui/dialog";
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from "@/components/ui/select";
import { Table, TableBody, TableCell, TableHead, TableHeader, TableRow } from "@/components/ui/table";
import { useAuth } from "@/context/AuthContext";
import type { Vehicle, VehicleKmLog } from "@/lib/data";
import {
  CHECKLIST_SLOTS, PHASE_LABEL, checklistState, groupByKmLog, type ChecklistPhase, type ChecklistState, type VehicleChecklist,
} from "@/lib/vehicleChecklist";
import { takenAtDate } from "@/lib/vehicleOccurrences";
import { vehicleChecklistService } from "@/services/supabase/vehicleChecklistService";

const ALL = "all";
const kmFmt = (n: number) => n.toLocaleString("pt-BR");
const when = (iso: string) => format(new Date(iso), "dd/MM HH:mm");

const STATE_STYLE: Record<ChecklistState, { label: string; cls: string }> = {
  ok: { label: "Com fotos", cls: "bg-green-500/15 text-green-700 dark:text-green-400" },
  pendente: { label: "Em uso", cls: "bg-muted text-muted-foreground" },
  sem_fotos: { label: "Sem fotos", cls: "bg-red-500/15 text-red-700 dark:text-red-400" },
  antes: { label: "—", cls: "text-muted-foreground" },
};

function StateBadge({ state }: { state: ChecklistState }) {
  const s = STATE_STYLE[state];
  return <span className={`rounded px-1.5 py-0.5 text-xs font-medium ${s.cls}`}>{s.label}</span>;
}

// O bucket é privado: cada foto abre por um link temporário.
function SignedImage({ path, alt }: { path: string; alt: string }) {
  const { data: url, isError } = useQuery({
    queryKey: ["vehicle-checklist-photo", path], queryFn: () => vehicleChecklistService.photoUrl(path), staleTime: 50 * 60 * 1000,
  });
  if (isError) {
    return <div className="flex h-28 items-center justify-center gap-1 rounded-md border text-xs text-muted-foreground"><ImageOff className="h-4 w-4" /> indisponível</div>;
  }
  if (!url) return <div className="h-28 animate-pulse rounded-md bg-muted" />;
  return (
    <a href={url} target="_blank" rel="noreferrer" title="Abrir em tamanho grande">
      {/* eslint-disable-next-line @next/next/no-img-element */}
      <img src={url} alt={alt} loading="lazy" className="h-28 w-full rounded-md border object-cover" />
    </a>
  );
}

function PhasePanel({ phase, checklist }: { phase: ChecklistPhase; checklist?: VehicleChecklist }) {
  return (
    <div className="space-y-3 rounded-md border p-3">
      <div>
        <p className="font-semibold">{PHASE_LABEL[phase]}</p>
        {checklist ? (
          <p className="text-xs text-muted-foreground">
            {when(checklist.capturedAt)}{checklist.createdByName ? ` · ${checklist.createdByName}` : ""}{checklist.odometerKm != null ? ` · ${kmFmt(checklist.odometerKm)} km` : ""}
          </p>
        ) : (
          <p className="text-xs text-red-600">Nenhum checklist enviado.</p>
        )}
      </div>
      {checklist && (
        <>
          <div className="grid grid-cols-2 gap-2 sm:grid-cols-3">
            {CHECKLIST_SLOTS.map(s => (
              <div key={s.key} className="space-y-1">
                {checklist.photos[s.key] ? <SignedImage path={checklist.photos[s.key]!} alt={s.label} /> : <div className="flex h-28 items-center justify-center rounded-md border border-dashed text-xs text-red-600">sem foto</div>}
                <p className="text-xs text-muted-foreground">{s.label}</p>
              </div>
            ))}
          </div>
          {checklist.extras.length > 0 && (
            <div className="space-y-1">
              <p className="text-xs font-medium text-muted-foreground">Fotos extras</p>
              <div className="grid grid-cols-2 gap-2 sm:grid-cols-3">
                {checklist.extras.map((x, i) => (
                  <div key={x.path} className="space-y-1">
                    <SignedImage path={x.path} alt={x.label || `Extra ${i + 1}`} />
                    <p className="text-xs text-muted-foreground">{x.label || `Extra ${i + 1}`}</p>
                  </div>
                ))}
              </div>
            </div>
          )}
          {checklist.notes && <p className="text-sm">{checklist.notes}</p>}
        </>
      )}
    </div>
  );
}

/** Checklist de fotos de cada uso do veículo: retirada e devolução lado a lado, para comparar o antes e o depois. */
export function VehicleChecklists({ vehicles, kmLogs }: { vehicles: Vehicle[]; kmLogs: VehicleKmLog[] }) {
  const { activeUnidadeId, appUser } = useAuth();
  const enabled = !!appUser?.uid;
  const { data: checklists = [], isLoading, error } = useQuery({
    queryKey: ["vehicle-checklists", activeUnidadeId, appUser?.uid], queryFn: () => vehicleChecklistService.getAll(activeUnidadeId), enabled,
  });

  const vehicleById = useMemo(() => new Map(vehicles.map(v => [v.id, v])), [vehicles]);
  const byLog = useMemo(() => groupByKmLog(checklists), [checklists]);
  // Usos anteriores ao primeiro checklist não cobram foto.
  const since = useMemo(() => checklists.reduce<string | undefined>((min, c) => (!min || c.capturedAt < min ? c.capturedAt : min), undefined), [checklists]);

  const [vehicleFilter, setVehicleFilter] = useState(ALL);
  const [onlyMissing, setOnlyMissing] = useState(false);
  const [openId, setOpenId] = useState<string | null>(null);

  const rows = useMemo(() => {
    return kmLogs
      .filter(l => vehicleFilter === ALL || l.vehicleId === vehicleFilter)
      .map(l => ({ log: l, state: checklistState(l, byLog.get(l.id) ?? {}, since) }))
      .filter(r => !onlyMissing || r.state.retirada === "sem_fotos" || r.state.devolucao === "sem_fotos")
      .sort((a, b) => takenAtDate(b.log).getTime() - takenAtDate(a.log).getTime())
      .slice(0, 60);
  }, [kmLogs, byLog, since, vehicleFilter, onlyMissing]);

  const open = openId ? kmLogs.find(l => l.id === openId) : undefined;
  const openEntry = openId ? byLog.get(openId) : undefined;

  return (
    <Card>
      <CardHeader className="flex flex-row flex-wrap items-start justify-between gap-2">
        <div>
          <CardTitle className="flex items-center gap-2"><Camera className="h-5 w-5" /> Checklist de fotos</CardTitle>
          <CardDescription>Fotos de km, frente, laterais, traseira e cabine na retirada e na devolução de cada uso.</CardDescription>
        </div>
        <div className="flex flex-wrap items-center gap-2">
          <Select value={vehicleFilter} onValueChange={setVehicleFilter}>
            <SelectTrigger className="w-[200px]"><SelectValue placeholder="Veículo" /></SelectTrigger>
            <SelectContent>
              <SelectItem value={ALL}>Todos os veículos</SelectItem>
              {vehicles.map(v => <SelectItem key={v.id} value={v.id}>{v.plate}{v.model ? ` · ${v.model}` : ""}</SelectItem>)}
            </SelectContent>
          </Select>
          <Button variant={onlyMissing ? "default" : "outline"} aria-pressed={onlyMissing} onClick={() => setOnlyMissing(v => !v)}>Só sem fotos</Button>
        </div>
      </CardHeader>
      <CardContent>
        {error ? (
          <p className="text-sm text-muted-foreground">Não foi possível carregar os checklists. Se a migration 51 ainda não foi rodada, rode no Supabase.</p>
        ) : isLoading ? (
          <p className="text-sm text-muted-foreground">Carregando...</p>
        ) : rows.length === 0 ? (
          <p className="text-sm text-muted-foreground">Nenhum uso encontrado.</p>
        ) : (
          <Table>
            <TableHeader>
              <TableRow>
                <TableHead>Saída</TableHead><TableHead>Veículo</TableHead><TableHead>Quem</TableHead><TableHead>Retirada</TableHead><TableHead>Devolução</TableHead><TableHead />
              </TableRow>
            </TableHeader>
            <TableBody>
              {rows.map(({ log, state }) => (
                <TableRow key={log.id}>
                  <TableCell className="whitespace-nowrap">{when(takenAtDate(log).toISOString())}</TableCell>
                  <TableCell className="font-mono uppercase">{vehicleById.get(log.vehicleId)?.plate ?? "—"}</TableCell>
                  <TableCell>{log.createdByName ?? "—"}</TableCell>
                  <TableCell><StateBadge state={state.retirada} /></TableCell>
                  <TableCell><StateBadge state={state.devolucao} /></TableCell>
                  <TableCell className="text-right">
                    <Button size="sm" variant="outline" disabled={!byLog.has(log.id)} onClick={() => setOpenId(log.id)}>Ver fotos</Button>
                  </TableCell>
                </TableRow>
              ))}
            </TableBody>
          </Table>
        )}
      </CardContent>

      <Dialog open={!!open} onOpenChange={o => { if (!o) setOpenId(null); }}>
        <DialogContent className="max-h-[90vh] max-w-5xl overflow-y-auto">
          <DialogHeader>
            <DialogTitle>
              Checklist · <span className="font-mono uppercase">{open ? vehicleById.get(open.vehicleId)?.plate : ""}</span>
            </DialogTitle>
            <DialogDescription>
              {open ? `${when(takenAtDate(open).toISOString())}${open.createdByName ? ` · ${open.createdByName}` : ""}` : ""}. Clique numa foto para abrir em tamanho grande.
            </DialogDescription>
          </DialogHeader>
          <div className="grid gap-4 lg:grid-cols-2">
            <PhasePanel phase="retirada" checklist={openEntry?.retirada} />
            <PhasePanel phase="devolucao" checklist={openEntry?.devolucao} />
          </div>
        </DialogContent>
      </Dialog>
    </Card>
  );
}
