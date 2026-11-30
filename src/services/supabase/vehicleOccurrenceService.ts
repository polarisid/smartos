import { supabase } from "@/lib/supabase";
import type { OccurrenceCategory, OccurrenceSeverity, OccurrenceStatus, VehicleOccurrence } from "@/lib/vehicleOccurrences";
import { cleanDescription } from "@/lib/vehicleOccurrences";

// id opcional: o celular gera o id antes de enviar, assim reenviar a mesma ocorrência (fila offline) não duplica.
export type OccurrenceInput = Omit<VehicleOccurrence, "id" | "status" | "resolutionNote" | "resolvedAt" | "resolvedByName" | "createdBy"> & { id?: string };

const CATEGORIES: OccurrenceCategory[] = ["avaria", "acidente", "mecanico", "pneu", "multa", "limpeza", "outro"];
const SEVERITIES: OccurrenceSeverity[] = ["baixa", "media", "alta"];
const STATUSES: OccurrenceStatus[] = ["aberta", "em_analise", "resolvida"];

const fromDb = (r: any): VehicleOccurrence => ({
  id: r.id,
  vehicleId: r.vehicle_id,
  kmLogId: r.km_log_id ?? undefined,
  category: CATEGORIES.includes(r.category) ? r.category : "outro",
  severity: SEVERITIES.includes(r.severity) ? r.severity : "baixa",
  description: r.description,
  odometerKm: r.odometer_km ?? undefined,
  occurredAt: r.occurred_at,
  status: STATUSES.includes(r.status) ? r.status : "aberta",
  resolutionNote: r.resolution_note ?? undefined,
  resolvedAt: r.resolved_at ?? undefined,
  resolvedByName: r.resolved_by_name ?? undefined,
  createdBy: r.created_by ?? undefined,
  createdByName: r.created_by_name ?? undefined,
});

export const isAlreadySaved = (error: any) => error?.code === "23505";

// .select('id'): o Supabase devolve sucesso mesmo quando o RLS barra a escrita (0 linhas); aqui isso vira erro.
async function write(run: (q: any) => any, message: string): Promise<void> {
  const { data, error } = await run(supabase.from("vehicle_occurrences")).select("id");
  if (error) throw error;
  if (!data || data.length === 0) throw new Error(message);
}

export const vehicleOccurrenceService = {
  /** Ocorrências, das mais recentes para as mais antigas. O motorista só recebe as que ele mesmo registrou (RLS). */
  async getAll(unidadeId?: string | null, opts?: { vehicleId?: string; limit?: number }): Promise<VehicleOccurrence[]> {
    let query = supabase.from("vehicle_occurrences").select("*").order("occurred_at", { ascending: false }).limit(opts?.limit ?? 500);
    if (unidadeId) query = query.eq("unidade_id", unidadeId);
    if (opts?.vehicleId) query = query.eq("vehicle_id", opts.vehicleId);
    const { data, error } = await query;
    if (error) throw error;
    return (data || []).map(fromDb);
  },

  async create(input: OccurrenceInput, unidadeId?: string | null): Promise<string> {
    const { data, error } = await supabase
      .from("vehicle_occurrences")
      .insert({
        ...(input.id ? { id: input.id } : {}),
        vehicle_id: input.vehicleId,
        km_log_id: input.kmLogId || null,
        category: input.category,
        severity: input.severity,
        description: cleanDescription(input.description),
        odometer_km: input.odometerKm ?? null,
        occurred_at: input.occurredAt,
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

  /** Admin: muda a situação e anota a solução. Ao resolver, guarda quando e por quem; ao reabrir, limpa. */
  async setStatus(id: string, status: OccurrenceStatus, opts?: { note?: string; byName?: string }): Promise<void> {
    const resolved = status === "resolvida";
    await write(
      q => q.update({
        status,
        resolution_note: opts?.note?.trim() || null,
        resolved_at: resolved ? new Date().toISOString() : null,
        resolved_by_name: resolved ? opts?.byName || null : null,
      } as any).eq("id", id),
      "A alteração não foi salva (sem permissão ou ocorrência removida).",
    );
  },

  async remove(id: string): Promise<void> {
    await write(q => q.delete().eq("id", id), "A ocorrência não foi apagada (sem permissão ou já removida).");
  },
};
