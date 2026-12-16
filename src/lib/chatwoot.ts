// Envio da confirmação de visita pela API do Chatwoot. SÓ para código de servidor (rotas /api):
// o token de acesso nunca pode ir para o navegador. O fetch é injetável para testar sem rede.

import { CHATWOOT_TEMPLATE_NAME, COLLECTION_TEMPLATE_NAMES, chatwootTemplateContent, sameTemplateName, templateVariables, unpackPeriod, type VisitKind } from "./routeConfirmation";
import { parseTestPhones } from "./campaigns";

export type ChatwootServer = { url: string; accountId: string; token: string; templateName: string; language: string; testPhone: string | null; testPhones: string[] };
/** Servidor + caixa de WhatsApp da unidade que está enviando. */
export type ChatwootConfig = ChatwootServer & { inboxId: number };

/** Configuração pelas variáveis de ambiente. Null = falta algo (ou o endereço não é seguro). */
export function chatwootConfig(env: Record<string, string | undefined>): ChatwootServer | null {
    const accountId = (env.CHATWOOT_ACCOUNT_ID || "").trim();
    const token = (env.CHATWOOT_API_TOKEN || "").trim();
    if (!/^\d+$/.test(accountId) || !token) return null;
    let url: URL;
    try { url = new URL((env.CHATWOOT_URL || "").trim()); } catch { return null; }
    // O token vai no cabeçalho: só por https (http apenas para teste na própria máquina).
    if (url.protocol !== "https:" && !(url.protocol === "http:" && ["localhost", "127.0.0.1"].includes(url.hostname))) return null;
    // Modo de teste: tudo vai para o(s) celular(es) de teste. Preenchido mas inválido = desligado (nunca cai no cliente sem querer).
    // O envio direto pelo Chatwoot manda só para o primeiro; a API de campanhas manda para todos.
    const testPhones = parseTestPhones(env.CHATWOOT_TEST_PHONE);
    if (testPhones === undefined) return null;
    const testPhone = testPhones[0] ?? null;
    return {
        testPhone, testPhones,
        url: url.origin, accountId, token,
        templateName: (env.CHATWOOT_TEMPLATE_NAME || "").trim() || CHATWOOT_TEMPLATE_NAME,
        language: (env.CHATWOOT_TEMPLATE_LANGUAGE || "").trim() || "pt_BR",
    };
}

/** `maybeSent` = o pedido de envio saiu mas não houve resposta clara: conferir no Chatwoot antes de repetir. */
export class ChatwootError extends Error {
    constructor(message: string, public maybeSent = false) { super(message); }
}

/** Mesmo celular, com ou sem o 55 e com ou sem o 9 (o WhatsApp às vezes registra o número sem ele). */
export function samePhone(a: string, b: string): boolean {
    const key = (v: string) => {
        let d = String(v || "").replace(/\D/g, "");
        if (d.length >= 12 && d.startsWith("55")) d = d.slice(2);
        return d.length >= 10 ? d.slice(0, 2) + d.slice(-8) : "";
    };
    return !!key(a) && key(a) === key(b);
}

type Fetch = (url: string, init?: any) => Promise<{ ok: boolean; status: number; json: () => Promise<any> }>;

async function request(config: ChatwootConfig, fetchImpl: Fetch, path: string, body?: unknown, sending = false): Promise<any> {
    let res: Awaited<ReturnType<Fetch>>;
    try {
        res = await fetchImpl(`${config.url}/api/v1/accounts/${config.accountId}${path}`, {
            method: body ? "POST" : "GET",
            headers: { "Content-Type": "application/json", api_access_token: config.token },
            ...(body ? { body: JSON.stringify(body) } : {}),
            signal: AbortSignal.timeout(15000),
            cache: "no-store",
        });
    } catch {
        throw new ChatwootError("O Chatwoot não respondeu.", sending);
    }
    const data = await res.json().catch(() => null);
    if (!res.ok) {
        const detail = data?.message || data?.error || (Array.isArray(data?.errors) ? data.errors.join(", ") : "");
        const message = res.status === 401 ? "O Chatwoot recusou o token de acesso (ou o usuário não tem permissão)."
            : `O Chatwoot recusou o pedido (${res.status}${detail ? `: ${String(detail).slice(0, 200)}` : ""}).`;
        throw new ChatwootError(message, sending && res.status >= 500);
    }
    return data;
}

const list = (data: any): any[] => (Array.isArray(data) ? data : Array.isArray(data?.payload) ? data.payload : []);

const sourceIdIn = (contact: any, inboxId: number): string | undefined =>
    contact?.contact_inboxes?.find((ci: any) => Number(ci?.inbox?.id) === inboxId)?.source_id;

