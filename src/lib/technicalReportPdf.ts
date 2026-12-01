// Geração do PDF do Relatório Técnico Fotográfico (+ checklist anexado, se selecionado).
// Compartilhado entre a tela de preenchimento ((main)/reports) — que baixa direto após
// salvar, sem precisar re-buscar os dados — e a tela de visualização (report-view).
//
// O PDF é montado nativamente com jsPDF (texto vetorial + fotos na resolução original)
// em vez de tirar um "print" da tela, para nunca perder qualidade em relação ao arquivo
// enviado pelo técnico.

import type jsPDF from "jspdf";
import type { PDFFont } from "pdf-lib";
import { checklistService } from "@/services/supabase/checklistService";
import { type TechnicalReport, type TechnicalReportPhoto, type TechnicalReportPhotoCategory, type ChecklistTemplate } from "@/lib/data";
import { isPdfAttachment } from "@/lib/reportAttachments";
import { buildPhotoSections, descriptionTitle, reportInfoFields, type SectionIcon } from "@/lib/reportSections";

export const PRODUCT_LABELS: Record<string, string> = {
  produto_frontal: "Frontal",
  produto_traseira: "Traseira",
  produto_serial: "Serial",
};

// Fotos verticais ficam minúsculas dentro dos cards 16:9 do relatório — gira 90°
// para exibir na horizontal, igual às demais. Se a imagem já é paisagem/quadrada,
// usa a original sem reprocessar (evita perda de qualidade desnecessária).
export function rotateToLandscapeCanvas(img: HTMLImageElement): string | null {
  try {
    const canvas = document.createElement("canvas");
    canvas.width = img.naturalHeight;
    canvas.height = img.naturalWidth;
    const ctx = canvas.getContext("2d");
    if (!ctx) return null;
    ctx.translate(canvas.width / 2, canvas.height / 2);
    ctx.rotate(Math.PI / 2);
    ctx.drawImage(img, -img.naturalWidth / 2, -img.naturalHeight / 2);
    return canvas.toDataURL("image/jpeg", 0.96);
  } catch {
    // Ex: falha de CORS ao ler pixels da imagem — mantém a foto original.
    return null;
  }
}

// Redesenha a imagem num canvas e reexporta como JPEG, sem girar. Necessário
// porque o addImage do jsPDF não decodifica WEBP de forma confiável (fotos de
// celulares Android que capturam nesse formato saem como ruído/listras na
// página) - normalizando tudo pra JPEG aqui, o jsPDF nunca recebe um formato
// problemático.
function normalizeToJpegCanvas(img: HTMLImageElement): string | null {
  try {
    const canvas = document.createElement("canvas");
    canvas.width = img.naturalWidth;
    canvas.height = img.naturalHeight;
    const ctx = canvas.getContext("2d");
    if (!ctx) return null;
    ctx.drawImage(img, 0, 0);
    return canvas.toDataURL("image/jpeg", 0.96);
  } catch {
    // Ex: falha de CORS ao ler pixels da imagem — mantém a foto original.
    return null;
  }
}

type LoadedImage = { dataUrl: string; format: "JPEG" | "PNG" | "WEBP"; width: number; height: number };

// Plano B quando o fetch() falha (CORS/cache do navegador): carrega direto como <img>, só serve se o servidor permitir ler os pixels.
function loadImageDirect(url: string): Promise<LoadedImage> {
  return new Promise((resolve, reject) => {
    const el = new window.Image();
    if (!url.startsWith("blob:") && !url.startsWith("data:")) el.crossOrigin = "anonymous";
    el.onload = () => {
      try {
        const canvas = document.createElement("canvas");
        canvas.width = el.naturalWidth;
        canvas.height = el.naturalHeight;
        const ctx = canvas.getContext("2d");
        if (!ctx) throw new Error("canvas indisponível");
        ctx.drawImage(el, 0, 0);
        const dataUrl = canvas.toDataURL("image/jpeg", 0.96);
        if (!dataUrl || dataUrl === "data:,") throw new Error("canvas vazio");
        resolve({ dataUrl, format: "JPEG", width: el.naturalWidth, height: el.naturalHeight });
      } catch (e) { reject(e); }
    };
    el.onerror = () => reject(new Error("não foi possível abrir a imagem"));
    el.src = url;
  });
}

async function loadImageForPdf(url: string): Promise<LoadedImage> {
  try {
    return await loadImageViaFetch(url);
  } catch (first) {
    // uma segunda chance (sinal oscilando) e depois o plano B
    try {
      await new Promise(r => setTimeout(r, 600));
      return await loadImageViaFetch(url);
    } catch {
      try { return await loadImageDirect(url); } catch { throw first; }
    }
  }
}

