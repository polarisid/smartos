"use client";

import { useEffect, useRef, useState } from "react";
import Link from "next/link";
import { Card, CardContent, CardDescription, CardHeader, CardTitle } from "@/components/ui/card";
import { Table, TableBody, TableCell, TableHead, TableHeader, TableRow } from "@/components/ui/table";
import { Input } from "@/components/ui/input";
import { Button } from "@/components/ui/button";
import { Badge } from "@/components/ui/badge";
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from "@/components/ui/select";
import {
  Dialog,
  DialogContent,
  DialogHeader,
  DialogTitle,
  DialogDescription,
} from "@/components/ui/dialog";
import {
  AlertDialog,
  AlertDialogAction,
  AlertDialogCancel,
  AlertDialogContent,
  AlertDialogDescription,
  AlertDialogFooter,
  AlertDialogHeader,
  AlertDialogTitle,
} from "@/components/ui/alert-dialog";
import { useToast } from "@/hooks/use-toast";
import { Camera, Loader2, Search, ExternalLink, ImageIcon, Download, FolderDown, ChevronLeft, ChevronRight, Trash2, ClipboardCheck, FileText } from "lucide-react";
import { technicalReportService } from "@/services/supabase/technicalReportService";
import { type TechnicalReport, type TechnicalReportPhotoCategory } from "@/lib/data";
import { format } from "date-fns";
import { isProductPhotoCategory, productPhotoLabel } from "@/lib/productLine";
import { downloadPhotosFromPdfs } from "@/lib/pdfImages";
import { downloadChecklistPdf } from "@/lib/technicalReportPdf";
import { isPdfAttachment, attachmentDisplayName, EXCHANGE_CATEGORY_LABELS } from "@/lib/reportAttachments";
import { asJpegDownload } from "@/lib/imageCompression";

const CATEGORY_LABELS: Record<TechnicalReportPhotoCategory, string> = {
  produto_frontal: "Produto - Frontal",
  produto_traseira: "Produto - Traseira",
  produto_serial: "Produto - Etiqueta Serial",
  defeito: "Defeito Apresentado",
  pos_reparo: "Pós-Reparo",
  ...EXCHANGE_CATEGORY_LABELS,
};

// Fotos do produto com nome próprio (configuradas por linha) caem no "Produto - <nome>".
const categoryLabel = (category: TechnicalReportPhotoCategory, label?: string) =>
  CATEGORY_LABELS[category] || (isProductPhotoCategory(category) ? `Produto - ${productPhotoLabel(category, label)}` : category);

const PAGE_SIZE = 20;

type DateRangeKey = "today" | "7d" | "30d" | "all";

const DATE_RANGE_OPTIONS: { key: DateRangeKey; label: string }[] = [
  { key: "today", label: "Hoje" },
  { key: "7d", label: "Últimos 7 dias" },
  { key: "30d", label: "Últimos 30 dias" },
  { key: "all", label: "Todos" },
];

function resolveDateFrom(key: DateRangeKey): Date | undefined {
  const now = new Date();
  if (key === "today") {
    return new Date(now.getFullYear(), now.getMonth(), now.getDate());
  }
  if (key === "7d") {
    return new Date(now.getTime() - 7 * 24 * 60 * 60 * 1000);
  }
  if (key === "30d") {
    return new Date(now.getTime() - 30 * 24 * 60 * 60 * 1000);
  }
  return undefined;
}

function scoreBadgeClasses(score?: number): string {
  if (score == null) return "bg-muted text-muted-foreground";
  if (score >= 8) return "bg-green-100 text-green-800 border-green-200";
  if (score >= 5) return "bg-amber-100 text-amber-800 border-amber-200";
  return "bg-red-100 text-red-800 border-red-200";
}

// cache: 'no-store' é necessário aqui: as mesmas URLs já carregam como
// thumbnail via <img> no modal, então o navegador guarda a resposta em
// cache - um fetch() posterior pra essa mesma URL pode reaproveitar essa
// entrada de um jeito que falha a checagem de CORS ("Failed to fetch"),
// mesmo o servidor mandando os headers de CORS certinho.
async function downloadPhoto(url: string, filename: string) {
  const res = await fetch(url, { cache: "no-store" });
  const file = await asJpegDownload(await res.blob(), filename);
  const blobUrl = URL.createObjectURL(file.blob);
  const a = document.createElement("a");
  a.href = blobUrl;
  a.download = file.filename;
  document.body.appendChild(a);
  a.click();
  a.remove();
  URL.revokeObjectURL(blobUrl);
}

