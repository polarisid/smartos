// Envio da confirmação de visita pela API de campanhas de WhatsApp (disparos sobre o Chatwoot).
// SÓ para código de servidor (rotas /api): a chave nunca pode ir para o navegador nem para o log.
// fetch e espera são injetáveis para testar sem rede.

import { CHATWOOT_TEMPLATE_NAME, COLLECTION_TEMPLATE_NAMES, sameTemplateName, templateVariables, type VisitKind } from "./routeConfirmation";

export const CAMPAIGNS_DEFAULT_URL = "https://campanhas.allybot.com.br/api/v1";

export type CampaignServer = { url: string; apiKey: string; templateName: string; language: string;
    /** Primeiro celular de teste (null = envio de verdade). */
    testPhone: string | null;
    /** Todos os celulares de teste: no teste, a mensagem vai para cada um deles. */
    testPhones: string[];
};

/**
 * Celulares de teste (DDD + número), separados por vírgula, ponto e vírgula ou barra.
 * Vazio = []; algum preenchido mas inválido = undefined (desliga o envio: nunca cai no cliente sem querer).
 */
export function parseTestPhones(raw: string | undefined): string[] | undefined {
    const parts = (raw || "").split(/[,;/]/).map(p => p.trim()).filter(Boolean);
    const phones: string[] = [];
    for (const part of parts) {
        const d = part.replace(/\D/g, "");
        const phone = d.length === 13 && d.startsWith("55") ? d.slice(2) : d;
        if (phone.length !== 11) return undefined;
        if (!phones.includes(phone)) phones.push(phone);
    }
    return phones;
}

/** Primeiro celular de teste. Vazio = null; inválido = undefined. */
export function parseTestPhone(raw: string | undefined): string | null | undefined {
    const phones = parseTestPhones(raw);
    return phones === undefined ? undefined : phones[0] ?? null;
}

/**
 * Configuração pelas variáveis de ambiente. `unitKey` = chave da unidade (tem prioridade sobre DISPAROS_API_KEY).
 * Null = sem chave (ou algo inválido): o envio usa o Chatwoot direto, se houver.
 */
export function campaignConfig(env: Record<string, string | undefined>, unitKey?: string | null): CampaignServer | null {
    const apiKey = (unitKey || "").trim() || (env.DISPAROS_API_KEY || "").trim();
    if (!apiKey) return null;
    let url: URL;
    try { url = new URL((env.DISPAROS_API_URL || "").trim() || CAMPAIGNS_DEFAULT_URL); } catch { return null; }
    if (url.protocol !== "https:" && !(url.protocol === "http:" && ["localhost", "127.0.0.1"].includes(url.hostname))) return null;
    const testPhones = parseTestPhones(env.CHATWOOT_TEST_PHONE);
    if (testPhones === undefined) return null;
    return {
        apiKey, testPhones, testPhone: testPhones[0] ?? null,
        url: url.href.replace(/\/+$/, ""),
        templateName: (env.CHATWOOT_TEMPLATE_NAME || "").trim() || CHATWOOT_TEMPLATE_NAME,
        language: (env.CHATWOOT_TEMPLATE_LANGUAGE || "").trim() || "pt_BR",
    };
}