async function loadImageViaFetch(url: string): Promise<LoadedImage> {
  // cache: 'no-store' é necessário: a mesma URL da foto já foi carregada como
  // <img> em algum ponto (thumbnail do formulário, visualização do relatório)
  // antes de gerar o PDF - reaproveitar essa entrada do cache do navegador
  // num fetch() pode falhar a checagem de CORS mesmo com o servidor mandando
  // os headers certos (mesma causa do download de fotos falhar às vezes).
  const res = await fetch(url, { cache: "no-store" });
  if (!res.ok) throw new Error(`foto indisponível (HTTP ${res.status})`);
  const blob = await res.blob();
  if (blob.size === 0) throw new Error("foto vazia");
  const dataUrl = await new Promise<string>((resolve, reject) => {
    const reader = new FileReader();
    reader.onload = () => resolve(reader.result as string);
    reader.onerror = reject;
    reader.readAsDataURL(blob);
  });
  const img = await new Promise<HTMLImageElement>((resolve, reject) => {
    const el = new window.Image();
    el.onload = () => resolve(el);
    el.onerror = reject;
    el.src = dataUrl;
  });

  // Foto vertical continua em pé: a tela do relatório mostra a foto inteira (object-contain)
  // dentro do cartão 16:9 cinza, e o PDF faz igual — sem girar nem cortar.

  // Normaliza pra JPEG via canvas (ver comentário em normalizeToJpegCanvas) -
  // só cai pro dataUrl original (com o format detectado pelo mime) se o canvas
  // falhar por algum motivo (ex.: CORS bloqueando leitura de pixels).
  const normalized = normalizeToJpegCanvas(img);
  if (normalized) {
    return { dataUrl: normalized, format: "JPEG", width: img.naturalWidth, height: img.naturalHeight };
  }

  const mime = blob.type || "image/jpeg";
  const imgFormat: LoadedImage["format"] = mime.includes("png") ? "PNG" : mime.includes("webp") ? "WEBP" : "JPEG";
  return { dataUrl, format: imgFormat, width: img.naturalWidth, height: img.naturalHeight };
}

// ── Layout espelhado da tela do relatório (report-view) ─────────────────────
// A tela usa um conteúdo de 688px de largura; no PDF esses 688px viram os 180mm úteis
// da página A4, então toda medida da tela (em px) é convertida pela mesma escala.
const PX_TO_MM = 180 / 688;
const mm = (px: number) => px * PX_TO_MM;
const pt = (px: number) => (px * PX_TO_MM) / 0.352778;

type Rgb = readonly [number, number, number];
const COLOR_PRIMARY: Rgb = [76, 111, 255]; // --primary (#4C6FFF)
const COLOR_PRIMARY_SOFT: Rgb = [219, 226, 255]; // primary/20 sobre branco (borda do cabeçalho)
const COLOR_MUTED: Rgb = [101, 112, 133]; // --muted-foreground
const COLOR_BORDER: Rgb = [229, 231, 235]; // gray-200
const COLOR_CARD_BG: Rgb = [249, 250, 251]; // gray-50
const COLOR_TEXT: Rgb = [0, 0, 0];

// Mesmas fontes da tela: Inter (texto), JetBrains Mono (OS/Produto/Série) e Space Grotesk (título).
// Os arquivos (subconjunto latino) ficam em /public/fonts e são lidos só na hora de gerar o PDF;
// sem rede ou se falhar, cai nas fontes padrão do PDF e o relatório sai igual, só com tipografia próxima.
type PdfFontRef = { family: string; style: "normal" | "bold" };
type PdfFonts = { body: PdfFontRef; medium: PdfFontRef; bold: PdfFontRef; mono: PdfFontRef; head: PdfFontRef };

const FALLBACK_FONTS: PdfFonts = {
  body: { family: "helvetica", style: "normal" },
  medium: { family: "helvetica", style: "normal" },
  bold: { family: "helvetica", style: "bold" },
  mono: { family: "helvetica", style: "normal" },
  head: { family: "helvetica", style: "bold" },
};

const FONT_FILES = {
  inter400: "inter-400.ttf",
  inter500: "inter-500.ttf",
  inter700: "inter-700.ttf",
  mono500: "jetbrains-mono-500.ttf",
  head700: "space-grotesk-700.ttf",
} as const;

let fontDataPromise: Promise<Record<keyof typeof FONT_FILES, string>> | null = null;

function blobToBase64(blob: Blob): Promise<string> {
  return new Promise((resolve, reject) => {
    const reader = new FileReader();
    reader.onload = () => resolve(String(reader.result).split(",")[1] || "");
    reader.onerror = reject;
    reader.readAsDataURL(blob);
  });
}

function loadFontData() {
  if (!fontDataPromise) {
    fontDataPromise = (async () => {
      const entries = await Promise.all(
        Object.entries(FONT_FILES).map(async ([key, file]) => {
          const res = await fetch(`/fonts/${file}`);
          if (!res.ok) throw new Error(`fonte indisponível (HTTP ${res.status})`);
          return [key, await blobToBase64(await res.blob())] as const;
        })
      );
      return Object.fromEntries(entries) as Record<keyof typeof FONT_FILES, string>;
    })();
    // não guarda a falha: a próxima geração de PDF tenta de novo
    fontDataPromise.catch(() => { fontDataPromise = null; });
  }
  return fontDataPromise;
}

