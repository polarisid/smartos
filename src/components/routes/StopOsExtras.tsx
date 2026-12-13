"use client";

import { useState } from "react";
import { useQuery } from "@tanstack/react-query";
import { format } from "date-fns";
import { ChevronDown, ClipboardList, Download, ExternalLink, FileText, Loader2 } from "lucide-react";
import { Collapsible, CollapsibleContent, CollapsibleTrigger } from "@/components/ui/collapsible";
import { Button } from "@/components/ui/button";
import { OsContact } from "@/components/OsContact";
import { OsQuotesCard } from "@/components/OsQuotesCard";
import { technicalReportService } from "@/services/supabase/technicalReportService";
import { REPORT_TYPE_LABELS } from "@/lib/reportSections";
import { stopDetailFields, stopPartLines } from "@/lib/stopDetails";
import { cn } from "@/lib/utils";
import type { RouteStop, TechnicalReport } from "@/lib/data";
import { fillVisitTemplate } from "@/lib/routePlanning";
import { useAuth } from "@/context/AuthContext";
import { externalOrderService } from "@/services/externalOrderService";

/**
 * Parte "extra" dos detalhes de uma OS na rota (tela do técnico): todos os dados da parada,
 * o relatório técnico já feito para a OS e o orçamento gerado no SmartOS.
 * Fica dentro do bloco expandido, então só consulta o servidor quando o técnico abre a OS.
 */
export function StopOsExtras({ stop, visitTemplate, className }: { stop: RouteStop; visitTemplate?: string; className?: string }) {
  const fields = stopDetailFields(stop);
  const parts = stopPartLines(stop);

  return (
    <div className={cn("space-y-2", className)}>
      {/* O que se usa na porta do cliente vem primeiro; a ficha completa fica recolhida no fim. */}
      <OsContact serviceOrder={stop.serviceOrder} message={visitTemplate ? fillVisitTemplate(visitTemplate, stop) : undefined} />
      <OsQuotesCard osNumber={stop.serviceOrder} />
      <StopTechnicalReport serviceOrder={stop.serviceOrder} />

      <Collapsible className="rounded-lg border bg-card">
        <CollapsibleTrigger className="group flex w-full items-center gap-2 px-3 py-2.5 text-sm font-semibold">
          <FileText className="h-5 w-5 text-muted-foreground" />
          Dados completos da OS
          <ChevronDown className="ml-auto h-4 w-4 text-muted-foreground transition-transform group-data-[state=open]:rotate-180" />
        </CollapsibleTrigger>
        <CollapsibleContent className="space-y-2 border-t p-3">
          <DefectDescription serviceOrder={stop.serviceOrder} />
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
        </CollapsibleContent>
      </Collapsible>
    </div>
  );
}

/** "Defect Detail Description" do GSPN. Fica dentro do bloco recolhido: só consulta quando ele é aberto. */
function DefectDescription({ serviceOrder }: { serviceOrder: string }) {
  const { activeUnidadeId, appUser } = useAuth();
  const os = serviceOrder.trim();
  const { data, isFetching, isError } = useQuery({
    queryKey: ["os-defect", os, activeUnidadeId, appUser?.uid],
    queryFn: () => externalOrderService.getDefect(os, activeUnidadeId),
    enabled: os.length > 0 && appUser?.role !== "driver",
    staleTime: 30 * 60 * 1000,
    retry: false,
  });

  if (data) {
    return (
      <div className="text-xs">
        <p className="font-bold text-[10px] uppercase text-muted-foreground">Descrição do defeito</p>
        <p className="whitespace-pre-line break-words font-medium">{data}</p>
      </div>
    );
  }
  if (isFetching) return <p className="flex items-center gap-2 text-xs text-muted-foreground"><Loader2 className="h-3.5 w-3.5 animate-spin" /> Buscando a descrição do defeito...</p>;
  if (isError) return <p className="text-xs text-muted-foreground">Não foi possível buscar a descrição do defeito agora.</p>;
  return null;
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
        <div key={report.id} className="flex items-center gap-2 rounded-lg border bg-card p-2 pl-3">
          <ClipboardList className="h-5 w-5 shrink-0 text-primary" />
          <div className="min-w-0 flex-1 leading-tight">
            <p className="truncate text-sm font-semibold">Relatório · {REPORT_TYPE_LABELS[report.reportType || "reparo"]}</p>
            <p className="truncate text-[11px] text-muted-foreground">
              {[format(report.createdAt, "dd/MM"), report.technicianName, `${report.photos.length} foto(s)`].filter(Boolean).join(" · ")}
            </p>
          </div>
          <Button asChild size="icon" variant="outline" className="h-10 w-10 shrink-0">
            <a href={`/report-view/${encodeURIComponent(report.serviceOrderNumber)}`} target="_blank" rel="noreferrer" aria-label="Ver relatório" title="Ver relatório"><ExternalLink /></a>
          </Button>
          <Button size="icon" variant="outline" className="h-10 w-10 shrink-0" onClick={() => download(report)} disabled={downloading === report.id} aria-label="Baixar PDF" title="Baixar PDF">
            {downloading === report.id ? <Loader2 className="animate-spin" /> : <Download />}
          </Button>
        </div>
      ))}
    </div>
  );
}
