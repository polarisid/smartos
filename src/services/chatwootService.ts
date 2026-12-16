import { supabase } from "@/lib/supabase";
import { call } from "@/services/externalOrderService";
import type { VisitKind } from "@/lib/routeConfirmation";

/** Um envio da confirmação de visita e a resposta do cliente (preenchida pelo aviso do Chatwoot). */
export type VisitConfirmation = {
  phone: string; status: "sent" | "confirmed" | "replied"; test: boolean;
  replyText: string | null; repliedAt: string | null; sentAt: string; campaignId: string | null;
};

export type VisitCampaignStatus = { campaignId: string; status: string; final: boolean; summary: string };

export type VisitChatMessage = { id: number; at: string; from: "cliente" | "empresa"; author: string | null; text: string; status?: "enviada" | "entregue" | "lida" | "falhou"; visit?: boolean; options?: string[]; pending?: boolean };
export type VisitConversation = { conversationId: number | null; phone?: string; test?: boolean; link?: string; messages: VisitChatMessage[]; code?: string };

export const chatwootService = {
  /** Dá para enviar direto por esta unidade? testPhone preenchido = modo de teste. via = API de campanhas ou Chatwoot direto. */
  async status(unidadeId?: string | null): Promise<{ configured: boolean; reason: "server" | "no_unit" | "no_inbox" | null; testPhone: string | null; testPhones?: string[]; via?: "campaign" | "chatwoot"; keySource?: "unit" | "server" | null }> {
    return call(`/api/chatwoot/send${unidadeId ? `?unidadeId=${encodeURIComponent(unidadeId)}` : ""}`);
  },

  /** Envia o modelo de agendamento. unidadeId só é necessário para o master. Pela API de campanhas vem o campaignId. */
  async sendVisit(input: { serviceOrder: string; phone: string; date: string; period: string; kind?: VisitKind; customerName?: string; unidadeId?: string | null }): Promise<{ conversationId?: number; campaignId?: string; duplicated?: boolean; test: boolean }> {
    return call("/api/chatwoot/send", { method: "POST", body: JSON.stringify(input) });
  },

  /** Situação do envio pela API de campanhas (consultar no máximo a cada 30 s). */
  async campaignStatus(campaignId: string, unidadeId?: string | null): Promise<VisitCampaignStatus> {
    return call(`/api/chatwoot/campaign?id=${encodeURIComponent(campaignId)}${unidadeId ? `&unidadeId=${encodeURIComponent(unidadeId)}` : ""}`);
  },

  /** Mini chat: a conversa no Chatwoot de quem recebeu a confirmação desta OS (só leitura). */
  async conversation(serviceOrder: string, unidadeId?: string | null): Promise<VisitConversation> {
    return call(`/api/chatwoot/conversation?os=${encodeURIComponent(serviceOrder)}${unidadeId ? `&unidadeId=${encodeURIComponent(unidadeId)}` : ""}`);
  },

  /** Envios desta OS (mais novos primeiro), com a resposta do cliente quando houver. */
  async confirmations(serviceOrder: string, unidadeId?: string | null): Promise<VisitConfirmation[]> {
    let query = supabase.from("visit_confirmations")
      .select("phone, status, test, reply_text, replied_at, sent_at, campaign_id")
      .eq("service_order", serviceOrder).order("sent_at", { ascending: false }).limit(10);
    if (unidadeId) query = query.eq("unidade_id", unidadeId);
    const { data, error } = await query;
    if (error) throw error;
    return (data || []).map((r: any) => ({
      phone: r.phone, status: r.status, test: !!r.test, replyText: r.reply_text, repliedAt: r.replied_at, sentAt: r.sent_at, campaignId: r.campaign_id,
    }));
  },

  /** Chave da API de campanhas da unidade: só diz se há e o final dela. */
  async getUnitKey(unidadeId?: string | null): Promise<{ configured: boolean; hint: string | null; updatedAt: string | null; serverKey: boolean }> {
    return call(`/api/chatwoot/key${unidadeId ? `?unidadeId=${encodeURIComponent(unidadeId)}` : ""}`);
  },

  /** Confere a chave na API e salva para a unidade. Vazia = remove. */
  async setUnitKey(apiKey: string, unidadeId?: string | null): Promise<{ configured: boolean; hint: string | null; inboxId?: number | null; inboxVisible?: boolean | null; inboxes?: { id: number; name: string; simulated: boolean }[] }> {
    return call("/api/chatwoot/key", { method: "PUT", body: JSON.stringify({ apiKey, ...(unidadeId ? { unidadeId } : {}) }) });
  },
};