async function registerPdfFonts(pdf: jsPDF): Promise<PdfFonts> {
  try {
    const d = await loadFontData();
    pdf.addFileToVFS("inter-400.ttf", d.inter400);
    pdf.addFont("inter-400.ttf", "Inter", "normal");
    pdf.addFileToVFS("inter-500.ttf", d.inter500);
    pdf.addFont("inter-500.ttf", "InterMedium", "normal");
    pdf.addFileToVFS("inter-700.ttf", d.inter700);
    pdf.addFont("inter-700.ttf", "Inter", "bold");
    pdf.addFileToVFS("jetbrains-mono-500.ttf", d.mono500);
    pdf.addFont("jetbrains-mono-500.ttf", "JetBrainsMono", "normal");
    pdf.addFileToVFS("space-grotesk-700.ttf", d.head700);
    pdf.addFont("space-grotesk-700.ttf", "SpaceGrotesk", "bold");
    return {
      body: { family: "Inter", style: "normal" },
      medium: { family: "InterMedium", style: "normal" },
      bold: { family: "Inter", style: "bold" },
      mono: { family: "JetBrainsMono", style: "normal" },
      head: { family: "SpaceGrotesk", style: "bold" },
    };
  } catch (e) {
    console.warn("Fontes do relatório indisponíveis — usando as fontes padrão do PDF.", e);
    return FALLBACK_FONTS;
  }
}

// Ícones (lucide, os mesmos da tela) desenhados em PNG para entrar no PDF.
const LOGO_SVG =
  `<svg xmlns="http://www.w3.org/2000/svg" width="512" height="512" viewBox="0 0 100 100">` +
  `<rect x="4" y="4" width="92" height="92" rx="24" fill="#0B1420" stroke="#16243A" stroke-width="1.5"/>` +
  `<path d="M30 52 L44 66 L72 34" stroke="#17E9B0" stroke-width="9" stroke-linecap="round" stroke-linejoin="round" fill="none"/>` +
  `<circle cx="76" cy="26" r="6" fill="#4C6FFF"/></svg>`;

function lucideSvg(inner: string) {
  return (
    `<svg xmlns="http://www.w3.org/2000/svg" width="24" height="24" viewBox="0 0 24 24" fill="none" stroke="#4C6FFF" ` +
    `stroke-width="2" stroke-linecap="round" stroke-linejoin="round">${inner}</svg>`
  );
}

const SECTION_ICONS: Record<SectionIcon, string> = {
  produto: lucideSvg(`<path d="M3 7V5a2 2 0 0 1 2-2h2"/><path d="M17 3h2a2 2 0 0 1 2 2v2"/><path d="M21 17v2a2 2 0 0 1-2 2h-2"/><path d="M7 21H5a2 2 0 0 1-2-2v-2"/><path d="M7 12h10"/>`),
  defeito: lucideSvg(`<path d="m21.73 18-8-14a2 2 0 0 0-3.48 0l-8 14A2 2 0 0 0 4 21h16a2 2 0 0 0 1.73-3"/><path d="M12 9v4"/><path d="M12 17h.01"/>`),
  reparo: lucideSvg(`<path d="M14.7 6.3a1 1 0 0 0 0 1.4l1.6 1.6a1 1 0 0 0 1.4 0l3.77-3.77a6 6 0 0 1-7.94 7.94l-6.91 6.91a2.12 2.12 0 0 1-3-3l6.91-6.91a6 6 0 0 1 7.94-7.94l-3.76 3.76z"/>`),
  rma: lucideSvg(`<path d="M3 12a9 9 0 0 1 9-9 9.75 9.75 0 0 1 6.74 2.74L21 8"/><path d="M21 3v5h-5"/><path d="M21 12a9 9 0 0 1-9 9 9.75 9.75 0 0 1-6.74-2.74L3 16"/><path d="M8 16H3v5"/>`),
  descricao: lucideSvg(`<rect width="8" height="4" x="8" y="2" rx="1" ry="1"/><path d="M16 4h2a2 2 0 0 1 2 2v14a2 2 0 0 1-2 2H6a2 2 0 0 1-2-2V6a2 2 0 0 1 2-2h2"/><path d="M12 11h4"/><path d="M12 16h4"/><path d="M8 11h.01"/><path d="M8 16h.01"/>`),
  observacoes: lucideSvg(`<path d="M21 15a2 2 0 0 1-2 2H7l-4 4V5a2 2 0 0 1 2-2h14a2 2 0 0 1 2 2z"/>`),
  documento: lucideSvg(`<path d="M15 2H6a2 2 0 0 0-2 2v16a2 2 0 0 0 2 2h12a2 2 0 0 0 2-2V7Z"/><path d="M14 2v4a2 2 0 0 0 2 2h4"/><path d="M10 9H8"/><path d="M16 13H8"/><path d="M16 17H8"/>`),
};

