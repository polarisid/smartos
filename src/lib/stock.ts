// Ferramentas e insumos: controle de saída de estoque por técnico. Só lógica pura (sem rede), para ser testada à parte.
//  * ferramenta: devolvível. A saída fica "em posse" do técnico até a devolução (volta ao estoque) ou a baixa
//    (perdida/danificada: não volta).
//  * insumo: consumível. A saída só baixa o estoque; a regra de consumo opcional conta quantos reparos o técnico
//    fez desde a última entrega e avisa quando o item (ex.: fita de open cell) já rendeu o previsto.

import type { SheetDef, SheetTone } from "./spreadsheetXml";

export type StockKind = "ferramenta" | "insumo";
export type MovementKind = "saida" | "entrada" | "ajuste";
export type ClosedAs = "devolvida" | "baixada";
export type StockEquipment = "TV/AV" | "DA";

export type StockItem = {
    id: string;
    name: string;
    kind: StockKind;
    unit: string;
    /** Saldo mantido pelo banco a partir das movimentações. Pode ficar negativo (a retirada sempre é gravada). */
    stockQty: number;
    minQty: number;
    isActive: boolean;
    /** Regra de consumo (insumo): só conta reparos deste tipo de equipamento. */
    useEquipment?: StockEquipment;
    /** Regra de consumo (insumo): só conta reparos com estes códigos (ex.: A10). Vazio = qualquer reparo. */
    useRepairCodes: string[];
    /** Quantos reparos rende cada unidade entregue (ex.: 1 rolo de fita = 40 reparos). */
    repairsPerUnit?: number;
    /** Código da peça que, lançada na rota do técnico, dá baixa do insumo (em vez de contar reparos por equipamento/código). */
    usePartCode?: string;
    notes?: string;
};

export type StockMovement = {
    id: string;
    itemId: string;
    kind: MovementKind;
    quantity: number;
    technicianId?: string;
    technicianName?: string;
    note?: string;
    /** Quando aconteceu (ISO). */
    movedAt: string;
    closedAt?: string;
    closedAs?: ClosedAs;
    closedNote?: string;
    closedByName?: string;
    createdBy?: string;
    createdByName?: string;
};

// ── Solicitações de material (o técnico pede, o admin entrega) ────────────────────────────────────────────────────────

export type RequestStatus = "pendente" | "atendida" | "recusada" | "cancelada";

export type StockRequest = {
    id: string;
    itemId: string;
    quantity: number;
    technicianId: string;
    technicianName?: string;
    note?: string;
    /** Quando foi pedida (ISO). */
    requestedAt: string;
    status: RequestStatus;
    handledAt?: string;
    handledByName?: string;
    /** Motivo da recusa ou observação da entrega. */
    handledNote?: string;
    /** Quantidade que o admin entregou (pode ser menor que a pedida). */
    deliveredQty?: number;
};

export const REQUEST_LABELS: Record<RequestStatus, string> = {
    pendente: "Aguardando entrega",
    atendida: "Entregue",
    recusada: "Recusada",
    cancelada: "Cancelada",
};

/** Pendentes primeiro (mais antigas no topo: foram pedidas há mais tempo); depois as demais, da mais recente para a mais antiga. */
export function sortRequests(list: StockRequest[]): StockRequest[] {
    const rank = (r: StockRequest) => (r.status === "pendente" ? 0 : 1);
    return [...list].sort((a, b) =>
        rank(a) - rank(b)
        || (a.status === "pendente" ? a.requestedAt.localeCompare(b.requestedAt) : b.requestedAt.localeCompare(a.requestedAt)));
}

export const STOCK_KINDS: { value: StockKind; label: string; hint: string }[] = [
    { value: "ferramenta", label: "Ferramenta (devolvível)", hint: "Fica em posse do técnico até devolver." },
    { value: "insumo", label: "Insumo (consumível)", hint: "Só baixa o estoque (fita, cola, pano...)." },
];

export const STOCK_UNITS = ["un", "rolo", "m", "cm", "kg", "g", "L", "mL", "par", "cx", "pç", "kit"];

export const kindLabel = (k: StockKind) => (k === "ferramenta" ? "Ferramenta" : "Insumo");

