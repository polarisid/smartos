// Otimização das fotos antes do upload (relatório, checklist do veículo, abastecimento, gastos de rota).
// Fotos de celular moderno chegam a 5-36MB; um relatório com 10+ fotos
// passava de 50MB e travava/demorava no sinal de campo.
//
// Toda foto é regravada em WebP (qualidade 0,85), que fica 25-35% menor que JPEG
// com a mesma aparência: a câmera grava com qualidade altíssima e a maior parte
// desse peso é ruído que o olho não vê (etiqueta de serial e marcação de peça
// continuam legíveis no zoom do admin). Navegador que não gera WebP (Safari antigo)
// cai para JPEG 0,9. A regravação só fica se sair pelo menos 10% menor; senão vai a original.
// Lado maior limitado a 3072px (uma foto de 12MP, 4000x3000, mantém ~59% dos pixels).

const DEFAULT_MAX_BYTES = 3 * 1024 * 1024; // 3MB por foto
const MAX_DIMENSION = 3072;
const WEBP_QUALITY = 0.85;
const JPEG_QUALITY = 0.9;
const MIN_QUALITY = 0.6;
/** A regravação só substitui a original se economizar pelo menos isto. */
const MIN_SAVING = 0.1;

export type EncodedFormat = { type: "image/webp" | "image/jpeg"; ext: "webp" | "jpg"; quality: number };

let formatPromise: Promise<EncodedFormat> | null = null;

/** WebP se o navegador sabe gerar (o Safari antigo devolve PNG quando pede WebP), senão JPEG. */
export function preferredFormat(): Promise<EncodedFormat> {
  if (!formatPromise) {
    formatPromise = new Promise<EncodedFormat>((resolve) => {
      const jpeg: EncodedFormat = { type: "image/jpeg", ext: "jpg", quality: JPEG_QUALITY };
      try {
        const canvas = document.createElement("canvas");
        canvas.width = 2;
        canvas.height = 2;
        canvas.toBlob(
          (b) => resolve(b?.type === "image/webp" ? { type: "image/webp", ext: "webp", quality: WEBP_QUALITY } : jpeg),
          "image/webp",
          WEBP_QUALITY,
        );
      } catch {
        resolve(jpeg);
      }
    });
  }
  return formatPromise;
}

/** Extensão do arquivo para o tipo da foto (para montar o caminho no Storage). */
export const imageExt = (type: string | undefined): string =>
  type === "image/webp" ? "webp" : type === "image/png" ? "png" : "jpg";

/** Grava o canvas no formato preferido. `quality` opcional, para baixar quando passa do limite. */
export async function encodeCanvas(canvas: HTMLCanvasElement, quality?: number): Promise<Blob | null> {
  const fmt = await preferredFormat();
  return new Promise((resolve) => canvas.toBlob(resolve, fmt.type, quality ?? fmt.quality));
}

/**
 * Na hora de BAIXAR: o admin anexa as fotos em outro sistema que só aceita JPEG.
 * Foto WebP/PNG vira JPEG (qualidade 0,95, fundo branco); JPEG e PDF passam sem mexer.
 * Devolve o nome com a extensão trocada para .jpg quando converte.
 */
export async function asJpegDownload(blob: Blob, filename: string): Promise<{ blob: Blob; filename: string }> {
  const isImage = blob.type.startsWith("image/") || /\.(webp|png)$/i.test(filename);
  const isJpeg = /^image\/jpe?g$/i.test(blob.type) || (!blob.type.startsWith("image/") && /\.jpe?g$/i.test(filename));
  if (!isImage || isJpeg) return { blob, filename };
  const url = URL.createObjectURL(blob);
  try {
    const img = await new Promise<HTMLImageElement>((resolve, reject) => {
      const el = new Image();
      el.onload = () => resolve(el);
      el.onerror = reject;
      el.src = url;
    });
    const canvas = document.createElement("canvas");
    canvas.width = img.naturalWidth;
    canvas.height = img.naturalHeight;
    const ctx = canvas.getContext("2d");
    if (!ctx) return { blob, filename };
    ctx.fillStyle = "#ffffff";
    ctx.fillRect(0, 0, canvas.width, canvas.height);
    ctx.drawImage(img, 0, 0);
    const jpeg = await new Promise<Blob | null>((resolve) => canvas.toBlob(resolve, "image/jpeg", 0.95));
    if (!jpeg) return { blob, filename };
    return { blob: jpeg, filename: filename.replace(/\.\w+$/, "") + ".jpg" };
  } catch {
    // Não abriu no navegador: baixa como está, melhor que não baixar.
    return { blob, filename };
  } finally {
    URL.revokeObjectURL(url);
  }
}

