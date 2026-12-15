// Chave de acesso da nota fiscal (NF-e modelo 55 / NFC-e modelo 65): 44 dígitos.
// Puro (sem tela nem banco): serve para o celular, o admin e os testes.
//
// Posições: cUF(2) AAMM(4) CNPJ(14) modelo(2) série(3) número(9) tpEmis(1) código(8) DV(1).
// O último dígito confere os outros 43 (módulo 11): chave lida errada (um dígito trocado) é recusada.

export type NfceInfo = {
  key: string;
  /** Sigla do estado que autorizou a nota (ex.: "SE"). */
  uf: string;
  /** Mês da emissão, "AAAA-MM". */
  month: string;
  /** CNPJ do emitente (o posto, o restaurante...), só dígitos. */
  cnpj: string;
  /** 55 = NF-e, 65 = NFC-e (cupom). */
  model: string;
  serie: number;
  number: number;
};

/** O que fica gravado junto do gasto/abastecimento. `url`: o link do QR Code (consulta na SEFAZ), quando veio dele. */
export type NfceRef = { key: string; url?: string };

const UF_BY_CODE: Record<string, string> = {
  "11": "RO", "12": "AC", "13": "AM", "14": "RR", "15": "PA", "16": "AP", "17": "TO",
  "21": "MA", "22": "PI", "23": "CE", "24": "RN", "25": "PB", "26": "PE", "27": "AL", "28": "SE", "29": "BA",
  "31": "MG", "32": "ES", "33": "RJ", "35": "SP", "41": "PR", "42": "SC", "43": "RS",
  "50": "MS", "51": "MT", "52": "GO", "53": "DF",
};

/** Dígito verificador (módulo 11, pesos 2 a 9 da direita para a esquerda). */
export function accessKeyCheckDigit(first43: string): number {
  let sum = 0;
  let weight = 2;
  for (let i = first43.length - 1; i >= 0; i--) {
    sum += Number(first43[i]) * weight;
    weight = weight === 9 ? 2 : weight + 1;
  }
  const rest = sum % 11;
  return rest < 2 ? 0 : 11 - rest;
}

/** Chave com 44 dígitos, estado conhecido, mês possível, modelo 55/65 e dígito verificador certo. */
export function isValidAccessKey(key: string | null | undefined): key is string {
  if (!key || !/^\d{44}$/.test(key)) return false;
  if (!UF_BY_CODE[key.slice(0, 2)]) return false;
  const month = Number(key.slice(4, 6));
  if (month < 1 || month > 12) return false;
  if (!["55", "65"].includes(key.slice(20, 22))) return false;
  return accessKeyCheckDigit(key.slice(0, 43)) === Number(key[43]);
}

export function parseAccessKey(key: string): NfceInfo | null {
  if (!isValidAccessKey(key)) return null;
  return {
    key,
    uf: UF_BY_CODE[key.slice(0, 2)],
    month: `20${key.slice(2, 4)}-${key.slice(4, 6)}`,
    cnpj: key.slice(6, 20),
    model: key.slice(20, 22),
    serie: Number(key.slice(22, 25)),
    number: Number(key.slice(25, 34)),
  };
}

/**
 * Acha a chave num texto: o conteúdo do QR Code (link da SEFAZ com "?p=CHAVE|..." ou "chNFe=CHAVE") ou um texto
 * lido da foto, com espaços, pontos ou traços no meio ("2812 0612 3456 ..."). Só devolve chave válida.
 */
export function findAccessKey(text: string | null | undefined): string | null {
  if (!text) return null;
  // Primeiro os números "soltos" (QR Code): 44 dígitos seguidos.
  for (const m of text.matchAll(/(?<!\d)\d{44}(?!\d)/g)) if (isValidAccessKey(m[0])) return m[0];
  // Depois a chave impressa em grupos: tira espaços, pontos e traços entre os dígitos.
  for (const m of text.matchAll(/\d[\d\s.\-]{43,80}\d/g)) {
    const digits = m[0].replace(/\D/g, "");
    for (let i = 0; i + 44 <= digits.length; i++) {
      const candidate = digits.slice(i, i + 44);
      if (isValidAccessKey(candidate)) return candidate;
    }
  }
  return null;
}

/** Conteúdo do QR Code -> o que guardar. O link só é guardado se for http(s) (é a consulta da nota na SEFAZ). */
export function nfceFromQr(qrText: string | null | undefined): NfceRef | null {
  const key = findAccessKey(qrText);
  if (!key) return null;
  const url = qrText && /^https?:\/\//i.test(qrText.trim()) ? qrText.trim().slice(0, 1000) : undefined;
  return url ? { key, url } : { key };
}

/** "2812 0612 3456 ..." para mostrar na tela. */
export const formatAccessKey = (key: string) => key.replace(/(\d{4})(?=\d)/g, "$1 ");

export const formatCnpj = (cnpj: string) =>
  cnpj.length === 14 ? cnpj.replace(/^(\d{2})(\d{3})(\d{3})(\d{4})(\d{2})$/, "$1.$2.$3/$4-$5") : cnpj;

/** Resumo curto: "NFC-e nº 1234 · CNPJ 12.345.678/0001-90 · SE · 12/2026". */
export function describeAccessKey(key: string): string {
  const info = parseAccessKey(key);
  if (!info) return "";
  const [y, m] = info.month.split("-");
  return `${info.model === "65" ? "NFC-e" : "NF-e"} nº ${info.number} · CNPJ ${formatCnpj(info.cnpj)} · ${info.uf} · ${m}/${y}`;
}

/** A nota foi emitida em outro mês que não o do gasto/abastecimento (data "AAAA-MM-DD")? */
export function keyMonthDiffers(key: string, isoDate: string): boolean {
  const info = parseAccessKey(key);
  return !!info && !!isoDate && info.month !== isoDate.slice(0, 7);
}
