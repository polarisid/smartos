// Ocorrências de veículo (registradas pelo motorista enquanto está com o veículo) e a posse do veículo.
// Só lógica pura (sem rede), para ser testada à parte.

import type { SheetDef } from "./spreadsheetXml";

export type OccurrenceCategory = "avaria" | "acidente" | "mecanico" | "pneu" | "multa" | "limpeza" | "outro";
export type OccurrenceSeverity = "baixa" | "media" | "alta";
export type OccurrenceStatus = "aberta" | "em_analise" | "resolvida";

export type VehicleOccurrence = {
    id: string;
    vehicleId: string;
    /** A posse (registro de km) em que aconteceu. */
    kmLogId?: string;
    category: OccurrenceCategory;
    severity: OccurrenceSeverity;
    description: string;
    odometerKm?: number;
    /** Quando aconteceu (ISO). */
    occurredAt: string;
    status: OccurrenceStatus;
    resolutionNote?: string;
    resolvedAt?: string;
    resolvedByName?: string;
    createdBy?: string;
    createdByName?: string;
};

export const OCCURRENCE_CATEGORIES: { value: OccurrenceCategory; label: string; hint: string }[] = [
    { value: "avaria", label: "Avaria / dano", hint: "Risco, amassado, vidro, retrovisor..." },
    { value: "acidente", label: "Acidente", hint: "Batida, colisão, atropelamento" },
    { value: "mecanico", label: "Problema mecânico", hint: "Barulho, luz no painel, não pega, freio..." },
    { value: "pneu", label: "Pneu", hint: "Furo, desgaste, estepe" },
    { value: "multa", label: "Multa / abordagem", hint: "Multa, blitz, notificação" },
    { value: "limpeza", label: "Limpeza / interior", hint: "Sujeira, banco, cheiro, objeto esquecido" },
    { value: "outro", label: "Outro", hint: "Qualquer outra coisa" },
];

export const OCCURRENCE_SEVERITIES: { value: OccurrenceSeverity; label: string; hint: string }[] = [
    { value: "baixa", label: "Baixa", hint: "Pode seguir usando" },
    { value: "media", label: "Média", hint: "Precisa de atenção em breve" },
    { value: "alta", label: "Alta", hint: "Veículo parado ou inseguro" },
];

export const OCCURRENCE_STATUSES: { value: OccurrenceStatus; label: string }[] = [
    { value: "aberta", label: "Aberta" },
    { value: "em_analise", label: "Em análise" },
    { value: "resolvida", label: "Resolvida" },
];

export const categoryLabel = (c: string): string => OCCURRENCE_CATEGORIES.find(x => x.value === c)?.label ?? c;
export const severityLabel = (s: string): string => OCCURRENCE_SEVERITIES.find(x => x.value === s)?.label ?? s;
export const statusLabel = (s: string): string => OCCURRENCE_STATUSES.find(x => x.value === s)?.label ?? s;

const cleanText = (s?: string) => (s || "").replace(/\s+/g, " ").trim();

/** Texto da ocorrência pronto para salvar: tira espaços repetidos e limita o tamanho. Vazio = inválida. */
export function cleanDescription(s?: string): string {
    return cleanText(s).slice(0, 1000);
}

export type OccurrenceSummary = { open: number; inAnalysis: number; resolved: number; total: number; urgent: number };

/** Contagem por situação. "Urgentes" = ainda não resolvidas e de gravidade alta. */
export function occurrenceSummary(list: Pick<VehicleOccurrence, "status" | "severity">[]): OccurrenceSummary {
    const out: OccurrenceSummary = { open: 0, inAnalysis: 0, resolved: 0, total: list.length, urgent: 0 };
    for (const o of list) {
        if (o.status === "resolvida") out.resolved++;
        else {
            if (o.status === "em_analise") out.inAnalysis++;
            else out.open++;
            if (o.severity === "alta") out.urgent++;
        }
    }
    return out;
}

export type OccurrenceFilter = {
    /** "pendentes" = abertas + em análise. */
    status?: OccurrenceStatus | "pendentes";
    vehicleId?: string;
    category?: OccurrenceCategory;
    severity?: OccurrenceSeverity;
    search?: string;
};

/** Mais graves e mais recentes primeiro entre as pendentes; resolvidas por último. */
export function sortOccurrences<T extends Pick<VehicleOccurrence, "status" | "severity" | "occurredAt">>(list: T[]): T[] {
    const sev = { alta: 0, media: 1, baixa: 2 } as const;
    return [...list].sort((a, b) => {
        const ra = a.status === "resolvida" ? 1 : 0;
        const rb = b.status === "resolvida" ? 1 : 0;
        if (ra !== rb) return ra - rb;
        if (ra === 0 && sev[a.severity] !== sev[b.severity]) return sev[a.severity] - sev[b.severity];
        return b.occurredAt.localeCompare(a.occurredAt);
    });
}

