"use client";

import { useEffect, useMemo, useState } from "react";
import { useQueryClient } from "@tanstack/react-query";
import { format } from "date-fns";
import { AlertTriangle, Camera, CheckCircle2, Loader2, MapPin, PlusCircle, ScanSearch, Trash2, XCircle } from "lucide-react";
import { ReceiptAnalysisLine, useReceiptAnalysis } from "@/components/NfceStatus";
import { findAccessKey } from "@/lib/nfceKey";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import { Card, CardContent, CardDescription, CardHeader, CardTitle } from "@/components/ui/card";
import { Dialog, DialogContent, DialogDescription, DialogFooter, DialogHeader, DialogTitle } from "@/components/ui/dialog";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from "@/components/ui/select";
import { Table, TableBody, TableCell, TableHead, TableHeader, TableRow } from "@/components/ui/table";
import { Textarea } from "@/components/ui/textarea";
import { useAuth } from "@/context/AuthContext";
import { useToast } from "@/hooks/use-toast";
import type { Vehicle, VehicleFuelLog } from "@/lib/data";
import {
  allFuelStats, auditFuelLogs, fuelPerson, reviewState, summarizeFuel,
  type FuelFlag, type FuelReviewState, type FuelSummaryRow,
} from "@/lib/fuelAudit";
import { mapsUrl } from "@/lib/geolocation";
import { fuelCheckService } from "@/services/fuelCheckService";
import { vehicleService } from "@/services/supabase/vehicleService";

const ALL = "all";
const brl = (n: number) => n.toLocaleString("pt-BR", { style: "currency", currency: "BRL" });
const num = (n: number, digits = 1) => n.toLocaleString("pt-BR", { minimumFractionDigits: digits, maximumFractionDigits: digits });
const kmFmt = (n: number) => n.toLocaleString("pt-BR");
const dayLabel = (iso: string) => format(new Date(`${iso}T12:00:00`), "dd/MM/yyyy");
const toDec = (s: string) => Number(s.replace(",", "."));

const STATE_LABEL: Record<FuelReviewState, string> = {
  ok: "Sem ressalva", conferir: "Com ressalva", aguardando_ia: "Aguardando IA", aprovado: "Aprovado", reprovado: "Reprovado",
};

/**
 * Coluna "Conferência": já decidido, mostra Aprovado/Reprovado (e por quem); ainda não, mostra o botão "Analisar"
 * (âmbar quando há ressalva) com o que a IA achou embaixo. Os dois abrem as fotos para aprovar ou reprovar.
 */
function ReviewCell({ log, state, flags, onOpen }: { log: VehicleFuelLog; state: FuelReviewState; flags: FuelFlag[]; onOpen: () => void }) {
  if (state === "aprovado" || state === "reprovado") {
    const ok = state === "aprovado";
    return (
      <button type="button" onClick={onOpen} className="grid justify-items-start gap-0.5 text-left" title={log.reviewNote || "Ver as fotos e a conferência"}>
        <Badge variant={ok ? "default" : "destructive"} className={`whitespace-nowrap ${ok ? "bg-green-600 text-white hover:bg-green-600" : ""}`}>
          {ok ? <CheckCircle2 className="mr-1 h-3 w-3" /> : <XCircle className="mr-1 h-3 w-3" />}{STATE_LABEL[state]}
        </Badge>
        {log.reviewedByName && <span className="whitespace-nowrap text-xs text-muted-foreground">por {log.reviewedByName.split(" ")[0]}</span>}
      </button>
    );
  }
  const hasPhotos = !!(log.panelPath || log.receiptPath);
  const hint = state === "conferir" ? `${flags.length} ressalva${flags.length > 1 ? "s" : ""}`
    : state === "aguardando_ia" ? "IA lendo as fotos"
    : hasPhotos ? "IA: sem ressalva" : "sem fotos";
  return (
    <div className="grid justify-items-start gap-0.5">
      <Button
        size="sm" variant={state === "conferir" ? "default" : "outline"} onClick={onOpen}
        className={`h-8 whitespace-nowrap ${state === "conferir" ? "bg-amber-500 text-black hover:bg-amber-600" : ""}`}
        title={flags.map(f => f.message).join("\n") || "Ver as fotos e aprovar ou reprovar"}
      >
        {state === "conferir" ? <AlertTriangle className="mr-1 h-3.5 w-3.5" /> : <Camera className="mr-1 h-3.5 w-3.5" />} Analisar
      </Button>
      <span className={`whitespace-nowrap text-xs ${state === "conferir" ? "text-amber-700 dark:text-amber-400" : "text-muted-foreground"}`}>{hint}</span>
    </div>
  );
}

