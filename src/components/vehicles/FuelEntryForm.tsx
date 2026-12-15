"use client";

import { useEffect, useMemo, useRef, useState } from "react";
import { useQuery, useQueryClient } from "@tanstack/react-query";
import { format } from "date-fns";
import { AlertTriangle, Camera, CheckCircle2, Loader2, MapPin } from "lucide-react";
import { Button } from "@/components/ui/button";
import { Card, CardContent, CardHeader, CardTitle, CardDescription } from "@/components/ui/card";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { Textarea } from "@/components/ui/textarea";
import { useToast } from "@/hooks/use-toast";
import type { FuelPhotoTimes, Vehicle, VehicleFuelLog, VehicleFuelType } from "@/lib/data";
import { auditFuelLogs, type FuelFlag } from "@/lib/fuelAudit";
import { getCurrentPlace, PLACE_FAIL_MESSAGE } from "@/lib/geolocation";
import { photoTime, stampPhoto, stampTime } from "@/lib/photoStamp";
import { parseKm } from "@/lib/odometer";
import { flushVehicleQueue, saveFuel } from "@/lib/offlineVehicleQueue";
import { fuelCheckService } from "@/services/fuelCheckService";
import { vehicleService } from "@/services/supabase/vehicleService";
import { OdometerField, useOdometerAi } from "@/components/vehicles/OdometerField";
import { NfceStatus, useNfceReader } from "@/components/NfceStatus";

const DRAFT = "draft";

// As três fotos do comprovante. A chave é a mesma usada em photo_times.
type PhotoKind = keyof FuelPhotoTimes;
type TakenPhoto = { blob: Blob; takenAt: string };
const PHOTO_STAMP: Record<PhotoKind, string> = {
  painel: "PAINEL ANTES DE ABASTECER",
  painel_depois: "PAINEL DEPOIS DE ABASTECER",
  cupom: "CUPOM / NOTA FISCAL",
};
const hourLabel = (iso: string) => format(new Date(iso), "HH:mm");

const brl = (n: number) => n.toLocaleString("pt-BR", { style: "currency", currency: "BRL" });
const kmFmt = (n: number) => n.toLocaleString("pt-BR");
// Km: "90.650" é 90650 (ver parseKm).
const toInt = parseKm;
const toDec = (s: string) => (s.trim() === "" ? undefined : Number(s.replace(",", ".")));

function PhotoField({ id, label, hint, photo, onPick }: { id: string; label: string; hint: string; photo?: TakenPhoto; onPick: (f: File | null) => void }) {
  const [url, setUrl] = useState<string | null>(null);
  const file = photo?.blob;
  useEffect(() => {
    if (!file) { setUrl(null); return; }
    const u = URL.createObjectURL(file);
    setUrl(u);
    return () => URL.revokeObjectURL(u);
  }, [file]);

  return (
    <div className="grid gap-2">
      <Label htmlFor={id}>{label}</Label>
      <label htmlFor={id} className="flex min-h-32 cursor-pointer flex-col items-center justify-center gap-1 overflow-hidden rounded-md border border-dashed p-2 text-center text-xs text-muted-foreground">
        {url ? (
          // eslint-disable-next-line @next/next/no-img-element
          <img src={url} alt={label} className="max-h-32 w-full object-contain" />
        ) : (
          <><Camera className="h-6 w-6" /> {hint}</>
        )}
      </label>
      {photo && <p className="text-xs text-muted-foreground">Tirada às {hourLabel(photo.takenAt)} · toque para trocar</p>}
      <input id={id} type="file" accept="image/*" capture="environment" className="sr-only" onChange={e => { onPick(e.target.files?.[0] ?? null); e.target.value = ""; }} />
    </div>
  );
}

function FlagList({ flags }: { flags: FuelFlag[] }) {
  return (
    <ul className="list-disc space-y-1 pl-5">
      {flags.map(f => <li key={f.code}>{f.message}</li>)}
    </ul>
  );
}

type Check =
  | { state: "lendo" }
  | { state: "ok" }
  | { state: "falhou" }
  | { state: "ressalva"; logId: string; flags: FuelFlag[]; justified: boolean };

type Props = { vehicle: Vehicle; routeId?: string; unidadeId: string | null; userName?: string; enabled: boolean };