function svgToPng(svg: string, size: number): Promise<string | null> {
  return new Promise(resolve => {
    try {
      const img = new window.Image();
      img.onload = () => {
        try {
          const canvas = document.createElement("canvas");
          canvas.width = size;
          canvas.height = size;
          const ctx = canvas.getContext("2d");
          if (!ctx) return resolve(null);
          ctx.drawImage(img, 0, 0, size, size);
          resolve(canvas.toDataURL("image/png"));
        } catch { resolve(null); }
      };
      img.onerror = () => resolve(null);
      img.src = `data:image/svg+xml;charset=utf-8,${encodeURIComponent(svg)}`;
    } catch { resolve(null); }
  });
}

type PdfIcons = { logo: string | null } & Record<SectionIcon, string | null>;

async function renderPdfIcons(): Promise<PdfIcons> {
  const keys = Object.keys(SECTION_ICONS) as SectionIcon[];
  const [logo, ...rest] = await Promise.all([svgToPng(LOGO_SVG, 256), ...keys.map(k => svgToPng(SECTION_ICONS[k], 96))]);
  const out = { logo } as PdfIcons;
  keys.forEach((k, i) => { out[k] = rest[i]; });
  return out;
}

type Ctx = { pdf: jsPDF; fonts: PdfFonts; icons: PdfIcons; x: number; width: number; margin: number; pageHeight: number };

function setFont(pdf: jsPDF, f: PdfFontRef, sizePx: number, color: Rgb) {
  pdf.setFont(f.family, f.style);
  pdf.setFontSize(pt(sizePx));
  pdf.setTextColor(color[0], color[1], color[2]);
}

// Largura do texto considerando o espaçamento entre letras (tracking) aplicado.
function textWidth(pdf: jsPDF, text: string, charSpace = 0) {
  return pdf.getTextWidth(text) + charSpace * text.length;
}

function fitContain(naturalW: number, naturalH: number, boxW: number, boxH: number) {
  const scale = Math.min(boxW / naturalW, boxH / naturalH);
  const drawW = naturalW * scale;
  const drawH = naturalH * scale;
  return { drawW, drawH, offX: (boxW - drawW) / 2, offY: (boxH - drawH) / 2 };
}

// Se o bloco não cabe no que sobra da página, abre outra; devolve o novo y.
function ensureSpace(c: Ctx, y: number, needed: number): number {
  if (y + needed > c.pageHeight - c.margin) {
    c.pdf.addPage();
    return c.margin;
  }
  return y;
}

function drawHeader(c: Ctx, y: number): number {
  const { pdf, fonts, x, width } = c;
  const logo = mm(44);
  const textBlockH = mm(16.5 + 30);
  const blockH = Math.max(logo, textBlockH);
  const logoY = y + (blockH - logo) / 2;
  if (c.icons.logo) {
    pdf.addImage(c.icons.logo, "PNG", x, logoY, logo, logo);
  } else {
    pdf.setFillColor(11, 20, 32);
    pdf.roundedRect(x, logoY, logo, logo, mm(10), mm(10), "F");
  }

  const tx = x + logo + mm(12);
  const textTop = y + (blockH - textBlockH) / 2;

  setFont(pdf, fonts.bold, 11, COLOR_MUTED);
  const spacing = mm(11 * 0.1);
  pdf.text("SMARTOS", tx, textTop + mm(16.5) * 0.72, { charSpace: spacing });

  setFont(pdf, fonts.head, 24, COLOR_TEXT);
  pdf.text("Relatório Técnico", tx, textTop + mm(16.5) + mm(30) * 0.74);

  const lineY = y + blockH + mm(16);
  pdf.setDrawColor(COLOR_PRIMARY_SOFT[0], COLOR_PRIMARY_SOFT[1], COLOR_PRIMARY_SOFT[2]);
  pdf.setLineWidth(mm(2));
  pdf.line(x, lineY, x + width, lineY);
  return lineY + mm(1) + mm(24);
}

type InfoField = { label: string; value?: string; mono?: boolean };

function drawInfoFields(c: Ctx, y: number, fields: InfoField[]): number {
  const { pdf, fonts, x, width } = c;
  const visible = fields.filter(f => f.value);
  const gapX = mm(24);
  const gapY = mm(12);
  const labelH = mm(15);
  const valueH = mm(20);
  const labelSpace = mm(10 * 0.025);
  const monoSpace = -mm(14 * 0.025);

  // mede cada campo e quebra em linhas como o flex-wrap da tela
  const measured = visible.map(f => {
    const label = f.label.toUpperCase();
    setFont(pdf, fonts.bold, 10, COLOR_MUTED);
    const lw = textWidth(pdf, label, labelSpace);
    if (f.mono) setFont(pdf, fonts.mono, 14, COLOR_TEXT); else setFont(pdf, fonts.medium, 14, COLOR_TEXT);
    const vw = textWidth(pdf, f.value!, f.mono ? monoSpace : 0);
    return { f, label, w: Math.max(lw, vw) };
  });

  let cx = x;
  let cy = y;
  measured.forEach(m => {
    if (cx > x && cx + m.w > x + width) {
      cx = x;
      cy += labelH + valueH + gapY;
    }
    setFont(pdf, fonts.bold, 10, COLOR_MUTED);
    pdf.text(m.label, cx, cy + labelH * 0.72, { charSpace: labelSpace });
    if (m.f.mono) {
      setFont(pdf, fonts.mono, 14, COLOR_TEXT);
      pdf.text(m.f.value!, cx, cy + labelH + valueH * 0.72, { charSpace: monoSpace });
    } else {
      setFont(pdf, fonts.medium, 14, COLOR_TEXT);
      pdf.text(m.f.value!, cx, cy + labelH + valueH * 0.72);
    }
    cx += m.w + gapX;
  });

  return cy + labelH + valueH + mm(32);
}

