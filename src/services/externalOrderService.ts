import { supabase } from "@/lib/supabase";
import type { OpenOrder } from "@/lib/externalOrders";

export type OsPhone = { telefone: string | null; telefones: string[]; status?: string };

/** Erro de uma chamada às rotas /api/external-orders (o código diz se a integração está desligada ou a unidade sem vínculo). */
export class ExternalOrderError extends Error {
  constructor(message: string, public code?: string, public status?: number) { super(message); }
}

async function call<T>(url: string, init?: RequestInit): Promise<T> {
  const { data: { session } } = await supabase.auth.getSession();
  const res = await fetch(url, {
    ...init,
    headers: { "Content-Type": "application/json", Authorization: `Bearer ${session?.access_token || ""}`, ...(init?.headers || {}) },
  });
  const body = await res.json().catch(() => ({}));
  if (!res.ok) throw new ExternalOrderError(body.error || "Falha ao consultar o outro sistema.", body.code, res.status);
  return body as T;
}

export const externalOrderService = {
  /** Telefone das OS informadas (até 50), lido do outro sistema. unidadeId só é necessário para o master. */
  async getPhones(osNumbers: string[], unidadeId?: string | null): Promise<Record<string, OsPhone>> {
    const { phones } = await call<{ phones: Record<string, OsPhone> }>("/api/external-orders/phones", {
      method: "POST",
      body: JSON.stringify({ osNumbers, ...(unidadeId ? { unidadeId } : {}) }),
    });
    return phones;
  },

  /** OS abertas no outro sistema (admin/master). */
  async getOpenOrders(unidadeId?: string | null): Promise<{ orders: OpenOrder[]; fetchedAt: string }> {
    return call(`/api/external-orders/open${unidadeId ? `?unidadeId=${encodeURIComponent(unidadeId)}` : ""}`);
  },
};
