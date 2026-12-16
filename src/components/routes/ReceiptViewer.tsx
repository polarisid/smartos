"use client";

import { useEffect, useState } from "react";
import { ChevronLeft, ChevronRight, Download, ExternalLink, Loader2 } from "lucide-react";
import { Button } from "@/components/ui/button";
import { useToast } from "@/hooks/use-toast";
import { asJpegDownload } from "@/lib/imageCompression";
import { ReceiptAnalysisLine, useReceiptAnalysis } from "@/components/NfceStatus";
import type { NfceRef } from "@/lib/nfceKey";
import { Dialog, DialogContent, DialogDescription, DialogHeader, DialogTitle } from "@/components/ui/dialog";
import { routeExpenseService, isPdfPath } from "@/services/supabase/routeExpenseService";

// Abre as fotos e PDFs do comprovante (bucket privado: o link é assinado e dura 1 hora).
// Com mais de um arquivo, mostra "1 de 3" e botões para passar de um para o outro.
/** Admin: gasto cujos comprovantes têm a nota fiscal procurada ao abrir (QR Code da foto ou texto do PDF). */
export type ReceiptNfceTarget = { expenseId: string; refs?: NfceRef[]; onSaved: () => void };

export function ReceiptViewer({ paths, title, onClose, nfce }: { paths: string[] | null; title?: string; onClose: () => void; nfce?: ReceiptNfceTarget }) {
  const [index, setIndex] = useState(0);
  const [url, setUrl] = useState<string | null>(null);
  const [error, setError] = useState<string | null>(null);

  const list = paths || [];
  const path = list[index] ?? null;

  // ao abrir outro gasto, volta para o primeiro arquivo
  useEffect(() => { setIndex(0); }, [paths]);

  useEffect(() => {
    setUrl(null);
    setError(null);
    if (!path) return;
    let cancelled = false;
    routeExpenseService.getReceiptUrl(path)
      .then(u => { if (!cancelled) setUrl(u); })
      .catch(e => { if (!cancelled) setError(e?.message || "Não foi possível abrir o comprovante."); });
    return () => { cancelled = true; };
  }, [path]);

  const many = list.length > 1;
  const { toast } = useToast();
  const [downloading, setDownloading] = useState(false);

  // Baixa o arquivo (o link assinado abre na aba em vez de baixar). Foto WebP/PNG sai em JPEG; PDF sai como está.
  const download = async () => {
    if (!url || !path) return;
    setDownloading(true);
    try {
      const res = await fetch(url, { cache: "no-store" });
      if (!res.ok) throw new Error(`HTTP ${res.status}`);
      const base = (path.split("/").pop() || "comprovante").replace(/\.\w+$/, "").slice(0, 8);
      const ext = (path.split(".").pop() || "jpg").toLowerCase();
      const file = await asJpegDownload(await res.blob(), `comprovante${many ? `-${index + 1}` : ""}-${base}.${ext}`);
      const blobUrl = URL.createObjectURL(file.blob);
      const a = document.createElement("a");
      a.href = blobUrl;
      a.download = file.filename;
      document.body.appendChild(a);
      a.click();
      a.remove();
      URL.revokeObjectURL(blobUrl);
    } catch (e) {
      console.error("Erro ao baixar o comprovante:", e);
      toast({ variant: "destructive", title: "Não foi possível baixar o comprovante" });
    } finally {
      setDownloading(false);
    }
  };

  return (
    <Dialog open={list.length > 0} onOpenChange={o => !o && onClose()}>
      <DialogContent className="max-w-2xl">
        <DialogHeader>
          <DialogTitle>{many ? `Comprovante ${index + 1} de ${list.length}` : "Comprovante"}</DialogTitle>
          <DialogDescription>{title || "Foto ou PDF enviado no lançamento do gasto."}</DialogDescription>
        </DialogHeader>
        {nfce && list.length > 0 && <ExpenseNfce key={nfce.expenseId} target={nfce} paths={list} />}
        <div className="flex min-h-[200px] items-center justify-center overflow-auto rounded-md bg-muted">
          {error ? (
            <p className="p-6 text-center text-sm text-destructive">{error}</p>
          ) : !url ? (
            <Loader2 className="h-6 w-6 animate-spin text-muted-foreground" />
          ) : isPdfPath(path) ? (
            <iframe src={url} title="Comprovante em PDF" className="h-[70vh] w-full border-0" />
          ) : (
            // eslint-disable-next-line @next/next/no-img-element
            <img src={url} alt="Comprovante do gasto" className="max-h-[70vh] w-auto max-w-full object-contain" />
          )}
        </div>
        <div className="flex items-center justify-between gap-2">
          {many ? (
            <div className="flex items-center gap-1">
              <Button type="button" size="sm" variant="outline" className="gap-1" disabled={index === 0} onClick={() => setIndex(i => i - 1)}><ChevronLeft className="h-4 w-4" /> Anterior</Button>
              <Button type="button" size="sm" variant="outline" className="gap-1" disabled={index >= list.length - 1} onClick={() => setIndex(i => i + 1)}>Próximo <ChevronRight className="h-4 w-4" /></Button>
            </div>
          ) : <span />}
          {url && (
            <div className="flex items-center gap-3">
              <a href={url} target="_blank" rel="noreferrer" className="inline-flex items-center gap-1 text-xs text-muted-foreground hover:text-foreground hover:underline">
                <ExternalLink className="h-3 w-3" /> Abrir em outra aba
              </a>
              <Button type="button" size="sm" className="gap-1" onClick={download} disabled={downloading}>
                {downloading ? <Loader2 className="h-4 w-4 animate-spin" /> : <Download className="h-4 w-4" />} Baixar {isPdfPath(path) ? "PDF" : "imagem"}
              </Button>
            </div>
          )}
        </div>
      </DialogContent>
    </Dialog>
  );
}

// Fica num componente à parte (com key = gasto) para a leitura automática rodar uma vez por gasto aberto.
function ExpenseNfce({ target, paths }: { target: ReceiptNfceTarget; paths: string[] }) {
  const [state, setState] = useState({ refs: target.refs, checked: target.refs !== undefined });
  const analysis = useReceiptAnalysis({
    auto: !state.checked,
    loadFiles: () => Promise.all(paths.map(async p => {
      const res = await fetch(await routeExpenseService.getReceiptUrl(p), { cache: "no-store" });
      if (!res.ok) throw new Error("Não foi possível abrir o comprovante.");
      return { blob: await res.blob(), pdf: isPdfPath(p) };
    })),
    save: async refs => {
      await routeExpenseService.setReceiptNfce(target.expenseId, refs);
      setState({ refs, checked: true });
      target.onSaved();
    },
  });
  return <ReceiptAnalysisLine refs={state.refs} checked={state.checked} status={analysis.status} onRetry={() => void analysis.run()} />;
}
