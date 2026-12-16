import { supabase } from "@/lib/supabase";
import type { OsSchedule } from "@/lib/osSchedules";

export type NewOsSchedule = {
  osNumber: string;
  /** "yyyy-MM-dd" */
  day: string;
  turn?: string;
  clientName?: string;
  city?: string;
  neighborhood?: string;
  note?: string;
  createdByName?: string;
};

const fromRow = (r: any): OsSchedule => ({
  id: r.id,
  osNumber: r.os_number,
  day: String(r.scheduled_day).slice(0, 10),
  turn: r.turn ?? undefined,
  clientName: r.client_name ?? undefined,
  city: r.city ?? undefined,
  neighborhood: r.neighborhood ?? undefined,
  note: r.note ?? undefined,
  createdAt: new Date(r.created_at),
  createdByName: r.created_by_name ?? undefined,
});

export const SCHEDULES_KEY = "os-schedules";

export const osScheduleService = {
  /** Programações a partir de `fromDay` ("yyyy-MM-dd"), em ordem de dia. */
  async getFrom(fromDay: string, unidadeId?: string | null): Promise<OsSchedule[]> {
    const out: OsSchedule[] = [];
    // Em páginas: o Supabase devolve no máximo 1000 linhas por consulta.
    for (let from = 0; ; from += 1000) {
      let query = supabase.from("os_schedules").select("*").gte("scheduled_day", fromDay).order("scheduled_day").range(from, from + 999);
      if (unidadeId) query = query.eq("unidade_id", unidadeId);
      const { data, error } = await query;
      if (error) throw error;
      out.push(...(data || []).map(fromRow));
      if (!data || data.length < 1000) break;
    }
    return out;
  },

  // unidadeId: obrigatório na prática pro master (o gatilho do banco só preenche a unidade de quem não é master).
  async create(input: NewOsSchedule, unidadeId?: string | null): Promise<OsSchedule> {
    const { data, error } = await supabase
      .from("os_schedules")
      .insert({
        os_number: input.osNumber.replace(/\s/g, ""),
        scheduled_day: input.day,
        turn: input.turn?.trim() || null,
        client_name: input.clientName?.trim() || null,
        city: input.city?.trim() || null,
        neighborhood: input.neighborhood?.trim() || null,
        note: input.note?.trim() || null,
        created_by_name: input.createdByName || null,
        ...(unidadeId ? { unidade_id: unidadeId } : {}),
      } as any)
      .select("*")
      .single();
    if (error) throw error;
    return fromRow(data);
  },

  // .select('id'): o Supabase devolve sucesso mesmo quando o RLS barra a escrita (0 linhas); aqui isso vira erro.
  async remove(id: string): Promise<void> {
    const { data, error } = await supabase.from("os_schedules").delete().eq("id", id).select("id");
    if (error) throw error;
    if (!data || data.length === 0) throw new Error("A programação não foi apagada (sem permissão ou já removida).");
  },
};
