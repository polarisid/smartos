"use client";

import { useEffect, useMemo, useRef, useState } from "react";
import { useQuery, useQueryClient } from "@tanstack/react-query";
import { format } from "date-fns";
import { AlertTriangle, Car, CloudUpload, Flag, Fuel, Gauge, History, KeyRound } from "lucide-react";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import { Card, CardContent, CardHeader, CardTitle, CardDescription } from "@/components/ui/card";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { Select, SelectContent, SelectGroup, SelectItem, SelectLabel, SelectTrigger, SelectValue } from "@/components/ui/select";
import { Tabs, TabsContent, TabsList, TabsTrigger } from "@/components/ui/tabs";
import { useAuth } from "@/context/AuthContext";
import { useToast } from "@/hooks/use-toast";
import { vehicleService } from "@/services/supabase/vehicleService";
import {
  flushVehicleQueue, pendingKmCloses, pendingKmLogs, saveChecklist, saveKmClose, saveKmOpen, subscribeVehicleQueue,
} from "@/lib/offlineVehicleQueue";
import { rentalStatus } from "@/lib/vehicleFuel";
import { parseKm } from "@/lib/odometer";
import { possessionSummary, takenAtDate } from "@/lib/vehicleOccurrences";
import { FuelEntryForm } from "@/components/vehicles/FuelEntryForm";
import { OdometerField, useOdometerAi } from "@/components/vehicles/OdometerField";
import {
  VehicleChecklistPhotos, checklistDraftMissing, checklistDraftSummary, checklistDraftToPhotos, emptyChecklistDraft, type ChecklistDraft,
} from "@/components/vehicles/VehicleChecklistPhotos";
import { useActiveRoutes } from "@/hooks/queries";
import type { Route, VehicleKmLog } from "@/lib/data";

const LAST_VEHICLE_KEY = "smartos_last_vehicle_v1";
// Sem rota escolhida (o Select mostra o texto de "escolha"). A saída exige rota; o abastecimento não.
const NONE = "";

const kmFmt = (n: number) => n.toLocaleString("pt-BR");
// Km: "90.650" é 90650 (ver parseKm).
const toInt = parseKm;
const dayLabel = (iso: string) => format(new Date(`${iso}T12:00:00`), "dd/MM");
const when = (d: Date) => format(d, "dd/MM 'às' HH:mm");

function readStored(key: string): string {
  try { return localStorage.getItem(key) ?? ""; } catch { return ""; }
}
function storeValue(key: string, value: string) {
  try { localStorage.setItem(key, value); } catch { /* sem armazenamento: só não lembra da próxima vez */ }
}