export const MOVEMENT_LABELS: Record<MovementKind, string> = { saida: "Saída", entrada: "Entrada", ajuste: "Ajuste" };

export function movementLabel(m: Pick<StockMovement, "kind" | "closedAs">): string {
    return MOVEMENT_LABELS[m.kind];
}

export function closedLabel(c?: ClosedAs): string {
    return c === "devolvida" ? "Devolvida" : c === "baixada" ? "Baixa (perdida/danificada)" : "";
}

// ── Números ───────────────────────────────────────────────────────────────────────────────────────────────────────────

/** "2,5" / "2.5" / "3" -> número positivo com até 3 casas; vazio ou inválido -> undefined. */
export function parseQuantity(text: string): number | undefined {
    const t = (text || "").trim().replace(/\s+/g, "");
    if (!t) return undefined;
    // pt-BR: "1.234,5" (ponto de milhar + vírgula decimal) ou "2,5"; sem vírgula o ponto é decimal ("2.5").
    const normalized = t.includes(",") ? t.replace(/\./g, "").replace(",", ".") : t;
    if (!/^\d+(\.\d+)?$/.test(normalized)) return undefined;
    const n = Math.round(Number(normalized) * 1000) / 1000;
    return n > 0 ? n : undefined;
}

/** Quantidade com sinal (ajuste de inventário): "-2", "+1,5". Zero/vazio/inválido -> undefined. */
export function parseSignedQuantity(text: string): number | undefined {
    const t = (text || "").trim();
    const negative = t.startsWith("-");
    const n = parseQuantity(t.replace(/^[+-]/, ""));
    return n === undefined ? undefined : negative ? -n : n;
}

export function formatQty(n: number): string {
    return (Math.round(n * 1000) / 1000).toLocaleString("pt-BR", { maximumFractionDigits: 3 });
}

export const qtyWithUnit = (n: number, unit: string) => `${formatQty(n)} ${unit}`;

// ── Estoque ───────────────────────────────────────────────────────────────────────────────────────────────────────────

export type StockLevel = "negativo" | "zerado" | "baixo" | "ok";

export function stockLevel(item: Pick<StockItem, "stockQty" | "minQty">): StockLevel {
    if (item.stockQty < 0) return "negativo";
    if (item.stockQty === 0) return "zerado";
    if (item.minQty > 0 && item.stockQty <= item.minQty) return "baixo";
    return "ok";
}

export const LEVEL_LABELS: Record<StockLevel, string> = { negativo: "Negativo", zerado: "Zerado", baixo: "Abaixo do mínimo", ok: "OK" };

export function stockSummary(items: StockItem[]): { active: number; alerts: number; negative: number; zero: number; low: number } {
    const active = items.filter(i => i.isActive);
    const count = (l: StockLevel) => active.filter(i => stockLevel(i) === l).length;
    const negative = count("negativo");
    const zero = count("zerado");
    const low = count("baixo");
    return { active: active.length, alerts: negative + zero + low, negative, zero, low };
}

const LEVEL_ORDER: Record<StockLevel, number> = { negativo: 0, zerado: 1, baixo: 2, ok: 3 };
const collator = new Intl.Collator("pt-BR", { sensitivity: "base" });

/** Alertas primeiro (negativo, zerado, abaixo do mínimo), depois por nome; inativos no fim. */
export function sortItems(items: StockItem[]): StockItem[] {
    return [...items].sort((a, b) =>
        Number(!a.isActive) - Number(!b.isActive)
        || LEVEL_ORDER[stockLevel(a)] - LEVEL_ORDER[stockLevel(b)]
        || collator.compare(a.name, b.name));
}

export function filterItems(items: StockItem[], f: { kind?: StockKind; search?: string; onlyAlerts?: boolean; includeInactive?: boolean }): StockItem[] {
    const q = norm(f.search);
    return items.filter(i =>
        (f.includeInactive || i.isActive)
        && (!f.kind || i.kind === f.kind)
        && (!f.onlyAlerts || stockLevel(i) !== "ok")
        && (!q || norm(i.name).includes(q)));
}

function norm(s?: string | null): string {
    return (s || "").normalize("NFD").replace(/[̀-ͯ]/g, "").toLowerCase().trim();
}

// ── Em posse (ferramentas) ──────────────────────────────────────────────────────────────────────────────────────────

