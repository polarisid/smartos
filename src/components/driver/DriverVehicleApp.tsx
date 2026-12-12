"use client";

import { useEffect, useMemo, useRef, useState } from "react";
import { useQuery, useQueryClient } from "@tanstack/react-query";
import { format } from "date-fns";
import { AlertTriangle, Car, CheckCircle2, CloudUpload, Flag, Fuel, Gauge, History, KeyRound, Loader2, TriangleAlert } from "lucide-react";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import { Card, CardContent, CardDescription, CardHeader, CardTitle } from "@/components/ui/card";
import { Dialog, DialogContent, DialogDescription, DialogFooter, DialogHeader, DialogTitle } from "@/components/ui/dialog";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { Textarea } from "@/components/ui/textarea";
import { useAuth } from "@/context/AuthContext";
import { useToast } from "@/hooks/use-toast";
import { vehicleService } from "@/services/supabase/vehicleService";
import { vehicleOccurrenceService } from "@/services/supabase/vehicleOccurrenceService";
import {
  VehicleChecklistPhotos, checklistDraftMissing, checklistDraftSummary, checklistDraftToPhotos, emptyChecklistDraft, type ChecklistDraft,
} from "@/components/vehicles/VehicleChecklistPhotos";
import { OdometerField, useOdometerAi } from "@/components/vehicles/OdometerField";
import { FuelEntryForm } from "@/components/vehicles/FuelEntryForm";
import {
  flushVehicleQueue, pendingKmLogs, pendingKmReturns, pendingOccurrences, saveChecklist, saveKmClose, saveKmOpen, saveOccurrence, subscribeVehicleQueue,
} from "@/lib/offlineVehicleQueue";
import {
  OCCURRENCE_CATEGORIES, OCCURRENCE_SEVERITIES, categoryLabel, cleanDescription, driverErrorMessage, formatDuration, possessionSummary,
  severityLabel, statusLabel, takenAtDate, type OccurrenceCategory, type OccurrenceSeverity, type VehicleOccurrence,
} from "@/lib/vehicleOccurrences";
import type { VehicleKmLog } from "@/lib/data";
import { parseKm } from "@/lib/odometer";

const kmFmt = (n: number) => n.toLocaleString("pt-BR");
// Km: "90.650" é 90650 (ver parseKm).
const toInt = parseKm;
const when = (d: Date) => format(d, "dd/MM HH:mm");
const SEVERITY_STYLE: Record<OccurrenceSeverity, string> = {
  alta: "bg-red-500/15 text-red-700 dark:text-red-400",
  media: "bg-amber-500/15 text-amber-700 dark:text-amber-400",
  baixa: "bg-muted text-muted-foreground",
};

