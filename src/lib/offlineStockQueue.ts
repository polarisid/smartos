import { stockService, type MovementInput } from "@/services/supabase/stockService";
import { isNetworkLikeError } from "@/lib/reportUploader";
import { newClientId } from "@/lib/offlineVehicleQueue";
import { stockErrorMessage, type StockMovement } from "@/lib/stock";

// Fila de retiradas e devoluções de ferramentas/insumos feitas pelo celular sem internet. Cada item é pequeno (texto),
// então fica no localStorage e sobrevive a fechar o app. Sobem na ordem em que foram lançados (a devolução só sobe
// depois da retirada a que pertence). O id da movimentação é gerado no aparelho, então reenviar o mesmo item
// (a resposta se perdeu) não duplica no banco.

type WithdrawInput = Omit<MovementInput, "id" | "kind" | "movedAt">;

type QueueItem =
    | { kind: "withdraw"; id: string; at: number; unidadeId: string | null; movedAt: string; data: WithdrawInput }
    | { kind: "return"; id: string; at: number; closedAt: string; note?: string; byName?: string };

const KEY = "smartos_pending_stock_v1";
type Listener = (count: number) => void;
const listeners = new Set<Listener>();
let flushing: Promise<FlushStockResult> | null = null;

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

export function pendingStockCount(): number {
    return read().length;
}

export function subscribeStockQueue(cb: Listener): () => void {
    listeners.add(cb);
    cb(read().length);
    const onStorage = (e: StorageEvent) => { if (e.key === KEY) cb(read().length); };
    window.addEventListener("storage", onStorage);
    return () => { listeners.delete(cb); window.removeEventListener("storage", onStorage); };
}

/** Retiradas lançadas neste aparelho que ainda não subiram, prontas para a tela (as mais recentes primeiro). */
export function pendingStockWithdrawals(): StockMovement[] {
    const returns = new Map<string, Extract<QueueItem, { kind: "return" }>>();
    const list = read();
    list.forEach(i => { if (i.kind === "return") returns.set(i.id, i); });
    return list
        .filter((i): i is Extract<QueueItem, { kind: "withdraw" }> => i.kind === "withdraw")
        .map(i => {
            const back = returns.get(i.id);
            return {
                id: i.id,
                itemId: i.data.itemId,
                kind: "saida" as const,
                quantity: i.data.quantity,
                technicianId: i.data.technicianId,
                technicianName: i.data.technicianName,
                note: i.data.note,
                movedAt: i.movedAt,
                createdByName: i.data.createdByName,
                ...(back ? { closedAt: back.closedAt, closedAs: "devolvida" as const, closedNote: back.note } : {}),
            };
        })
        .reverse();
}

/** Devoluções guardadas neste aparelho: id da saída -> horário e observação. */
export function pendingStockReturns(): Map<string, { closedAt: string; note?: string }> {
    const m = new Map<string, { closedAt: string; note?: string }>();
    read().forEach(i => { if (i.kind === "return") m.set(i.id, { closedAt: i.closedAt, note: i.note }); });
    return m;
}

export type SaveStockResult = { id: string; queued: boolean };

/** Tenta gravar agora; sem internet (ou conexão falhando) guarda no aparelho e devolve queued=true. */
async function tryOrQueue(item: QueueItem, send: () => Promise<void>): Promise<SaveStockResult> {
    const queue = () => { write([...read(), item]); return { id: item.id, queued: true }; };
    // Se já há itens esperando, entra no fim da fila para manter a ordem (ex.: a devolução depois da retirada).
    if (read().length > 0 || (typeof navigator !== "undefined" && !navigator.onLine)) return queue();
    try {
        await send();
        return { id: item.id, queued: false };
    } catch (e) {
        if (isNetworkLikeError(e)) return queue();
        throw e;
    }
}

/** Registra a retirada em nome de quem está logado (o banco só aceita a própria saída para técnico). */
export function saveStockWithdrawal(data: WithdrawInput, unidadeId: string | null): Promise<SaveStockResult> {
    const id = newClientId();
    const movedAt = new Date().toISOString();
    return tryOrQueue(
        { kind: "withdraw", id, at: Date.now(), unidadeId, movedAt, data },
        async () => { await stockService.createMovement({ ...data, id, kind: "saida", movedAt }, unidadeId); }
    );
}

export function saveStockReturn(movementId: string, opts?: { note?: string; byName?: string }): Promise<SaveStockResult> {
    const closedAt = new Date().toISOString();
    return tryOrQueue(
        { kind: "return", id: movementId, at: Date.now(), closedAt, ...(opts?.note ? { note: opts.note } : {}), ...(opts?.byName ? { byName: opts.byName } : {}) },
        () => stockService.closeMovement(movementId, "devolvida", { closedAt, note: opts?.note, byName: opts?.byName })
    );
}

/** `reasons`: por que o servidor recusou (só quando a regra é conhecida, ex.: item desativado). */
export type FlushStockResult = { sent: number; remaining: number; rejected: number; reasons?: string[] };

async function sendItem(item: QueueItem): Promise<void> {
    if (item.kind === "withdraw") await stockService.createMovement({ ...item.data, id: item.id, kind: "saida", movedAt: item.movedAt }, item.unidadeId);
    else await stockService.closeMovement(item.id, "devolvida", { closedAt: item.closedAt, note: item.note, byName: item.byName });
}

/**
 * Envia o que ficou guardado, na ordem. Para na primeira falha de conexão (tenta de novo depois).
 * Item recusado pelo servidor por outro motivo (dado inválido) sai da fila para não travar os demais
 * e é contado em `rejected`, para a tela avisar que precisa ser lançado de novo.
 */
export function flushStockQueue(): Promise<FlushStockResult> {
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
                console.error("Item da fila de estoque recusado:", item.kind, e);
                rejected++;
                const reason = stockErrorMessage(e);
                if (reason && !reasons.includes(reason)) reasons.push(reason);
            }
            // Sai da fila (enviado, ou recusado de vez). Relê porque novos itens podem ter entrado durante o envio.
            write(read().filter(p => !(p.kind === item.kind && p.id === item.id && p.at === item.at)));
        }
        return { sent, remaining: read().length, rejected, ...(reasons.length ? { reasons } : {}) };
    })().finally(() => { flushing = null; });
    return flushing;
}