const CATEGORY_FILENAME_LABELS: Record<TechnicalReportPhotoCategory, string> = {
  produto_frontal: "FRONTAL",
  produto_traseira: "TRASEIRA",
  produto_serial: "SERIAL",
  defeito: "DEFEITO",
  pos_reparo: "POS_REPARO",
  rma_novo: "PRODUTO_NOVO",
  rma_antigo: "PRODUTO_ANTIGO",
  antigo_frontal: "ANTIGO_FRONTAL",
  antigo_traseira: "ANTIGO_TRASEIRA",
  antigo_serial: "ANTIGO_SERIAL",
  novo_frontal: "NOVO_FRONTAL",
  novo_traseira: "NOVO_TRASEIRA",
  novo_serial: "NOVO_SERIAL",
  nota_fiscal: "NOTA_FISCAL",
  carta_troca: "CARTA_TROCA",
};

function photoFilename(report: TechnicalReport, category: TechnicalReportPhotoCategory, url: string, index: number) {
  const ext = url.split(".").pop()?.split("?")[0] || "jpg";
  const base = CATEGORY_FILENAME_LABELS[category] || category.replace(/^produto_/, "").toUpperCase();
  const label = base + (index > 0 ? `_${index + 1}` : "");
  return `${report.serviceOrderNumber}_${label}.${ext}`;
}

async function downloadAllPhotos(report: TechnicalReport) {
  const { default: JSZip } = await import("jszip");
  const zip = new JSZip();

  const sorted = report.photos.slice().sort((a, b) => a.category.localeCompare(b.category) || a.order - b.order);
  const seen: Record<string, number> = {};

  await Promise.all(
    sorted.map(async (photo) => {
      const idx = seen[photo.category] ?? 0;
      seen[photo.category] = idx + 1;
      const filename = photoFilename(report, photo.category, photo.url, idx);
      const res = await fetch(photo.url, { cache: "no-store" });
      const file = await asJpegDownload(await res.blob(), filename);
      zip.file(file.filename, file.blob);
    })
  );

  const zipBlob = await zip.generateAsync({ type: "blob" });
  const blobUrl = URL.createObjectURL(zipBlob);
  const a = document.createElement("a");
  a.href = blobUrl;
  a.download = `${report.serviceOrderNumber}-fotos.zip`;
  document.body.appendChild(a);
  a.click();
  a.remove();
  URL.revokeObjectURL(blobUrl);
}

