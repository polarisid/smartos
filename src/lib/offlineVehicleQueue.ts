import type { VehicleFuelLog, VehicleKmLog } from "@/lib/data";
import { deleteChecklistPhotos, getChecklistPhotos, putChecklistPhotos, type ChecklistPhotoSet } from "@/lib/checklistPhotoStore";
import { deleteFuelPhotos, getFuelPhotos, putFuelPhotos, type FuelPhotos } from "@/lib/fuelPhotoStore";
import { imageExt } from "@/lib/imageCompression";
import { CHECKLIST_SLOTS, extraName, photoPath, type ChecklistExtra, type ChecklistSlot } from "@/lib/vehicleChecklist";
import { fuelCheckService } from "@/services/fuelCheckService";
import { vehicleService } from "@/services/supabase/vehicleService";
import { vehicleOccurrenceService } from "@/services/supabase/vehicleOccurrenceService";
import { vehicleChecklistService, type ChecklistInput } from "@/services/supabase/vehicleChecklistService";
import { isNetworkLikeError } from "@/lib/reportUploader";
import { driverErrorMessage, type VehicleOccurrence } from "@/lib/vehicleOccurrences";

// Fila de km, abastecimentos e ocorrências lançados pelo celular sem internet. Cada item é pequeno (texto), então
// fica no localStorage e sobrevive a fechar o app. Os itens sobem na ordem em que foram lançados (a ocorrência só
// sobe depois da retirada a que pertence). O id do registro é gerado no aparelho, então reenviar o mesmo item
// (a resposta se perdeu) não duplica no banco. As fotos do abastecimento são grandes demais para o localStorage e
// ficam no IndexedDB (fuelPhotoStore), amarradas ao id do registro. O mesmo vale para as fotos do checklist do
// veículo (checklistPhotoStore).

type KmOpenInput = Omit<VehicleKmLog, "id">;
type FuelInput = Omit<VehicleFuelLog, "id">;
/** Checklist sem as fotos: elas vêm do IndexedDB na hora de enviar. */
type ChecklistQueueData = Omit<ChecklistInput, "id" | "photos" | "extras">;
type OccurrenceQueueInput = Omit<VehicleOccurrence, "id" | "status" | "resolutionNote" | "resolvedAt" | "resolvedByName" | "createdBy">;

type QueueItem =
    | { kind: "km_open"; id: string; at: number; unidadeId: string | null; data: KmOpenInput }
    | { kind: "km_close"; id: string; at: number; odometerEnd: number; returnedAt?: string; returnNotes?: string }
    | { kind: "fuel"; id: string; at: number; unidadeId: string | null; data: FuelInput }
    | { kind: "occurrence"; id: string; at: number; unidadeId: string | null; data: OccurrenceQueueInput }
    | { kind: "checklist"; id: string; at: number; unidadeId: string | null; data: ChecklistQueueData };

const KEY = "smartos_pending_vehicle_v1";
type Listener = (count: number) => void;
const listeners = new Set<Listener>();
let flushing: Promise<FlushVehicleResult> | null = null;

function read(): QueueItem[] {
    try {
        const raw = localStorage.getItem(KEY);
        const list = raw ? JSON.parse(raw) : [];
        return Array.isArray(list) ? list : [];
    } catch { return []; }
}

function write(list: QueueItem[]) {
    try { localStorage.setItem(KEY, JSON.stringify(list)); } catch { /* sem armazenamento: nada a fazer */ }
    listeners.forEach(l => l(list.length));
}

export function pendingVehicleCount(): number {
    return read().length;
}

export function subscribeVehicleQueue(cb: Listener): () => void {
    listeners.add(cb);
    cb(read().length);
    const onStorage = (e: StorageEvent) => { if (e.key === KEY) cb(read().length); };
    window.addEventListener("storage", onStorage);
    return () => { listeners.delete(cb); window.removeEventListener("storage", onStorage); };
}

