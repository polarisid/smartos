/** Até quanto (em %) o km rodado pode passar ou ficar abaixo do previsto da rota sem ser tratado como divergência. */
export const KM_TOLERANCE_PCT = 20;
/** A partir de quanto (em %) a divergência é alta. */
export const KM_HIGH_PCT = 40;
/** Diferenças pequenas em km (ex.: rota curta, desvio para abastecer) não contam, mesmo com % alto. */
export const KM_MIN_DIFF = 10;

export type KmDivergence = {
    /** Rodado - previsto, em km (positivo = rodou mais). */
    diff: number;
    /** Diferença em % do previsto. */
    pct: number;
    level: "ok" | "alerta" | "alto";
};

/** Compara o km rodado (hodômetro) com o previsto da rota (saída -> paradas -> chegada pelas estradas). */
export function kmDivergence(drivenKm: number, plannedKm: number): KmDivergence | null {
    if (!Number.isFinite(drivenKm) || !Number.isFinite(plannedKm) || plannedKm <= 0 || drivenKm < 0) return null;
    const diff = Math.round(drivenKm - plannedKm);
    const pct = Math.round((diff / plannedKm) * 100);
    const abs = Math.abs(pct);
    const level = Math.abs(diff) < KM_MIN_DIFF || abs <= KM_TOLERANCE_PCT ? "ok" : abs > KM_HIGH_PCT ? "alto" : "alerta";
    return { diff, pct, level };
}