export type HeldTool = { movement: StockMovement; item: StockItem; days: number };

/** Saídas de ferramenta ainda não devolvidas nem baixadas, das mais antigas para as mais recentes. */
export function heldTools(items: StockItem[], movements: StockMovement[], now: Date = new Date()): HeldTool[] {
    const byId = new Map(items.map(i => [i.id, i]));
    const out: HeldTool[] = [];
    for (const m of movements) {
        if (m.kind !== "saida" || m.closedAt || m.closedAs) continue;
        const item = byId.get(m.itemId);
        if (!item || item.kind !== "ferramenta") continue;
        out.push({ movement: m, item, days: wholeDays(m.movedAt, now) });
    }
    return out.sort((a, b) => a.movement.movedAt.localeCompare(b.movement.movedAt));
}

export function wholeDays(fromIso: string, now: Date): number {
    const from = new Date(fromIso).getTime();
    if (!Number.isFinite(from)) return 0;
    return Math.max(0, Math.floor((now.getTime() - from) / 86400000));
}

export function heldLabel(days: number): string {
    return days <= 0 ? "hoje" : days === 1 ? "há 1 dia" : `há ${days} dias`;
}

/** Quantidade em posse por técnico: "Maria: 2 itens". */
export function heldByTechnician(held: HeldTool[]): { technicianId: string; technicianName: string; items: HeldTool[] }[] {
    const map = new Map<string, { technicianId: string; technicianName: string; items: HeldTool[] }>();
    for (const h of held) {
        const id = h.movement.technicianId ?? "";
        const group = map.get(id) ?? { technicianId: id, technicianName: h.movement.technicianName || "—", items: [] };
        group.items.push(h);
        map.set(id, group);
    }
    return [...map.values()].sort((a, b) => collator.compare(a.technicianName, b.technicianName));
}

// ── Histórico ───────────────────────────────────────────────────────────────────────────────────────────────────────

/** yyyy-MM-dd no fuso do aparelho. */
export function localDay(iso: string): string {
    const d = new Date(iso);
    if (!Number.isFinite(d.getTime())) return "";
    const p = (n: number) => String(n).padStart(2, "0");
    return `${d.getFullYear()}-${p(d.getMonth() + 1)}-${p(d.getDate())}`;
}

export type MovementFilter = { itemId?: string; technicianId?: string; kind?: MovementKind; from?: string; to?: string; search?: string };

/** Mais recentes primeiro. from/to são dias (yyyy-MM-dd), inclusivos. */
export function filterMovements(list: StockMovement[], f: MovementFilter, itemName: (id: string) => string = () => ""): StockMovement[] {
    const q = norm(f.search);
    return list
        .filter(m => {
            if (f.itemId && m.itemId !== f.itemId) return false;
            if (f.technicianId && m.technicianId !== f.technicianId) return false;
            if (f.kind && m.kind !== f.kind) return false;
            const day = localDay(m.movedAt);
            if (f.from && day < f.from) return false;
            if (f.to && day > f.to) return false;
            if (q && !norm([itemName(m.itemId), m.technicianName, m.createdByName, m.note, m.closedNote].filter(Boolean).join(" ")).includes(q)) return false;
            return true;
        })
        .sort((a, b) => b.movedAt.localeCompare(a.movedAt));
}

/** Totais por item no filtro: quanto saiu e quanto entrou. */
export function movementTotals(list: StockMovement[]): { out: number; in: number } {
    let out = 0;
    let into = 0;
    for (const m of list) {
        if (m.kind === "saida") out += m.quantity;
        else if (m.kind === "entrada") into += m.quantity;
    }
    return { out: Math.round(out * 1000) / 1000, in: Math.round(into * 1000) / 1000 };
}

// ── Consumo (insumos com regra de reparos) ───────────────────────────────────────────────────────────────────────

export type OrderLike = {
    technicianId: string;
    date: Date | string;
    equipmentType?: string;
    serviceType?: string;
    repairCode?: string | null;
};

export const hasUsageRule = (item: StockItem) =>
    item.kind === "insumo" && !!(item.usePartCode || item.useEquipment || item.useRepairCodes.length > 0 || item.repairsPerUnit);