/** uuid v4; crypto.randomUUID só existe em páginas seguras (https/localhost), e o app pode abrir por IP da rede local. */
export function newClientId(): string {
    const c: Crypto | undefined = typeof crypto !== "undefined" ? crypto : undefined;
    if (c?.randomUUID) return c.randomUUID();
    const bytes = new Uint8Array(16);
    if (c?.getRandomValues) c.getRandomValues(bytes);
    else for (let i = 0; i < 16; i++) bytes[i] = Math.floor(Math.random() * 256);
    bytes[6] = (bytes[6] & 0x0f) | 0x40;
    bytes[8] = (bytes[8] & 0x3f) | 0x80;
    const h = Array.from(bytes, b => b.toString(16).padStart(2, "0"));
    return `${h.slice(0, 4).join("")}-${h.slice(4, 6).join("")}-${h.slice(6, 8).join("")}-${h.slice(8, 10).join("")}-${h.slice(10).join("")}`;
}

/** Saídas lançadas neste aparelho que ainda não subiram, como registros prontos para a tela (em uso, sem chegada). */
export function pendingKmLogs(): VehicleKmLog[] {
    const list = read();
    const closes = new Map<string, number>();
    list.forEach(i => { if (i.kind === "km_close") closes.set(i.id, i.odometerEnd); });
    return list
        .filter((i): i is Extract<QueueItem, { kind: "km_open" }> => i.kind === "km_open")
        .map(i => ({ ...i.data, id: i.id, odometerEnd: closes.get(i.id) ?? i.data.odometerEnd }));
}

/** Chegadas lançadas neste aparelho que ainda não subiram: id do registro -> hodômetro de chegada. */
export function pendingKmCloses(): Map<string, number> {
    const m = new Map<string, number>();
    read().forEach(i => { if (i.kind === "km_close") m.set(i.id, i.odometerEnd); });
    return m;
}

/** Devoluções guardadas neste aparelho: id do registro -> horário e observação da devolução. */
export function pendingKmReturns(): Map<string, { odometerEnd: number; returnedAt?: string; returnNotes?: string }> {
    const m = new Map<string, { odometerEnd: number; returnedAt?: string; returnNotes?: string }>();
    read().forEach(i => { if (i.kind === "km_close") m.set(i.id, { odometerEnd: i.odometerEnd, returnedAt: i.returnedAt, returnNotes: i.returnNotes }); });
    return m;
}

/** Ocorrências registradas neste aparelho que ainda não subiram, prontas para a tela (as mais recentes primeiro). */
export function pendingOccurrences(): VehicleOccurrence[] {
    return read()
        .filter((i): i is Extract<QueueItem, { kind: "occurrence" }> => i.kind === "occurrence")
        .map(i => ({ ...i.data, id: i.id, status: "aberta" as const }))
        .reverse();
}

export type SaveVehicleResult = { id: string; queued: boolean };

/** Tenta gravar agora; sem internet (ou conexão falhando) guarda no aparelho e devolve queued=true. */
/** `queueAnyError`: para o que depende de algo que já foi salvo (o checklist, depois da saída): qualquer falha vai para a fila. */
async function tryOrQueue(item: QueueItem, send: () => Promise<void>, beforeQueue?: () => Promise<void>, queueAnyError = false): Promise<SaveVehicleResult> {
    const queue = async () => { await beforeQueue?.(); write([...read(), item]); return { id: item.id, queued: true }; };
    // Se já há itens esperando, entra no fim da fila para manter a ordem (ex.: a chegada depois da saída).
    if (read().length > 0 || (typeof navigator !== "undefined" && !navigator.onLine)) return queue();
    try {
        await send();
        return { id: item.id, queued: false };
    } catch (e) {
        if (queueAnyError || isNetworkLikeError(e)) return queue();
        throw e;
    }
}

export function saveKmOpen(data: KmOpenInput, unidadeId: string | null): Promise<SaveVehicleResult> {
    const id = newClientId();
    return tryOrQueue(
        { kind: "km_open", id, at: Date.now(), unidadeId, data },
        async () => { await vehicleService.createKmLog({ ...data, id }, unidadeId); }
    );
}

