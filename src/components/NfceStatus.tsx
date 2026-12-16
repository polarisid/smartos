"use client";

import { useEffect, useRef, useState } from "react";
import { AlertTriangle, CheckCircle2, ExternalLink, Loader2, RefreshCw } from "lucide-react";
import { Button } from "@/components/ui/button";
import { describeAccessKey, formatAccessKey, type NfceRef } from "@/lib/nfceKey";
import { readNfceFromImage, readNfceFromPdf, readNfceFromPhoto } from "@/lib/qrDecode";

export type NfceRead = { state: "lendo" } | { state: "ok"; ref: NfceRef } | { state: "nao" };

/**
 * Lê o QR Code do cupom quando a foto é escolhida. Só a última foto vale: se o técnico trocar a foto enquanto
 * a anterior ainda está sendo lida, o resultado da anterior é descartado.
 */
export function useNfceReader() {
  const [read, setRead] = useState<NfceRead | null>(null);
  const turn = useRef(0);
  const readPhoto = (photo: Blob | null) => {
    const mine = ++turn.current;
    if (!photo) { setRead(null); return; }
    setRead({ state: "lendo" });
    readNfceFromPhoto(photo)
      .then(ref => { if (turn.current === mine) setRead(ref ? { state: "ok", ref } : { state: "nao" }); })
      .catch(() => { if (turn.current === mine) setRead({ state: "nao" }); });
  };
  const reset = () => { turn.current++; setRead(null); };
  return { read, readPhoto, reset, ref: read?.state === "ok" ? read.ref : undefined };
}

/** Linha de status embaixo da foto do cupom. Não ler o QR não impede de salvar (nem todo comprovante é NFC-e). */
export function NfceStatus({ read }: { read: NfceRead | null }) {
  if (!read) return null;
  if (read.state === "lendo") {
    return <p className="flex items-center gap-1.5 text-xs text-muted-foreground"><Loader2 className="h-3.5 w-3.5 animate-spin" /> Lendo o QR Code do cupom...</p>;
  }
  if (read.state === "ok") {
    return <p className="flex items-start gap-1.5 text-xs text-green-700 dark:text-green-400"><CheckCircle2 className="mt-px h-3.5 w-3.5 shrink-0" /> Nota lida: {describeAccessKey(read.ref.key)}</p>;
  }
  return (
    <p className="flex items-start gap-1.5 text-xs text-amber-700 dark:text-amber-400">
      <AlertTriangle className="mt-px h-3.5 w-3.5 shrink-0" />
      Não deu para ler o QR Code. Se o cupom tiver QR Code, tire outra foto mais perto, com o QR nítido.
    </p>
  );
}

/** Só mostra o link se for de um site do governo: um QR Code falso não leva o admin para outro lugar. */
function isSefazUrl(url: string | undefined): url is string {
  if (!url) return false;
  try {
    const u = new URL(url);
    return (u.protocol === "https:" || u.protocol === "http:") && /(^|\.)gov\.br$/i.test(u.hostname);
  } catch {
    return false;
  }
}

/** Para o admin: a nota lida no QR Code (número, CNPJ do emitente, estado, mês) e o link da consulta na SEFAZ. */
export function NfceInfoLine({ refs, compact }: { refs: Array<{ key: string; url?: string }> | undefined; compact?: boolean }) {
  if (!refs?.length) return null;
  if (compact) {
    return (
      <div className="grid gap-0.5">
        {refs.map(r => (
          <span key={r.key} className="inline-flex flex-wrap items-center gap-x-1.5 text-[11px] text-muted-foreground" title={formatAccessKey(r.key)}>
            {describeAccessKey(r.key)}
            {isSefazUrl(r.url) && (
              <a href={r.url} target="_blank" rel="noreferrer" className="inline-flex items-center gap-0.5 text-primary hover:underline">
                <ExternalLink className="h-3 w-3" /> SEFAZ
              </a>
            )}
          </span>
        ))}
      </div>
    );
  }
  return (
    <div className="grid gap-1 rounded-md border p-3 text-sm">
      {refs.map(r => (
        <p key={r.key} className="flex flex-wrap items-center gap-x-2 gap-y-1">
          <span className="font-medium">Nota fiscal:</span>
          <span>{describeAccessKey(r.key)}</span>
          {isSefazUrl(r.url) && (
            <a href={r.url} target="_blank" rel="noreferrer" className="inline-flex items-center gap-1 text-primary hover:underline">
              <ExternalLink className="h-3.5 w-3.5" /> Consultar na SEFAZ
            </a>
          )}
          <span className="w-full break-all font-mono text-xs text-muted-foreground">{formatAccessKey(r.key)}</span>
        </p>
      ))}
    </div>
  );
}