/** Mensagem para quem opera, pelo `code` da API (nunca pelo texto dela). */
const MESSAGES: Record<string, string> = {
    INVALID_API_KEY: "A chave da API de campanhas foi recusada (ausente, errada ou trocada por uma nova).",
    API_KEY_REVOKED: "A chave da API de campanhas foi revogada: o dono dela saiu da conta. Gere outra na aba API.",
    INBOX_NOT_VISIBLE: "O dono da chave não enxerga a caixa de WhatsApp desta unidade. Confira a caixa em Presets.",
    TEMPLATE_NOT_FOUND: "O modelo de agendamento não está aprovado nesta caixa (ou o idioma não confere).",
    TEMPLATE_AMBIGUOUS: "O modelo existe em mais de um idioma: informe CHATWOOT_TEMPLATE_LANGUAGE.",
    INVALID_VARIABLE: "Um dos valores da mensagem (OS, data ou período) não é aceito pelo WhatsApp.",
    VARIABLE_WITHOUT_ORIGIN: "O modelo pede mais variáveis do que o SmartOS envia.",
    EMPTY_AUDIENCE: "O número não pode receber a mensagem: inválido, bloqueado no Chatwoot ou descadastrado.",
    RATE_LIMITED: "Muitos envios em pouco tempo. Espere um minuto e tente de novo.",
    CHATWOOT_UNAVAILABLE: "A API de campanhas não conseguiu falar com o Chatwoot agora. Tente de novo em instantes.",
    STORAGE_UNAVAILABLE: "A API de campanhas está indisponível agora. Tente de novo mais tarde.",
    CAMPAIGN_NOT_FOUND: "Campanha não encontrada.",
};

/** `maybeSent` = o pedido saiu mas não houve resposta clara. Com externalId, repetir é seguro (não duplica). */
export class CampaignError extends Error {
    constructor(message: string, public code: string, public status = 0, public maybeSent = false) { super(message); }
}

type Fetch = (url: string, init?: any) => Promise<{ ok: boolean; status: number; headers?: { get(name: string): string | null }; json: () => Promise<any> }>;
type Sleep = (ms: number) => Promise<void>;
export type CampaignDeps = { fetchImpl?: Fetch; sleep?: Sleep };

const defaultSleep: Sleep = ms => new Promise(r => setTimeout(r, ms));
/** Tentativas ao todo (1 + 2 repetições) e teto de espera, para caber no tempo da rota. */
const ATTEMPTS = 3;
const MAX_WAIT_MS = 20000;

async function request(config: CampaignServer, path: string, deps: CampaignDeps, body?: unknown): Promise<{ status: number; data: any }> {
    const fetchImpl = deps.fetchImpl ?? (fetch as unknown as Fetch);
    const sleep = deps.sleep ?? defaultSleep;
    let last: CampaignError | null = null;
    for (let attempt = 0; attempt < ATTEMPTS; attempt++) {
        if (attempt > 0) {
            const retryAfter = Number(last?.code === "RATE_LIMITED" ? (last as any).retryAfter : NaN);
            const wait = Number.isFinite(retryAfter) && retryAfter > 0 ? retryAfter * 1000 : 1000 * 2 ** attempt;
            if (wait > MAX_WAIT_MS) break;
            await sleep(wait);
        }
        let res: Awaited<ReturnType<Fetch>>;
        try {
            res = await fetchImpl(`${config.url}${path}`, {
                method: body ? "POST" : "GET",
                headers: { "Content-Type": "application/json", "X-API-Key": config.apiKey },
                ...(body ? { body: JSON.stringify(body) } : {}),
                signal: AbortSignal.timeout(20000),
                cache: "no-store",
            });
        } catch {
            last = new CampaignError("A API de campanhas não respondeu.", "NETWORK", 0, !!body);
            continue;
        }
        const data = await res.json().catch(() => null);
        if (res.ok) return { status: res.status, data };
        const code = String(data?.error?.code || `HTTP_${res.status}`);
        // Erro 5xx num envio: a API pode ter criado a campanha antes de falhar (repetir com o mesmo externalId é seguro).
        const error = new CampaignError(MESSAGES[code] || `A API de campanhas recusou o pedido (${res.status} ${code}).`, code, res.status, !!body && res.status >= 500);
        if (res.status === 429) (error as any).retryAfter = Number(res.headers?.get("Retry-After"));
        // 4xx (fora 429) não se repete: o corpo precisa ser corrigido antes.
        if (res.status !== 429 && res.status !== 503) throw error;
        last = error;
    }
    throw last ?? new CampaignError("A API de campanhas não respondeu.", "NETWORK");
}

export type CampaignTemplate = { name: string; language: string; headerType: string; variablesCount: number; status?: string };

