import { supabase } from "@/lib/supabase";
import type { ClosedAs, MovementKind, RequestStatus, StockEquipment, StockItem, StockKind, StockMovement, StockRequest } from "@/lib/stock";

export type StockItemInput = Omit<StockItem, "id" | "stockQty">;

/** id opcional: o celular gera o id antes de enviar, assim reenviar a mesma saída (fila offline) não duplica. */
export type MovementInput = {
  id?: string;
  itemId: string;
  kind: MovementKind;
  quantity: number;
  technicianId?: string;
  technicianName?: string;
  note?: string;
  /** Quando aconteceu (ISO). Padrão: agora. */
  movedAt?: string;
  createdByName?: string;
};

const clean = (s?: string) => (s || "").replace(/\s+/g, " ").trim();
const num = (v: any) => Number(v) || 0;

const itemFromDb = (r: any): StockItem => ({
  id: r.id,
  name: r.name,
  kind: (r.kind === "ferramenta" ? "ferramenta" : "insumo") as StockKind,
  unit: r.unit || "un",
  stockQty: num(r.stock_qty),
  minQty: num(r.min_qty),
  isActive: r.is_active !== false,
  useEquipment: (r.use_equipment === "TV/AV" || r.use_equipment === "DA" ? r.use_equipment : undefined) as StockEquipment | undefined,
  useRepairCodes: Array.isArray(r.use_repair_codes) ? r.use_repair_codes : [],
  repairsPerUnit: r.repairs_per_unit != null ? num(r.repairs_per_unit) : undefined,
  usePartCode: typeof r.use_part_code === "string" && r.use_part_code.trim() ? r.use_part_code.trim() : undefined,
  notes: r.notes ?? undefined,
});

const itemToDb = (i: StockItemInput) => ({
  name: clean(i.name),
  kind: i.kind,
  unit: clean(i.unit) || "un",
  min_qty: i.minQty || 0,
  is_active: i.isActive,
  // A regra de consumo só vale para insumo.
  use_equipment: i.kind === "insumo" ? i.useEquipment ?? null : null,
  use_repair_codes: i.kind === "insumo" ? i.useRepairCodes : [],
  repairs_per_unit: i.kind === "insumo" ? i.repairsPerUnit ?? null : null,
  // Só vai ao banco quando em uso (ou para limpar, com ""): assim o cadastro continua salvando antes da migration 42.
  ...(i.kind !== "insumo" ? (i.usePartCode !== undefined ? { use_part_code: null } : {}) : i.usePartCode === undefined ? {} : { use_part_code: i.usePartCode.trim().toUpperCase() || null }),
  notes: i.notes?.trim() || null,
});

const movementFromDb = (r: any): StockMovement => ({
  id: r.id,
  itemId: r.item_id,
  kind: (r.kind === "entrada" || r.kind === "ajuste" ? r.kind : "saida") as MovementKind,
  quantity: num(r.quantity),
  technicianId: r.technician_id ?? undefined,
  technicianName: r.technician_name ?? undefined,
  note: r.note ?? undefined,
  movedAt: r.moved_at,
  closedAt: r.closed_at ?? undefined,
  closedAs: (r.closed_as === "devolvida" || r.closed_as === "baixada" ? r.closed_as : undefined) as ClosedAs | undefined,
  closedNote: r.closed_note ?? undefined,
  closedByName: r.closed_by_name ?? undefined,
  createdBy: r.created_by ?? undefined,
  createdByName: r.created_by_name ?? undefined,
});

const requestFromDb = (r: any): StockRequest => ({
  id: r.id,
  itemId: r.item_id,
  quantity: num(r.quantity),
  technicianId: r.technician_id,
  technicianName: r.technician_name ?? undefined,
  note: r.note ?? undefined,
  requestedAt: r.requested_at,
  status: (["atendida", "recusada", "cancelada"].includes(r.status) ? r.status : "pendente") as RequestStatus,
  handledAt: r.handled_at ?? undefined,
  handledByName: r.handled_by_name ?? undefined,
  handledNote: r.handled_note ?? undefined,
  deliveredQty: r.delivered_qty != null ? num(r.delivered_qty) : undefined,
});

/** id gerado no aparelho: reenviar a mesma solicitação (fila offline) não duplica. */
export type RequestInput = {
  id?: string;
  itemId: string;
  quantity: number;
  technicianId: string;
  technicianName?: string;
  note?: string;
  requestedAt?: string;
};