const SECTION_TITLE_H = mm(20);
const SECTION_TITLE_GAP = mm(12);
const SECTION_GAP = mm(32);

function drawSectionTitle(c: Ctx, y: number, title: string, icon?: SectionIcon): number {
  const { pdf, fonts, x } = c;
  let tx = x;
  const iconPng = icon ? c.icons[icon] : null;
  if (iconPng) {
    const size = mm(16);
    pdf.addImage(iconPng, "PNG", x, y + (SECTION_TITLE_H - size) / 2, size, size);
    tx += size + mm(6);
  }
  setFont(pdf, fonts.bold, 14, COLOR_PRIMARY);
  pdf.text(title.toUpperCase(), tx, y + SECTION_TITLE_H * 0.72, { charSpace: mm(14 * 0.025) });
  return y + SECTION_TITLE_H + SECTION_TITLE_GAP;
}

type PdfPhoto = { loaded: LoadedImage; label?: string };

// Fotos em cartões 16:9 cinza-claro com borda, foto inteira dentro (object-contain), como na tela.
// perRow/fixedCardPx: "Fotos do Produto" divide a linha em até 3 cartões iguais (flex-1);
// as demais seções usam cartões de largura fixa (w-64) que quebram de linha.
function drawPhotoGrid(c: Ctx, y: number, photos: PdfPhoto[], layout: { maxPerRow: number; fixedCardPx?: number }): number {
  const { pdf, fonts, x, width } = c;
  const gap = mm(16);
  const labelBlock = mm(6 + 16);
  const perRow = layout.fixedCardPx
    ? Math.max(1, Math.floor((width + gap) / (mm(layout.fixedCardPx) + gap)))
    : layout.maxPerRow;

  for (let i = 0; i < photos.length; i += perRow) {
    const row = photos.slice(i, i + perRow);
    const cardW = layout.fixedCardPx ? mm(layout.fixedCardPx) : (width - gap * (row.length - 1)) / row.length;
    const cardH = cardW * (9 / 16);
    const rowH = cardH + (row.some(p => p.label) ? labelBlock : 0);
    y = ensureSpace(c, y, rowH);

    row.forEach((p, j) => {
      const cx = x + j * (cardW + gap);
      pdf.setFillColor(COLOR_CARD_BG[0], COLOR_CARD_BG[1], COLOR_CARD_BG[2]);
      pdf.setDrawColor(COLOR_BORDER[0], COLOR_BORDER[1], COLOR_BORDER[2]);
      pdf.setLineWidth(mm(1));
      pdf.roundedRect(cx, y, cardW, cardH, mm(6), mm(6), "FD");

      const inset = mm(1);
      const { drawW, drawH, offX, offY } = fitContain(p.loaded.width, p.loaded.height, cardW - inset * 2, cardH - inset * 2);
      pdf.addImage(p.loaded.dataUrl, p.loaded.format, cx + inset + offX, y + inset + offY, drawW, drawH);

      if (p.label) {
        setFont(pdf, fonts.medium, 12, COLOR_MUTED);
        pdf.text(p.label, cx + cardW / 2, y + cardH + mm(6) + mm(16) * 0.72, { align: "center" });
      }
    });

    y += rowH + (i + perRow < photos.length ? gap : 0);
  }
  return y;
}

// Altura da primeira linha de fotos + título: usada para não deixar o título sozinho no fim da página.
function firstRowHeight(c: Ctx, photos: PdfPhoto[], layout: { maxPerRow: number; fixedCardPx?: number }): number {
  const gap = mm(16);
  const perRow = layout.fixedCardPx ? Math.max(1, Math.floor((c.width + gap) / (mm(layout.fixedCardPx) + gap))) : layout.maxPerRow;
  const row = photos.slice(0, perRow);
  const cardW = layout.fixedCardPx ? mm(layout.fixedCardPx) : (c.width - gap * (row.length - 1)) / row.length;
  return cardW * (9 / 16) + (row.some(p => p.label) ? mm(22) : 0);
}

function drawPhotoSection(c: Ctx, y: number, title: string, icon: SectionIcon, photos: PdfPhoto[], layout: { maxPerRow: number; fixedCardPx?: number }): number {
  y = ensureSpace(c, y, SECTION_TITLE_H + SECTION_TITLE_GAP + firstRowHeight(c, photos, layout));
  y = drawSectionTitle(c, y, title, icon);
  return drawPhotoGrid(c, y, photos, layout) + SECTION_GAP;
}

