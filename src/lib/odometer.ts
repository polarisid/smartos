// Km digitado pelo celular. O hodômetro é um número inteiro: "90.650" é 90650 (ponto de milhar), e o que vier
// depois da vírgula (décimo) é ignorado. Vazio ou sem número = undefined.
export function parseKm(s: string): number | undefined {
  const digits = s.split(",")[0].replace(/\D/g, "");
  return digits === "" ? undefined : Number(digits);
}