export type ReceiptFile = { blob: Blob; pdf: boolean };
type AnalysisState = { state: "parado" } | { state: "lendo" } | { state: "erro"; message: string };

/**
 * Admin: lê a nota nos arquivos já guardados do comprovante (QR Code da foto ou texto do PDF)
 * e grava o resultado. `auto`: roda sozinho ao abrir, quando o comprovante ainda não foi analisado.
 * Não achar nota também é gravado ("sem nota fiscal"), para não ler de novo toda vez; "Ler de novo" refaz.
 */
export function useReceiptAnalysis({ auto, loadFiles, save }: {
  auto: boolean;
  loadFiles: () => Promise<ReceiptFile[]>;
  save: (refs: NfceRef[]) => Promise<void>;
}) {
  const [status, setStatus] = useState<AnalysisState>({ state: "parado" });
  const started = useRef(false);

  const run = async () => {
    setStatus({ state: "lendo" });
    try {
      const files = await loadFiles();
      const found = new Map<string, NfceRef>();
      for (const f of files) {
        const ref = await (f.pdf ? readNfceFromPdf(f.blob) : readNfceFromImage(f.blob)).catch(() => null);
        if (ref && !found.has(ref.key)) found.set(ref.key, ref);
      }
      await save([...found.values()]);
      setStatus({ state: "parado" });
    } catch (e: any) {
      console.error("Erro ao ler a nota do comprovante:", e);
      setStatus({ state: "erro", message: e?.message || "Não foi possível ler o comprovante." });
    }
  };

  useEffect(() => {
    if (auto && !started.current) { started.current = true; void run(); }
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [auto]);

  return { status, run };
}

/** Linha do admin: a nota achada, "sem nota fiscal", ou lendo; com o botão para ler de novo. */
export function ReceiptAnalysisLine({ refs, checked, status, onRetry, compact }: {
  refs: NfceRef[] | undefined; checked: boolean; status: AnalysisState; onRetry: () => void; compact?: boolean;
}) {
  if (status.state === "lendo") {
    return <p className="flex items-center gap-1.5 text-xs text-muted-foreground"><Loader2 className="h-3.5 w-3.5 animate-spin" /> Procurando a nota fiscal no comprovante...</p>;
  }
  const retry = (
    <Button type="button" size="sm" variant="ghost" className="h-7 gap-1 px-2 text-xs" onClick={onRetry}>
      <RefreshCw className="h-3 w-3" /> Ler de novo
    </Button>
  );
  if (status.state === "erro") {
    return <p className="flex flex-wrap items-center gap-1.5 text-xs text-destructive"><AlertTriangle className="h-3.5 w-3.5" /> {status.message} {retry}</p>;
  }
  if (refs?.length) return <div className="grid gap-1"><NfceInfoLine refs={refs} compact={compact} /></div>;
  if (!checked) return null;
  return (
    <p className="flex flex-wrap items-center gap-1.5 text-xs text-amber-700 dark:text-amber-400">
      <AlertTriangle className="h-3.5 w-3.5" /> Sem nota fiscal: não achei QR Code nem chave de acesso no comprovante. Confira na foto. {retry}
    </p>
  );
}
