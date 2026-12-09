import { supabase } from "@/lib/supabase";
import type { ChecklistExtra, ChecklistPhase, ChecklistSlot, VehicleChecklist } from "@/lib/vehicleChecklist";

// id opcional: o celular gera o id antes de enviar, assim reenviar o mesmo checklist (fila offline) não duplica.
export type ChecklistInput = Omit<VehicleChecklist, "id" | "createdAt" | "createdBy"> & { id?: string };

const BUCKET = "vehicle-checklist-photos";

const fromDb = (row: any): VehicleChecklist => ({
  id: row.id,
  vehicleId: row.vehicle_id,
  kmLogId: row.km_log_id,
  phase: row.phase as ChecklistPhase,
  odometerKm: row.odometer_km ?? undefined,
  photos: (row.photos ?? {}) as Partial<Record<ChecklistSlot, string>>,
  extras: (Array.isArray(row.extras) ? row.extras : []) as ChecklistExtra[],
  notes: row.notes ?? undefined,
  capturedAt: row.captured_at,
  createdBy: row.created_by ?? undefined,
  createdByName: row.created_by_name ?? undefined,
  createdAt: row.created_at ?? undefined,
});

// 23505 = violação de unicidade: esse checklist (ou o desta fase do uso) já está salvo.
const isAlreadySaved = (error: any) => error?.code === "23505";

export const vehicleChecklistService = {
  /**
   * Unidade do veículo. Quem não é master não tem unidade "ativa" na tela (activeUnidadeId vem vazio), mas a pasta das fotos
   * precisa ser a unidade dele: a política do bucket recusa qualquer outra.
   */
  async unidadeOfVehicle(vehicleId: string): Promise<string | null> {
    const { data, error } = await supabase.from("vehicles").select("unidade_id").eq("id", vehicleId).maybeSingle();
    if (error) throw error;
    return (data as { unidade_id?: string | null } | null)?.unidade_id ?? null;
  },

  /** Envia uma foto e devolve o caminho. Reenviar a mesma (fila offline) não é erro. */
  async uploadPhoto(file: Blob, path: string): Promise<string> {
    const { error } = await supabase.storage.from(BUCKET).upload(path, file, { contentType: file.type || "image/jpeg", upsert: false });
    if (error && !/already exists|duplicate/i.test(error.message)) throw error;
    return path;
  },

  async create(data: ChecklistInput, unidadeId?: string | null): Promise<string> {
    const { data: row, error } = await supabase
      .from("vehicle_checklists")
      .insert({
        ...(data.id ? { id: data.id } : {}),
        vehicle_id: data.vehicleId,
        km_log_id: data.kmLogId,
        phase: data.phase,
        odometer_km: data.odometerKm ?? null,
        photos: data.photos,
        extras: data.extras,
        notes: data.notes || null,
        captured_at: data.capturedAt || new Date().toISOString(),
        created_by_name: data.createdByName || null,
        ...(unidadeId ? { unidade_id: unidadeId } : {}),
      } as any)
      .select("id")
      .single();
    if (error) {
      if (isAlreadySaved(error)) return data.id ?? "";
      throw error;
    }
    return row.id;
  },

  /** Checklists, dos mais recentes para os mais antigos. */
  async getAll(unidadeId?: string | null, opts?: { vehicleId?: string; limit?: number }): Promise<VehicleChecklist[]> {
    let query = supabase.from("vehicle_checklists").select("*").order("captured_at", { ascending: false }).limit(opts?.limit ?? 400);
    if (unidadeId) query = query.eq("unidade_id", unidadeId);
    if (opts?.vehicleId) query = query.eq("vehicle_id", opts.vehicleId);
    const { data, error } = await query;
    if (error) throw error;
    return (data || []).map(fromDb);
  },

  // Link temporário (1 h): o bucket é privado.
  async photoUrl(path: string): Promise<string> {
    const { data, error } = await supabase.storage.from(BUCKET).createSignedUrl(path, 3600);
    if (error || !data?.signedUrl) throw error || new Error("Não foi possível abrir a foto.");
    return data.signedUrl;
  },
};