export function saveKmClose(logId: string, odometerEnd: number, opts?: { returnedAt?: string; returnNotes?: string }): Promise<SaveVehicleResult> {
    return tryOrQueue(
        { kind: "km_close", id: logId, at: Date.now(), odometerEnd, ...(opts?.returnedAt ? { returnedAt: opts.returnedAt } : {}), ...(opts?.returnNotes ? { returnNotes: opts.returnNotes } : {}) },
        () => vehicleService.closeKmLog(logId, odometerEnd, opts)
    );
}

export function saveOccurrence(data: OccurrenceQueueInput, unidadeId: string | null): Promise<SaveVehicleResult> {
    const id = newClientId();
    return tryOrQueue(
        { kind: "occurrence", id, at: Date.now(), unidadeId, data },
        async () => { await vehicleOccurrenceService.create({ ...data, id }, unidadeId); }
    );
}

/** Sobe as fotos e grava o abastecimento. */
async function sendFuel(id: string, data: FuelInput, unidadeId: string | null, photos: FuelPhotos): Promise<void> {
    const target = { unidadeId, vehicleId: data.vehicleId, logId: id };
    const panelPath = photos.panel ? await vehicleService.uploadFuelPhoto(photos.panel, { ...target, kind: "painel" }) : undefined;
    const panelAfterPath = photos.panelAfter ? await vehicleService.uploadFuelPhoto(photos.panelAfter, { ...target, kind: "painel-depois" }) : undefined;
    const receiptPath = photos.receipt ? await vehicleService.uploadFuelPhoto(photos.receipt, { ...target, kind: "cupom" }) : undefined;
    await vehicleService.createFuelLog({ ...data, id, panelPath, panelAfterPath, receiptPath }, unidadeId);
}

export function saveFuel(data: FuelInput, unidadeId: string | null, photos: FuelPhotos = {}): Promise<SaveVehicleResult> {
    const id = newClientId();
    return tryOrQueue(
        { kind: "fuel", id, at: Date.now(), unidadeId, data },
        () => sendFuel(id, data, unidadeId, photos),
        // Sem espaço no aparelho para as fotos o erro aparece na tela: melhor que guardar sem comprovante.
        () => putFuelPhotos(id, photos)
    );
}

/** Sobe as fotos do checklist e grava o checklist. */
async function sendChecklist(id: string, data: ChecklistQueueData, unidadeId: string | null, photos: ChecklistPhotoSet | null): Promise<void> {
    if (!photos) throw new Error("CHECKLIST_FOTOS_PERDIDAS: as fotos não estão mais no aparelho");
    // Sem unidade no item (técnico/admin não têm unidade "ativa" na tela): vale a do veículo.
    const folder = unidadeId ?? await vehicleChecklistService.unidadeOfVehicle(data.vehicleId);
    const target = { unidadeId: folder, vehicleId: data.vehicleId, kmLogId: data.kmLogId, phase: data.phase };
    const paths: Partial<Record<ChecklistSlot, string>> = {};
    for (const slot of CHECKLIST_SLOTS) {
        const blob = photos.slots[slot.key];
        if (!blob) throw new Error(`CHECKLIST_INCOMPLETO: falta a foto ${slot.key}`);
        paths[slot.key] = await vehicleChecklistService.uploadPhoto(blob, photoPath(target, slot.key, imageExt(blob.type)));
    }
    const extras: ChecklistExtra[] = [];
    for (const [i, extra] of photos.extras.entries()) {
        extras.push({ path: await vehicleChecklistService.uploadPhoto(extra.blob, photoPath(target, extraName(i), imageExt(extra.blob.type))), ...(extra.label ? { label: extra.label } : {}) });
    }
    await vehicleChecklistService.create({ ...data, id, photos: paths, extras }, folder);
}