/** Cache curto da lista de modelos por caixa (a API pede para descobrir em vez de fixar sem conferir). */
const templateCache = new Map<string, { at: number; list: CampaignTemplate[] }>();
const TEMPLATE_TTL_MS = 5 * 60 * 1000;

export async function inboxTemplates(config: CampaignServer, inboxId: number, deps: CampaignDeps = {}): Promise<CampaignTemplate[]> {
    // A chave entra na chave do cache: unidades com contas diferentes podem ter caixas de mesmo número.
    const key = `${config.apiKey}|${config.url}|${inboxId}`;
    const hit = templateCache.get(key);
    if (hit && Date.now() - hit.at < TEMPLATE_TTL_MS) return hit.list;
    const { data } = await request(config, `/integrations/inboxes/${inboxId}/templates`, deps);
    const list: CampaignTemplate[] = Array.isArray(data) ? data : [];
    templateCache.set(key, { at: Date.now(), list });
    return list;
}

export function clearTemplateCache() { templateCache.clear(); }

export type CampaignInbox = { id: number; name: string; phoneNumber?: string; simulated?: boolean };

/** Caixas que o dono da chave enxerga. Serve também para conferir uma chave antes de salvar. */
export async function listInboxes(config: CampaignServer, deps: CampaignDeps = {}): Promise<CampaignInbox[]> {
    const { data } = await request(config, "/integrations/inboxes", deps);
    return Array.isArray(data) ? data : [];
}

/** Final da chave para mostrar na tela (nunca a chave inteira). */
export function keyHint(apiKey: string): string {
    const k = String(apiKey || "").trim();
    return k.length >= 8 ? `…${k.slice(-4)}` : "";
}

/** Uma linha só (regra da Meta: sem quebra de linha, tab nem 5+ espaços seguidos). */
const oneLine = (v: string) => String(v ?? "").replace(/\s+/g, " ").trim();

/** Id estável do evento: a mesma confirmação (unidade, OS, celular, data e período) nunca vira duas campanhas. */
export function visitExternalId(input: { unidadeId: string; serviceOrder: string; phone: string; date: string; period: string }): string {
    const raw = ["visita", input.unidadeId, input.serviceOrder, input.phone, input.date, input.period].map(oneLine).join("|");
    const slug = raw.normalize("NFD").replace(/[̀-ͯ]/g, "").replace(/[^\w|/-]+/g, "-");
    return slug.length <= 120 ? slug : slug.slice(0, 120);
}

export type CampaignSent = { campaignId: string; status: string; duplicated: boolean; externalId: string };