/** Rota como o consumo precisa enxergar (subconjunto de Route). */
export type RouteLike = {
    technicianId?: string | null;
    isCanceled?: boolean;
    isDraft?: boolean;
    kind?: string;
    departureDate?: Date | string | null;
    plannedDate?: Date | string | null;
    createdAt?: Date | string | null;
    stops: Array<{ isReallocated?: boolean; parts?: Array<{ code: string; quantity?: number }> }>;
};

/** Data que vale para a rota: saída, senão a data planejada, senão a criação. */
const routeDate = (r: RouteLike): number => {
    const d = r.departureDate ?? r.plannedDate ?? r.createdAt;
    const t = d ? new Date(d).getTime() : NaN;
    return Number.isFinite(t) ? t : 0;
};

/** "a-10 " -> "A-10" (código de peça). */
export const normalizePartCode = (c?: string | null) => (c || "").trim().toUpperCase();

/** Quantas peças com este código o técnico recebeu em rotas (não rascunho, não cancelada) a partir de `since`. */
export function partUses(partCode: string, technicianId: string, since: number, routes: RouteLike[]): number {
    const code = normalizePartCode(partCode);
    if (!code) return 0;
    let total = 0;
    for (const r of routes) {
        if (r.technicianId !== technicianId || r.isCanceled || r.isDraft || r.kind === "delivery" || routeDate(r) < since) continue;
        for (const s of r.stops || []) {
            if (s.isReallocated) continue;
            for (const p of s.parts || []) if (normalizePartCode(p.code) === code) total += Number(p.quantity) > 0 ? Number(p.quantity) : 1;
        }
    }
    return Math.round(total * 1000) / 1000;
}

const normCode = (c?: string | null) => (c || "").trim().toUpperCase();

/** Esta OS "gasta" o insumo? Com códigos configurados vale o código; sem eles vale qualquer reparo Samsung. */
export function matchesUsage(item: Pick<StockItem, "useEquipment" | "useRepairCodes">, order: OrderLike): boolean {
    if (item.useEquipment && order.equipmentType !== item.useEquipment) return false;
    const codes = item.useRepairCodes.map(normCode).filter(Boolean);
    if (codes.length > 0) return codes.includes(normCode(order.repairCode));
    return order.serviceType === "reparo_samsung";
}

export type ConsumptionState = "sem_meta" | "ok" | "atencao" | "trocar";

export type ConsumptionRow = {
    itemId: string;
    itemName: string;
    unit: string;
    technicianId: string;
    technicianName: string;
    lastDeliveryAt: string;
    deliveredQty: number;
    /** Reparos (ou peças lançadas na rota, se o insumo usa código de peça) que contam desde a última entrega. */
    repairs: number;
    /** Reparos que a entrega deveria render (quantidade x reparos por unidade). */
    capacity?: number;
    /** Quantos ainda cabem (negativo = passou do previsto). */
    remaining?: number;
    state: ConsumptionState;
};

export const CONSUMPTION_LABELS: Record<ConsumptionState, string> = {
    sem_meta: "Sem meta",
    ok: "Em dia",
    atencao: "Perto do fim",
    trocar: "Precisa de nova entrega",
};

/** A partir de quanto da meta o aviso "perto do fim" aparece. */
export const CONSUMPTION_WARN_AT = 0.8;

export function consumptionState(repairs: number, capacity?: number): ConsumptionState {
    if (!capacity || capacity <= 0) return "sem_meta";
    if (repairs >= capacity) return "trocar";
    if (repairs >= capacity * CONSUMPTION_WARN_AT) return "atencao";
    return "ok";
}

/** Data da última entrega mais antiga entre os insumos com regra: até onde buscar OS. */
export function consumptionSince(items: StockItem[], movements: StockMovement[]): Date | null {
    const rules = new Set(items.filter(hasUsageRule).map(i => i.id));
    let min: string | null = null;
    for (const r of lastDeliveries(movements, rules).values()) {
        if (min === null || r.movedAt < min) min = r.movedAt;
    }
    return min ? new Date(min) : null;
}

function lastDeliveries(movements: StockMovement[], itemIds: Set<string>): Map<string, StockMovement> {
    const last = new Map<string, StockMovement>();
    for (const m of movements) {
        if (m.kind !== "saida" || !m.technicianId || !itemIds.has(m.itemId)) continue;
        const key = `${m.itemId}|${m.technicianId}`;
        const cur = last.get(key);
        if (!cur || m.movedAt > cur.movedAt) last.set(key, m);
    }
    return last;
}