/** Acha (ou cria) o contato do celular e a ligação dele com a caixa do WhatsApp. */
async function findOrCreateContact(config: ChatwootConfig, fetchImpl: Fetch, phone: string, name: string): Promise<{ contactId: number; sourceId: string }> {
    const found = list(await request(config, fetchImpl, `/contacts/search?q=${phone.slice(-8)}`)).filter(c => samePhone(c?.phone_number, phone));
    const contact = found.find(c => sourceIdIn(c, config.inboxId)) ?? found[0];
    const digits = `55${phone}`;
    if (!contact) {
        const created = await request(config, fetchImpl, "/contacts", { inbox_id: config.inboxId, name: name || `+${digits}`, phone_number: `+${digits}`, source_id: digits });
        const contactId = created?.payload?.contact?.id ?? created?.payload?.id ?? created?.id;
        if (!contactId) throw new ChatwootError("O Chatwoot não devolveu o contato criado.");
        return { contactId, sourceId: created?.payload?.contact_inbox?.source_id || digits };
    }
    const existing = sourceIdIn(contact, config.inboxId);
    if (existing) return { contactId: contact.id, sourceId: existing };
    const linked = await request(config, fetchImpl, `/contacts/${contact.id}/contact_inboxes`, { inbox_id: config.inboxId, source_id: digits });
    return { contactId: contact.id, sourceId: linked?.source_id || digits };
}

/** Nome do modelo de coleta/troca aprovado na caixa da unidade. */
async function collectionTemplateName(config: ChatwootConfig, fetchImpl: Fetch): Promise<string> {
    const inbox = await request(config, fetchImpl, `/inboxes/${config.inboxId}`);
    const approved = (Array.isArray(inbox?.message_templates) ? inbox.message_templates : []).filter((t: any) =>
        String(t?.status || "").toUpperCase() === "APPROVED" && (!t?.language || t.language === config.language));
    for (const wanted of COLLECTION_TEMPLATE_NAMES) {
        const found = approved.find((t: any) => sameTemplateName(t?.name, wanted));
        if (found) return String(found.name);
    }
    throw new ChatwootError("O modelo de coleta/troca não está aprovado na caixa de WhatsApp desta unidade.");
}

/** Envia o modelo de agendamento (visita ou coleta/troca) para o celular. Usa a conversa em aberto da caixa; sem ela, abre uma. */
export async function sendVisitTemplate(
    config: ChatwootConfig,
    input: { phone: string; name: string; kind?: VisitKind; variables: [string, string, string] },
    fetchImpl: Fetch = fetch,
): Promise<{ conversationId: number }> {
    const kind = input.kind ?? "visita";
    // Antes de criar contato ou conversa: sem o modelo na caixa, não mexe em nada.
    const templateName = kind === "coleta" ? await collectionTemplateName(config, fetchImpl) : config.templateName;
    const phone = config.testPhone ?? input.phone;
    const { contactId, sourceId } = await findOrCreateContact(config, fetchImpl, phone, config.testPhone ? "Teste SmartOS" : input.name);
    const message = {
        content: chatwootTemplateContent(input.variables, kind),
        template_params: {
            name: templateName,
            category: "UTILITY",
            language: config.language,
            // Formato simples {"1": ...}: é o das versões antigas, e as novas convertem sozinhas.
            processed_params: Object.fromEntries(templateVariables(kind, input.variables).map((value, i) => [String(i + 1), value])),
        },
    };
    const open = list(await request(config, fetchImpl, `/contacts/${contactId}/conversations`))
        .find(c => Number(c?.inbox_id) === config.inboxId && c?.status !== "resolved");
    if (open) {
        await request(config, fetchImpl, `/conversations/${open.id}/messages`, { ...message, message_type: "outgoing" }, true);
        return { conversationId: open.id };
    }
    const created = await request(config, fetchImpl, "/conversations", { source_id: sourceId, inbox_id: config.inboxId, contact_id: contactId, status: "open", message }, true);
    return { conversationId: created?.id };
}

// ---------------------------------------------------------------------------------------------------------------
// Mini chat: leitura da conversa do cliente na caixa da unidade (só leitura; notas internas não aparecem).

/** status: entrega no WhatsApp (mensagens da empresa). visit: é o modelo de confirmação de visita enviado pelo SmartOS. options: botões do robô. */
export type ChatMessage = {
    id: number; at: string; from: "cliente" | "empresa"; author: string | null; text: string;
    status?: "enviada" | "entregue" | "lida" | "falhou"; visit?: boolean; options?: string[];
    /** Envio registrado no SmartOS que ainda não aparece no Chatwoot (a API de campanhas só grava lá quando o cliente responde). */
    pending?: boolean;
};

const DELIVERY: Record<string, ChatMessage["status"]> = { sent: "enviada", delivered: "entregue", read: "lida", failed: "falhou" };

const ATTACHMENT_LABEL: Record<string, string> = { image: "foto", audio: "áudio", video: "vídeo", file: "arquivo", location: "localização", contact: "contato" };