// Copia a foto para a memória. Em celular Android o arquivo escolhido na câmera/galeria continua preso ao disco/app da câmera
// e pode ficar ilegível minutos depois (ao gerar o PDF ou subir pro servidor a leitura falha e a foto "some").
// Lendo agora, se não der pra ler o técnico fica sabendo na hora, e não depois de fechar o relatório.
async function detachInMemory(file: File): Promise<File> {
  const buffer = await file.arrayBuffer();
  if (buffer.byteLength === 0) throw new Error("foto vazia");
  return new File([buffer], file.name, { type: file.type, lastModified: file.lastModified });
}

// Uma foto por vez: agora toda foto passa pelo canvas (12MP = ~48MB de memória cada) e o relatório
// processa várias escolhidas de uma vez; em paralelo, celular fraco fechava a aba por falta de memória.
let queue: Promise<unknown> = Promise.resolve();
function oneAtATime<T>(task: () => Promise<T>): Promise<T> {
  const run = queue.then(task, task);
  queue = run.catch(() => undefined);
  return run;
}

/** `unreadable`: a foto não pôde ser lida ou o navegador não consegue abri-la (ex.: HEIC no Android) - deve ser tirada de novo. */
export function compressImageIfNeeded(file: File, maxSizeBytes: number = DEFAULT_MAX_BYTES): Promise<{ file: File; wasCompressed: boolean; unreadable?: boolean }> {
  if (!file.type.startsWith("image/")) {
    return Promise.resolve({ file, wasCompressed: false });
  }
  return oneAtATime(() => compress(file, maxSizeBytes));
}

async function compress(file: File, maxSizeBytes: number): Promise<{ file: File; wasCompressed: boolean; unreadable?: boolean }> {
  let objectUrl: string | null = null;
  try {
    objectUrl = URL.createObjectURL(file);
    const img = await new Promise<HTMLImageElement>((resolve, reject) => {
      const image = new Image();
      image.onload = () => resolve(image);
      image.onerror = reject;
      image.src = objectUrl!;
    });

    const longest = Math.max(img.naturalWidth, img.naturalHeight);
    const scale = Math.min(1, MAX_DIMENSION / longest);
    const mustShrink = scale < 1 || file.size > maxSizeBytes;

    const canvas = document.createElement("canvas");
    canvas.width = Math.round(img.naturalWidth * scale);
    canvas.height = Math.round(img.naturalHeight * scale);
    const ctx = canvas.getContext("2d");
    if (!ctx) return { file: await detachInMemory(file), wasCompressed: false };
    ctx.drawImage(img, 0, 0, canvas.width, canvas.height);

    const fmt = await preferredFormat();
    let quality = fmt.quality;
    let blob = await encodeCanvas(canvas, quality);
    while (blob && blob.size > maxSizeBytes && quality > MIN_QUALITY) {
      quality -= 0.05;
      blob = await encodeCanvas(canvas, quality);
    }

    // Sem limite estourado, a regravação só compensa se economizar de verdade.
    const limit = mustShrink ? file.size : file.size * (1 - MIN_SAVING);
    if (!blob || blob.size >= limit) {
      return { file: await detachInMemory(file), wasCompressed: false };
    }

    const compressedName = file.name.replace(/\.\w+$/, "") + "." + fmt.ext;
    const compressedFile = new File([blob], compressedName, { type: blob.type || fmt.type, lastModified: Date.now() });
    return { file: compressedFile, wasCompressed: true };
  } catch (e) {
    // Formato que o navegador não abre (HEIC) ou arquivo ilegível: a foto não apareceria no PDF nem no sistema.
    console.warn("Foto ilegível ou formato não suportado", e);
    return { file, wasCompressed: false, unreadable: true };
  } finally {
    if (objectUrl) URL.revokeObjectURL(objectUrl);
  }
}