export function FuelEntryForm({ vehicle, routeId, unidadeId, userName, enabled }: Props) {
  const { toast } = useToast();
  const queryClient = useQueryClient();
  const [odometer, setOdometer] = useState("");
  const [liters, setLiters] = useState("");
  const [value, setValue] = useState("");
  const [fuelType, setFuelType] = useState<VehicleFuelType | "">(vehicle.fuelType && vehicle.fuelType !== "flex" ? vehicle.fuelType : "");
  const [fullTank, setFullTank] = useState(true);
  const [station, setStation] = useState("");
  const [photos, setPhotos] = useState<Partial<Record<PhotoKind, TakenPhoto>>>({});
  const [justification, setJustification] = useState("");
  const [saving, setSaving] = useState(false);
  const [check, setCheck] = useState<Check | null>(null);
  const [lateJustification, setLateJustification] = useState("");
  // Chave da NFC-e lida no QR Code do cupom (na foto original, antes de reduzir e carimbar).
  const nfce = useNfceReader();

  // Vazio de propósito: o km vem do painel (a IA lê na foto de antes e preenche), não do último registro.
  const lastKnown = vehicle.currentOdometerKm;
  const odoAi = useOdometerAi(km => setOdometer(cur => (cur.trim() === "" ? String(km) : cur)));
  const odoRef = useRef<HTMLInputElement>(null);

  const { data: history = [] } = useQuery({
    queryKey: ["vehicle-fuel-logs", "form", unidadeId, vehicle.id],
    queryFn: () => vehicleService.getFuelLogs(unidadeId, { vehicleId: vehicle.id, limit: 30 }),
    enabled,
  });

  const odo = toInt(odometer);
  const lit = toDec(liters);
  const val = toDec(value);
  const numbersOk = odo !== undefined && odo >= 0 && !!lit && lit > 0 && !!val && val > 0;

  // O que já dá para saber antes de salvar (km voltando, tanque, consumo...). A conferência das fotos vem depois.
  const draftFlags = useMemo<FuelFlag[]>(() => {
    if (!numbersOk) return [];
    const draft: VehicleFuelLog = {
      id: DRAFT, vehicleId: vehicle.id, fuelDate: format(new Date(), "yyyy-MM-dd"), createdAt: new Date().toISOString(),
      odometerKm: odo!, liters: lit!, totalValue: val!, fuelType: fuelType || undefined, fullTank,
    };
    return auditFuelLogs([...history, draft], new Map([[vehicle.id, vehicle]])).get(DRAFT) ?? [];
  }, [numbersOk, odo, lit, val, fuelType, fullTank, history, vehicle]);

  const fail = (title: string, description?: string) => { toast({ variant: "destructive", title, description }); };

  // A foto sai com data e hora (as do arquivo da câmera), o que ela é, a placa e quem tirou, gravados na imagem.
  const pickPhoto = async (file: File | null, kind: PhotoKind) => {
    if (!file) return;
    const t = photoTime(file.lastModified);
    if (t.problem === "antiga") return fail("Foto antiga", `Essa foto é de ${stampTime(t.takenAt)}. Tire a foto agora, pela câmera.`);
    if (t.problem === "futuro") return fail("Data do celular errada", "Acerte a data e a hora do celular e tire a foto de novo.");
    if (kind === "cupom") nfce.readPhoto(file);
    try {
      const blob = await stampPhoto(file, [stampTime(t.takenAt), `${PHOTO_STAMP[kind]} · ${vehicle.plate}`, ...(userName ? [userName] : [])]);
      setPhotos(p => ({ ...p, [kind]: { blob, takenAt: t.takenAt.toISOString() } }));
      if (kind === "painel") void odoAi.read(blob);
    } catch (e) {
      console.warn("Foto ilegível", e);
      fail("Não deu para ler a foto", "Tire outra foto.");
    }
  };

  const readPhotos = async (logId: string, saved: Omit<VehicleFuelLog, "id">) => {
    setCheck({ state: "lendo" });
    try {
      const r = await fuelCheckService.read(logId);
      const log: VehicleFuelLog = {
        ...saved, id: logId, createdAt: new Date().toISOString(), panelPath: "painel", panelAfterPath: "painel-depois", receiptPath: "cupom",
        aiReading: r.reading, aiCheckedAt: r.checkedAt, panelHash: r.panelHash, panelAfterHash: r.panelAfterHash, receiptHash: r.receiptHash,
      };
      const flags = auditFuelLogs([...history, log], new Map([[vehicle.id, vehicle]])).get(logId) ?? [];
      setCheck(flags.length ? { state: "ressalva", logId, flags, justified: !!saved.justification } : { state: "ok" });
    } catch (e) {
      console.warn("Leitura das fotos ficou pendente", e);
      setCheck({ state: "falhou" });
    }
  };

  const register = async () => {
    if (odo === undefined || Number.isNaN(odo) || odo < 0) {
      odoRef.current?.scrollIntoView({ behavior: "smooth", block: "center" });
      odoRef.current?.focus();
      return fail("Falta o hodômetro", "Digite o km do painel no campo em destaque.");
    }
    if (!lit || !(lit > 0) || !val || !(val > 0)) return fail("Informe litros e valor", "Os dois precisam ser maiores que zero.");
    if (vehicle.fuelType === "flex" && !fuelType) return fail("Escolha o combustível", "Gasolina ou etanol.");
    const missing = [!photos.painel && "painel antes", !photos.painel_depois && "painel depois", !photos.cupom && "cupom"].filter(Boolean);
    if (missing.length) return fail("Faltam as fotos", `Falta: ${missing.join(", ")}.`);
    if (draftFlags.length > 0 && !justification.trim()) return fail("Explique o que está fora do normal", "Preencha a justificativa.");

    setSaving(true);
    setCheck(null);
    setLateJustification("");
    try {
      // Local do abastecimento: o GPS funciona sem internet. Sem permissão/sinal, salva mesmo assim e avisa.
      const loc = await getCurrentPlace();
      const data: Omit<VehicleFuelLog, "id"> = {
        vehicleId: vehicle.id, fuelDate: format(new Date(), "yyyy-MM-dd"), odometerKm: odo, liters: lit,
        totalValue: val, fuelType: fuelType || undefined, fullTank, station: station.trim() || undefined,
        createdByName: userName, routeId, justification: justification.trim() || undefined,
        ...(nfce.ref ? { receiptNfce: nfce.ref } : {}),
        photoTimes: Object.fromEntries(Object.entries(photos).map(([k, p]) => [k, p!.takenAt])) as FuelPhotoTimes,
        ...(loc.ok ? { latitude: loc.place.latitude, longitude: loc.place.longitude, locationAccuracyM: loc.place.accuracyM } : {}),
      };
      const r = await saveFuel(data, unidadeId, { panel: photos.painel!.blob, panelAfter: photos.painel_depois!.blob, receipt: photos.cupom!.blob });
      setOdometer(""); setLiters(""); setValue(""); setStation(""); setJustification("");
      setPhotos({});
      nfce.reset();
      odoAi.reset();
      if (!loc.ok) toast({ variant: "destructive", title: "Salvo sem localização", description: PLACE_FAIL_MESSAGE[loc.reason] });
      if (r.queued) {
        toast({ title: "Guardado no aparelho", description: "Sem conexão agora: será enviado sozinho, com as fotos." });
        void flushVehicleQueue();
      } else {
        toast({ title: "Abastecimento registrado!" });
        queryClient.invalidateQueries({ queryKey: ["vehicles"] });
        queryClient.invalidateQueries({ queryKey: ["vehicle-fuel-logs"] });
        void readPhotos(r.id, data);
      }
    } catch (error) {
      console.error("Error saving fuel:", error);
      fail("Erro ao salvar", "O abastecimento não foi gravado. Tente de novo.");
    } finally {
      setSaving(false);
    }
  };

  const sendJustification = async (logId: string) => {
    if (!lateJustification.trim()) return fail("Escreva a justificativa");
    setSaving(true);
    try {
      await fuelCheckService.justify(logId, lateJustification);
      setCheck(c => (c?.state === "ressalva" ? { ...c, justified: true } : c));
      toast({ title: "Justificativa enviada" });
    } catch (e: any) {
      fail("Não foi enviada", e?.message);
    } finally {
      setSaving(false);
    }
  };

  return (
    <div className="space-y-4">
      {check && (
        <div role="status" className={`rounded-md border p-3 text-sm ${check.state === "ressalva" ? "border-amber-500 bg-amber-500/10" : ""}`}>
          {check.state === "lendo" && <p className="flex items-center gap-2"><Loader2 className="h-4 w-4 animate-spin" /> Conferindo as fotos...</p>}
          {check.state === "ok" && <p className="flex items-center gap-2"><CheckCircle2 className="h-4 w-4 text-green-600" /> Fotos conferidas: bate com o que você informou.</p>}
          {check.state === "falhou" && <p>Salvo. As fotos serão conferidas depois pelo administrador.</p>}
          {check.state === "ressalva" && (
            <div className="space-y-2">
              <p className="flex items-center gap-2 font-semibold"><AlertTriangle className="h-4 w-4 text-amber-600" /> Salvo, mas vai para conferência:</p>
              <FlagList flags={check.flags} />
              {check.justified ? (
                <p className="text-muted-foreground">Justificativa registrada.</p>
              ) : (
                <>
                  <Textarea aria-label="Justificativa" placeholder="Explique o que aconteceu" value={lateJustification} onChange={e => setLateJustification(e.target.value)} />
                  <Button size="sm" onClick={() => sendJustification(check.logId)} disabled={saving}>Enviar justificativa</Button>
                </>
              )}
            </div>
          )}
        </div>
      )}

      <Card>
        <CardHeader>
          <CardTitle>Registrar abastecimento</CardTitle>
          <CardDescription>
            Pago no cartão corporativo. Três fotos obrigatórias, tiradas na hora: o painel antes de abastecer, o painel
            depois e o cupom (ou nota fiscal). A data e a hora saem gravadas na foto.
          </CardDescription>
        </CardHeader>
        <CardContent className="grid gap-4">
          <div className="grid grid-cols-2 gap-3">
            <PhotoField id="fuel-panel" label="1. Painel antes" hint="Antes de abastecer: hodômetro e marcador de combustível" photo={photos.painel} onPick={f => pickPhoto(f, "painel")} />
            <PhotoField id="fuel-panel-after" label="2. Painel depois" hint="Depois de abastecer: marcador subiu" photo={photos.painel_depois} onPick={f => pickPhoto(f, "painel_depois")} />
            <PhotoField id="fuel-receipt" label="3. Cupom ou nota fiscal" hint="Inteiro e nítido, com o QR Code" photo={photos.cupom} onPick={f => pickPhoto(f, "cupom")} />
          </div>
          <NfceStatus read={nfce.read} />
          <OdometerField
            ref={odoRef} id="fodo" label="Hodômetro" value={odometer} onChange={setOdometer} ai={odoAi.ai}
            missing={odo === undefined && !!photos.painel && !!photos.painel_depois && !!photos.cupom}
          >
            {lastKnown != null && <p className="text-xs text-muted-foreground">Último registrado: {kmFmt(lastKnown)} km</p>}
          </OdometerField>
          {vehicle.fuelType === "flex" && (
            <div className="grid gap-2">
              <Label>Combustível</Label>
              <div className="grid grid-cols-2 gap-3">
                {(["gasolina", "etanol"] as const).map(t => (
                  <Button key={t} type="button" variant={fuelType === t ? "default" : "outline"} className="h-12 text-base capitalize" aria-pressed={fuelType === t} onClick={() => setFuelType(t)}>{t}</Button>
                ))}
              </div>
            </div>
          )}
          <div className="grid grid-cols-2 gap-3">
            <div className="grid gap-2">
              <Label htmlFor="fl">Litros</Label>
              <Input id="fl" inputMode="decimal" className="h-12 text-lg" value={liters} onChange={e => setLiters(e.target.value)} />
            </div>
            <div className="grid gap-2">
              <Label htmlFor="fv">Valor total (R$)</Label>
              <Input id="fv" inputMode="decimal" className="h-12 text-lg" value={value} onChange={e => setValue(e.target.value)} />
            </div>
          </div>
          {lit && val && lit > 0 && val > 0 && (
            <p className="text-sm text-muted-foreground">Preço por litro: <span className="font-semibold text-foreground">{brl(val / lit)}</span></p>
          )}
          <div className="grid gap-2">
            <Label htmlFor="fs">Posto (opcional)</Label>
            <Input id="fs" className="h-12" value={station} onChange={e => setStation(e.target.value)} />
          </div>
          <label className="flex items-center gap-3 text-base">
            <input type="checkbox" className="h-5 w-5" checked={fullTank} onChange={e => setFullTank(e.target.checked)} />
            Tanque cheio
          </label>
          {draftFlags.length > 0 && (
            <div className="space-y-2 rounded-md border border-amber-500 bg-amber-500/10 p-3 text-sm">
              <p className="flex items-center gap-2 font-semibold"><AlertTriangle className="h-4 w-4 text-amber-600" /> Fora do normal. Confira os números:</p>
              <FlagList flags={draftFlags} />
              <Label htmlFor="fj">Se estiver certo, justifique</Label>
              <Textarea id="fj" value={justification} onChange={e => setJustification(e.target.value)} />
            </div>
          )}
          <p className="flex items-center gap-2 text-xs text-muted-foreground">
            <MapPin className="h-3.5 w-3.5 shrink-0" /> O local do abastecimento é registrado pelo GPS do celular ao salvar.
          </p>
          <Button className="h-12 text-base" onClick={register} disabled={saving}>{saving ? "Salvando..." : "Registrar abastecimento"}</Button>
        </CardContent>
      </Card>
    </div>
  );
}
