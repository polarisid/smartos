import { supabase } from "@/lib/supabase";
import type { OpenOrder } from "@/lib/externalOrders";
import type { RouteStop } from "@/lib/data";

export type OsPhone = { telefone: string | null; telefones: string[]; status?: string; manual?: string | null };

/** Erro de uma chamada às rotas /api/external-orders (o código diz se a integração está desligada ou a unidade sem vínculo). */
export class ExternalOrderError extends Error {
  constructor(message: string, public code?: string, public status?: number) { super(message); }
}

/** Chamada autenticada a uma rota /api do SmartOS. */
export async function call<T>(url: string, init?: RequestInit): Promise<T> {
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

  /** Descrição do defeito da OS no outro sistema (null quando não há). unidadeId só é necessário para o master. */
  async getDefect(osNumber: string, unidadeId?: string | null): Promise<string | null> {
    const { defect } = await call<{ defect: string | null }>("/api/external-orders/defect", {
      method: "POST",
      body: JSON.stringify({ osNumber, ...(unidadeId ? { unidadeId } : {}) }),
    });
    return defect;
  },

  /** Adiciona (ou remove, com phone null) o celular de uma OS sem número na base. Só admin/master. */
  async setManualPhone(serviceOrder: string, phone: string | null, unidadeId?: string | null): Promise<void> {
    await call("/api/external-orders/phones/manual", {
      method: "POST",
      body: JSON.stringify({ serviceOrder, phone, ...(unidadeId ? { unidadeId } : {}) }),
    });
  },

  /** OS abertas no outro sistema (admin/master). Com withStops, vem também a parada pronta de cada OS (para montar rota). */
  async getOpenOrders(unidadeId?: string | null, opts?: { withStops?: boolean }): Promise<{ orders: OpenOrder[]; stops?: Record<string, RouteStop>; /** Resultado de guardar os telefones na cópia local (null = falhou). */ cache?: { saved: number; closed: number } | null; fetchedAt: string }> {
    const q = new URLSearchParams();
    if (unidadeId) q.set("unidadeId", unidadeId);
    if (opts?.withStops) q.set("stops", "1");
    const qs = q.toString();
    return call(`/api/external-orders/open${qs ? `?${qs}` : ""}`);
  },
};
