// Confirmação de visita por mensagem: texto enviado ao cliente e estado "enviada → confirmada" da parada.
// Só lógica pura (sem rede), para ser testada à parte.

import type { RouteStop } from "./data";
import { fillVisitTemplate } from "./routePlanning";

/** Chave do modelo em `configs` (template_routeConfirmation). */
export const CONFIRMATION_TEMPLATE_ID = "routeConfirmation";

/**
 * Mesmo texto do modelo de agendamento aprovado no WhatsApp (_agendamento_visita_reparo_). Só a última linha muda:
 * lá há um botão de confirmar, que não existe numa mensagem comum.
 */
export const DEFAULT_CONFIRMATION_TEMPLATE = [
    "Olá! Somos da Assistência Técnica Autorizada Samsung.",
    "Sua visita técnica referente à OS {{serviceOrder}} está confirmada para {{data}}, {{periodo}}.",
    "Nosso técnico entrará em contato ao chegar na sua cidade para alinhar o endereço e horário exatos.",
    "⚠️ É necessário que um responsável maior de 18 anos esteja presente no local durante o atendimento.",
    "Para confirmar, responda SIM a esta mensagem.",
].join("\n");

const VARIABLES: Record<string, string> = {
    consumerName: "nome do cliente",
    city: "cidade",
    data: "data da visita",
    turno: "turno",
    periodo: "período",
    horario: "horário previsto",
};

/** Turno já com a preposição certa: "no período da manhã", "em horário comercial"... Sem turno = "". */
function periodPhrase(stop: RouteStop): string {
    const turn = fillVisitTemplate("{{turno}}", stop).trim();
    if (!turn) return "";
    if (turn === "manhã" || turn === "tarde") return `no período da ${turn}`;
    if (turn === "horário comercial") return "em horário comercial";
    return `no período: ${turn}`;
}

/**
 * Texto pronto para a parada. Variável usada no modelo e sem valor na parada vira um marcador visível
 * (ex.: "[data da visita]") e entra em `missing`, para a mensagem não sair com buraco.
 */
export function buildConfirmationMessage(template: string, stop: RouteStop): { message: string; missing: string[] } {
    const date = (stop.firstVisitDate || "").trim();
    const safe: RouteStop = {
        ...stop,
        consumerName: (stop.consumerName || "").trim(),
        city: (stop.city || "").trim(),
        firstVisitDate: /^[0/]*$/.test(date) ? "" : date,
    };
    const missing: string[] = [];
    let prepared = template;
    for (const [key, label] of Object.entries(VARIABLES)) {
        const tag = `{{${key}}}`;
        if (!prepared.includes(tag)) continue;
        const value = key === "periodo" ? periodPhrase(safe) : fillVisitTemplate(tag, safe).trim();
        if (!value) {
            prepared = prepared.split(tag).join(`[${label}]`);
            missing.push(label);
        } else if (key === "periodo") {
            prepared = prepared.split(tag).join(value);
        }
    }
    return { message: fillVisitTemplate(prepared, safe), missing };
}

/** Modelo aprovado no WhatsApp, usado direto pelo Chatwoot. */
export const CHATWOOT_TEMPLATE_NAME = "_agendamento_visita_reparo_";

/** Corpo do modelo preenchido: é o texto que fica registrado na conversa do Chatwoot (o WhatsApp usa o modelo aprovado). */
export function chatwootTemplateContent([os, date, period]: string[]): string {
    return [
        "Olá! Somos da Assistência Técnica Autorizada Samsung.",
        `Sua visita técnica referente à OS ${os} está confirmada para ${date}, no período da ${period}.`,
        "Nosso técnico entrará em contato ao chegar na sua cidade para alinhar o endereço e horário exatos.",
        "⚠️ É necessário que um responsável maior de 18 anos esteja presente no local durante o atendimento.",
        "Para confirmar, utilize o botão abaixo.",
    ].join("\n");
}

/** Valores das variáveis {{1}}, {{2}} e {{3}} do modelo, para o Chatwoot. Sem o dado na parada = "". */
export function chatwootTemplateValues(stop: RouteStop): { variable: number; label: string; value: string }[] {
    const value = (tag: string) => {
        const built = buildConfirmationMessage(tag, stop);
        return built.missing.length ? "" : built.message.trim();
    };
    const turn = value("{{turno}}");
    return [
        { variable: 1, label: "OS", value: String(stop.serviceOrder || "").trim() },
        { variable: 2, label: "Data", value: value("{{data}}") },
        // A frase do modelo é "no período da {{3}}": "horário comercial" sozinho não encaixa.
        { variable: 3, label: "Período", value: turn === "horário comercial" ? "manhã ou tarde (horário comercial)" : turn },
    ];
}

/** Chave em `configs` da caixa de WhatsApp do Chatwoot de cada unidade. */
export const CHATWOOT_INBOX_CONFIG_ID = "chatwoot_inbox";

/** ID da caixa a partir do número ou do endereço copiado do Chatwoot (".../inbox/29"). Inválido = null. */
export function parseInboxId(raw: unknown): number | null {
    const value = String(raw ?? "").trim();
    const fromUrl = /\/inbox(?:es)?\/(\d+)/.exec(value)?.[1];
    const digits = fromUrl ?? (/^\d+$/.test(value) ? value : "");
    return Number(digits) > 0 ? Number(digits) : null;
}

/** Marcadores que ainda estão no texto (enquanto houver, não deixa enviar). */
export function pendingMarkers(message: string): string[] {
    return Object.values(VARIABLES).filter(label => message.includes(`[${label}]`));
}

export type MessageStatus = "none" | "sent" | "confirmed";

/** Estado efetivo (compatível com dados antigos que só têm confirmedByMessage). */
export function messageStatusOf(stop: RouteStop): MessageStatus {
    return stop.messageStatus ?? (stop.confirmedByMessage ? "confirmed" : "none");
}

function withStatus(stop: RouteStop, status: MessageStatus): RouteStop {
    return { ...stop, messageStatus: status === "none" ? undefined : status, confirmedByMessage: status === "confirmed" };
}

/** Marca como enviada. Quem já confirmou continua confirmado (reenviar um lembrete não desfaz). */
export function markMessageSent(stop: RouteStop): RouteStop {
    return messageStatusOf(stop) === "confirmed" ? stop : withStatus(stop, "sent");
}

/** O cliente confirmou pela resposta no WhatsApp. */
export function markMessageConfirmed(stop: RouteStop): RouteStop {
    return messageStatusOf(stop) === "confirmed" ? stop : withStatus(stop, "confirmed");
}

/** Clique no botão de status: nada → enviada → confirmada → nada. */
export function cycleMessageStatus(stop: RouteStop): RouteStop {
    const current = messageStatusOf(stop);
    return withStatus(stop, current === "none" ? "sent" : current === "sent" ? "confirmed" : "none");
}
