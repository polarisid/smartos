// Resposta do cliente à confirmação de visita (aviso "message_created" do Chatwoot). Só lógica pura, para testar à parte.

import { samePhone } from "./chatwoot";
import { markMessageConfirmed } from "./routeConfirmation";
import type { RouteStop } from "./data";

export type ReplyKind = "confirmed" | "replied";

const plain = (v: string) => String(v ?? "").normalize("NFD").replace(/[̀-ͯ]/g, "").toLowerCase().replace(/[^a-z0-9 ]+/g, " ").replace(/\s+/g, " ").trim();

/** Palavras que, sozinhas ou no começo, confirmam. "sim, mas..." e "nao posso" não confirmam. */
const YES = ["sim", "s", "confirmar", "confirmo", "confirmado", "confirmada", "confirma", "ok", "okay", "pode ser", "pode vir", "certo", "combinado", "estarei", "estaremos", "beleza", "blz", "positivo", "tudo certo", "ta certo", "sim confirmo", "sim confirmado", "sim pode vir", "confirmar visita", "confirmar agendamento"];
const NO = /\b(nao|n|nunca|cancel\w*|remarc\w*|reagend\w*|outro dia|outra data|mudar|trocar|impossivel|viajando|ausente|sem ninguem|ninguem)\b/;

/**
 * Classifica o texto da resposta. Botão "Confirmar" do modelo chega como texto do botão.
 * Na dúvida não confirma: vira "respondida" e alguém lê no Chatwoot.
 */
export function classifyReply(text: string): ReplyKind | null {
    const t = plain(text);
    if (!t) return null;
    if (NO.test(t)) return "replied";
    if (t.length <= 40 && YES.includes(t)) return "confirmed";
    if (t.length <= 60 && /^(sim|confirm\w*|ok)\b/.test(t) && !/\b(mas|porem|so que|entretanto)\b/.test(t)) return "confirmed";
    return "replied";
}

export type IncomingReply = { inboxId: number; phone: string; text: string; conversationId: number | null };

/**
 * Lê o aviso do Chatwoot. Só interessa mensagem recebida (incoming) do contato; o resto devolve null.
 * O texto do botão pode vir em content ou em content_attributes.
 */
export function parseIncoming(payload: any): IncomingReply | null {
    if (!payload || payload.event !== "message_created") return null;
    const type = payload.message_type;
    if (type !== "incoming" && type !== 0) return null;
    if (payload.private) return null;
    const inboxId = Number(payload.inbox?.id ?? payload.conversation?.inbox_id);
    const phone = String(payload.sender?.phone_number || payload.conversation?.meta?.sender?.phone_number || payload.conversation?.contact_inbox?.source_id || "");
    const attrs = payload.content_attributes || {};
    const text = String(payload.content || attrs.button_text || attrs.text || attrs.payload || "").trim();
    if (!inboxId || !phone.replace(/\D/g, "") || !text) return null;
    const conversationId = Number(payload.conversation?.id) || null;
    return { inboxId, phone, text, conversationId };
}

export type ConfirmationRow = { id: string; phone: string; status: string; test: boolean; service_order: string; unidade_id: string; sent_at: string };

/** Envio mais recente para este celular (linhas já vêm da mesma caixa, mais novas primeiro). Confirmada não volta atrás. */
export function pickConfirmation(rows: ConfirmationRow[], phone: string): ConfirmationRow | null {
    return rows.find(r => samePhone(r.phone, phone)) ?? null;
}

/** Status novo da linha: confirmada fica confirmada; senão vale a classificação desta resposta. */
export function nextStatus(current: string, kind: ReplyKind): "confirmed" | "replied" {
    return current === "confirmed" ? "confirmed" : kind;
}

/** Marca como confirmada a parada da OS. Devolve null se nada mudou. */
export function confirmStopInList(stops: RouteStop[], serviceOrder: string): RouteStop[] | null {
    let changed = false;
    const next = stops.map(s => {
        if (String(s.serviceOrder).trim() !== serviceOrder) return s;
        const updated = markMessageConfirmed(s);
        if (updated !== s) changed = true;
        return updated;
    });
    return changed ? next : null;
}