function SummaryTable({ title, first, rows }: { title: string; first: string; rows: FuelSummaryRow[] }) {
  return (
    <Card>
      <CardHeader><CardTitle className="text-base">{title}</CardTitle></CardHeader>
      <CardContent>
        <Table>
          <TableHeader>
            <TableRow>
              <TableHead>{first}</TableHead>
              <TableHead className="text-right">Abast.</TableHead>
              <TableHead className="text-right">Gasto</TableHead>
              <TableHead className="text-right">Média por vez</TableHead>
              <TableHead className="text-right">Litros</TableHead>
              <TableHead className="text-right">Km medido</TableHead>
              <TableHead className="text-right">km/l</TableHead>
              <TableHead className="text-right">R$/km</TableHead>
              <TableHead className="text-right">Vs. referência</TableHead>
              <TableHead className="text-right">Ressalvas</TableHead>
            </TableRow>
          </TableHeader>
          <TableBody>
            {rows.length === 0 ? (
              <TableRow><TableCell colSpan={10} className="text-center text-muted-foreground">Sem abastecimentos no período.</TableCell></TableRow>
            ) : rows.map(r => (
              <TableRow key={r.key}>
                <TableCell className="font-medium">{r.label}</TableCell>
                <TableCell className="text-right">{r.count}</TableCell>
                <TableCell className="text-right">{brl(r.value)}</TableCell>
                <TableCell className="whitespace-nowrap text-right">{brl(r.avgValue)} · {num(r.avgLiters)} L</TableCell>
                <TableCell className="text-right">{num(r.liters)}</TableCell>
                <TableCell className="text-right">{r.km ? kmFmt(r.km) : "—"}</TableCell>
                <TableCell className="text-right">{r.kml != null ? num(r.kml) : "—"}</TableCell>
                <TableCell className="text-right">{r.costPerKm != null ? brl(r.costPerKm) : "—"}</TableCell>
                <TableCell className={`whitespace-nowrap text-right ${r.excess != null && r.excess > 0.2 ? "font-semibold text-amber-600" : ""}`}>
                  {r.excess == null ? "—" : `${Math.abs(Math.round(r.excess * 100))}% ${r.excess > 0 ? "a mais" : "a menos"}`}
                </TableCell>
                <TableCell className="whitespace-nowrap text-right">
                  {r.flagged || "—"}
                  {r.pending > 0 && <span className="text-amber-600"> ({r.pending} a conferir)</span>}
                  {r.rejected > 0 && <span className="text-destructive"> ({r.rejected} reprov.)</span>}
                </TableCell>
              </TableRow>
            ))}
          </TableBody>
        </Table>
      </CardContent>
    </Card>
  );
}

function Photo({ path, label, caption }: { path?: string; label: string; caption?: string }) {
  const [url, setUrl] = useState<string | null>(null);
  const [failed, setFailed] = useState(false);
  useEffect(() => {
    setUrl(null);
    setFailed(false);
    if (!path) return;
    let cancelled = false;
    vehicleService.getFuelPhotoUrl(path)
      .then(u => { if (!cancelled) setUrl(u); })
      .catch(() => { if (!cancelled) setFailed(true); });
    return () => { cancelled = true; };
  }, [path]);

  return (
    <div className="grid gap-1">
      <p className="text-sm font-medium">{label}</p>
      <div className="flex min-h-40 items-center justify-center rounded-md bg-muted p-1 text-sm text-muted-foreground">
        {!path ? "Sem foto" : failed ? "Não foi possível abrir" : !url ? <Loader2 className="h-5 w-5 animate-spin" /> : (
          <a href={url} target="_blank" rel="noreferrer" title="Abrir em outra aba">
            {/* eslint-disable-next-line @next/next/no-img-element */}
            <img src={url} alt={label} className="max-h-64 w-auto max-w-full object-contain" />
          </a>
        )}
      </div>
      {caption && <p className="text-xs text-muted-foreground">{caption}</p>}
    </div>
  );
}