/** Mensagens do Chatwoot como linhas do mini chat, da mais antiga para a mais nova. Ignora notas internas e avisos do sistema. */
export function toChatMessages(raw: any): ChatMessage[] {
    return list(raw)
        .filter(m => !m?.private && (m?.message_type === 0 || m?.message_type === 1 || m?.message_type === 3 || m?.message_type === "incoming" || m?.message_type === "outgoing" || m?.message_type === "template"))
        .map(m => {
            const incoming = m.message_type === 0 || m.message_type === "incoming";
            const files = (Array.isArray(m.attachments) ? m.attachments : []).map((a: any) => `[${ATTACHMENT_LABEL[a?.file_type] || "anexo"}]`);
            // A assinatura "**Nome**:" que o Chatwoot põe no começo sai: o nome já aparece embaixo do balão.
            const body = String(m.content ?? "").trim().replace(/^\*\*([^*\n]{1,80})\*\*:\s*/, "");
            const signed = String(m.content ?? "").trim().match(/^\*\*([^*\n]{1,80})\*\*:/)?.[1]?.trim();
            const text = [body, ...files].filter(Boolean).join(" ");
            const seconds = Number(m.created_at);
            return {
                id: Number(m.id),
                at: Number.isFinite(seconds) && seconds > 0 ? new Date(seconds * 1000).toISOString() : String(m.created_at ?? ""),
                from: incoming ? "cliente" as const : "empresa" as const,
                author: incoming ? null : (m.sender?.available_name || m.sender?.name || signed || null),
                text,
                ...(!incoming && DELIVERY[m.status] ? { status: DELIVERY[m.status] } : {}),
                ...(!incoming && /^Confirmação de visita/i.test(String(m.content_attributes?.campaign_name ?? "")) ? { visit: true } : {}),
                ...(Array.isArray(m.content_attributes?.items) && m.content_attributes.items.length
                    ? { options: m.content_attributes.items.map((i: any) => String(i?.title ?? "").trim()).filter(Boolean).slice(0, 10) } : {}),
            };
        })
        .filter(m => m.text && Number.isFinite(m.id))
        .sort((a, b) => a.at.localeCompare(b.at) || a.id - b.id);
}

/**
 * Conversa do celular na caixa da unidade. Só vale uma conversa desse contato nessa caixa: um número de conversa
 * gravado antes (`preferId`) é usado se for uma delas; senão, a mais recente. Null = ainda não há conversa.
 */
export async function findVisitConversation(config: ChatwootConfig, phone: string, preferId: number | null, fetchImpl: Fetch = fetch): Promise<number | null> {
    const contacts = list(await request(config, fetchImpl, `/contacts/search?q=${encodeURIComponent(phone.slice(-8))}`)).filter(c => samePhone(c?.phone_number, phone));
    const ids: Array<{ id: number; last: number }> = [];
    for (const c of contacts.slice(0, 3)) {
        for (const conv of list(await request(config, fetchImpl, `/contacts/${c.id}/conversations`))) {
            if (Number(conv?.inbox_id) === config.inboxId) ids.push({ id: Number(conv.id), last: Number(conv.last_activity_at ?? conv.timestamp ?? conv.created_at ?? 0) });
        }
    }
    if (preferId && ids.some(c => c.id === preferId)) return preferId;
    ids.sort((a, b) => b.last - a.last || b.id - a.id);
    return ids[0]?.id ?? null;
}

/** Últimas mensagens da conversa (o Chatwoot devolve as mais recentes). */
export async function conversationMessages(config: ChatwootConfig, conversationId: number, fetchImpl: Fetch = fetch): Promise<ChatMessage[]> {
    return toChatMessages(await request(config, fetchImpl, `/conversations/${conversationId}/messages`));
}

/**
 * Junta ao mini chat o envio registrado no SmartOS. A API de campanhas só grava a mensagem na conversa do Chatwoot
 * quando o cliente responde; até lá, a confirmação aparece a partir do nosso registro (marcada como `pending`).
 * Se a mensagem já está no Chatwoot (pela campanha ou pelo envio direto), só a marca como confirmação de visita.
 */
export function withVisitSend(messages: ChatMessage[], send: { os: string; date: string | null; period: string | null; sentAt: string } | null): ChatMessage[] {
    if (!send) return messages;
    const sentMs = Date.parse(send.sentAt);
    const { kind, period } = unpackPeriod(send.period);
    const looksLikeIt = (text: string) => kind === "coleta"
        ? text.includes("coleta/troca está agendada") && (!send.date || text.includes(send.date))
        : text.includes(`OS ${send.os}`) && text.includes("Para confirmar");
    const isOurs = (m: ChatMessage) => m.from === "empresa" && (m.visit || looksLikeIt(m.text));
    const out = messages.map(m => (isOurs(m) ? { ...m, visit: true } : m));
    // A mesma confirmação já está lá (o Chatwoot grava com a hora do envio; folga de 2 min).
    if (out.some(m => isOurs(m) && Number.isFinite(sentMs) && Date.parse(m.at) >= sentMs - 120000)) return out;
    const pending: ChatMessage = {
        id: 0, at: send.sentAt, from: "empresa", author: null, visit: true, pending: true,
        text: chatwootTemplateContent([send.os, send.date || "(data)", period || "(período)"], kind),
    };
    return [...out, pending].sort((a, b) => a.at.localeCompare(b.at) || a.id - b.id);
}