/**
 * Para cada insumo com regra e cada técnico que recebeu: reparos feitos desde a ÚLTIMA entrega comparados com o que
 * aquela entrega deveria render. Mais urgentes primeiro.
 */
export function consumptionReport(items: StockItem[], movements: StockMovement[], orders: OrderLike[], routes: RouteLike[] = []): ConsumptionRow[] {
    const ruled = items.filter(hasUsageRule);
    const byId = new Map(ruled.map(i => [i.id, i]));
    const rows: ConsumptionRow[] = [];
    for (const m of lastDeliveries(movements, new Set(byId.keys())).values()) {
        const item = byId.get(m.itemId)!;
        const since = new Date(m.movedAt).getTime();
        const repairs = item.usePartCode
            ? partUses(item.usePartCode, m.technicianId!, since, routes)
            : orders.filter(o => o.technicianId === m.technicianId && new Date(o.date).getTime() >= since && matchesUsage(item, o)).length;
        const capacity = item.repairsPerUnit ? Math.round(m.quantity * item.repairsPerUnit * 100) / 100 : undefined;
        rows.push({
            itemId: item.id,
            itemName: item.name,
            unit: item.unit,
            technicianId: m.technicianId!,
            technicianName: m.technicianName || "—",
            lastDeliveryAt: m.movedAt,
            deliveredQty: m.quantity,
            repairs,
            capacity,
            remaining: capacity === undefined ? undefined : Math.round((capacity - repairs) * 100) / 100,
            state: consumptionState(repairs, capacity),
        });
    }
    const ORDER: Record<ConsumptionState, number> = { trocar: 0, atencao: 1, ok: 2, sem_meta: 3 };
    return rows.sort((a, b) =>
        ORDER[a.state] - ORDER[b.state]
        || b.repairs - a.repairs
        || collator.compare(a.technicianName, b.technicianName));
}

/** Resumo do uso da regra, para o cadastro: "TV/AV · códigos A10, A11 · 40 reparos por unidade". */
export function usageRuleLabel(item: Pick<StockItem, "useEquipment" | "useRepairCodes" | "repairsPerUnit"> & { usePartCode?: string }): string {
    const parts: string[] = [];
    if (item.usePartCode) parts.push(`peça ${item.usePartCode} na rota`);
    if (!item.usePartCode && item.useEquipment) parts.push(item.useEquipment);
    if (!item.usePartCode && item.useRepairCodes.length) parts.push(`${item.useRepairCodes.length === 1 ? "código" : "códigos"} ${item.useRepairCodes.join(", ")}`);
    if (item.repairsPerUnit) parts.push(`${formatQty(item.repairsPerUnit)} ${item.usePartCode ? "usos" : "reparos"} por unidade`);
    return parts.join(" · ");
}

/** "a10, A11;  a12" -> ["A10","A11","A12"] (sem repetidos). */
export function parseRepairCodes(text: string): string[] {
    const out: string[] = [];
    for (const c of (text || "").split(/[\s,;]+/)) {
        const code = normCode(c);
        if (code && !out.includes(code)) out.push(code);
    }
    return out;
}

// ── Erros do banco ───────────────────────────────────────────────────────────────────────────────────────────────────

/** Mensagem amigável para as regras do banco (gatilhos ESTOQUE_*). Sem regra conhecida, devolve undefined. */
export function stockErrorMessage(error: unknown): string | undefined {
    const text = String((error as { message?: string } | null)?.message ?? error ?? "");
    if (text.includes("ESTOQUE_ITEM_INATIVO")) return "Este item está desativado. Escolha outro ou fale com o administrador.";
    if (text.includes("ESTOQUE_ITEM_INEXISTENTE")) return "Este item não existe mais.";
    if (text.includes("ESTOQUE_UNIDADE")) return "O item pertence a outra unidade.";
    if (text.includes("ESTOQUE_JA_FECHADA")) return "Esta saída já foi encerrada (devolvida ou baixada).";
    if (text.includes("ESTOQUE_SO_FERRAMENTA")) return "Só ferramenta devolvível pode ser devolvida ou baixada.";
    if (text.includes("ESTOQUE_BAIXA_ADMIN")) return "Só o administrador pode dar baixa.";
    if (text.includes("ESTOQUE_IMUTAVEL")) return "Esta movimentação não pode ser alterada; apague e lance de novo.";
    if (text.includes("stock_items_name_uniq") || /duplicate key.*stock_items/i.test(text)) return "Já existe um item com este nome.";
    if (/stock_movements_item_id_fkey|violates foreign key constraint.*stock_movements/i.test(text)) return "Este item tem histórico de movimentações e não pode ser apagado. Desative-o.";
    return undefined;
}

