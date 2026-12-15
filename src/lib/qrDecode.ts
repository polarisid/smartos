// Lê o QR Code de uma foto (cupom fiscal / NFC-e) no próprio celular, sem internet.
// Usa o leitor nativo do navegador quando existe (Chrome do Android) e cai no jsQR (iPhone, computador).
// Tenta em tamanhos diferentes: QR pequeno no cupom precisa da foto grande; foto enorme é lenta e às vezes
// o jsQR acha melhor numa versão reduzida.

import { nfceFromQr, type NfceRef } from "./nfceKey";

type Detector = { detect: (src: ImageBitmapSource) => Promise<Array<{ rawValue: string }>> };

async function nativeDetector(): Promise<Detector | null> {
  const BD = (globalThis as any).BarcodeDetector;
  if (!BD) return null;
  try {
    const formats: string[] = await BD.getSupportedFormats?.() ?? [];
    if (!formats.includes("qr_code")) return null;
    return new BD({ formats: ["qr_code"] }) as Detector;
  } catch {
    return null;
  }
}

function loadImage(blob: Blob): Promise<HTMLImageElement> {
  const url = URL.createObjectURL(blob);
  return new Promise<HTMLImageElement>((resolve, reject) => {
    const img = new Image();
    img.onload = () => resolve(img);
    img.onerror = reject;
    img.src = url;
  }).finally(() => setTimeout(() => URL.revokeObjectURL(url), 0));
}

function draw(img: HTMLImageElement, maxSide: number): HTMLCanvasElement | null {
  const scale = Math.min(1, maxSide / Math.max(img.naturalWidth, img.naturalHeight));
  const canvas = document.createElement("canvas");
  canvas.width = Math.round(img.naturalWidth * scale);
  canvas.height = Math.round(img.naturalHeight * scale);
  const ctx = canvas.getContext("2d", { willReadFrequently: true });
  if (!ctx) return null;
  ctx.drawImage(img, 0, 0, canvas.width, canvas.height);
  return canvas;
}

/** Todos os textos de QR Code achados na foto (normalmente um). Vazio se não achou ou não abriu a foto. */
export async function readQrCodes(photo: Blob): Promise<string[]> {
  let img: HTMLImageElement;
  try {
    img = await loadImage(photo);
  } catch {
    return [];
  }

  const native = await nativeDetector();
  if (native) {
    try {
      const found = await native.detect(img);
      if (found.length) return found.map(f => f.rawValue).filter(Boolean);
    } catch { /* cai no jsQR */ }
  }

  const { default: jsQR } = await import("jsqr");
  const longest = Math.max(img.naturalWidth, img.naturalHeight);
  const sides = [...new Set([1600, 2600, 1000].map(s => Math.min(s, longest)))];
  for (const side of sides) {
    const canvas = draw(img, side);
    if (!canvas) break;
    const ctx = canvas.getContext("2d")!;
    const { data, width, height } = ctx.getImageData(0, 0, canvas.width, canvas.height);
    const code = jsQR(data, width, height, { inversionAttempts: "attemptBoth" });
    if (code?.data) return [code.data];
  }
  return [];
}

/** Chave da NFC-e lida no QR Code da foto, já validada. null = não achou QR com chave válida. */
export async function readNfceFromPhoto(photo: Blob): Promise<NfceRef | null> {
  for (const text of await readQrCodes(photo)) {
    const ref = nfceFromQr(text);
    if (ref) return ref;
  }
  return null;
}