// Texto corrido (text-sm, whitespace-pre-wrap): quebra de página linha a linha para textos longos.
function drawTextSection(c: Ctx, y: number, title: string, icon: SectionIcon, text: string): number {
  const { pdf, fonts, x, width } = c;
  setFont(pdf, fonts.body, 14, COLOR_TEXT);
  const lines = pdf.splitTextToSize(text, width) as string[];
  const lineH = mm(20);
  y = ensureSpace(c, y, SECTION_TITLE_H + SECTION_TITLE_GAP + lineH * Math.min(lines.length, 3));
  y = drawSectionTitle(c, y, title, icon);
  setFont(pdf, fonts.body, 14, COLOR_TEXT);
  lines.forEach(line => {
    y = ensureSpace(c, y, lineH);
    setFont(pdf, fonts.body, 14, COLOR_TEXT);
    pdf.text(line, x, y + lineH * 0.72);
    y += lineH;
  });
  return y + SECTION_GAP;
}

// ── Checklist anexado ao PDF ────────────────────────────────────────────────
// Preenche o template de checklist selecionado usando os próprios dados do
// relatório (Serial, Modelo, Cliente, Observações, Técnico, OS, Data) e anexa
// as páginas ao final do PDF do relatório. A assinatura do cliente capturada
// no relatório é embutida no(s) campo(s) de assinatura do checklist.

function wrapPdfText(text: string, font: PDFFont, fontSize: number, maxWidth: number): string[] {
  const lines: string[] = [];
  // Respeita quebras de linha já existentes no texto (ex: parágrafos em Observações).
  for (const paragraph of text.split(/\r?\n/)) {
    const words = paragraph.split(/\s+/).filter(Boolean);
    if (words.length === 0) {
      lines.push("");
      continue;
    }
    let current = "";
    for (const word of words) {
      const candidate = current ? `${current} ${word}` : word;
      if (current && font.widthOfTextAtSize(candidate, fontSize) > maxWidth) {
        lines.push(current);
        current = word;
      } else {
        current = candidate;
      }
    }
    if (current) lines.push(current);
  }
  return lines;
}

function normalizeForMatch(s: string): string {
  return (s || "")
    .normalize("NFD")
    .replace(/\p{M}/gu, "")
    .toLowerCase();
}

function resolveChecklistValue(variableKey: string, report: TechnicalReport): string {
  const data: Record<string, string> = {
    serviceOrder: report.serviceOrderNumber,
    consumerName: report.consumerName || "",
    model: report.productModel || "",
    serial: report.serialNumber || "",
    observations: report.observations || report.repairDescription || "",
    technicianName: report.technicianName || "",
    currentDate: new Date().toLocaleDateString("pt-BR"),
  };
  return data[variableKey] || "";
}

async function buildFilledChecklistBytes(template: ChecklistTemplate, report: TechnicalReport): Promise<Uint8Array | null> {
  const { PDFDocument, rgb, StandardFonts } = await import("pdf-lib");
  const pdfUrl = template.pdfUrl.startsWith("http") ? template.pdfUrl : `${window.location.origin}${template.pdfUrl}`;
  const existingPdfBytes = await fetch(pdfUrl).then(res => res.arrayBuffer());
  const pdfDoc = await PDFDocument.load(existingPdfBytes);
  const pages = pdfDoc.getPages();
  const font = await pdfDoc.embedFont(StandardFonts.Helvetica);

  for (const field of template.fields || []) {
    try {
      const pageToDraw = pages[field.page - 1] || pages[0];
      if (!pageToDraw) continue;
      const pageHeight = pageToDraw.getHeight();
      const pageWidth = pageToDraw.getWidth();

      if (field.type === "signature") {
        if (!report.clientSignature) {
          console.warn(`[checklist] Campo de assinatura "${field.name}" sem clientSignature no relatório — deixado em branco.`);
          continue;
        }
        const pngImage = await pdfDoc.embedPng(report.clientSignature);
        const w = field.width || 150;
        const h = field.height || 40;
        pageToDraw.drawImage(pngImage, { x: field.x, y: pageHeight - field.y - h, width: w, height: h });
        continue;
      }

      // Campos vinculados a uma variável usam o valor correspondente do relatório.
      // Fallback por NOME do campo para os casos comuns onde o checklist não tem o
      // campo vinculado a uma variável (ex: "Serial", normalmente preenchido via
      // scanner na tela original; ou "Observações", normalmente digitado à mão) —
      // qualquer campo cujo nome contenha esses termos recebe o valor correspondente
      // do relatório mesmo sem vínculo explícito no editor de checklist.
      let value = field.variableKey ? resolveChecklistValue(field.variableKey, report) : "";
      const normalizedName = normalizeForMatch(field.name || "");
      if (!value && normalizedName.includes("serial")) {
        value = report.serialNumber || "";
      }
      if (!value && normalizedName.includes("observa")) {
        value = report.observations || report.repairDescription || "";
      }
      if (!value) {
        console.warn(`[checklist] Campo "${field.name}" (variável: ${field.variableKey || "nenhuma"}) sem valor no relatório — deixado em branco.`);
        continue;
      }

      if (field.type === "text") {
        const fontSize = 12;
        // Quebra em várias linhas quando o texto é maior que a caixa do campo (ou uma
        // largura generosa, se a caixa não foi configurada) — sem isso, texto longo
        // (ex: observações) é desenhado numa linha só e sai da página, ficando invisível.
        const maxWidth = Math.max(field.width || Math.min(400, pageWidth - field.x - 10), 20);
        const lines = wrapPdfText(value, font, fontSize, maxWidth);
        const lineHeight = fontSize * 1.15;
        lines.forEach((line, i) => {
          pageToDraw.drawText(line, { x: field.x, y: pageHeight - field.y - 10 - i * lineHeight, font, size: fontSize, color: rgb(0, 0, 0) });
        });
      }
    } catch (fieldError) {
      console.error(`[checklist] Falha ao preencher o campo "${field.name}":`, fieldError);
    }
  }

  return pdfDoc.save();
}

