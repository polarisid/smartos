import { supabase } from "@/lib/supabase";
import type { OsTreatment, TreatmentKind } from "@/lib/osTracking";

export type NewOsTreatment = {
  osNumber: string;
  kind: TreatmentKind;
  note?: string;
  /** "yyyy-MM-dd" */
  nextContactDate?: string;
  createdByName?: string;
};

const fromRow = (r: any): OsTreatment => ({
  id: r.id,
  osNumber: r.os_number,
  kind: r.kind,
  note: r.note ?? undefined,
  nextContactDate: r.next_contact_date ? String(r.next_contact_date).slice(0, 10) : undefined,
  createdAt: new Date(r.created_at),
  createdByName: r.created_by_name ?? undefined,
});

export const osTreatmentService = {
  /** Tratativas recentes da unidade (do mais novo para o mais antigo): basta para as OS ainda abertas. */
  async getRecent(unidadeId?: string | null, days = 180): Promise<OsTreatment[]> {
    const since = new Date(Date.now() - days * 86_400_000).toISOString();
    const out: OsTreatment[] = [];
    // Em páginas: o Supabase devolve no máximo 1000 linhas por consulta.
    for (let from = 0; ; from += 1000) {
      let query = supabase.from("os_treatments").select("*").gte("created_at", since).order("created_at", { ascending: false }).range(from, from + 999);
      if (unidadeId) query = query.eq("unidade_id", unidadeId);
      const { data, error } = await query;
      if (error) throw error;
      out.push(...(data || []).map(fromRow));
      if (!data || data.length < 1000) break;
    }
    return out;
  },

  // unidadeId: obrigatório na prática pro master (o gatilho do banco só preenche a unidade de quem não é master).
  async create(input: NewOsTreatment, unidadeId?: string | null): Promise<OsTreatment> {
    const { data, error } = await supabase
      .from("os_treatments")
      .insert({
        os_number: input.osNumber.replace(/\s/g, ""),
        kind: input.kind,
        note: input.note?.trim() || null,
        next_contact_date: input.nextContactDate || null,
        created_by_name: input.createdByName || null,
        ...(unidadeId ? { unidade_id: unidadeId } : {}),
      } as any)
      .select("*")
      .single();
    if (error) throw error;
    return fromRow(data);
  },

  async remove(id: string): Promise<void> {
    const { data, error } = await supabase.from("os_treatments").delete().eq("id", id).select("id");
    if (error) throw error;
    if (!data || data.length === 0) throw new Error("A tratativa não foi apagada (sem permissão ou já removida).");
  },
};
