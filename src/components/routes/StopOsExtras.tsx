"use client";

import { useState } from "react";
import { useQuery } from "@tanstack/react-query";
import { format } from "date-fns";
import { ClipboardList, Download, ExternalLink, Loader2 } from "lucide-react";
import { Button } from "@/components/ui/button";
import { OsContact } from "@/components/OsContact";
import { OsQuotesCard } from "@/components/OsQuotesCard";
import { technicalReportService } from "@/services/supabase/technicalReportService";
import { REPORT_TYPE_LABELS } from "@/lib/reportSections";
import { stopDetailFields, stopPartLines } from "@/lib/stopDetails";
import { cn } from "@/lib/utils";
import type { RouteStop, TechnicalReport } from "@/lib/data";

/**
 * Parte "extra" dos detalhes de uma OS na rota (tela do técnico): todos os dados da parada,
 * o relatório técnico já feito para a OS e o orçamento gerado no SmartOS.
 * Fica dentro do bloco expandido, então só consulta o servidor quando o técnico abre a OS.
 */
export function StopOsExtras({ stop, className }: { stop: RouteStop; className?: string }) {
  const fields = stopDetailFields(stop);
  const parts = stopPartLines(stop);

  return (
    <div className={cn("space-y-3", className)}>
      <div className="rounded-md border bg-background/60 p-2.5 space-y-2">
        <p className="font-bold text-[10px] uppercase text-muted-foreground">Dados completos da OS</p>
        <dl className="grid grid-cols-2 gap-x-3 gap-y-2 text-xs">
          {fields.map(f => (
            <div key={f.label} className={f.wide ? "col-span-2" : undefined}>
              <dt className="font-bold text-[10px] uppercase text-muted-foreground">{f.label}</dt>
              <dd className={cn("font-medium break-words", f.mono && "font-mono")}>{f.value}</dd>
            </div>
          ))}
          {parts.length > 0 && (
            <div className="col-span-2">
              <dt className="font-bold text-[10px] uppercase text-muted-foreground">Peças</dt>
              <dd className="space-y-0.5">
                {parts.map((line, i) => <p key={i} className="font-mono text-[11px] break-words">{line}</p>)}
              </dd>
            </div>
          )}
        </dl>
      </div>

      <div className="rounded-md border bg-background/60 p-2.5 space-y-2">
        <p className="font-bold text-[10px] uppercase text-muted-foreground">Contato do cliente</p>
        <OsContact serviceOrder={stop.serviceOrder} />
      </div>

      <StopTechnicalReport serviceOrder={stop.serviceOrder} />
      <OsQuotesCard osNumber={stop.serviceOrder} />
    </div>
  );
}

function StopTechnicalReport({ serviceOrder }: { serviceOrder: string }) {
  const os = serviceOrder.trim();
  const [downloading, setDownloading] = useState<string | null>(null);
  const { data: reports = [] } = useQuery({
    queryKey: ["os-technical-reports", os],
    queryFn: () => technicalReportService.getByServiceOrderNumber(os),
    enabled: os.length > 0,
    staleTime: 60_000,
    retry: false,
  });

  if (reports.length === 0) return null;

  const download = async (report: TechnicalReport) => {
    setDownloading(report.id);
    try {
      const { buildAndDownloadPdf } = await import("@/lib/technicalReportPdf");
      await buildAndDownloadPdf(report);
    } catch (e) {
      console.error("Falha ao gerar PDF", e);
    } finally {
      setDownloading(null);
    }
  };

  return (
    <div className="space-y-2">
      {reports.map(report => (
        <div key={report.id} className="rounded-lg border bg-card/60 p-3 text-sm space-y-2">
          <div className="flex flex-wrap items-center gap-2">
            <ClipboardList className="h-4 w-4 text-primary" />
            <span className="font-semibold">Relatório técnico</span>
            <span className="rounded-full border px-2 py-0.5 text-[11px] font-semibold">{REPORT_TYPE_LABELS[report.reportType || "reparo"]}</span>
            <span className="ml-auto text-xs text-muted-foreground">{format(report.createdAt, "dd/MM/yyyy")}</span>
          </div>
          <p className="text-xs text-muted-foreground">
            {[report.technicianName, `${report.photos.length} foto(s)/anexo(s)`].filter(Boolean).join(" · ")}
          </p>
          <div className="flex gap-2">
            <Button asChild size="sm" variant="outline" className="flex-1 h-8 text-xs">
              <a href={`/report-view/${encodeURIComponent(report.serviceOrderNumber)}`} target="_blank" rel="noreferrer">
                <ExternalLink className="mr-1.5 h-3.5 w-3.5" /> Ver relatório
              </a>
            </Button>
            <Button size="sm" variant="outline" className="flex-1 h-8 text-xs" onClick={() => download(report)} disabled={downloading === report.id}>
              {downloading === report.id ? <Loader2 className="mr-1.5 h-3.5 w-3.5 animate-spin" /> : <Download className="mr-1.5 h-3.5 w-3.5" />}
              Baixar PDF
            </Button>
          </div>
        </div>
      ))}
    </div>
  );
}