// Junta o PDF do relatório com outros PDFs, na ordem. Um PDF que não abre (corrompido, protegido) fica de fora e o resto segue.
async function mergePdfBytes(baseBytes: ArrayBuffer | Uint8Array, extras: Array<ArrayBuffer | Uint8Array>): Promise<Uint8Array> {
  const { PDFDocument } = await import("pdf-lib");
  const merged = await PDFDocument.create();

  const baseDoc = await PDFDocument.load(baseBytes);
  const basePages = await merged.copyPages(baseDoc, baseDoc.getPageIndices());
  basePages.forEach(p => merged.addPage(p));

  for (const extra of extras) {
    try {
      const doc = await PDFDocument.load(extra, { ignoreEncryption: true });
      const pages = await merged.copyPages(doc, doc.getPageIndices());
      pages.forEach(p => merged.addPage(p));
    } catch (e) {
      console.warn("PDF anexado não pôde ser juntado ao relatório:", e);
    }
  }

  return merged.save();
}

async function loadPdfBytes(url: string): Promise<ArrayBuffer> {
  const res = await fetch(url, { cache: "no-store" });
  if (!res.ok) throw new Error(`PDF indisponível (HTTP ${res.status})`);
  const bytes = await res.arrayBuffer();
  if (bytes.byteLength === 0) throw new Error("PDF vazio");
  return bytes;
}