export default function AdminReportsPage() {
  const { toast } = useToast();

  // Extrair as fotos de PDFs de relatório (ex.: o técnico mandou o PDF e o envio ao sistema não chegou a concluir).
  const pdfInputRef = useRef<HTMLInputElement>(null);
  const [isExtracting, setIsExtracting] = useState(false);
  const [checklistLoadingId, setChecklistLoadingId] = useState<string | null>(null);
  const handleExtractPdfs = async (list: FileList | null) => {
    const files = Array.from(list || []);
    if (files.length === 0) return;
    setIsExtracting(true);
    try {
      const r = await downloadPhotosFromPdfs(files);
      if (r.photos === 0) {
        toast({
          variant: "destructive",
          title: "Nenhuma foto encontrada",
          description: "Não há fotos dentro " + (files.length > 1 ? "desses PDFs" : "desse PDF") + ": ele foi gerado sem as fotos (ou não é um PDF de relatório do app).",
        });
      } else {
        toast({
          title: `${r.photos} foto(s) extraída(s) de ${r.pdfs - r.withoutPhotos.length} PDF(s)`,
          description: r.withoutPhotos.length > 0 ? `Sem fotos: ${r.withoutPhotos.join(", ")}` : "O ZIP foi baixado.",
        });
      }
    } catch (e: any) {
      toast({ variant: "destructive", title: "Não foi possível extrair as fotos", description: e?.message });
    } finally {
      setIsExtracting(false);
    }
  };
  const [reports, setReports] = useState<TechnicalReport[]>([]);
  const [total, setTotal] = useState(0);
  const [page, setPage] = useState(0);
  const [loading, setLoading] = useState(true);
  const [avgScore, setAvgScore] = useState<number | null>(null);
  const [reloadKey, setReloadKey] = useState(0);

  const [searchInput, setSearchInput] = useState("");
  const [search, setSearch] = useState("");
  const [dateRange, setDateRange] = useState<DateRangeKey>("30d");

  const [photosDialogReport, setPhotosDialogReport] = useState<TechnicalReport | null>(null);
  const [isLoadingPhotos, setIsLoadingPhotos] = useState(false);
  const [isDownloadingAll, setIsDownloadingAll] = useState(false);

  const [deleteTarget, setDeleteTarget] = useState<TechnicalReport | null>(null);
  const [isDeleting, setIsDeleting] = useState(false);

  // Debounce da busca — evita disparar uma query a cada tecla digitada.
  useEffect(() => {
    const timer = setTimeout(() => {
      setSearch(searchInput);
      setPage(0);
    }, 300);
    return () => clearTimeout(timer);
  }, [searchInput]);

  useEffect(() => {
    setPage(0);
  }, [dateRange]);

  useEffect(() => {
    let cancelled = false;
    setLoading(true);
    const dateFrom = resolveDateFrom(dateRange);

    Promise.all([
      technicalReportService.getPaginated({ page, pageSize: PAGE_SIZE, search, dateFrom }),
      technicalReportService.getScoresInRange({ search, dateFrom }),
    ])
      .then(([{ reports: reportsPage, total: totalCount }, scores]) => {
        if (cancelled) return;
        setReports(reportsPage);
        setTotal(totalCount);
        setAvgScore(scores.length > 0 ? scores.reduce((sum, s) => sum + s, 0) / scores.length : null);
      })
      .finally(() => {
        if (!cancelled) setLoading(false);
      });

    return () => { cancelled = true; };
  }, [page, search, dateRange, reloadKey]);

  const totalPages = Math.max(1, Math.ceil(total / PAGE_SIZE));

  const handleOpenPhotos = async (report: TechnicalReport) => {
    setPhotosDialogReport(report);
    setIsLoadingPhotos(true);
    try {
      const full = await technicalReportService.getById(report.id);
      setPhotosDialogReport(full);
    } finally {
      setIsLoadingPhotos(false);
    }
  };

  const handleConfirmDelete = async () => {
    if (!deleteTarget) return;
    setIsDeleting(true);
    try {
      // Busca o relatório completo (a listagem não traz `photos`) pra também
      // limpar os arquivos no Storage, não só a linha no banco.
      const full = await technicalReportService.getById(deleteTarget.id);
      if (full) {
        await Promise.all(full.photos.map(p => technicalReportService.deleteReportPhoto(p.path)));
      }
      await technicalReportService.remove(deleteTarget.id);

      toast({ title: "Relatório excluído." });
      setDeleteTarget(null);

      // Se essa era a única linha da página atual (e não é a primeira página),
      // volta uma página pra não ficar numa página vazia.
      if (reports.length === 1 && page > 0) {
        setPage(p => p - 1);
      } else {
        setReloadKey(k => k + 1);
      }
    } catch (e: any) {
      toast({ variant: "destructive", title: "Erro ao excluir relatório", description: e?.message });
    } finally {
      setIsDeleting(false);
    }
  };

  // Baixa só o checklist preenchido deste relatório (PDF separado do relatório fotográfico).
  const handleDownloadChecklist = async (report: TechnicalReport) => {
    setChecklistLoadingId(report.id);
    try {
      // A lista traz só o resumo; o checklist usa série, observações e assinatura, então busca o relatório completo.
      const full = (await technicalReportService.getById(report.id)) || report;
      const result = await downloadChecklistPdf(full);
      if (result === "sem-checklist") toast({ variant: "destructive", title: "Sem checklist", description: "Este relatório não usou checklist." });
      else if (result === "modelo-removido") toast({ variant: "destructive", title: "Modelo de checklist não encontrado", description: "O modelo usado neste relatório foi removido." });
    } catch (e: any) {
      console.error("Falha ao gerar o checklist", e);
      toast({ variant: "destructive", title: "Não foi possível gerar o checklist", description: e?.message });
    } finally {
      setChecklistLoadingId(null);
    }
  };

  const handleDownloadAll = async () => {
    if (!photosDialogReport) return;
    setIsDownloadingAll(true);
    try {
      await downloadAllPhotos(photosDialogReport);
    } finally {
      setIsDownloadingAll(false);
    }
  };

  return (
    <div className="p-4 md:p-8 space-y-4">
      <Card>
        <CardHeader>
          <CardTitle className="flex items-center gap-2"><Camera className="h-5 w-5" /> Relatórios Fotográficos</CardTitle>
          <CardDescription>
            Relatórios enviados pelos técnicos ao final de cada reparo, com nota de qualidade avaliada por IA.
            {avgScore != null && ` Média no período: ${avgScore.toFixed(1)}/10.`}
            {` ${total} relatório${total === 1 ? "" : "s"} no período selecionado.`}
          </CardDescription>
        </CardHeader>
        <CardContent className="space-y-4">
          <div className="flex flex-wrap justify-end gap-2">
            <input ref={pdfInputRef} type="file" accept="application/pdf,.pdf" multiple className="hidden" onChange={e => { void handleExtractPdfs(e.target.files); e.target.value = ""; }} />
            <Button variant="outline" size="sm" disabled={isExtracting} onClick={() => pdfInputRef.current?.click()} title="Escolha PDFs de relatório (ex.: enviados pelo técnico) e baixe as fotos de dentro deles em um ZIP">
              {isExtracting ? <Loader2 className="mr-2 h-4 w-4 animate-spin" /> : <FolderDown className="mr-2 h-4 w-4" />} Extrair fotos de PDF
            </Button>
            <Button asChild variant="outline" size="sm">
              <Link href="/admin/reports/fotos"><ImageIcon className="mr-2 h-4 w-4" /> Fotos por linha de produto</Link>
            </Button>
          </div>
          <div className="flex flex-col sm:flex-row gap-2">
            <div className="relative flex-1 max-w-sm">
              <Search className="absolute left-3 top-1/2 -translate-y-1/2 h-4 w-4 text-muted-foreground" />
              <Input value={searchInput} onChange={e => setSearchInput(e.target.value)} placeholder="Buscar por OS, técnico ou modelo..." className="pl-9" />
            </div>
            <Select value={dateRange} onValueChange={v => setDateRange(v as DateRangeKey)}>
              <SelectTrigger className="w-full sm:w-48"><SelectValue /></SelectTrigger>
              <SelectContent>
                {DATE_RANGE_OPTIONS.map(opt => (
                  <SelectItem key={opt.key} value={opt.key}>{opt.label}</SelectItem>
                ))}
              </SelectContent>
            </Select>
          </div>

          {loading ? (
            <div className="flex justify-center py-10"><Loader2 className="h-6 w-6 animate-spin text-muted-foreground" /></div>
          ) : reports.length === 0 ? (
            <p className="text-center text-muted-foreground py-10">Nenhum relatório encontrado nesse período.</p>
          ) : (
            <>
              <Table>
                <TableHeader>
                  <TableRow>
                    <TableHead>OS</TableHead>
                    <TableHead>Técnico</TableHead>
                    <TableHead>Data</TableHead>
                    <TableHead>Produto</TableHead>
                    <TableHead>Nota (IA)</TableHead>
                    <TableHead className="text-right">Ações</TableHead>
                  </TableRow>
                </TableHeader>
                <TableBody>
                  {reports.map(report => (
                    <TableRow key={report.id}>
                      <TableCell className="font-mono">{report.serviceOrderNumber}</TableCell>
                      <TableCell>{report.technicianName || "-"}</TableCell>
                      <TableCell>
                        {format(report.createdAt, "dd/MM/yyyy")}
                        <span className="text-muted-foreground text-xs ml-1.5">{format(report.createdAt, "HH:mm")}</span>
                      </TableCell>
                      <TableCell>{report.productModel || "-"}</TableCell>
                      <TableCell>
                        {report.aiScore != null ? (
                          <Badge variant="outline" className={scoreBadgeClasses(report.aiScore)}>
                            {report.aiScore.toFixed(1)}/10
                          </Badge>
                        ) : (
                          <span className="text-xs text-muted-foreground">Sem nota</span>
                        )}
                      </TableCell>
                      <TableCell className="text-right space-x-2">
                        <Button variant="outline" size="sm" onClick={() => handleOpenPhotos(report)}>
                          <ImageIcon className="mr-2 h-4 w-4" /> Ver Fotos
                        </Button>
                        <Button
                          variant="outline"
                          size="sm"
                          disabled={!report.checklistTemplateId || checklistLoadingId === report.id}
                          onClick={() => handleDownloadChecklist(report)}
                          title={report.checklistTemplateId ? "Baixa só o checklist preenchido (PDF separado)" : "Este relatório não usou checklist"}
                        >
                          {checklistLoadingId === report.id ? <Loader2 className="mr-2 h-4 w-4 animate-spin" /> : <ClipboardCheck className="mr-2 h-4 w-4" />} Checklist
                        </Button>
                        <Button variant="outline" size="sm" asChild>
                          <Link href={`/report-view/${encodeURIComponent(report.serviceOrderNumber)}`} target="_blank">
                            <ExternalLink className="mr-2 h-4 w-4" /> Ver Relatório
                          </Link>
                        </Button>
                        <Button variant="destructive" size="sm" onClick={() => setDeleteTarget(report)}>
                          <Trash2 className="mr-2 h-4 w-4" /> Excluir
                        </Button>
                      </TableCell>
                    </TableRow>
                  ))}
                </TableBody>
              </Table>

              <div className="flex items-center justify-between pt-2">
                <p className="text-xs text-muted-foreground">Página {page + 1} de {totalPages}</p>
                <div className="flex gap-2">
                  <Button variant="outline" size="sm" onClick={() => setPage(p => Math.max(0, p - 1))} disabled={page === 0}>
                    <ChevronLeft className="h-4 w-4 mr-1" /> Anterior
                  </Button>
                  <Button variant="outline" size="sm" onClick={() => setPage(p => Math.min(totalPages - 1, p + 1))} disabled={page >= totalPages - 1}>
                    Próxima <ChevronRight className="h-4 w-4 ml-1" />
                  </Button>
                </div>
              </div>
            </>
          )}
        </CardContent>
      </Card>

      <Dialog open={!!photosDialogReport} onOpenChange={(open) => !open && setPhotosDialogReport(null)}>
        <DialogContent className="sm:max-w-2xl max-h-[85vh] overflow-y-auto">
          <DialogHeader>
            <div className="flex items-start justify-between gap-4 pr-6">
              <div>
                <DialogTitle>Fotos do Relatório — OS {photosDialogReport?.serviceOrderNumber}</DialogTitle>
                <DialogDescription>
                  Baixe fotos individuais para anexar em outro relatório ou usar em outra parte do sistema (ex: etiqueta serial).
                </DialogDescription>
              </div>
              <Button size="sm" onClick={handleDownloadAll} disabled={isDownloadingAll || isLoadingPhotos} className="shrink-0">
                {isDownloadingAll ? <Loader2 className="mr-2 h-4 w-4 animate-spin" /> : <FolderDown className="mr-2 h-4 w-4" />}
                {isDownloadingAll ? "Compactando..." : "Baixar Todas (.zip)"}
              </Button>
            </div>
          </DialogHeader>
          {isLoadingPhotos ? (
            <div className="flex justify-center py-10"><Loader2 className="h-6 w-6 animate-spin text-muted-foreground" /></div>
          ) : (
            <div className="grid grid-cols-2 sm:grid-cols-3 gap-4 pt-2">
              {photosDialogReport?.photos
                .slice()
                .sort((a, b) => a.category.localeCompare(b.category) || a.order - b.order)
                .map((photo, idx) => (
                  <div key={photo.path} className="space-y-1.5">
                    <div className="aspect-video rounded-md border bg-muted/30 overflow-hidden">
                      {isPdfAttachment({ path: photo.path, url: photo.url }) ? (
                        <a href={photo.url} target="_blank" rel="noreferrer" className="flex h-full w-full flex-col items-center justify-center gap-1 p-2 text-muted-foreground hover:text-foreground" title="Abrir o PDF">
                          <FileText className="h-8 w-8" />
                          <span className="line-clamp-2 break-all text-center text-[11px]">{attachmentDisplayName({ path: photo.path, url: photo.url })}</span>
                        </a>
                      ) : (
                        <img src={photo.url} alt={categoryLabel(photo.category, photo.label)} className="w-full h-full object-contain" />
                      )}
                    </div>
                    <p className="text-xs font-medium text-center">{categoryLabel(photo.category, photo.label)}</p>
                    <Button
                      variant="outline"
                      size="sm"
                      className="w-full"
                      onClick={() => downloadPhoto(photo.url, photoFilename(photosDialogReport, photo.category, photo.url, idx))}
                    >
                      <Download className="mr-2 h-3.5 w-3.5" /> Baixar
                    </Button>
                  </div>
                ))}
            </div>
          )}
        </DialogContent>
      </Dialog>

      <AlertDialog open={!!deleteTarget} onOpenChange={(open) => !open && !isDeleting && setDeleteTarget(null)}>
        <AlertDialogContent>
          <AlertDialogHeader>
            <AlertDialogTitle>Excluir relatório?</AlertDialogTitle>
            <AlertDialogDescription>
              Isso vai apagar o relatório da OS <strong>{deleteTarget?.serviceOrderNumber}</strong> e todas as fotos anexadas a ele, de forma permanente. Essa ação não pode ser desfeita.
            </AlertDialogDescription>
          </AlertDialogHeader>
          <AlertDialogFooter>
            <AlertDialogCancel disabled={isDeleting}>Cancelar</AlertDialogCancel>
            <AlertDialogAction onClick={handleConfirmDelete} disabled={isDeleting} className="bg-destructive text-destructive-foreground hover:bg-destructive/90">
              {isDeleting ? <Loader2 className="mr-2 h-4 w-4 animate-spin" /> : null}
              {isDeleting ? "Excluindo..." : "Excluir"}
            </AlertDialogAction>
          </AlertDialogFooter>
        </AlertDialogContent>
      </AlertDialog>
    </div>
  );
}