export function filterOccurrences(
    list: VehicleOccurrence[],
    f: OccurrenceFilter,
    vehicleLabel: (vehicleId: string) => string = id => id,
): VehicleOccurrence[] {
    const q = cleanText(f.search).toLowerCase();
    return list.filter(o => {
        if (f.status === "pendentes" ? o.status === "resolvida" : f.status && o.status !== f.status) return false;
        if (f.vehicleId && o.vehicleId !== f.vehicleId) return false;
        if (f.category && o.category !== f.category) return false;
        if (f.severity && o.severity !== f.severity) return false;
        if (q) {
            const hay = [o.description, o.createdByName, o.resolutionNote, vehicleLabel(o.vehicleId), categoryLabel(o.category)].join(" ").toLowerCase();
            if (!hay.includes(q)) return false;
        }
        return true;
    });
}

/** "45 min", "2h 15min", "1 dia 3h". Negativo ou inválido vira "0 min". */
export function formatDuration(totalMinutes: number): string {
    const m = Number.isFinite(totalMinutes) && totalMinutes > 0 ? Math.floor(totalMinutes) : 0;
    if (m < 60) return `${m} min`;
    const h = Math.floor(m / 60);
    if (h < 24) return m % 60 ? `${h}h ${m % 60}min` : `${h}h`;
    const d = Math.floor(h / 24);
    const rest = h % 24;
    return `${d} dia${d > 1 ? "s" : ""}${rest ? ` ${rest}h` : ""}`;
}

export type PossessionLog = { logDate: string; odometerStart: number; odometerEnd?: number; takenAt?: string; returnedAt?: string };

/** Quando o veículo foi pego: a hora exata se existe, senão o meio-dia do dia do registro. */
export function takenAtDate(log: Pick<PossessionLog, "logDate" | "takenAt">): Date {
    if (log.takenAt) {
        const d = new Date(log.takenAt);
        if (!Number.isNaN(d.getTime())) return d;
    }
    return new Date(`${log.logDate}T12:00:00`);
}

/** Duração da posse (até agora se ainda está com o motorista) e km rodado (só depois de devolvido). */
export function possessionSummary(log: PossessionLog, now: Date = new Date()): { minutes: number; label: string; km?: number } {
    const start = takenAtDate(log);
    const endAt = log.returnedAt ? new Date(log.returnedAt) : now;
    const end = Number.isNaN(endAt.getTime()) ? now : endAt;
    const minutes = Math.max(0, Math.round((end.getTime() - start.getTime()) / 60000));
    const km = log.odometerEnd != null ? Math.max(0, log.odometerEnd - log.odometerStart) : undefined;
    return { minutes, label: formatDuration(minutes), km };
}

/** Mensagem amigável para o erro que o banco devolve nas regras do motorista. Sem regra conhecida, devolve undefined. */
export function driverErrorMessage(error: unknown): string | undefined {
    const text = String((error as { message?: string } | null)?.message ?? error ?? "");
    if (text.includes("VEICULO_EM_USO")) return "Este veículo já está com outro condutor. Escolha outro ou fale com o administrador.";
    if (text.includes("MOTORISTA_COM_VEICULO")) return "Você já está com um veículo. Devolva-o antes de pegar outro.";
    if (text.includes("VEICULO_INATIVO")) return "Este veículo não está disponível.";
    if (text.includes("OCORRENCIA_SEM_POSSE")) return "Só dá para registrar ocorrência com o veículo que está com você.";
    if (text.includes("CHECKLIST_SEM_POSSE")) return "O checklist só vale para o veículo que está com você.";
    if (text.includes("CHECKLIST_INCOMPLETO")) return "Faltam fotos obrigatórias do checklist.";
    if (text.includes("CHECKLIST_FOTOS_PERDIDAS")) return "As fotos do checklist se perderam no aparelho. Avise o administrador.";
    if (text.includes("MOTORISTA_RETIRADA_FECHADA") || text.includes("MOTORISTA_SO_DEVOLVE")) return "Operação não permitida para o condutor.";
    return undefined;
}

const dt = (iso?: string) => {
    if (!iso) return "";
    const d = new Date(iso);
    if (Number.isNaN(d.getTime())) return "";
    const p = (n: number) => String(n).padStart(2, "0");
    return `${p(d.getDate())}/${p(d.getMonth() + 1)}/${d.getFullYear()} ${p(d.getHours())}:${p(d.getMinutes())}`;
};

const SEVERITY_TONE = { alta: "red", media: "amber", baixa: "default" } as const;

/** Planilha de ocorrências (uma linha por ocorrência). */
export function occurrencesSheet(list: VehicleOccurrence[], vehicleLabel: (vehicleId: string) => string): SheetDef {
    return {
        name: "Ocorrências",
        headers: ["Data", "Veículo", "Condutor", "Tipo", "Gravidade", "Descrição", "Km", "Situação", "Resolvida em", "Tratada por", "Solução"],
        widths: [16, 14, 20, 20, 11, 50, 10, 12, 16, 18, 40],
        rows: sortOccurrences(list).map(o => ({
            values: [
                dt(o.occurredAt), vehicleLabel(o.vehicleId), o.createdByName ?? "", categoryLabel(o.category), severityLabel(o.severity),
                o.description, o.odometerKm ?? "", statusLabel(o.status), dt(o.resolvedAt), o.resolvedByName ?? "", o.resolutionNote ?? "",
            ],
            tone: o.status === "resolvida" ? "green" : SEVERITY_TONE[o.severity],
        })),
    };
}