// ── Planilhas ───────────────────────────────────────────────────────────────────────────────────────────────────────

const LEVEL_TONE: Record<StockLevel, SheetTone> = { negativo: "red", zerado: "red", baixo: "amber", ok: "default" };
const STATE_TONE: Record<ConsumptionState, SheetTone> = { trocar: "red", atencao: "amber", ok: "green", sem_meta: "default" };

function dt(iso?: string): string {
    if (!iso) return "";
    const d = new Date(iso);
    if (!Number.isFinite(d.getTime())) return "";
    const p = (n: number) => String(n).padStart(2, "0");
    return `${p(d.getDate())}/${p(d.getMonth() + 1)}/${d.getFullYear()} ${p(d.getHours())}:${p(d.getMinutes())}`;
}

export function stockSheet(items: StockItem[]): SheetDef {
    return {
        name: "Estoque",
        headers: ["Item", "Tipo", "Unidade", "Estoque atual", "Estoque mínimo", "Situação", "Ativo", "Regra de consumo"],
        widths: [30, 12, 10, 14, 14, 18, 8, 40],
        rows: sortItems(items).map(i => ({
            values: [i.name, kindLabel(i.kind), i.unit, i.stockQty, i.minQty, LEVEL_LABELS[stockLevel(i)], i.isActive ? "Sim" : "Não", usageRuleLabel(i)],
            tone: i.isActive ? LEVEL_TONE[stockLevel(i)] : "default",
        })),
    };
}

export function heldSheet(held: HeldTool[]): SheetDef {
    return {
        name: "Em posse",
        headers: ["Técnico", "Ferramenta", "Quantidade", "Unidade", "Retirada em", "Tempo em posse (dias)", "Observação"],
        widths: [24, 28, 11, 10, 17, 14, 36],
        rows: held.map(h => ({
            values: [h.movement.technicianName ?? "", h.item.name, h.movement.quantity, h.item.unit, dt(h.movement.movedAt), h.days, h.movement.note ?? ""],
            tone: h.days >= 30 ? "amber" : "default",
        })),
    };
}

export function consumptionSheet(rows: ConsumptionRow[]): SheetDef {
    return {
        name: "Consumo",
        headers: ["Técnico", "Insumo", "Última entrega", "Quantidade entregue", "Usos desde a entrega", "Previsto", "Restam", "Situação"],
        widths: [24, 28, 17, 12, 14, 10, 10, 24],
        rows: rows.map(r => ({
            values: [r.technicianName, r.itemName, dt(r.lastDeliveryAt), r.deliveredQty, r.repairs, r.capacity ?? "", r.remaining ?? "", CONSUMPTION_LABELS[r.state]],
            tone: STATE_TONE[r.state],
        })),
    };
}

export function movementsSheet(list: StockMovement[], itemName: (id: string) => string, itemUnit: (id: string) => string): SheetDef {
    return {
        name: "Histórico",
        headers: ["Data", "Movimento", "Item", "Quantidade", "Unidade", "Técnico", "Observação", "Situação", "Encerrada em", "Registrado por"],
        widths: [17, 11, 28, 11, 9, 24, 36, 22, 17, 20],
        rows: list.map(m => ({
            values: [
                dt(m.movedAt), movementLabel(m), itemName(m.itemId), m.quantity, itemUnit(m.itemId), m.technicianName ?? "", m.note ?? "",
                m.closedAs ? closedLabel(m.closedAs) : "", dt(m.closedAt), m.createdByName ?? "",
            ],
            tone: m.closedAs === "baixada" ? "red" : m.kind === "entrada" ? "green" : "default",
        })),
    };
}