const photoCaption = (taken?: string, level?: number) => [
  taken && `Tirada ${format(new Date(taken), "dd/MM 'às' HH:mm")}`,
  level != null && `marcador: ${level >= 0.97 ? "cheio" : level <= 0.03 ? "vazio" : `${Math.round(level * 100)}%`}`,
].filter(Boolean).join(" · ") || undefined;

function ReviewDialog({ log, vehicle, who, flags, onClose, onChanged }: {
  log: VehicleFuelLog; vehicle?: Vehicle; who: string; flags: FuelFlag[]; onClose: () => void; onChanged: () => void;
}) {
  const { toast } = useToast();
  const { appUser } = useAuth();
  const [odometer, setOdometer] = useState(String(log.odometerKm));
  const [liters, setLiters] = useState(String(log.liters).replace(".", ","));
  const [value, setValue] = useState(String(log.totalValue).replace(".", ","));
  const [note, setNote] = useState(log.reviewNote ?? "");
  const [busy, setBusy] = useState(false);
  const read = log.aiReading;

  // Nota fiscal do cupom: se o celular não leu o QR, lê agora na foto guardada (QR Code ou código de barras da DANFE).
  const [nfce, setNfce] = useState({ ref: log.receiptNfce, checked: !!log.receiptNfceChecked || !!log.receiptNfce });
  const analysis = useReceiptAnalysis({
    auto: !nfce.checked && !!log.receiptPath,
    loadFiles: async () => {
      if (!log.receiptPath) return [];
      const res = await fetch(await vehicleService.getFuelPhotoUrl(log.receiptPath), { cache: "no-store" });
      if (!res.ok) throw new Error("Não foi possível abrir a foto do cupom.");
      return [{ blob: await res.blob(), pdf: false }];
    },
    save: async refs => {
      // Sem QR Code: vale a chave impressa que a IA já leu na conferência (sem custo extra), se o dígito verificador bater.
      const aiKey = findAccessKey(log.aiReading?.receipt?.documentKey);
      const ref = refs[0] ?? (aiKey ? { key: aiKey } : undefined);
      await vehicleService.setFuelReceiptNfce(log.id, ref ?? null);
      setNfce({ ref, checked: true });
      onChanged();
    },
  });

  const save = async (status: "aprovado" | "reprovado") => {
    const odo = Math.round(toDec(odometer));
    const lit = toDec(liters);
    const val = toDec(value);
    if (!(odo >= 0) || !(lit > 0) || !(val > 0)) {
      toast({ variant: "destructive", title: "Números inválidos" });
      return;
    }
    if (status === "reprovado" && !note.trim()) {
      toast({ variant: "destructive", title: "Escreva o motivo da reprovação" });
      return;
    }
    setBusy(true);
    try {
      await vehicleService.reviewFuelLog(log.id, {
        status, note: note.trim(), byName: appUser?.name,
        ...(odo !== log.odometerKm ? { odometerKm: odo } : {}),
        ...(lit !== log.liters ? { liters: lit } : {}),
        ...(val !== log.totalValue ? { totalValue: val } : {}),
      });
      toast({ title: status === "aprovado" ? "Abastecimento aprovado" : "Abastecimento reprovado" });
      onChanged();
      onClose();
    } catch (e: any) {
      console.error("Error reviewing fuel log:", e);
      toast({ variant: "destructive", title: "Erro ao salvar", description: e?.message });
    } finally {
      setBusy(false);
    }
  };

  const readAgain = async () => {
    setBusy(true);
    try {
      await fuelCheckService.read(log.id);
      onChanged();
    } catch (e: any) {
      toast({ variant: "destructive", title: "Leitura não feita", description: e?.message });
    } finally {
      setBusy(false);
    }
  };

  return (
    <Dialog open onOpenChange={open => { if (!open) onClose(); }}>
      <DialogContent className="max-h-[90vh] max-w-3xl overflow-y-auto">
        <DialogHeader>
          <DialogTitle>Analisar abastecimento · {vehicle?.plate ?? "—"}</DialogTitle>
          <DialogDescription>
            {dayLabel(log.fuelDate)} · {who}{log.station ? ` · ${log.station}` : ""}
            {log.reviewedByName && ` · ${STATE_LABEL[log.reviewStatus!].toLowerCase()} por ${log.reviewedByName}`}
          </DialogDescription>
        </DialogHeader>

        {flags.length === 0 && (
          <p className="flex items-center gap-2 rounded-md border p-3 text-sm">
            {log.aiCheckedAt
              ? <><CheckCircle2 className="h-4 w-4 shrink-0 text-green-600" /> A IA conferiu as fotos e os números batem com o que foi informado.</>
              : log.panelPath || log.receiptPath
                ? <><Loader2 className="h-4 w-4 shrink-0" /> A IA ainda não leu as fotos. Confira você mesmo ou use “Ler fotos de novo”.</>
                : <>Lançamento sem fotos.</>}
          </p>
        )}
        {flags.length > 0 && (
          <ul className="space-y-1 rounded-md border border-amber-500 bg-amber-500/10 p-3 text-sm">
            {flags.map(f => <li key={f.code} className="flex gap-2"><AlertTriangle className="mt-0.5 h-4 w-4 shrink-0 text-amber-600" />{f.message}</li>)}
          </ul>
        )}
        {log.justification && <p className="rounded-md border p-3 text-sm"><span className="font-medium">Justificativa:</span> {log.justification}</p>}

        {/* Lançamentos antigos têm só painel e cupom; os novos, painel antes, painel depois e cupom. */}
        {log.panelAfterPath || log.photoTimes ? (
          <div className="grid gap-3 sm:grid-cols-3">
            <Photo path={log.panelPath} label="Painel antes" caption={photoCaption(log.photoTimes?.painel, read?.panel?.fuelLevel)} />
            <Photo path={log.panelAfterPath} label="Painel depois" caption={photoCaption(log.photoTimes?.painel_depois, read?.panelAfter?.fuelLevel)} />
            <Photo path={log.receiptPath} label="Cupom / NF" caption={photoCaption(log.photoTimes?.cupom)} />
          </div>
        ) : (
          <div className="grid gap-3 sm:grid-cols-2">
            <Photo path={log.panelPath} label="Painel" />
            <Photo path={log.receiptPath} label="Cupom / NF" />
          </div>
        )}
        {log.receiptPath && (
          <ReceiptAnalysisLine refs={nfce.ref ? [nfce.ref] : undefined} checked={nfce.checked} status={analysis.status} onRetry={() => void analysis.run()} />
        )}

        <div className="grid gap-3 sm:grid-cols-3">
          <div className="grid gap-1">
            <Label htmlFor="r-odo">Hodômetro (km)</Label>
            <Input id="r-odo" inputMode="numeric" value={odometer} onChange={e => setOdometer(e.target.value)} />
            <p className="text-xs text-muted-foreground">IA leu: {read?.panel?.odometerKm != null ? kmFmt(read.panel.odometerKm) : "—"}</p>
          </div>
          <div className="grid gap-1">
            <Label htmlFor="r-lit">Litros</Label>
            <Input id="r-lit" inputMode="decimal" value={liters} onChange={e => setLiters(e.target.value)} />
            <p className="text-xs text-muted-foreground">IA leu: {read?.receipt?.liters != null ? num(read.receipt.liters, 2) : "—"}</p>
          </div>
          <div className="grid gap-1">
            <Label htmlFor="r-val">Valor (R$)</Label>
            <Input id="r-val" inputMode="decimal" value={value} onChange={e => setValue(e.target.value)} />
            <p className="text-xs text-muted-foreground">IA leu: {read?.receipt?.totalValue != null ? brl(read.receipt.totalValue) : "—"}</p>
          </div>
        </div>
        <div className="grid gap-1">
          <Label htmlFor="r-note">Observação da conferência <span className="font-normal text-muted-foreground">(obrigatória para reprovar)</span></Label>
          <Textarea id="r-note" value={note} onChange={e => setNote(e.target.value)} />
        </div>

        <DialogFooter className="gap-2 sm:justify-between">
          {log.panelPath || log.receiptPath ? (
            <Button variant="ghost" onClick={readAgain} disabled={busy}><ScanSearch className="mr-2 h-4 w-4" /> Ler fotos de novo</Button>
          ) : <span />}
          <div className="flex gap-2">
            <Button variant="destructive" onClick={() => save("reprovado")} disabled={busy}><XCircle className="mr-2 h-4 w-4" /> Reprovar</Button>
            <Button className="bg-green-600 text-white hover:bg-green-700" onClick={() => save("aprovado")} disabled={busy}><CheckCircle2 className="mr-2 h-4 w-4" /> Aprovar</Button>
          </div>
        </DialogFooter>
      </DialogContent>
    </Dialog>
  );
}