/**
 * Checklist de fotos da retirada/devolução. Chame depois de salvar a saída/chegada (saveKmOpen/saveKmClose) com o id dela.
 * A saída já está salva, então qualquer falha daqui vai para a fila e tenta de novo, em vez de perder as fotos.
 */
export function saveChecklist(data: ChecklistQueueData, unidadeId: string | null, photos: ChecklistPhotoSet): Promise<SaveVehicleResult> {
    const id = newClientId();
    return tryOrQueue(
        { kind: "checklist", id, at: Date.now(), unidadeId, data },
        () => sendChecklist(id, data, unidadeId, photos),
        // Sem espaço no aparelho para as fotos o erro aparece na tela: melhor que perder o checklist.
        () => putChecklistPhotos(id, photos),
        true
    );
}

/** `reasons`: por que o servidor recusou (só quando a regra é conhecida, ex.: veículo já estava com outro motorista). */
export type FlushVehicleResult = { sent: number; remaining: number; rejected: number; reasons?: string[] };

async function sendItem(item: QueueItem): Promise<void> {
    if (item.kind === "km_open") await vehicleService.createKmLog({ ...item.data, id: item.id }, item.unidadeId);
    else if (item.kind === "km_close") await vehicleService.closeKmLog(item.id, item.odometerEnd, { returnedAt: item.returnedAt, returnNotes: item.returnNotes });
    else if (item.kind === "occurrence") await vehicleOccurrenceService.create({ ...item.data, id: item.id }, item.unidadeId);
    else if (item.kind === "checklist") await sendChecklist(item.id, item.data, item.unidadeId, await getChecklistPhotos(item.id));
    else {
        await sendFuel(item.id, item.data, item.unidadeId, await getFuelPhotos(item.id));
        // A leitura da IA não segura a fila: se falhar, o admin pede de novo no painel.
        void fuelCheckService.read(item.id).catch(e => console.warn("Leitura das fotos ficou pendente", e));
    }
}

// Banco ainda sem a migração das fotos/do checklist: o item não está errado, só precisa esperar (não pode ser descartado).
const isServerNotReady = (e: any) =>
    e?.code === "PGRST204" || e?.code === "PGRST205" || e?.code === "42P01" || /bucket not found|could not find the table/i.test(e?.message || "");

/**
 * Envia o que ficou guardado, na ordem. Para na primeira falha de conexão (tenta de novo depois).
 * Item recusado pelo servidor por outro motivo (dado inválido) sai da fila para não travar os demais
 * e é contado em `rejected`, para a tela avisar que precisa ser lançado de novo.
 */
export function flushVehicleQueue(): Promise<FlushVehicleResult> {
    if (typeof window === "undefined") return Promise.resolve({ sent: 0, remaining: 0, rejected: 0 });
    if (flushing) return flushing;
    flushing = (async () => {
        let sent = 0;
        let rejected = 0;
        const reasons: string[] = [];
        if (!navigator.onLine) return { sent, remaining: read().length, rejected };
        for (const item of read()) {
            try {
                await sendItem(item);
                sent++;
            } catch (e) {
                if (isNetworkLikeError(e)) break;
                if (isServerNotReady(e)) {
                    // O checklist não segura os demais (ex.: a chegada que vem depois): fica na fila e é tentado de novo depois.
                    if (item.kind === "checklist") continue;
                    break;
                }
                console.error("Item da fila de veículos recusado:", item.kind, e);
                rejected++;
                const reason = driverErrorMessage(e);
                if (reason && !reasons.includes(reason)) reasons.push(reason);
            }
            // Sai da fila (enviado, ou recusado de vez). Relê porque novos itens podem ter entrado durante o envio.
            if (item.kind === "fuel") await deleteFuelPhotos(item.id);
            if (item.kind === "checklist") await deleteChecklistPhotos(item.id);
            write(read().filter(p => !(p.kind === item.kind && p.id === item.id && p.at === item.at)));
        }
        return { sent, remaining: read().length, rejected, ...(reasons.length ? { reasons } : {}) };
    })().finally(() => { flushing = null; });
    return flushing;
}
