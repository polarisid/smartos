import { supabase } from "@/lib/supabase";
import type { QuoteItem } from "@/lib/quotePdf";
import type { QuoteEditLog, QuotePayment, QuoteStatus } from "@/lib/quotes";

/** Tudo que o PDF do orçamento usa (menos o centro de reparo, que vem das configurações da unidade). */
export type QuoteSnapshot = {
  symptom?: string;
  accessory?: string;
  defectFound?: string;
  serviceDescription?: string;
  observations?: string;
  completionTime?: string;
  items: QuoteItem[];
  discount: number;
  /** Lançamento rápido (ex.: taxa de visita): sem orçamento formal, não tem PDF. */
  quick?: boolean;
  /** Histórico das alterações de itens depois que o orçamento foi salvo (as últimas). */
  edits?: QuoteEditLog[];
};

export type Quote = {
  id: string;
  createdAt: Date;
  createdByName?: string;
  osNumber?: string;
  clientName: string;
  clientCpf?: string;
  clientNumber?: string;
  totalAmount: number;
  status: QuoteStatus;
  decidedAt?: Date;
  decidedByName?: string;
  rejectReason?: string;
  payments: QuotePayment[];
  snapshot: QuoteSnapshot;
};

export type NewQuote = {
  osNumber?: string;
  clientName: string;
  clientCpf?: string;
  clientNumber?: string;
  totalAmount: number;
  snapshot: QuoteSnapshot;
  createdByName?: string;
  /** Lançamento rápido já nasce aprovado e, se já recebido, com o pagamento lançado. */
  status?: QuoteStatus;
  payments?: QuotePayment[];
};

/** Orçamento de uma OS como o técnico enxerga: só situação, total e itens (sem CPF, pagamentos nem histórico). */
export type OsQuote = {
  id: string;
  createdAt: Date;
  clientName: string;
  totalAmount: number;
  status: QuoteStatus;
  rejectReason?: string;
  items: QuoteItem[];
  discount: number;
};

/** Preço de uma peça nos orçamentos já gerados (agregado por código; ver migration 61). */
export type PartPriceStats = {
  code: string;
  avgValue: number;
  minValue: number;
  maxValue: number;
  uses: number;
  lastValue: number;
  lastDescription?: string;
  lastAt?: Date;
};

/** Mesma normalização do banco: maiúsculo e sem espaços. */
export const normalizePartCode = (code: string) => code.replace(/\s+/g, "").toUpperCase();

const fromRow = (r: any): Quote => ({
  id: r.id,
  createdAt: new Date(r.created_at),
  createdByName: r.created_by_name ?? undefined,
  osNumber: r.os_number ?? undefined,
  clientName: r.client_name,
  clientCpf: r.client_cpf ?? undefined,
  clientNumber: r.client_number ?? undefined,
  totalAmount: Number(r.total_amount) || 0,
  status: (r.status as QuoteStatus) || "pendente",
  decidedAt: r.decided_at ? new Date(r.decided_at) : undefined,
  decidedByName: r.decided_by_name ?? undefined,
  rejectReason: r.reject_reason ?? undefined,
  payments: Array.isArray(r.payments) ? r.payments : [],
  snapshot: { items: [], discount: 0, ...(r.data || {}) },
});