export const isAlreadySaved = (error: any) => error?.code === "23505";

// .select('id'): o Supabase devolve sucesso mesmo quando o RLS barra a escrita (0 linhas); aqui isso vira erro.
async function write(table: string, run: (q: any) => any, message: string): Promise<void> {
  const { data, error } = await run(supabase.from(table)).select("id");
  if (error) throw error;
  if (!data || data.length === 0) throw new Error(message);
}

export const stockService = {
  async getItems(unidadeId?: string | null): Promise<StockItem[]> {
    let query = supabase.from("stock_items").select("*").order("name", { ascending: true });
    if (unidadeId) query = query.eq("unidade_id", unidadeId);
    const { data, error } = await query;
    if (error) throw error;
    return (data || []).map(itemFromDb);
  },

  // unidadeId: obrigatório na prática pro master (o gatilho do banco só preenche a unidade de quem não é master).
  async createItem(input: StockItemInput, unidadeId?: string | null): Promise<string> {
    const { data, error } = await supabase
      .from("stock_items")
      .insert({ ...itemToDb(input), ...(unidadeId ? { unidade_id: unidadeId } : {}) } as any)
      .select("id")
      .single();
    if (error) throw error;
    return data.id;
  },

  async updateItem(id: string, input: StockItemInput): Promise<void> {
    await write("stock_items", q => q.update(itemToDb(input) as any).eq("id", id), "A alteração não foi salva (sem permissão ou item removido).");
  },

  async removeItem(id: string): Promise<void> {
    await write("stock_items", q => q.delete().eq("id", id), "O item não foi apagado (sem permissão ou já removido).");
  },

  /**
   * Movimentações, das mais recentes para as mais antigas. Admin recebe todas da unidade; o técnico só as dele (RLS).
   * `since`: só de uma data em diante (o histórico do painel é filtrado por período).
   */
  async getMovements(unidadeId?: string | null, opts?: { technicianId?: string; since?: Date; limit?: number }): Promise<StockMovement[]> {
    const step = 1000;
    const max = opts?.limit ?? 5000;
    const all: any[] = [];
    // O servidor limita cada resposta a 1000 linhas: pagina pra não cortar em silêncio.
    for (let from = 0; from < max; from += step) {
      let query = supabase.from("stock_movements").select("*").order("moved_at", { ascending: false }).order("id", { ascending: true }).range(from, Math.min(from + step, max) - 1);
      if (unidadeId) query = query.eq("unidade_id", unidadeId);
      if (opts?.technicianId) query = query.eq("technician_id", opts.technicianId);
      if (opts?.since) query = query.gte("moved_at", opts.since.toISOString());
      const { data, error } = await query;
      if (error) throw error;
      all.push(...(data || []));
      if (!data || data.length < step) break;
    }
    return all.map(movementFromDb);
  },

  /** Saídas de ferramenta ainda em aberto (em posse), de qualquer data. */
  async getOpenLoans(unidadeId?: string | null, technicianId?: string): Promise<StockMovement[]> {
    let query = supabase.from("stock_movements").select("*").eq("kind", "saida").is("closed_at", null).order("moved_at", { ascending: true }).limit(1000);
    if (unidadeId) query = query.eq("unidade_id", unidadeId);
    if (technicianId) query = query.eq("technician_id", technicianId);
    const { data, error } = await query;
    if (error) throw error;
    return (data || []).map(movementFromDb);
  },

  // Reenviar o mesmo id (a resposta se perdeu) não duplica: a chave primária recusa e isso conta como já gravado.
  async createMovement(input: MovementInput, unidadeId?: string | null): Promise<string> {
    const { data, error } = await supabase
      .from("stock_movements")
      .insert({
        ...(input.id ? { id: input.id } : {}),
        item_id: input.itemId,
        kind: input.kind,
        quantity: input.quantity,
        technician_id: input.technicianId || null,
        technician_name: clean(input.technicianName) || null,
        note: input.note?.trim() || null,
        ...(input.movedAt ? { moved_at: input.movedAt } : {}),
        created_by_name: input.createdByName || null,
        ...(unidadeId ? { unidade_id: unidadeId } : {}),
      } as any)
      .select("id")
      .single();
    if (error) {
      if (input.id && isAlreadySaved(error)) return input.id;
      throw error;
    }
    return data.id;
  },

  /**
   * Devolve (volta ao estoque) ou dá baixa (perdida/danificada) numa saída de ferramenta.
   * Repetir o pedido (fila offline reenviando) não dá erro: se a saída já está encerrada, vale como feito.
   */
  async closeMovement(id: string, closedAs: ClosedAs, opts?: { closedAt?: string; note?: string; byName?: string }): Promise<void> {
    const { data, error } = await supabase
      .from("stock_movements")
      .update({
        closed_as: closedAs,
        closed_at: opts?.closedAt ?? new Date().toISOString(),
        closed_note: opts?.note?.trim() || null,
        closed_by_name: opts?.byName || null,
      } as any)
      .eq("id", id)
      .is("closed_at", null)
      .select("id");
    if (error) throw error;
    if (data && data.length > 0) return;
    const { data: current, error: readError } = await supabase.from("stock_movements").select("id, closed_at").eq("id", id).maybeSingle();
    if (readError) throw readError;
    if (current?.closed_at) return;
    throw new Error("Não foi possível encerrar a saída (sem permissão ou registro removido).");
  },

  async removeMovement(id: string): Promise<void> {
    await write("stock_movements", q => q.delete().eq("id", id), "O lançamento não foi apagado (sem permissão ou já removido).");
  },

  // ── Solicitações ────────────────────────────────────────────────────────────────────────────────────────────────────

  /** Admin recebe todas da unidade; o técnico só as dele (RLS). Mais recentes primeiro. */
  async getRequests(unidadeId?: string | null, opts?: { technicianId?: string; limit?: number }): Promise<StockRequest[]> {
    let query = supabase.from("stock_requests").select("*").order("requested_at", { ascending: false }).limit(opts?.limit ?? 500);
    if (unidadeId) query = query.eq("unidade_id", unidadeId);
    if (opts?.technicianId) query = query.eq("technician_id", opts.technicianId);
    const { data, error } = await query;
    if (error) throw error;
    return (data || []).map(requestFromDb);
  },

  async createRequest(input: RequestInput, unidadeId?: string | null): Promise<string> {
    const { data, error } = await supabase
      .from("stock_requests")
      .insert({
        ...(input.id ? { id: input.id } : {}),
        item_id: input.itemId,
        quantity: input.quantity,
        technician_id: input.technicianId,
        technician_name: clean(input.technicianName) || null,
        note: input.note?.trim() || null,
        ...(input.requestedAt ? { requested_at: input.requestedAt } : {}),
        ...(unidadeId ? { unidade_id: unidadeId } : {}),
      } as any)
      .select("id")
      .single();
    if (error) {
      if (input.id && isAlreadySaved(error)) return input.id;
      throw error;
    }
    return data.id;
  },

  /** O técnico desiste de um pedido que ainda está pendente. Repetir não dá erro. */
  async cancelRequest(id: string): Promise<void> {
    const { data, error } = await supabase
      .from("stock_requests")
      .update({ status: "cancelada", handled_at: new Date().toISOString() } as any)
      .eq("id", id)
      .eq("status", "pendente")
      .select("id");
    if (error) throw error;
    if (data && data.length > 0) return;
    const { data: current, error: readError } = await supabase.from("stock_requests").select("id, status").eq("id", id).maybeSingle();
    if (readError) throw readError;
    if (current?.status === "cancelada") return;
    throw new Error("Não foi possível cancelar: o pedido já foi tratado ou não existe mais.");
  },

  /** Admin: marca como entregue (depois de registrar a saída) ou recusada. Só mexe no que ainda está pendente. */
  async resolveRequest(id: string, status: "atendida" | "recusada", opts: { byName?: string; note?: string; deliveredQty?: number }): Promise<void> {
    const { data, error } = await supabase
      .from("stock_requests")
      .update({
        status,
        handled_at: new Date().toISOString(),
        handled_by_name: opts.byName || null,
        handled_note: opts.note?.trim() || null,
        delivered_qty: status === "atendida" ? opts.deliveredQty ?? null : null,
      } as any)
      .eq("id", id)
      .eq("status", "pendente")
      .select("id");
    if (error) throw error;
    if (data && data.length > 0) return;
    const { data: current, error: readError } = await supabase.from("stock_requests").select("id, status").eq("id", id).maybeSingle();
    if (readError) throw readError;
    if (current && current.status === status) return;
    throw new Error("Este pedido já foi tratado (ou cancelado pelo técnico).");
  },

  async removeRequest(id: string): Promise<void> {
    await write("stock_requests", q => q.delete().eq("id", id), "O pedido não foi apagado (sem permissão ou já removido).");
  },
};