type Props = {
  vehicles: Vehicle[];
  fuelLogs: VehicleFuelLog[];
  driverNames: Map<string, string>;
  routeNames: Map<string, string>;
  loading: boolean;
  canAdd: boolean;
  onAdd: () => void;
  onDelete: (log: VehicleFuelLog) => void;
};

export function FuelControl({ vehicles, fuelLogs, driverNames, routeNames, loading, canAdd, onAdd, onDelete }: Props) {
  const { toast } = useToast();
  const queryClient = useQueryClient();
  const [month, setMonth] = useState(() => format(new Date(), "yyyy-MM"));
  const [vehicleFilter, setVehicleFilter] = useState(ALL);
  const [onlyPending, setOnlyPending] = useState(false);
  const [reviewId, setReviewId] = useState<string | null>(null);
  const [reading, setReading] = useState<string | null>(null);

  const vehicleById = useMemo(() => new Map(vehicles.map(v => [v.id, v])), [vehicles]);
  const stats = useMemo(() => allFuelStats(fuelLogs), [fuelLogs]);
  const flags = useMemo(() => auditFuelLogs(fuelLogs, vehicleById), [fuelLogs, vehicleById]);

  // Pendências valem para qualquer mês: uma ressalva antiga não pode sumir porque o mês virou.
  const pending = useMemo(() => fuelLogs.filter(l => reviewState(l, flags.get(l.id)) === "conferir"), [fuelLogs, flags]);
  const unread = useMemo(() => fuelLogs.filter(l => (l.panelPath || l.receiptPath) && !l.aiCheckedAt), [fuelLogs]);

  const periodLogs = useMemo(
    () => fuelLogs.filter(l => (!month || l.fuelDate.startsWith(month)) && (vehicleFilter === ALL || l.vehicleId === vehicleFilter)),
    [fuelLogs, month, vehicleFilter]
  );
  const rows = onlyPending ? pending.filter(l => vehicleFilter === ALL || l.vehicleId === vehicleFilter) : periodLogs;

  const periodIds = useMemo(() => new Set(periodLogs.map(l => l.id)), [periodLogs]);
  const byPerson = useMemo(
    () => summarizeFuel({ logs: fuelLogs, periodIds, vehicles: vehicleById, flags, group: l => fuelPerson(l, driverNames), wholeSegmentOnly: true }),
    [fuelLogs, periodIds, vehicleById, flags, driverNames]
  );
  const byVehicle = useMemo(
    () => summarizeFuel({
      logs: fuelLogs, periodIds, vehicles: vehicleById, flags, wholeSegmentOnly: false,
      group: l => ({ key: l.vehicleId, label: vehicleById.get(l.vehicleId)?.plate ?? "—" }),
    }),
    [fuelLogs, periodIds, vehicleById, flags]
  );

  const totals = useMemo(() => {
    const value = byVehicle.reduce((s, r) => s + r.value, 0);
    const liters = byVehicle.reduce((s, r) => s + r.liters, 0);
    const km = byVehicle.reduce((s, r) => s + r.km, 0);
    const measuredLiters = byVehicle.reduce((s, r) => s + (r.kml ? r.km / r.kml : 0), 0);
    return { value, liters, kml: measuredLiters > 0 ? km / measuredLiters : null };
  }, [byVehicle]);

  const reviewLog = reviewId ? fuelLogs.find(l => l.id === reviewId) : undefined;
  const refresh = () => {
    queryClient.invalidateQueries({ queryKey: ["vehicle-fuel-logs"] });
    queryClient.invalidateQueries({ queryKey: ["vehicles"] });
  };

  // Uma por vez, para não estourar o limite de consultas da IA.
  const readUnread = async () => {
    let done = 0;
    for (const log of unread) {
      setReading(`Lendo ${done + 1} de ${unread.length}...`);
      try {
        await fuelCheckService.read(log.id);
        done++;
      } catch (e: any) {
        toast({ variant: "destructive", title: `${done} lido(s), parou aqui`, description: e?.message });
        break;
      }
    }
    setReading(null);
    refresh();
  };

  if (loading) return <div className="p-4 text-center">Carregando abastecimentos...</div>;

  return (
    <div className="space-y-4">
      <div className="flex flex-wrap items-end gap-2">
        <div className="grid gap-1">
          <Label htmlFor="fc-month">Mês (vazio = tudo)</Label>
          <Input id="fc-month" type="month" className="w-[180px]" value={month} onChange={e => setMonth(e.target.value)} />
        </div>
        <Select value={vehicleFilter} onValueChange={setVehicleFilter}>
          <SelectTrigger className="w-[200px]" aria-label="Veículo"><SelectValue /></SelectTrigger>
          <SelectContent>
            <SelectItem value={ALL}>Todos os veículos</SelectItem>
            {vehicles.map(v => <SelectItem key={v.id} value={v.id}>{v.plate}{v.model ? ` · ${v.model}` : ""}</SelectItem>)}
          </SelectContent>
        </Select>
        <div className="ml-auto flex flex-wrap gap-2">
          {unread.length > 0 && (
            <Button variant="outline" onClick={readUnread} disabled={!!reading}>
              <ScanSearch className="mr-2 h-4 w-4" /> {reading ?? `Ler fotos pendentes (${unread.length})`}
            </Button>
          )}
          <Button onClick={onAdd} disabled={!canAdd}><PlusCircle className="mr-2 h-4 w-4" /> Novo abastecimento</Button>
        </div>
      </div>

      <div className="grid gap-3 sm:grid-cols-4">
        {[
          ["Gasto no período", brl(totals.value)],
          ["Litros", num(totals.liters)],
          ["Consumo médio", totals.kml != null ? `${num(totals.kml)} km/l` : "—"],
        ].map(([label, text]) => (
          <Card key={label}><CardContent className="p-4"><p className="text-sm text-muted-foreground">{label}</p><p className="text-2xl font-bold">{text}</p></CardContent></Card>
        ))}
        <button type="button" onClick={() => setOnlyPending(p => !p)} aria-pressed={onlyPending} className="text-left">
          <Card className={onlyPending ? "border-amber-500" : ""}>
            <CardContent className="p-4">
              <p className="text-sm text-muted-foreground">A conferir (todos os meses)</p>
              <p className={`text-2xl font-bold ${pending.length ? "text-amber-600" : ""}`}>{pending.length}</p>
            </CardContent>
          </Card>
        </button>
      </div>

      <SummaryTable title="Por condutor" first="Quem abasteceu" rows={byPerson} />
      <SummaryTable title="Por veículo" first="Placa" rows={byVehicle} />

      <Card>
        <CardHeader>
          <CardTitle className="text-base">{onlyPending ? "Abastecimentos a conferir" : "Abastecimentos"}</CardTitle>
          <CardDescription>O km/l é calculado entre dois tanques cheios. Em “Analisar” você vê as fotos e aprova ou reprova.</CardDescription>
        </CardHeader>
        <CardContent>
          <Table>
            <TableHeader>
              <TableRow>
                <TableHead>Data</TableHead>
                <TableHead>Veículo</TableHead>
                <TableHead>Quem</TableHead>
                <TableHead className="text-right">Hodômetro</TableHead>
                <TableHead className="text-right">Litros</TableHead>
                <TableHead className="text-right">Valor</TableHead>
                <TableHead className="text-right">R$/L</TableHead>
                <TableHead className="text-right">km/l</TableHead>
                <TableHead>Rota</TableHead>
                <TableHead>Local</TableHead>
                <TableHead>Conferência</TableHead>
                <TableHead className="w-[70px] text-right">Ações</TableHead>
              </TableRow>
            </TableHeader>
            <TableBody>
              {rows.length === 0 ? (
                <TableRow><TableCell colSpan={12} className="text-center text-muted-foreground">Nenhum abastecimento.</TableCell></TableRow>
              ) : rows.map(l => {
                const st = stats.get(l.id);
                const list = flags.get(l.id);
                return (
                  <TableRow key={l.id}>
                    <TableCell>{dayLabel(l.fuelDate)}</TableCell>
                    <TableCell className="font-mono uppercase">{vehicleById.get(l.vehicleId)?.plate ?? "—"}</TableCell>
                    <TableCell>{fuelPerson(l, driverNames).label}</TableCell>
                    <TableCell className="text-right">{kmFmt(l.odometerKm)}</TableCell>
                    <TableCell className="text-right">{num(l.liters)}{!l.fullTank && <Badge variant="secondary" className="ml-1">parcial</Badge>}</TableCell>
                    <TableCell className="text-right">{brl(l.totalValue)}</TableCell>
                    <TableCell className="text-right">{brl(l.totalValue / l.liters)}</TableCell>
                    <TableCell className="text-right">{st ? <span title={`${kmFmt(st.kmSincePrev)} km com ${num(st.litersSincePrev)} L`}>{num(st.kml)}</span> : "—"}</TableCell>
                    <TableCell className="max-w-[140px] truncate">{l.routeId ? routeNames.get(l.routeId) ?? "—" : "—"}</TableCell>
                    <TableCell>
                      {l.latitude != null && l.longitude != null ? (
                        <a href={mapsUrl(l.latitude, l.longitude)} target="_blank" rel="noopener noreferrer" className="inline-flex items-center gap-1 text-primary underline-offset-2 hover:underline">
                          <MapPin className="h-3.5 w-3.5" /> Mapa
                        </a>
                      ) : "—"}
                    </TableCell>
                    <TableCell>
                      <ReviewCell log={l} state={reviewState(l, list)} flags={list ?? []} onOpen={() => setReviewId(l.id)} />
                    </TableCell>
                    <TableCell className="text-right">
                      <Button variant="ghost" size="icon" title="Excluir" onClick={() => onDelete(l)}><Trash2 className="h-4 w-4 text-destructive" /></Button>
                    </TableCell>
                  </TableRow>
                );
              })}
            </TableBody>
          </Table>
        </CardContent>
      </Card>

      {reviewLog && (
        <ReviewDialog
          key={`${reviewLog.id}-${reviewLog.aiCheckedAt}`}
          log={reviewLog} vehicle={vehicleById.get(reviewLog.vehicleId)} who={fuelPerson(reviewLog, driverNames).label}
          flags={flags.get(reviewLog.id) ?? []} onClose={() => setReviewId(null)} onChanged={refresh}
        />
      )}
    </div>
  );
}