export const quoteService = {
  async getAll(unidadeId?: string | null): Promise<Quote[]> {
    let query = supabase.from("quotes").select("*").order("created_at", { ascending: false });
    if (unidadeId) query = query.eq("unidade_id", unidadeId);
    const { data, error } = await query;
    if (error) throw error;
    return (data || []).map(fromRow);
  },

  /** Orçamentos gerados no SmartOS para a OS (consulta liberada ao técnico; ver migration 47). */
  async getForOs(osNumber: string): Promise<OsQuote[]> {
    const os = osNumber.trim();
    if (!os) return [];
    const { data, error } = await supabase.rpc("os_quotes", { p_os_number: os });
    if (error) throw error;
    return ((data as any[]) || []).map(r => ({
      id: r.id,
      createdAt: new Date(r.created_at),
      clientName: r.client_name,
      totalAmount: Number(r.total_amount) || 0,
      status: (r.status as QuoteStatus) || "pendente",
      rejectReason: r.reject_reason ?? undefined,
      items: Array.isArray(r.items) ? r.items : [],
      discount: Number(r.discount) || 0,
    }));
  },

  /** Média/mín/máx/último valor de cada código de peça usado nos orçamentos da unidade, indexado pelo código normalizado. */
  async getPartPrices(unidadeId?: string | null): Promise<Map<string, PartPriceStats>> {
    const { data, error } = await supabase.rpc("quote_part_prices", { p_unidade_id: unidadeId || null } as any);
    if (error) throw error;
    const map = new Map<string, PartPriceStats>();
    for (const r of (data as any[]) || []) {
      map.set(r.code, {
        code: r.code,
        avgValue: Number(r.avg_value) || 0,
        minValue: Number(r.min_value) || 0,
        maxValue: Number(r.max_value) || 0,
        uses: Number(r.uses) || 0,
        lastValue: Number(r.last_value) || 0,
        lastDescription: r.last_description ?? undefined,
        lastAt: r.last_at ? new Date(r.last_at) : undefined,
      });
    }
    return map;
  },

  // unidadeId: obrigatório na prática pro master (o gatilho do banco só preenche a unidade de quem não é master).
  async create(input: NewQuote, unidadeId?: string | null): Promise<Quote> {
    const { data, error } = await supabase
      .from("quotes")
      .insert({
        os_number: input.osNumber?.trim() || null,
        client_name: input.clientName,
        client_cpf: input.clientCpf || null,
        client_number: input.clientNumber || null,
        total_amount: input.totalAmount,
        created_by_name: input.createdByName || null,
        data: input.snapshot,
        ...(input.status && input.status !== "pendente"
          ? { status: input.status, decided_at: new Date().toISOString(), decided_by_name: input.createdByName || null }
          : {}),
        ...(input.payments?.length ? { payments: input.payments } : {}),
        ...(unidadeId ? { unidade_id: unidadeId } : {}),
      } as any)
      .select("*")
      .single();
    if (error) throw error;
    return fromRow(data);
  },

  async setOsNumber(id: string, osNumber: string | null): Promise<void> {
    await this.update(id, { os_number: osNumber?.trim() || null });
  },

  async setStatus(id: string, status: QuoteStatus, decidedByName?: string, rejectReason?: string): Promise<void> {
    await this.update(id, {
      status,
      decided_at: status === "pendente" ? null : new Date().toISOString(),
      decided_by_name: status === "pendente" ? null : decidedByName || null,
      reject_reason: status === "reprovado" ? rejectReason?.trim() || null : null,
    });
  },

  async setPayments(id: string, payments: QuotePayment[]): Promise<void> {
    await this.update(id, { payments });
  },

  // Itens, desconto e total mudam juntos numa única escrita, para o total nunca ficar diferente dos itens.
  async setItems(id: string, snapshot: QuoteSnapshot, totalAmount: number): Promise<void> {
    await this.update(id, { data: snapshot, total_amount: totalAmount });
  },

  async remove(id: string): Promise<void> {
    const { data, error } = await supabase.from("quotes").delete().eq("id", id).select("id");
    if (error) throw error;
    if (!data || data.length === 0) throw new Error("O orçamento não foi apagado (sem permissão ou já removido).");
  },

  // .select('id'): o Supabase devolve sucesso mesmo quando o RLS barra a escrita (0 linhas); aqui isso vira erro.
  async update(id: string, patch: Record<string, unknown>): Promise<void> {
    const { data, error } = await supabase.from("quotes").update(patch as any).eq("id", id).select("id");
    if (error) throw error;
    if (!data || data.length === 0) throw new Error("A alteração não foi salva (sem permissão ou orçamento removido).");
  },
};
