// Envio da confirmação de visita pela API do Chatwoot. SÓ para código de servidor (rotas /api):
// o token de acesso nunca pode ir para o navegador. O fetch é injetável para testar sem rede.

import { CHATWOOT_TEMPLATE_NAME, chatwootTemplateContent } from "./routeConfirmation";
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

/** Envia o modelo de agendamento para o celular (DDD + número). Usa a conversa em aberto da caixa; sem ela, abre uma. */
export async function sendVisitTemplate(
    config: ChatwootConfig,
    input: { phone: string; name: string; variables: [string, string, string] },
    fetchImpl: Fetch = fetch,
): Promise<{ conversationId: number }> {
    const phone = config.testPhone ?? input.phone;
    const { contactId, sourceId } = await findOrCreateContact(config, fetchImpl, phone, config.testPhone ? "Teste SmartOS" : input.name);
    const message = {
        content: chatwootTemplateContent(input.variables),
        template_params: {
            name: config.templateName,
            category: "UTILITY",
            language: config.language,
            // Formato simples {"1": ...}: é o das versões antigas, e as novas convertem sozinhas.
            processed_params: { "1": input.variables[0], "2": input.variables[1], "3": input.variables[2] },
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
