import { encodeCanvas } from "./imageCompression";

// Carimbo de data e hora gravado na própria foto (comprovantes do abastecimento).
// A hora vem do arquivo da câmera (lastModified), não da hora em que a foto foi escolhida: assim uma foto antiga da
// galeria aparece com a hora antiga e é recusada.

/** Foto mais velha que isso foi tirada antes: não vale como comprovante do momento. */
export const MAX_PHOTO_AGE_MIN = 15;
/** Relógio da câmera um pouco adiantado não é problema; muito no futuro é. */
const FUTURE_TOLERANCE_MIN = 5;
const MAX_DIMENSION = 1600;

const pad = (n: number) => String(n).padStart(2, "0");

/** "10/12/2026 14:32:05" na hora local do aparelho. */
export function stampTime(d: Date): string {
  return `${pad(d.getDate())}/${pad(d.getMonth() + 1)}/${d.getFullYear()} ${pad(d.getHours())}:${pad(d.getMinutes())}:${pad(d.getSeconds())}`;
}

export type PhotoTime = { takenAt: Date; problem?: "antiga" | "futuro" };

/** Quando a foto foi tirada e se ela serve como foto "de agora". Sem data no arquivo, vale a hora atual. */
export function photoTime(lastModified: number | undefined, now: number = Date.now()): PhotoTime {
  if (!lastModified || !Number.isFinite(lastModified)) return { takenAt: new Date(now) };
  const takenAt = new Date(lastModified);
  const ageMin = (now - lastModified) / 60000;
  if (ageMin > MAX_PHOTO_AGE_MIN) return { takenAt, problem: "antiga" };
  if (ageMin < -FUTURE_TOLERANCE_MIN) return { takenAt, problem: "futuro" };
  return { takenAt };
}

async function loadImage(file: Blob): Promise<HTMLImageElement> {
  const url = URL.createObjectURL(file);
  try {
    return await new Promise<HTMLImageElement>((resolve, reject) => {
      const image = new Image();
      image.onload = () => resolve(image);
      image.onerror = reject;
      image.src = url;
    });
  } finally {
    // A imagem já foi decodificada no onload; o link pode ser liberado.
    setTimeout(() => URL.revokeObjectURL(url), 0);
  }
}

/**
 * Reduz a foto (até 1600 px no lado maior) e grava as linhas numa faixa escura no rodapé, em WebP (JPEG se o navegador não gerar WebP).
 * A primeira linha (data e hora) sai maior. Lança erro se o navegador não abrir a foto (ex.: HEIC no Android).
 */
export async function stampPhoto(file: Blob, lines: string[]): Promise<Blob> {
  const img = await loadImage(file);
  const scale = Math.min(1, MAX_DIMENSION / Math.max(img.naturalWidth, img.naturalHeight));
  const canvas = document.createElement("canvas");
  canvas.width = Math.round(img.naturalWidth * scale);
  canvas.height = Math.round(img.naturalHeight * scale);
  const ctx = canvas.getContext("2d");
  if (!ctx) throw new Error("Sem canvas");
  ctx.drawImage(img, 0, 0, canvas.width, canvas.height);

  const base = Math.max(14, Math.round(Math.min(canvas.width, canvas.height) / 22));
  const sizes = lines.map((_, i) => (i === 0 ? base : Math.round(base * 0.72)));
  const gap = Math.round(base * 0.35);
  const pad = Math.round(base * 0.5);
  const bandHeight = sizes.reduce((s, n) => s + n, 0) + gap * (lines.length - 1) + pad * 2;

  ctx.fillStyle = "rgba(0, 0, 0, 0.62)";
  ctx.fillRect(0, canvas.height - bandHeight, canvas.width, bandHeight);
  ctx.fillStyle = "#ffffff";
  ctx.textBaseline = "top";
  let y = canvas.height - bandHeight + pad;
  lines.forEach((line, i) => {
    ctx.font = `${i === 0 ? "bold " : ""}${sizes[i]}px system-ui, -apple-system, "Segoe UI", Roboto, sans-serif`;
    ctx.fillText(line, pad, y, canvas.width - pad * 2);
    y += sizes[i] + gap;
  });

  const blob = await encodeCanvas(canvas);
  if (!blob) throw new Error("Não foi possível gerar a foto");
  return blob;
}