// localPhotoUrls: mapa path -> URL local (blob) das fotos que o aparelho ainda
// tem em memória. Usa essa cópia em vez de baixar a foto de novo do servidor -
// instantâneo, funciona sem rede e era a maior parte da demora do PDF.
// Devolve quantas fotos não puderam ser carregadas (ficam de fora do PDF) para quem chamou avisar o técnico.
export async function buildAndDownloadPdf(report: TechnicalReport, opts?: { localPhotoUrls?: Record<string, string> }): Promise<{ failedPhotos: number }> {
  const { default: JsPdfCtor } = await import("jspdf");

  // Seções na mesma ordem e com os mesmos títulos da tela do relatório.
  const sections = buildPhotoSections(report);
  const sectionPhotos = sections.flatMap(section => section.photos);
  // PDFs anexados (nota fiscal, carta de troca...) não viram imagem: as páginas deles são juntadas ao final do relatório, na ordem das seções.
  const pdfAttachments = sectionPhotos.filter(p => isPdfAttachment({ path: p.path, url: p.url }));
  const imagePhotos = sectionPhotos.filter(p => !isPdfAttachment({ path: p.path, url: p.url }));

  const results = await Promise.allSettled(imagePhotos.map(p => loadImageForPdf(opts?.localPhotoUrls?.[p.path] || p.url)));
  const loadedByPath = new Map<string, LoadedImage>();
  let failedPhotos = 0;
  imagePhotos.forEach((p, i) => {
    const r = results[i];
    if (r.status === "fulfilled") loadedByPath.set(p.path, r.value);
    else { failedPhotos++; console.warn("Foto não entrou no PDF:", p.category, r.reason); }
  });
  const pdfResults = await Promise.allSettled(pdfAttachments.map(p => loadPdfBytes(opts?.localPhotoUrls?.[p.path] || p.url)));
  const attachedPdfBytes: ArrayBuffer[] = [];
  pdfResults.forEach((r, i) => {
    if (r.status === "fulfilled") attachedPdfBytes.push(r.value);
    else { failedPhotos++; console.warn("PDF anexado não entrou no relatório:", pdfAttachments[i].category, r.reason); }
  });

  const pdf = new JsPdfCtor("p", "mm", "a4");
  const [fonts, icons] = await Promise.all([registerPdfFonts(pdf), renderPdfIcons()]);
  const margin = 15;
  const pageWidth = pdf.internal.pageSize.getWidth();
  const pageHeight = pdf.internal.pageSize.getHeight();
  const c: Ctx = { pdf, fonts, icons, x: margin, width: pageWidth - margin * 2, margin, pageHeight };
  let y = margin;

  y = drawHeader(c, y);
  y = drawInfoFields(c, y, reportInfoFields(report));

  // PDF incompleto precisa ser óbvio mesmo depois de enviado por WhatsApp: marca em vermelho no topo.
  if (failedPhotos > 0) {
    setFont(pdf, fonts.bold, 14, [200, 30, 30]);
    const warn = pdf.splitTextToSize(`ATENÇÃO: ${failedPhotos} de ${report.photos.length} foto(s) não puderam ser incluídas neste PDF. Gere o PDF novamente em Meus Relatórios.`, c.width) as string[];
    pdf.text(warn, margin, y + 3);
    y += warn.length * mm(20) + mm(16);
  }

  for (const section of sections) {
    const images: PdfPhoto[] = section.photos
      .filter(p => loadedByPath.has(p.path))
      .map(p => ({ loaded: loadedByPath.get(p.path)!, ...(section.labeled && p.label ? { label: p.label } : {}) }));
    const pdfCount = section.photos.filter(p => isPdfAttachment({ path: p.path, url: p.url })).length;
    if (images.length === 0 && pdfCount === 0) continue;
    const layout = section.labeled ? { maxPerRow: 3 } : { maxPerRow: 2, fixedCardPx: 256 };
    if (images.length > 0) {
      y = drawPhotoSection(c, y, section.title, section.icon, images, layout);
    } else {
      y = ensureSpace(c, y, SECTION_TITLE_H + SECTION_TITLE_GAP + mm(24));
      y = drawSectionTitle(c, y, section.title, section.icon);
    }
    if (pdfCount > 0) {
      // O título já foi desenhado e o espaçamento da seção já foi somado: volta o espaço antes de escrever o aviso.
      if (images.length > 0) y -= SECTION_GAP - mm(4);
      y = ensureSpace(c, y, mm(24));
      setFont(pdf, fonts.body, 13, COLOR_MUTED);
      pdf.text(`${pdfCount} PDF anexado${pdfCount > 1 ? "s" : ""} nas páginas seguintes.`, margin, y + mm(14));
      y += mm(24) + SECTION_GAP;
    }
  }

  if (report.repairDescription) {
    y = drawTextSection(c, y, descriptionTitle(report.reportType), "descricao", report.repairDescription);
  }
  if (report.observations) {
    y = drawTextSection(c, y, "Observações", "observacoes", report.observations);
  }

  const reportBytes = pdf.output("arraybuffer");
  let finalBytes: ArrayBuffer | Uint8Array = reportBytes;

  if (attachedPdfBytes.length > 0) {
    try {
      finalBytes = await mergePdfBytes(reportBytes, attachedPdfBytes);
    } catch (e) {
      console.error("Falha ao juntar os PDFs anexados — baixando o relatório sem eles.", e);
      failedPhotos += attachedPdfBytes.length;
    }
  }

  if (report.checklistTemplateId) {
    try {
      const template = await checklistService.getById(report.checklistTemplateId);
      if (template) {
        const checklistBytes = await buildFilledChecklistBytes(template, report);
        if (checklistBytes) {
          finalBytes = await mergePdfBytes(finalBytes, [checklistBytes]);
        }
      } else {
        console.warn(`[checklist] Template ${report.checklistTemplateId} não encontrado — baixando só o relatório.`);
      }
    } catch (e) {
      console.error("Falha ao anexar checklist ao PDF — baixando só o relatório.", e);
    }
  }

  const blob = new Blob([finalBytes as BlobPart], { type: "application/pdf" });
  const link = document.createElement("a");
  link.href = URL.createObjectURL(blob);
  link.download = `${report.serviceOrderNumber}-relatorio.pdf`;
  document.body.appendChild(link);
  link.click();
  document.body.removeChild(link);
  URL.revokeObjectURL(link.href);
  return { failedPhotos };
}

/**
 * Baixa só o checklist preenchido do relatório (sem o relatório fotográfico), em um PDF à parte.
 * Devolve "sem-checklist" quando o relatório não usou checklist e "modelo-removido" quando o modelo escolhido não existe mais.
 */
export async function downloadChecklistPdf(report: TechnicalReport): Promise<"ok" | "sem-checklist" | "modelo-removido"> {
  if (!report.checklistTemplateId) return "sem-checklist";
  const template = await checklistService.getById(report.checklistTemplateId);
  if (!template) return "modelo-removido";
  const bytes = await buildFilledChecklistBytes(template, report);
  if (!bytes) return "modelo-removido";
  const blob = new Blob([bytes as BlobPart], { type: "application/pdf" });
  const link = document.createElement("a");
  link.href = URL.createObjectURL(blob);
  link.download = `${report.serviceOrderNumber}-checklist.pdf`;
  document.body.appendChild(link);
  link.click();
  document.body.removeChild(link);
  URL.revokeObjectURL(link.href);
  return "ok";
}