// Tudo que o motorista faz: pegar o veículo (km atual), ficar com ele abastecendo e registrando ocorrências e devolver (km final).
// Funciona sem internet: os lançamentos ficam no aparelho e sobem sozinhos (ver offlineVehicleQueue).
export function DriverVehicleApp() {
  const { toast } = useToast();
  const { activeUnidadeId, appUser } = useAuth();
  const queryClient = useQueryClient();
  const uid = appUser?.uid;
  const enabled = !!uid;
  const keyBase = [activeUnidadeId, uid];

  const [tick, setTick] = useState(0); // recalcula o que está guardado no aparelho
  const [now, setNow] = useState(() => new Date());
  const [saving, setSaving] = useState(false);
  useEffect(() => subscribeVehicleQueue(() => setTick(t => t + 1)), []);
  useEffect(() => {
    const i = setInterval(() => setNow(new Date()), 60000);
    return () => clearInterval(i);
  }, []);

  const { data: vehicles = [], isLoading: loadingVehicles } = useQuery({
    queryKey: ["vehicles", ...keyBase], queryFn: () => vehicleService.getAll(activeUnidadeId), enabled,
  });
  const { data: openServer = [], isLoading: loadingOpen } = useQuery({
    queryKey: ["vehicle-km-logs", ...keyBase, "open"], queryFn: () => vehicleService.getKmLogs(activeUnidadeId, { onlyOpen: true, limit: 100 }), enabled,
  });
  const { data: mineServer = [] } = useQuery({
    queryKey: ["vehicle-km-logs", ...keyBase, "mine"], queryFn: () => vehicleService.getKmLogs(activeUnidadeId, { createdBy: uid, limit: 8 }), enabled,
  });
  const { data: occServer = [] } = useQuery({
    queryKey: ["vehicle-occurrences", ...keyBase], queryFn: () => vehicleOccurrenceService.getAll(activeUnidadeId, { limit: 100 }), enabled,
  });

  const activeVehicles = useMemo(() => vehicles.filter(v => v.isActive), [vehicles]);
  const vehicleById = useMemo(() => new Map(vehicles.map(v => [v.id, v])), [vehicles]);

  // Junta o que já está no servidor com o que ainda só existe neste aparelho (sem internet).
  const logs: VehicleKmLog[] = useMemo(() => {
    void tick;
    const returns = pendingKmReturns();
    const seen = new Set<string>();
    const out: VehicleKmLog[] = [];
    for (const l of [...pendingKmLogs().filter(p => p.createdBy === uid), ...openServer, ...mineServer]) {
      if (seen.has(l.id)) continue;
      seen.add(l.id);
      const r = returns.get(l.id);
      out.push(r ? { ...l, odometerEnd: r.odometerEnd, returnedAt: r.returnedAt ?? l.returnedAt, returnNotes: r.returnNotes ?? l.returnNotes } : l);
    }
    return out;
  }, [openServer, mineServer, tick, uid]);

  const myOpen = logs.find(l => l.createdBy === uid && l.odometerEnd == null);
  const myVehicle = myOpen ? vehicleById.get(myOpen.vehicleId) : undefined;
  const inUseByVehicle = useMemo(() => {
    const m = new Map<string, VehicleKmLog>();
    logs.filter(l => l.odometerEnd == null).forEach(l => m.set(l.vehicleId, l));
    return m;
  }, [logs]);
  const history = useMemo(
    () => logs.filter(l => l.createdBy === uid && l.odometerEnd != null).sort((a, b) => takenAtDate(b).getTime() - takenAtDate(a).getTime()).slice(0, 5),
    [logs, uid],
  );

  const occurrences: VehicleOccurrence[] = useMemo(() => {
    void tick;
    const seen = new Set<string>();
    const out: VehicleOccurrence[] = [];
    for (const o of [...pendingOccurrences(), ...occServer]) {
      if (seen.has(o.id)) continue;
      seen.add(o.id);
      out.push(o);
    }
    return out;
  }, [occServer, tick]);
  const myOccurrences = useMemo(() => (myOpen ? occurrences.filter(o => o.kmLogId === myOpen.id) : []), [occurrences, myOpen]);

  const refresh = () => {
    queryClient.invalidateQueries({ queryKey: ["vehicles"] });
    queryClient.invalidateQueries({ queryKey: ["vehicle-km-logs"] });
    queryClient.invalidateQueries({ queryKey: ["vehicle-occurrences"] });
  };
  const afterSave = (queued: boolean, title: string) => {
    if (queued) {
      toast({ title: "Guardado no aparelho", description: "Sem conexão agora: será enviado sozinho quando houver internet." });
      void flushVehicleQueue();
    } else {
      toast({ title });
    }
    refresh();
  };
  const fail = (e: unknown, fallback: string) => {
    console.error(fallback, e);
    toast({ variant: "destructive", title: driverErrorMessage(e) ?? fallback });
    refresh();
  };

  // ---- Pegar o veículo ----
  const [takeId, setTakeId] = useState<string | null>(null);
  const [takeKm, setTakeKm] = useState("");
  const [takeNotes, setTakeNotes] = useState("");
  // As fotos ficam guardadas se o condutor fechar a tela sem querer; só zeram ao trocar de veículo ou depois de salvar.
  const [takeDraft, setTakeDraft] = useState<ChecklistDraft>(emptyChecklistDraft);
  const [takeDraftFor, setTakeDraftFor] = useState<string | null>(null);
  const takeVehicle = takeId ? vehicleById.get(takeId) : undefined;
  const startKm = toInt(takeKm);
  const startBelow = takeVehicle?.currentOdometerKm != null && startKm !== undefined && !Number.isNaN(startKm) && startKm < takeVehicle.currentOdometerKm;

  // A IA lê o km na foto do painel: troca o km que veio do cadastro (se ninguém mexeu) e o condutor confere.
  const takeAi = useOdometerAi(km => setTakeKm(cur => (cur.trim() === "" || cur === String(takeVehicle?.currentOdometerKm ?? "") ? String(km) : cur)));
  const takeKmRef = useRef<HTMLInputElement>(null);
  const showField = (el: HTMLInputElement | null) => { el?.scrollIntoView({ behavior: "smooth", block: "center" }); el?.focus(); };

  const openTake = (id: string) => {
    setTakeNotes("");
    // Fotos e km continuam se o condutor fechou e abriu de novo o mesmo veículo.
    if (takeDraftFor !== id) {
      const v = vehicleById.get(id);
      setTakeKm(v?.currentOdometerKm != null ? String(v.currentOdometerKm) : "");
      setTakeDraft(emptyChecklistDraft());
      setTakeDraftFor(id);
      takeAi.reset();
    }
    setTakeId(id);
  };
  const confirmTake = async () => {
    if (!takeVehicle || !uid) return;
    if (startKm === undefined || Number.isNaN(startKm) || startKm < 0) {
      toast({ variant: "destructive", title: "Falta o km do veículo", description: "Digite o número do hodômetro no campo em destaque." });
      showField(takeKmRef.current);
      return;
    }
    if (checklistDraftMissing(takeDraft).length > 0) {
      toast({ variant: "destructive", title: "Faltam as fotos do veículo", description: checklistDraftSummary(takeDraft) });
      return;
    }
    setSaving(true);
    try {
      const at = new Date();
      const r = await saveKmOpen({
        vehicleId: takeVehicle.id, logDate: format(at, "yyyy-MM-dd"), odometerStart: startKm, notes: takeNotes.trim() || undefined,
        createdByName: appUser?.name, createdBy: uid, takenAt: at.toISOString(),
      }, activeUnidadeId);
      let queued = r.queued;
      try {
        const c = await saveChecklist({
          vehicleId: takeVehicle.id, kmLogId: r.id, phase: "retirada", odometerKm: startKm, capturedAt: at.toISOString(), createdByName: appUser?.name,
        }, appUser?.unidadeId ?? activeUnidadeId, checklistDraftToPhotos(takeDraft));
        queued = queued || c.queued;
      } catch (e) {
        // A retirada já está salva; só as fotos não couberam no aparelho.
        console.error("Checklist da retirada não foi guardado", e);
        toast({ variant: "destructive", title: "Retirada salva, mas as fotos não", description: "Sem espaço para guardar as fotos. Avise o administrador." });
      }
      setTakeId(null);
      setTakeDraft(emptyChecklistDraft());
      setTakeDraftFor(null);
      takeAi.reset();
      setTakeDraftFor(null);
      afterSave(queued, `Você pegou o ${takeVehicle.plate}. Boa viagem!`);
    } catch (e) {
      fail(e, "Erro ao registrar a retirada");
    } finally {
      setSaving(false);
    }
  };

  // ---- Abastecer ----
  // O formulário continua montado depois de fechado: as fotos já tiradas não podem se perder.
  const [fuelFor, setFuelFor] = useState<string | null>(null);
  const [fuelOpen, setFuelOpen] = useState(false);
  const fuelRef = useRef<HTMLDivElement>(null);
  const fuelShown = fuelOpen && !!myVehicle && fuelFor === myVehicle.id;
  const toggleFuel = () => {
    if (!myVehicle) return;
    setFuelFor(myVehicle.id);
    setFuelOpen(!fuelShown);
    if (!fuelShown) setTimeout(() => fuelRef.current?.scrollIntoView({ behavior: "smooth", block: "start" }), 50);
  };

  // ---- Ocorrência ----
  const [occOpen, setOccOpen] = useState(false);
  const [occCategory, setOccCategory] = useState<OccurrenceCategory>("avaria");
  const [occSeverity, setOccSeverity] = useState<OccurrenceSeverity>("baixa");
  const [occText, setOccText] = useState("");
  const [occKm, setOccKm] = useState("");
  const openOccurrence = () => {
    setOccCategory("avaria"); setOccSeverity("baixa"); setOccText(""); setOccKm("");
    setOccOpen(true);
  };
  const confirmOccurrence = async () => {
    if (!myOpen) return;
    const description = cleanDescription(occText);
    const km = toInt(occKm);
    if (!description) {
      toast({ variant: "destructive", title: "Descreva o que aconteceu" });
      return;
    }
    if (km !== undefined && (Number.isNaN(km) || km < myOpen.odometerStart)) {
      toast({ variant: "destructive", title: "Km inválido", description: `Deixe em branco ou informe ${kmFmt(myOpen.odometerStart)} km ou mais.` });
      return;
    }
    setSaving(true);
    try {
      const r = await saveOccurrence({
        vehicleId: myOpen.vehicleId, kmLogId: myOpen.id, category: occCategory, severity: occSeverity, description,
        odometerKm: km, occurredAt: new Date().toISOString(), createdByName: appUser?.name,
      }, activeUnidadeId);
      setOccOpen(false);
      afterSave(r.queued, "Ocorrência registrada. Ela já aparece para o administrador.");
    } catch (e) {
      fail(e, "Erro ao registrar a ocorrência");
    } finally {
      setSaving(false);
    }
  };

  // ---- Devolver o veículo ----
  const [returnOpen, setReturnOpen] = useState(false);
  const [returnKm, setReturnKm] = useState("");
  const [returnNotes, setReturnNotes] = useState("");
  const [returnDraft, setReturnDraft] = useState<ChecklistDraft>(emptyChecklistDraft);
  const endKm = toInt(returnKm);
  const endValid = !!myOpen && endKm !== undefined && !Number.isNaN(endKm) && endKm >= myOpen.odometerStart;
  const returnAi = useOdometerAi(km => setReturnKm(cur => (cur.trim() === "" ? String(km) : cur)));
  const returnKmRef = useRef<HTMLInputElement>(null);
  // O km e as fotos continuam se o condutor fechou a janela sem querer; zeram depois de devolver.
  const openReturn = () => { setReturnNotes(""); setReturnOpen(true); };
  const confirmReturn = async () => {
    if (!myOpen) return;
    if (!endValid || endKm === undefined) {
      toast(endKm === undefined
        ? { variant: "destructive", title: "Falta o km final", description: "Digite o número do hodômetro no campo em destaque." }
        : { variant: "destructive", title: "Km final menor que o da saída", description: `Deve ser ${kmFmt(myOpen.odometerStart)} km ou mais.` });
      showField(returnKmRef.current);
      return;
    }
    if (checklistDraftMissing(returnDraft).length > 0) {
      toast({ variant: "destructive", title: "Faltam as fotos do veículo", description: checklistDraftSummary(returnDraft) });
      return;
    }
    setSaving(true);
    try {
      const rodado = endKm - myOpen.odometerStart;
      const at = new Date();
      const r = await saveKmClose(myOpen.id, endKm, { returnedAt: at.toISOString(), returnNotes: returnNotes.trim() || undefined });
      let queued = r.queued;
      try {
        const c = await saveChecklist({
          vehicleId: myOpen.vehicleId, kmLogId: myOpen.id, phase: "devolucao", odometerKm: endKm, capturedAt: at.toISOString(), createdByName: appUser?.name,
        }, appUser?.unidadeId ?? activeUnidadeId, checklistDraftToPhotos(returnDraft));
        queued = queued || c.queued;
      } catch (e) {
        // A devolução já está salva; só as fotos não couberam no aparelho.
        console.error("Checklist da devolução não foi guardado", e);
        toast({ variant: "destructive", title: "Devolução salva, mas as fotos não", description: "Sem espaço para guardar as fotos. Avise o administrador." });
      }
      setReturnOpen(false);
      setReturnDraft(emptyChecklistDraft());
      setReturnKm("");
      returnAi.reset();
      afterSave(queued, `Veículo devolvido: ${kmFmt(rodado)} km rodados`);
    } catch (e) {
      fail(e, "Erro ao registrar a devolução");
    } finally {
      setSaving(false);
    }
  };

  const loading = loadingVehicles || loadingOpen;
  const pendingNote = (
    <p className="flex items-center gap-2 text-xs text-muted-foreground">
      <CloudUpload className="h-3.5 w-3.5 shrink-0" /> Sem internet, tudo fica guardado no aparelho e é enviado sozinho quando a conexão voltar.
    </p>
  );

  if (loading && vehicles.length === 0) {
    return <div className="flex items-center justify-center gap-2 py-16 text-muted-foreground"><Loader2 className="h-5 w-5 animate-spin" /> Carregando...</div>;
  }

  return (
    <div className="mx-auto flex max-w-xl flex-col gap-4">
      <div>
        <h1 className="flex items-center gap-2 text-2xl font-bold"><Car className="h-6 w-6" /> Olá, {appUser?.name?.split(" ")[0] || "condutor"}</h1>
        <p className="text-sm text-muted-foreground">
          {myOpen ? "Você está com um veículo. Abasteça, registre ocorrências e devolva quando terminar." : "Escolha o veículo que vai pegar e informe o km atual."}
        </p>
      </div>

      {myOpen ? (
        <>
          <Card className="border-primary/40">
            <CardHeader className="pb-3">
              <CardTitle className="flex flex-wrap items-center gap-2">
                <span className="font-mono text-2xl uppercase">{myVehicle?.plate ?? "Veículo"}</span>
                <Badge>com você</Badge>
              </CardTitle>
              <CardDescription>{myVehicle?.model || "—"}</CardDescription>
            </CardHeader>
            <CardContent className="grid gap-3">
              <div className="grid grid-cols-2 gap-3 text-sm">
                <div className="rounded-md border p-3">
                  <p className="flex items-center gap-1 text-muted-foreground"><Gauge className="h-4 w-4" /> Km de saída</p>
                  <p className="text-lg font-semibold">{kmFmt(myOpen.odometerStart)} km</p>
                </div>
                <div className="rounded-md border p-3">
                  <p className="flex items-center gap-1 text-muted-foreground"><History className="h-4 w-4" /> Pegou em</p>
                  <p className="text-lg font-semibold">{when(takenAtDate(myOpen))}</p>
                  <p className="text-xs text-muted-foreground">há {possessionSummary(myOpen, now).label}</p>
                </div>
              </div>
              {myOpen.notes && <p className="text-sm text-muted-foreground">Observação na retirada: {myOpen.notes}</p>}
              {myVehicle && (
                <Button variant="outline" className="h-12 text-base" onClick={toggleFuel} aria-expanded={fuelShown}>
                  <Fuel className="mr-2 h-5 w-5" /> {fuelShown ? "Fechar abastecimento" : "Abastecer"}
                </Button>
              )}
              <Button variant="outline" className="h-12 text-base" onClick={openOccurrence}>
                <TriangleAlert className="mr-2 h-5 w-5" /> Registrar ocorrência
              </Button>
              <Button className="h-12 text-base" onClick={openReturn}>
                <Flag className="mr-2 h-5 w-5" /> Devolver veículo
              </Button>
            </CardContent>
          </Card>

          {myVehicle && fuelFor === myVehicle.id && (
            <div ref={fuelRef} className={fuelOpen ? "scroll-mt-20" : "hidden"}>
              <FuelEntryForm
                key={myVehicle.id} vehicle={myVehicle} enabled={enabled} userName={appUser?.name} routeId={myOpen.routeId}
                // A pasta das fotos precisa ser a unidade de quem envia (activeUnidadeId só existe para o master).
                unidadeId={appUser?.unidadeId ?? activeUnidadeId}
              />
            </div>
          )}

          <div className="space-y-2">
            <p className="text-sm font-medium text-muted-foreground">Ocorrências desta saída ({myOccurrences.length})</p>
            {myOccurrences.length === 0 ? (
              <p className="rounded-md border border-dashed p-3 text-sm text-muted-foreground">Nenhuma ocorrência registrada. Se algo acontecer com o veículo (risco, batida, barulho, multa...), registre aqui.</p>
            ) : (
              myOccurrences.map(o => (
                <div key={o.id} className="rounded-md border p-3 text-sm">
                  <div className="flex flex-wrap items-center gap-2">
                    <span className="font-medium">{categoryLabel(o.category)}</span>
                    <span className={`rounded px-1.5 py-0.5 text-xs font-medium ${SEVERITY_STYLE[o.severity]}`}>{severityLabel(o.severity)}</span>
                    <span className="ml-auto text-xs text-muted-foreground">{when(new Date(o.occurredAt))}</span>
                  </div>
                  <p className="mt-1">{o.description}</p>
                  <p className="mt-1 text-xs text-muted-foreground">{pendingOccurrences().some(p => p.id === o.id) ? "Guardada no aparelho, ainda não enviada" : statusLabel(o.status)}</p>
                </div>
              ))
            )}
          </div>
        </>
      ) : (
        <div className="space-y-2">
          {activeVehicles.length === 0 && (
            <p className="rounded-md border border-dashed p-4 text-sm text-muted-foreground">Nenhum veículo disponível. Peça para o administrador cadastrar em &quot;Veículos e Km&quot;.</p>
          )}
          {activeVehicles.map(v => {
            const use = inUseByVehicle.get(v.id);
            return (
              <Card key={v.id} className={use ? "opacity-70" : undefined}>
                <CardContent className="flex items-center justify-between gap-3 p-4">
                  <div className="min-w-0">
                    <p className="font-mono text-lg font-bold uppercase">{v.plate}</p>
                    <p className="truncate text-sm text-muted-foreground">{v.model || "—"}{v.currentOdometerKm != null ? ` · ${kmFmt(v.currentOdometerKm)} km` : ""}</p>
                    {use && (
                      <p className="mt-1 text-xs text-amber-700 dark:text-amber-400">
                        <AlertTriangle className="mr-1 inline h-3 w-3" />
                        Em uso{use.createdByName ? ` por ${use.createdByName}` : ""} desde {when(takenAtDate(use))}
                      </p>
                    )}
                  </div>
                  {use ? <Badge variant="secondary">em uso</Badge> : (
                    <Button className="h-11 shrink-0" onClick={() => openTake(v.id)}><KeyRound className="mr-2 h-4 w-4" /> Pegar</Button>
                  )}
                </CardContent>
              </Card>
            );
          })}
        </div>
      )}

      {history.length > 0 && (
        <div className="space-y-2">
          <p className="text-sm font-medium text-muted-foreground">Suas últimas saídas</p>
          {history.map(l => {
            const s = possessionSummary(l, now);
            return (
              <div key={l.id} className="rounded-md border px-3 py-2 text-sm">
                <div className="flex items-center justify-between gap-2">
                  <span><span className="font-mono font-semibold uppercase">{vehicleById.get(l.vehicleId)?.plate ?? "—"}</span> · {when(takenAtDate(l))}</span>
                  <span className="font-semibold">{s.km != null ? `${kmFmt(s.km)} km` : ""}</span>
                </div>
                <p className="text-xs text-muted-foreground">{formatDuration(s.minutes)} com o veículo{l.returnNotes ? ` · ${l.returnNotes}` : ""}</p>
              </div>
            );
          })}
        </div>
      )}

      {pendingNote}

      {/* Pegar */}
      <Dialog open={!!takeId} onOpenChange={o => { if (!o) setTakeId(null); }}>
        <DialogContent className="max-h-[90vh] overflow-y-auto">
          <DialogHeader>
            <DialogTitle>Pegar {takeVehicle?.plate}</DialogTitle>
            <DialogDescription>{takeVehicle?.model ? `${takeVehicle.model}. ` : ""}Tire as fotos e confira o km do painel.</DialogDescription>
          </DialogHeader>
          <div className="grid gap-4">
            <VehicleChecklistPhotos draft={takeDraft} onChange={setTakeDraft} idPrefix="take" onSlotPicked={(slot, photo) => { if (slot === "km") void takeAi.read(photo); }} />
            <OdometerField
              ref={takeKmRef} id="take-km" label="Km atual" value={takeKm} onChange={setTakeKm} ai={takeAi.ai}
              missing={startKm === undefined && checklistDraftMissing(takeDraft).length === 0}
            >
              {startBelow && (
                <p className="text-sm text-amber-600">Menor que o último km registrado ({kmFmt(takeVehicle!.currentOdometerKm!)} km). Confira o painel.</p>
              )}
            </OdometerField>
            <div className="grid gap-2">
              <Label htmlFor="take-notes">Observações (opcional)</Label>
              <Textarea id="take-notes" rows={2} placeholder="Estado do veículo ao pegar: risco, combustível, pneus..." value={takeNotes} onChange={e => setTakeNotes(e.target.value)} />
            </div>
          </div>
          <DialogFooter className="gap-2 sm:gap-0">
            <Button variant="outline" onClick={() => setTakeId(null)}>Cancelar</Button>
            <Button onClick={confirmTake} disabled={saving || checklistDraftMissing(takeDraft).length > 0}>{saving ? "Enviando fotos..." : "Confirmar retirada"}</Button>
          </DialogFooter>
        </DialogContent>
      </Dialog>

      {/* Ocorrência */}
      <Dialog open={occOpen} onOpenChange={setOccOpen}>
        <DialogContent className="max-h-[90vh] overflow-y-auto">
          <DialogHeader>
            <DialogTitle>Registrar ocorrência</DialogTitle>
            <DialogDescription>{myVehicle?.plate}. Em caso de acidente com vítimas, chame o socorro (192/193) antes.</DialogDescription>
          </DialogHeader>
          <div className="grid gap-4">
            <div className="grid gap-2">
              <Label>O que aconteceu?</Label>
              <div className="grid grid-cols-2 gap-2">
                {OCCURRENCE_CATEGORIES.map(c => (
                  <Button key={c.value} type="button" variant={occCategory === c.value ? "default" : "outline"} className="h-auto justify-start whitespace-normal py-2 text-left" onClick={() => setOccCategory(c.value)}>
                    {c.label}
                  </Button>
                ))}
              </div>
              <p className="text-xs text-muted-foreground">{OCCURRENCE_CATEGORIES.find(c => c.value === occCategory)?.hint}</p>
            </div>
            <div className="grid gap-2">
              <Label>Gravidade</Label>
              <div className="grid grid-cols-3 gap-2">
                {OCCURRENCE_SEVERITIES.map(s => (
                  <Button key={s.value} type="button" variant={occSeverity === s.value ? "default" : "outline"} onClick={() => setOccSeverity(s.value)}>{s.label}</Button>
                ))}
              </div>
              <p className="text-xs text-muted-foreground">{OCCURRENCE_SEVERITIES.find(s => s.value === occSeverity)?.hint}</p>
            </div>
            <div className="grid gap-2">
              <Label htmlFor="occ-text">Descrição</Label>
              <Textarea id="occ-text" rows={4} maxLength={1000} placeholder="Conte o que houve, onde e quando." value={occText} onChange={e => setOccText(e.target.value)} />
            </div>
            <div className="grid gap-2">
              <Label htmlFor="occ-km">Km no momento (opcional)</Label>
              <Input id="occ-km" inputMode="numeric" className="h-11" value={occKm} onChange={e => setOccKm(e.target.value)} />
            </div>
          </div>
          <DialogFooter className="gap-2 sm:gap-0">
            <Button variant="outline" onClick={() => setOccOpen(false)}>Cancelar</Button>
            <Button onClick={confirmOccurrence} disabled={saving}>{saving ? "Salvando..." : "Registrar ocorrência"}</Button>
          </DialogFooter>
        </DialogContent>
      </Dialog>

      {/* Devolver */}
      <Dialog open={returnOpen} onOpenChange={setReturnOpen}>
        <DialogContent className="max-h-[90vh] overflow-y-auto">
          <DialogHeader>
            <DialogTitle>Devolver {myVehicle?.plate}</DialogTitle>
            <DialogDescription>Tire as fotos e confira o km que está no painel agora.</DialogDescription>
          </DialogHeader>
          <div className="grid gap-4">
            <VehicleChecklistPhotos draft={returnDraft} onChange={setReturnDraft} idPrefix="return" onSlotPicked={(slot, photo) => { if (slot === "km") void returnAi.read(photo); }} />
            <OdometerField
              ref={returnKmRef} id="ret-km" label="Km final" value={returnKm} onChange={setReturnKm} ai={returnAi.ai}
              missing={endKm === undefined && checklistDraftMissing(returnDraft).length === 0}
            >
              {myOpen && endKm !== undefined && !endValid && (
                <p className="text-sm font-semibold text-red-600">Deve ser {kmFmt(myOpen.odometerStart)} km (o da saída) ou mais.</p>
              )}
              {myOpen && endValid && endKm !== undefined && (
                <p className="flex items-center gap-1 text-sm text-muted-foreground">
                  <CheckCircle2 className="h-4 w-4 text-green-600" /> {kmFmt(endKm - myOpen.odometerStart)} km rodados em {possessionSummary(myOpen, now).label}
                </p>
              )}
            </OdometerField>
            <div className="grid gap-2">
              <Label htmlFor="ret-notes">Observações (opcional)</Label>
              <Textarea id="ret-notes" rows={3} placeholder="Como o veículo ficou, pendências, combustível..." value={returnNotes} onChange={e => setReturnNotes(e.target.value)} />
            </div>
            {myOccurrences.length > 0 && (
              <p className="text-xs text-muted-foreground">{myOccurrences.length} ocorrência(s) registrada(s) nesta saída seguem para o administrador.</p>
            )}
          </div>
          <DialogFooter className="gap-2 sm:gap-0">
            <Button variant="outline" onClick={() => setReturnOpen(false)}>Cancelar</Button>
            <Button onClick={confirmReturn} disabled={saving || checklistDraftMissing(returnDraft).length > 0}>{saving ? "Enviando fotos..." : "Confirmar devolução"}</Button>
          </DialogFooter>
        </DialogContent>
      </Dialog>
    </div>
  );
}