/** Envia o modelo de agendamento para um celular (DDD + número) como uma campanha de um contato só. */
export async function sendVisitCampaign(
    config: CampaignServer,
    input: { inboxId: number; unidadeId: string; phone: string; name: string; kind?: VisitKind; variables: [string, string, string] },
    deps: CampaignDeps = {},
): Promise<CampaignSent> {
    const kind = input.kind ?? "visita";
    const collection = kind === "coleta";
    const usable = (await inboxTemplates(config, input.inboxId, deps))
        .filter(t => (!t.language || t.language === config.language) && (!t.status || String(t.status).toUpperCase() === "APPROVED"));
    const template = collection
        ? COLLECTION_TEMPLATE_NAMES.map(name => usable.find(t => sameTemplateName(t.name, name))).find(Boolean)
        : usable.find(t => t.name === config.templateName);
    if (!template) throw new CampaignError(collection ? "O modelo de coleta/troca não está aprovado na caixa de WhatsApp desta unidade." : MESSAGES.TEMPLATE_NOT_FOUND, "TEMPLATE_NOT_FOUND", 422);
    const expected = collection ? "2 (data e período)" : "3 (OS, data e período)";
    if (template.variablesCount !== (collection ? 2 : 3)) {
        throw new CampaignError(`O modelo ${template.name} tem ${template.variablesCount} variáveis; o SmartOS envia ${expected}.`, "TEMPLATE_MISMATCH", 422);
    }
    if (template.headerType && template.headerType !== "text") {
        throw new CampaignError(`O modelo ${template.name} tem cabeçalho de ${template.headerType}; o SmartOS só envia modelo de texto.`, "TEMPLATE_MISMATCH", 422);
    }

    const phone = input.phone;
    const [os, date, period] = input.variables.map(oneLine);
    // No teste cada envio é novo (dá para repetir); de verdade, o id é o da confirmação.
    const externalId = config.testPhone
        ? `teste|${oneLine(os)}|${Date.now()}`
        : visitExternalId({ unidadeId: input.unidadeId, serviceOrder: os, phone, date, period: collection ? `coleta ${period}` : period });
    const body = {
        externalId,
        name: `${config.testPhone ? "[TESTE] " : ""}Confirmação de visita${collection ? " (coleta/troca)" : ""} OS ${os}`,
        inboxId: input.inboxId,
        template: { name: template.name, language: config.language },
        variables: templateVariables(kind, [os, date, period]).map((value, i) => ({ position: i + 1, value })),
        contacts: config.testPhone
            ? config.testPhones.map(p => ({ phone: `55${p}`, nome: "Teste SmartOS" }))
            : [{ phone: `55${phone}`, nome: oneLine(input.name) || "Cliente" }],
    };
    const { data } = await request(config, "/integrations/campaigns", deps, body);
    if (!data?.campaignId) throw new CampaignError("A API de campanhas não devolveu a campanha criada.", "NO_CAMPAIGN", 0, true);
    if (Number(data.valid) === 0) throw new CampaignError(MESSAGES.EMPTY_AUDIENCE, "EMPTY_AUDIENCE", 422);
    console.info("campaigns: visita enviada", { campaignId: data.campaignId, externalId, duplicated: !!data.duplicated });
    return { campaignId: String(data.campaignId), status: String(data.status || ""), duplicated: !!data.duplicated, externalId };
}

export type CampaignCounters = { total: number; queued: number; sent: number; delivered: number; read: number; failed: number; cancelled: number; replied: number; blocked: number; optedOut: number };
export type CampaignStatus = { campaignId: string; status: string; final: boolean; counters: CampaignCounters };

export const FINAL_STATUSES = ["completed", "failed", "cancelled"];

/** Situação do envio (consultar no máximo a cada 30 s por campanha). */
export async function campaignStatus(config: CampaignServer, campaignId: string, deps: CampaignDeps = {}): Promise<CampaignStatus> {
    if (!/^[\w-]{1,64}$/.test(campaignId)) throw new CampaignError(MESSAGES.CAMPAIGN_NOT_FOUND, "CAMPAIGN_NOT_FOUND", 404);
    const { data } = await request(config, `/integrations/campaigns/${campaignId}`, deps);
    const c = data?.counters ?? {};
    const n = (k: string) => Number(c[k]) || 0;
    const status = String(data?.status || "");
    return {
        campaignId, status, final: FINAL_STATUSES.includes(status),
        counters: { total: n("total"), queued: n("queued"), sent: n("sent"), delivered: n("delivered"), read: n("read"), failed: n("failed"), cancelled: n("cancelled"), replied: n("replied"), blocked: n("blocked"), optedOut: n("optedOut") },
    };
}

/** Frase curta do estado de uma campanha de um contato só. */
export function describeVisitCampaign(s: CampaignStatus): string {
    const c = s.counters;
    if (c.blocked || c.optedOut) return "Não enviada: o contato está bloqueado ou descadastrado.";
    if (c.replied) return "O cliente respondeu: veja a conversa no Chatwoot.";
    if (c.read) return "Lida pelo cliente.";
    if (c.delivered) return "Entregue no WhatsApp do cliente.";
    if (c.failed || s.status === "failed") return "O WhatsApp não entregou a mensagem.";
    if (c.cancelled || s.status === "cancelled") return "Envio cancelado na tela de Campanhas.";
    if (c.sent) return "Enviada; aguardando a entrega.";
    if (s.status === "scheduled") return "Agendada.";
    return "Na fila de envio (se estiver fora do horário de envio da conta, sai quando ele abrir).";
}
