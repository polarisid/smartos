// Estrutura do Relatório Técnico compartilhada pela tela de visualização e pelo PDF:
// quais seções existem, a ordem, os títulos e a barra de informações (OS, data, técnico...).
// Assim os dois mostram sempre a mesma coisa.

import { format } from "date-fns";
import type { TechnicalReport, TechnicalReportPhoto } from "@/lib/data";
import { productPhotosOf, productPhotoLabel } from "./productLine";
import {
    EXCHANGE_LETTER_CATEGORY,
    INVOICE_CATEGORY,
    NEW_PRODUCT_SLOTS,
    OLD_PRODUCT_SLOTS,
    RMA_NEW_CATEGORY,
    RMA_OLD_CATEGORY,
} from "./reportAttachments";

export type SectionIcon = "produto" | "defeito" | "reparo" | "rma" | "descricao" | "observacoes" | "documento";

export type ReportSection = {
    key: string;
    title: string;
    icon: SectionIcon;
    /** Fotos e PDFs anexados da seção, na ordem de exibição. */
    photos: TechnicalReportPhoto[];
    /** Fotos com legenda (Frontal/Traseira/Serial...), em até 3 colunas; senão, cartões de largura fixa. */
    labeled: boolean;
};

export type ReportInfoField = { label: string; value?: string; mono?: boolean };

export const REPORT_TYPE_LABELS = {
    reparo: "Reparo",
    visita: "Visita",
    rma: "Troca RMA",
    coleta: "Coleta",
} as const;

const byOrder = (a: TechnicalReportPhoto, b: TechnicalReportPhoto) => (a.order ?? 0) - (b.order ?? 0);
const inCategory = (photos: TechnicalReportPhoto[], ...categories: string[]) =>
    photos.filter(p => categories.includes(p.category)).sort(byOrder);

/** Fotos de slots fixos (antigo_/novo_): na ordem dos slots, com a legenda do slot. */
function slotPhotos(photos: TechnicalReportPhoto[], slots: { key: string; label: string }[]): TechnicalReportPhoto[] {
    return slots.flatMap(slot =>
        photos.filter(p => p.category === slot.key).sort(byOrder).map(p => ({ ...p, label: slot.label }))
    );
}

/** Seções com fotos do relatório, na ordem em que aparecem. Seção sem foto não entra. */
export function buildPhotoSections(report: Pick<TechnicalReport, "photos" | "reportType">): ReportSection[] {
    const photos = report.photos || [];
    const oldTitle = report.reportType === "coleta" ? "Produto Coletado" : "Produto Antigo";

    const sections: ReportSection[] = [
        { key: "produto", title: "Fotos do Produto", icon: "produto", labeled: true,
            photos: productPhotosOf(photos).map(p => ({ ...p, label: productPhotoLabel(p.category, p.label) })) },
        { key: "defeito", title: "Defeito Apresentado", icon: "defeito", labeled: false, photos: inCategory(photos, "defeito") },
        { key: "pos_reparo", title: "Pós-Reparo", icon: "reparo", labeled: false, photos: inCategory(photos, "pos_reparo") },
        { key: "antigo", title: oldTitle, icon: "rma", labeled: true, photos: slotPhotos(photos, OLD_PRODUCT_SLOTS) },
        { key: "novo", title: "Kit Novo", icon: "rma", labeled: true, photos: slotPhotos(photos, NEW_PRODUCT_SLOTS) },
        { key: INVOICE_CATEGORY, title: "Nota Fiscal", icon: "documento", labeled: false, photos: inCategory(photos, INVOICE_CATEGORY) },
        { key: EXCHANGE_LETTER_CATEGORY, title: "Carta de Troca", icon: "documento", labeled: false, photos: inCategory(photos, EXCHANGE_LETTER_CATEGORY) },
        // Relatórios de troca feitos antes dessa versão
        { key: RMA_NEW_CATEGORY, title: "Produto novo", icon: "rma", labeled: false, photos: inCategory(photos, RMA_NEW_CATEGORY) },
        { key: RMA_OLD_CATEGORY, title: "Produto antigo", icon: "rma", labeled: false, photos: inCategory(photos, RMA_OLD_CATEGORY) },
    ];
    return sections.filter(s => s.photos.length > 0);
}

/** Título do texto principal: o que foi feito no reparo, na troca ou na coleta. */
export function descriptionTitle(type?: TechnicalReport["reportType"]): string {
    return type === "rma" ? "Descrição da Troca" : type === "coleta" ? "Descrição da Coleta" : "Descrição do Reparo";
}

/** Barra de informações do topo. Na coleta/troca, produto e série são os do produto antigo; o kit novo vem separado. */
export function reportInfoFields(report: TechnicalReport): ReportInfoField[] {
    const exchange = report.reportType === "rma" || report.reportType === "coleta";
    return [
        { label: "OS", value: report.serviceOrderNumber, mono: true },
        { label: "Data", value: format(report.createdAt, "dd/MM/yyyy") },
        { label: "Técnico", value: report.technicianName },
        { label: exchange ? "Produto antigo" : "Produto", value: report.productModel, mono: true },
        { label: exchange ? "Série antigo" : "Série", value: report.serialNumber, mono: true },
        { label: "Kit novo", value: report.newProductModel, mono: true },
        { label: "Série kit novo", value: report.newSerialNumber, mono: true },
        ...(exchange ? [{ label: "Tipo", value: report.reportType === "rma" ? REPORT_TYPE_LABELS.rma : REPORT_TYPE_LABELS.coleta }] : []),
    ];
}