export default function VehiclePage() {
  const { toast } = useToast();
  const { activeUnidadeId, appUser } = useAuth();
  const queryClient = useQueryClient();
  const enabled = !!appUser?.uid;
  const keyBase = [activeUnidadeId, appUser?.uid];

  const [vehicleId, setVehicleId] = useState("");
  const [queueTick, setQueueTick] = useState(0); // recalcula o que está guardado no aparelho
  const [saving, setSaving] = useState(false);

  useEffect(() => subscribeVehicleQueue(() => setQueueTick(t => t + 1)), []);

  const { data: vehicles = [], isLoading: loadingVehicles } = useQuery({
    queryKey: ["vehicles", ...keyBase], queryFn: () => vehicleService.getAll(activeUnidadeId), enabled,
  });
  const activeVehicles = useMemo(() => vehicles.filter(v => v.isActive), [vehicles]);

  // Uso aberto por este usuário, em qualquer veículo (o do servidor ou o lançado neste aparelho e ainda não enviado).
  const { data: myServerOpen = [] } = useQuery({
    queryKey: ["vehicle-km-logs", ...keyBase, "mine-open"],
    queryFn: () => vehicleService.getKmLogs(activeUnidadeId, { createdBy: appUser!.uid, onlyOpen: true, limit: 5 }),
    enabled,
  });
  const myOpen = useMemo(() => {
    void queueTick;
    const closes = pendingKmCloses();
    const local = pendingKmLogs().filter(l => l.odometerEnd == null && !closes.has(l.id)).reverse();
    return [...local, ...myServerOpen.filter(l => !closes.has(l.id))][0];
  }, [myServerOpen, queueTick]);
  const myVehicle = myOpen ? activeVehicles.find(v => v.id === myOpen.vehicleId) : undefined;
  const [tab, setTab] = useState("km");

  // Quem está com um veículo abre a tela já nele (uma vez; depois pode trocar à vontade).
  const pickedMine = useRef(false);
  useEffect(() => {
    if (pickedMine.current || !myVehicle) return;
    pickedMine.current = true;
    setVehicleId(myVehicle.id);
  }, [myVehicle]);

  // Lembra do último veículo usado; se só há um, já vem selecionado.
  useEffect(() => {
    if (vehicleId || activeVehicles.length === 0) return;
    const last = readStored(LAST_VEHICLE_KEY);
    const pick = activeVehicles.find(v => v.id === last) ?? (activeVehicles.length === 1 ? activeVehicles[0] : undefined);
    if (pick) setVehicleId(pick.id);
  }, [activeVehicles, vehicleId]);

  const vehicle = activeVehicles.find(v => v.id === vehicleId);

  const { data: serverLogs = [] } = useQuery({
    queryKey: ["vehicle-km-logs", ...keyBase, vehicleId],
    queryFn: () => vehicleService.getKmLogs(activeUnidadeId, { vehicleId, limit: 10 }),
    enabled: enabled && !!vehicleId,
  });

  // Junta o que já está no servidor com o que ainda só existe neste aparelho (sem internet).
  const logs: VehicleKmLog[] = useMemo(() => {
    void queueTick;
    const closes = pendingKmCloses();
    const ids = new Set<string>();
    const out: VehicleKmLog[] = [];
    for (const l of [...pendingKmLogs().filter(p => p.vehicleId === vehicleId).reverse(), ...serverLogs]) {
      if (ids.has(l.id)) continue;
      ids.add(l.id);
      out.push(closes.has(l.id) ? { ...l, odometerEnd: closes.get(l.id) } : l);
    }
    return out;
  }, [serverLogs, vehicleId, queueTick]);
  const openLog = logs.find(l => l.odometerEnd == null);
  // O uso aberto deste veículo é do próprio usuário? (lançado neste aparelho e ainda sem envio também conta)
  const openIsMine = !!openLog && (openLog.id === myOpen?.id || (!!appUser?.uid && openLog.createdBy === appUser.uid));

  const [startOdo, setStartOdo] = useState("");
  const [endOdo, setEndOdo] = useState("");
  const [kmNotes, setKmNotes] = useState("");
  const [routeId, setRouteId] = useState(NONE);
  const [routeOpen, setRouteOpen] = useState(false);
  const routeRef = useRef<HTMLButtonElement>(null);
  // Leva até a escolha da rota e já abre a lista.
  const pickRoute = () => {
    routeRef.current?.scrollIntoView({ behavior: "smooth", block: "center" });
    setTimeout(() => setRouteOpen(true), 350);
  };
  const [startDraft, setStartDraft] = useState<ChecklistDraft>(emptyChecklistDraft);
  const [endDraft, setEndDraft] = useState<ChecklistDraft>(emptyChecklistDraft);

  // Rotas em andamento: as do usuário primeiro; depois as outras da unidade, as de saída mais perto de hoje antes.
  // As outras precisam aparecer: o auxiliar vai na rota de outro técnico e não tem rota no nome dele.
  // Vêm do cache do aparelho quando não há internet.
  const { data: activeRoutes = [] } = useActiveRoutes();
  const { myRoutes, otherRoutes } = useMemo(() => {
    const now = Date.now();
    // departureDate pode vir como texto do cache do aparelho.
    const distance = (r: Route) => {
      const t = r.departureDate ? new Date(r.departureDate).getTime() : NaN;
      return Number.isNaN(t) ? Infinity : Math.abs(t - now);
    };
    return {
      myRoutes: activeRoutes.filter(r => r.technicianId === appUser?.uid),
      otherRoutes: activeRoutes.filter(r => r.technicianId !== appUser?.uid).sort((a, b) => distance(a) - distance(b)),
    };
  }, [activeRoutes, appUser?.uid]);
  const routeOptions = useMemo(() => [...myRoutes, ...otherRoutes], [myRoutes, otherRoutes]);
  const routeNameById = useMemo(() => new Map(activeRoutes.map(r => [r.id, r.name])), [activeRoutes]);

  // Já vem com a rota quando só há uma atribuída ao técnico (ou uma com a placa do veículo selecionado).
  useEffect(() => {
    if (routeId !== NONE || !vehicle) return;
    const plate = vehicle.plate.replace(/[^A-Za-z0-9]/g, "").toUpperCase();
    const mine = routeOptions.filter(r => r.technicianId === appUser?.uid);
    const byPlate = routeOptions.filter(r => (r.licensePlate || "").replace(/[^A-Za-z0-9]/g, "").toUpperCase() === plate);
    const pick = mine.length === 1 ? mine[0] : byPlate.length === 1 ? byPlate[0] : undefined;
    if (pick) setRouteId(pick.id);
  }, [routeOptions, vehicle, routeId, appUser?.uid]);

  // A IA lê o km na foto do painel e preenche o campo. Na saída, troca o km que veio do cadastro do veículo
  // (se ninguém mexeu); na chegada, só preenche se estiver vazio. Quem lança confere.
  const startAi = useOdometerAi(km => setStartOdo(cur => (cur.trim() === "" || cur === String(vehicle?.currentOdometerKm ?? "") ? String(km) : cur)));
  const endAi = useOdometerAi(km => setEndOdo(cur => (cur.trim() === "" ? String(km) : cur)));
  const startRef = useRef<HTMLInputElement>(null);
  const endRef = useRef<HTMLInputElement>(null);
  const showField = (el: HTMLInputElement | null) => { el?.scrollIntoView({ behavior: "smooth", block: "center" }); el?.focus(); };

  // Ao trocar de veículo, a saída já vem com o hodômetro conhecido dele.
  useEffect(() => {
    const odo = vehicle?.currentOdometerKm;
    setStartOdo(odo != null ? String(odo) : "");
    setEndOdo("");
    setStartDraft(emptyChecklistDraft());
    setEndDraft(emptyChecklistDraft());
    startAi.reset();
    endAi.reset();
    if (vehicleId) storeValue(LAST_VEHICLE_KEY, vehicleId);
  }, [vehicleId, vehicle?.currentOdometerKm, startAi.reset, endAi.reset]);

  const refresh = () => {
    queryClient.invalidateQueries({ queryKey: ["vehicles"] });
    queryClient.invalidateQueries({ queryKey: ["vehicle-km-logs"] });
  };

  const afterSave = (queued: boolean, okTitle: string) => {
    if (queued) {
      toast({ title: "Guardado no aparelho", description: "Sem conexão agora: será enviado sozinho quando houver internet." });
      void flushVehicleQueue();
    } else {
      toast({ title: okTitle });
      refresh();
    }
  };

  const start = toInt(startOdo);
  const end = toInt(endOdo);
  const belowCurrent = (n: number | undefined) =>
    vehicle?.currentOdometerKm != null && n !== undefined && !Number.isNaN(n) && n < vehicle.currentOdometerKm;

  const registerStart = async () => {
    if (!vehicle) return;
    if (routeId === NONE) {
      toast({ variant: "destructive", title: "Escolha a rota", description: "A saída precisa de uma rota selecionada." });
      pickRoute();
      return;
    }
    if (start === undefined || Number.isNaN(start) || start < 0) {
      toast({ variant: "destructive", title: "Falta o km de saída", description: "Digite o número do hodômetro no campo em destaque." });
      showField(startRef.current);
      return;
    }
    if (checklistDraftMissing(startDraft).length > 0) {
      toast({ variant: "destructive", title: "Faltam as fotos do veículo", description: checklistDraftSummary(startDraft) });
      return;
    }
    setSaving(true);
    try {
      const at = new Date();
      const r = await saveKmOpen({
        vehicleId: vehicle.id, logDate: format(at, "yyyy-MM-dd"), odometerStart: start, takenAt: at.toISOString(),
        routeId: routeId === NONE ? undefined : routeId,
        notes: kmNotes.trim() || undefined, createdByName: appUser?.name,
      }, activeUnidadeId);
      let queued = r.queued;
      try {
        const c = await saveChecklist({
          vehicleId: vehicle.id, kmLogId: r.id, phase: "retirada", odometerKm: start, capturedAt: at.toISOString(), createdByName: appUser?.name,
        }, appUser?.unidadeId ?? activeUnidadeId, checklistDraftToPhotos(startDraft));
        queued = queued || c.queued;
      } catch (e) {
        // A saída já está salva; só as fotos não couberam no aparelho.
        console.error("Checklist da saída não foi guardado", e);
        toast({ variant: "destructive", title: "Saída salva, mas as fotos não", description: "Sem espaço para guardar as fotos. Avise o administrador." });
      }
      setKmNotes("");
      setStartDraft(emptyChecklistDraft());
      afterSave(queued, "Saída registrada!");
    } catch (error) {
      console.error("Error saving km start:", error);
      toast({ variant: "destructive", title: "Erro ao salvar" });
    } finally {
      setSaving(false);
    }
  };

  const registerEnd = async () => {
    if (!openLog) return;
    if (end === undefined || Number.isNaN(end) || end < openLog.odometerStart) {
      toast(end === undefined
        ? { variant: "destructive", title: "Falta o km de chegada", description: "Digite o número do hodômetro no campo em destaque." }
        : { variant: "destructive", title: "Km de chegada menor que o da saída", description: `Deve ser ${kmFmt(openLog.odometerStart)} km ou mais.` });
      showField(endRef.current);
      return;
    }
    if (checklistDraftMissing(endDraft).length > 0) {
      toast({ variant: "destructive", title: "Faltam as fotos do veículo", description: checklistDraftSummary(endDraft) });
      return;
    }
    setSaving(true);
    try {
      const at = new Date();
      const r = await saveKmClose(openLog.id, end, { returnedAt: at.toISOString() });
      let queued = r.queued;
      try {
        const c = await saveChecklist({
          vehicleId: openLog.vehicleId, kmLogId: openLog.id, phase: "devolucao", odometerKm: end, capturedAt: at.toISOString(), createdByName: appUser?.name,
        }, appUser?.unidadeId ?? activeUnidadeId, checklistDraftToPhotos(endDraft));
        queued = queued || c.queued;
      } catch (e) {
        // A chegada já está salva; só as fotos não couberam no aparelho.
        console.error("Checklist da chegada não foi guardado", e);
        toast({ variant: "destructive", title: "Chegada salva, mas as fotos não", description: "Sem espaço para guardar as fotos. Avise o administrador." });
      }
      setEndOdo("");
      setEndDraft(emptyChecklistDraft());
      afterSave(queued, `Veículo devolvido: ${kmFmt(end - openLog.odometerStart)} km rodados`);
    } catch (error) {
      console.error("Error saving km end:", error);
      toast({ variant: "destructive", title: "Erro ao salvar" });
    } finally {
      setSaving(false);
    }
  };

  const rental = vehicle?.ownership === "locada" ? rentalStatus(vehicle) : null;
  const kmAlert = rental?.usedRatio != null && rental.usedRatio >= 0.9;

  return (
    <div className="mx-auto flex max-w-xl flex-col gap-4">
      <div>
        <h1 className="flex items-center gap-2 text-2xl font-bold"><Car className="h-6 w-6" /> Veículo</h1>
        <p className="text-sm text-muted-foreground">
          {myOpen ? "Você está com um veículo. Quando terminar, efetue a devolução." : "Registre a saída, a devolução e os abastecimentos. Funciona sem internet."}
        </p>
      </div>

      {myOpen && (
        <Card className="border-2 border-primary bg-primary/5">
          <CardHeader className="pb-3">
            <CardTitle className="flex flex-wrap items-center gap-2">
              <KeyRound className="h-5 w-5 text-primary" />
              <span className="font-mono text-2xl uppercase">{myVehicle?.plate ?? "Veículo"}</span>
              <Badge>em sua posse</Badge>
            </CardTitle>
            <CardDescription>
              {myVehicle?.model || "—"}
              {myOpen.routeId && routeNameById.get(myOpen.routeId) ? ` · ${routeNameById.get(myOpen.routeId)}` : ""}
            </CardDescription>
          </CardHeader>
          <CardContent className="grid gap-3">
            <div className="grid grid-cols-2 gap-3 text-sm">
              <div className="rounded-md border bg-background p-3">
                <p className="flex items-center gap-1 text-muted-foreground"><Gauge className="h-4 w-4" /> Km de saída</p>
                <p className="text-lg font-semibold">{kmFmt(myOpen.odometerStart)} km</p>
              </div>
              <div className="rounded-md border bg-background p-3">
                <p className="flex items-center gap-1 text-muted-foreground"><History className="h-4 w-4" /> Pegou</p>
                <p className="text-lg font-semibold">{myOpen.takenAt ? when(takenAtDate(myOpen)) : dayLabel(myOpen.logDate)}</p>
                {myOpen.takenAt && <p className="text-xs text-muted-foreground">há {possessionSummary(myOpen).label}</p>}
              </div>
            </div>
            {(vehicleId !== myOpen.vehicleId || tab !== "km") && (
              <Button className="h-12 text-base" onClick={() => { setVehicleId(myOpen.vehicleId); setTab("km"); }}>
                <Flag className="mr-2 h-5 w-5" /> Efetuar devolução
              </Button>
            )}
          </CardContent>
        </Card>
      )}

      <div className="grid gap-2">
        <Label>Veículo</Label>
        <Select value={vehicleId} onValueChange={setVehicleId}>
          <SelectTrigger className="h-12 text-base"><SelectValue placeholder={loadingVehicles ? "Carregando..." : "Selecione o veículo"} /></SelectTrigger>
          <SelectContent>
            {activeVehicles.map(v => <SelectItem key={v.id} value={v.id}>{v.plate}{v.model ? ` · ${v.model}` : ""}</SelectItem>)}
          </SelectContent>
        </Select>
        {!loadingVehicles && activeVehicles.length === 0 && (
          <p className="text-sm text-muted-foreground">Nenhum veículo disponível. Peça para o administrador cadastrar em &quot;Veículos e Km&quot;.</p>
        )}
      </div>

      {vehicle && (
        <>
          <div className="grid gap-2">
            <Label>Rota{!openLog && <span className="font-normal text-muted-foreground"> (obrigatória para sair)</span>}</Label>
            <Select value={routeId} onValueChange={setRouteId} open={routeOpen} onOpenChange={setRouteOpen}>
              <SelectTrigger ref={routeRef} className={`h-12 text-base ${!openLog && routeId === NONE ? "border-2 border-amber-500 bg-amber-500/10" : ""}`}>
                <SelectValue placeholder={routeOptions.length ? "Escolha a rota" : "Nenhuma rota em andamento"} />
              </SelectTrigger>
              <SelectContent>
                {myRoutes.length > 0 && (
                  <SelectGroup>
                    <SelectLabel>Suas rotas</SelectLabel>
                    {myRoutes.map(r => <SelectItem key={r.id} value={r.id}>{r.name}</SelectItem>)}
                  </SelectGroup>
                )}
                {otherRoutes.length > 0 && (
                  <SelectGroup>
                    <SelectLabel>{myRoutes.length > 0 ? "Outras rotas da unidade" : "Rotas da unidade (vai como auxiliar?)"}</SelectLabel>
                    {otherRoutes.map(r => <SelectItem key={r.id} value={r.id}>{r.name}</SelectItem>)}
                  </SelectGroup>
                )}
              </SelectContent>
            </Select>
          </div>

          {(myOpen?.vehicleId !== vehicle.id || rental) && <Card>
            <CardContent className="flex flex-wrap items-center justify-between gap-2 p-4">
              <div>
                <p className="font-mono text-lg font-bold uppercase">{vehicle.plate}</p>
                <p className="text-sm text-muted-foreground">{vehicle.model || "—"}</p>
              </div>
              <div className="text-right">
                <p className="flex items-center justify-end gap-1 text-sm text-muted-foreground"><Gauge className="h-4 w-4" /> Hodômetro</p>
                <p className="text-lg font-semibold">{vehicle.currentOdometerKm != null ? `${kmFmt(vehicle.currentOdometerKm)} km` : "—"}</p>
              </div>
              {rental && (rental.usedKm != null || rental.daysToReturn != null) && (
                <div className={`w-full text-xs ${kmAlert || (rental.daysToReturn != null && rental.daysToReturn <= 30) ? "font-semibold text-amber-600" : "text-muted-foreground"}`}>
                  {(kmAlert || (rental.daysToReturn != null && rental.daysToReturn <= 30)) && <AlertTriangle className="mr-1 inline h-3 w-3" />}
                  Locado{vehicle.rentalCompany ? ` · ${vehicle.rentalCompany}` : ""}
                  {rental.usedKm != null && rental.limitKm != null && ` · franquia ${kmFmt(rental.usedKm)} de ${kmFmt(rental.limitKm)} km`}
                  {rental.daysToReturn != null && ` · devolução em ${rental.daysToReturn} dia(s)`}
                </div>
              )}
            </CardContent>
          </Card>}

          <Tabs value={tab} onValueChange={setTab}>
            <TabsList className="grid w-full grid-cols-2">
              <TabsTrigger value="km"><Flag className="mr-2 h-4 w-4" /> {openLog ? "Devolução" : "Saída"}</TabsTrigger>
              <TabsTrigger value="fuel"><Fuel className="mr-2 h-4 w-4" /> Abastecer</TabsTrigger>
            </TabsList>

            <TabsContent value="km" className="mt-4">
              <Card className={openIsMine ? "border-primary" : openLog ? "border-amber-500" : undefined}>
                <CardHeader>
                  <CardTitle className="flex flex-wrap items-center gap-2">
                    {openIsMine ? "Efetuar devolução" : openLog ? `Em uso${openLog.createdByName ? ` por ${openLog.createdByName}` : ""}` : "Registrar saída"}
                    {openIsMine ? <Badge>em sua posse</Badge> : openLog ? <Badge variant="secondary">em uso</Badge> : <Badge variant="outline">disponível</Badge>}
                  </CardTitle>
                  <CardDescription>
                    {openIsMine
                      ? `Você pegou em ${openLog!.takenAt ? when(takenAtDate(openLog!)) : dayLabel(openLog!.logDate)} com ${kmFmt(openLog!.odometerStart)} km. Tire as fotos e confira o km de chegada.`
                      : openLog
                        ? `Saiu em ${dayLabel(openLog.logDate)} com ${kmFmt(openLog.odometerStart)} km. Só registre a devolução se o veículo voltou para você.`
                        : "Tire as fotos do veículo e confira o km antes de sair."}
                  </CardDescription>
                </CardHeader>
                <CardContent className="grid gap-4">
                  {openLog ? (
                    <>
                      <VehicleChecklistPhotos draft={endDraft} onChange={setEndDraft} idPrefix="end" onSlotPicked={(slot, photo) => { if (slot === "km") void endAi.read(photo); }} />
                      <OdometerField
                        ref={endRef} id="end" label="Km de chegada" value={endOdo} onChange={setEndOdo} ai={endAi.ai}
                        missing={end === undefined && checklistDraftMissing(endDraft).length === 0}
                      >
                        {end !== undefined && end < openLog.odometerStart && (
                          <p className="text-sm font-semibold text-red-600">Menor que o km da saída ({kmFmt(openLog.odometerStart)} km). Confira o painel.</p>
                        )}
                        {end !== undefined && end >= openLog.odometerStart && (
                          <p className="text-sm text-muted-foreground">Km rodado: <span className="font-semibold text-foreground">{kmFmt(end - openLog.odometerStart)} km</span></p>
                        )}
                      </OdometerField>
                      <Button className="h-12 text-base" onClick={registerEnd} disabled={saving || checklistDraftMissing(endDraft).length > 0}>{saving ? "Enviando fotos..." : openIsMine ? "Devolver veículo" : "Registrar devolução"}</Button>
                    </>
                  ) : (
                    <>
                      <VehicleChecklistPhotos draft={startDraft} onChange={setStartDraft} idPrefix="start" onSlotPicked={(slot, photo) => { if (slot === "km") void startAi.read(photo); }} />
                      <OdometerField
                        ref={startRef} id="start" label="Km de saída" value={startOdo} onChange={setStartOdo} ai={startAi.ai}
                        missing={start === undefined && checklistDraftMissing(startDraft).length === 0}
                      >
                        {belowCurrent(start) && (
                          <p className="text-sm text-amber-600">Menor que o hodômetro atual ({kmFmt(vehicle.currentOdometerKm!)} km). Confira o valor.</p>
                        )}
                      </OdometerField>
                      <div className="grid gap-2">
                        <Label htmlFor="kmnotes">Observações (opcional)</Label>
                        <Input id="kmnotes" className="h-12" value={kmNotes} onChange={e => setKmNotes(e.target.value)} />
                      </div>
                      {routeId === NONE && (
                        <div className="grid gap-2 rounded-lg border-2 border-amber-500 bg-amber-500/10 p-3 text-sm">
                          {routeOptions.length > 0 ? (
                            <>
                              <p className="font-semibold text-amber-700 dark:text-amber-400">Falta escolher a rota desta saída.</p>
                              <Button type="button" variant="outline" className="h-11 bg-background" onClick={pickRoute}>Escolher a rota</Button>
                            </>
                          ) : (
                            <p className="font-semibold text-amber-700 dark:text-amber-400">
                              Nenhuma rota em andamento na unidade. Peça ao administrador para ativar a rota antes de sair.
                            </p>
                          )}
                        </div>
                      )}
                      <Button className="h-12 text-base" onClick={registerStart} disabled={saving || checklistDraftMissing(startDraft).length > 0}>{saving ? "Enviando fotos..." : "Registrar saída"}</Button>
                    </>
                  )}
                </CardContent>
              </Card>

              {logs.filter(l => l.odometerEnd != null).length > 0 && (
                <div className="mt-4 space-y-2">
                  <p className="text-sm font-medium text-muted-foreground">Últimos usos</p>
                  {logs.filter(l => l.odometerEnd != null).slice(0, 4).map(l => (
                    <div key={l.id} className="flex items-center justify-between rounded-md border px-3 py-2 text-sm">
                      <span>{dayLabel(l.logDate)}{l.createdByName ? ` · ${l.createdByName}` : ""}{l.routeId && routeNameById.get(l.routeId) ? ` · ${routeNameById.get(l.routeId)}` : ""}</span>
                      <span className="font-semibold">{kmFmt(l.odometerEnd! - l.odometerStart)} km</span>
                    </div>
                  ))}
                </div>
              )}
            </TabsContent>

            {/* forceMount: trocar de aba não pode apagar as fotos já tiradas. */}
            <TabsContent value="fuel" forceMount className="mt-4 data-[state=inactive]:hidden">
              <FuelEntryForm
                key={vehicle.id} vehicle={vehicle} enabled={enabled}
                userName={appUser?.name} routeId={routeId === NONE ? undefined : routeId}
                // activeUnidadeId só existe para o master, e a pasta das fotos precisa ser a unidade de quem envia.
                unidadeId={appUser?.unidadeId ?? activeUnidadeId}
              />
            </TabsContent>
          </Tabs>
        </>
      )}

      <p className="flex items-center gap-2 text-xs text-muted-foreground">
        <CloudUpload className="h-3.5 w-3.5" /> Sem internet, os registros ficam no aparelho e são enviados sozinhos quando a conexão voltar.
      </p>
    </div>
  );
}
