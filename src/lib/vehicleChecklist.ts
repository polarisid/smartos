// Checklist de fotos do veículo na retirada e na devolução (km, frente, laterais, traseira e cabine + extras).
// Só lógica pura (sem rede), para ser testada à parte.

export type ChecklistPhase = "retirada" | "devolucao";

export const CHECKLIST_SLOTS = [
    { key: "km", label: "Painel (km)", hint: "Hodômetro visível" },
    { key: "frente", label: "Frente", hint: "Carro inteiro, de frente" },
    { key: "lateral_esq", label: "Lateral esquerda", hint: "Do para-choque à traseira" },
    { key: "lateral_dir", label: "Lateral direita", hint: "Do para-choque à traseira" },
    { key: "traseira", label: "Traseira", hint: "Carro inteiro, por trás" },
    { key: "cabine", label: "Cabine", hint: "Interior: bancos e painel" },
] as const;

export type ChecklistSlot = (typeof CHECKLIST_SLOTS)[number]["key"];

/** Quantas fotos opcionais (avaria, estepe, carga...) cabem num checklist. */
export const MAX_EXTRA_PHOTOS = 6;

export const PHASE_LABEL: Record<ChecklistPhase, string> = { retirada: "Retirada", devolucao: "Devolução" };

export type ChecklistExtra = { path: string; label?: string };

export type VehicleChecklist = {
    id: string;
    vehicleId: string;
    /** O uso (registro de km) a que pertence. */
    kmLogId: string;
    phase: ChecklistPhase;
    /** Km digitado na hora. */
    odometerKm?: number;
    /** Caminho de cada foto obrigatória no bucket. */
    photos: Partial<Record<ChecklistSlot, string>>;
    extras: ChecklistExtra[];
    notes?: string;
    /** Hora do aparelho (ISO): vale mesmo se o envio foi depois, sem internet. */
    capturedAt: string;
    createdBy?: string;
    createdByName?: string;
    createdAt?: string;
};

export const slotLabel = (key: string): string => CHECKLIST_SLOTS.find(s => s.key === key)?.label ?? key;

/** Fotos obrigatórias que ainda faltam (na ordem do checklist). Vazio = completo. */
export function missingSlots(have: Partial<Record<ChecklistSlot, unknown>>): ChecklistSlot[] {
    return CHECKLIST_SLOTS.filter(s => !have[s.key]).map(s => s.key);
}

/** Texto curto do que falta, para a tela: "Faltam 2 fotos: Frente, Cabine". */
export function missingSummary(have: Partial<Record<ChecklistSlot, unknown>>): string {
    const miss = missingSlots(have);
    if (miss.length === 0) return "";
    return `${miss.length === 1 ? "Falta 1 foto" : `Faltam ${miss.length} fotos`}: ${miss.map(slotLabel).join(", ")}`;
}

/** Caminho da foto no bucket: <unidade>/<veículo>/<uso>/<fase>-<nome>.<ext> (jpg, ou webp nas fotos novas). */
export function photoPath(target: { unidadeId: string | null; vehicleId: string; kmLogId: string; phase: ChecklistPhase }, name: string, ext = "jpg"): string {
    return `${target.unidadeId || "sem-unidade"}/${target.vehicleId}/${target.kmLogId}/${target.phase}-${name}.${ext}`;
}

export const extraName = (index: number): string => `extra-${index + 1}`;

export type ChecklistState = "ok" | "pendente" | "sem_fotos" | "antes";
export type PosseChecklistState = { retirada: ChecklistState; devolucao: ChecklistState };

/**
 * Situação do checklist de um uso do veículo.
 * - "ok": enviado. "pendente": o veículo ainda está em uso (a devolução vem depois).
 * - "sem_fotos": o uso terminou (ou a retirada já passou) e não há checklist.
 * - "antes": uso anterior à existência do checklist (`since`): não cobra foto.
 */
export function checklistState(
    log: { odometerEnd?: number; takenAt?: string; logDate: string },
    found: Partial<Record<ChecklistPhase, unknown>>,
    since?: string,
): PosseChecklistState {
    const taken = (log.takenAt || `${log.logDate}T12:00:00`).slice(0, 10);
    if (since && taken < since.slice(0, 10) && !found.retirada) return { retirada: "antes", devolucao: found.devolucao ? "ok" : "antes" };
    return {
        retirada: found.retirada ? "ok" : "sem_fotos",
        devolucao: found.devolucao ? "ok" : log.odometerEnd == null ? "pendente" : "sem_fotos",
    };
}

/** Agrupa os checklists pelo uso a que pertencem. */
export function groupByKmLog(list: VehicleChecklist[]): Map<string, Partial<Record<ChecklistPhase, VehicleChecklist>>> {
    const out = new Map<string, Partial<Record<ChecklistPhase, VehicleChecklist>>>();
    for (const c of list) {
        const entry = out.get(c.kmLogId) ?? {};
        entry[c.phase] = c;
        out.set(c.kmLogId, entry);
    }
    return out;
}
