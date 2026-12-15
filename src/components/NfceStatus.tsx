"use client";

import { useRef, useState } from "react";
import { AlertTriangle, CheckCircle2, ExternalLink, Loader2 } from "lucide-react";
import { describeAccessKey, formatAccessKey, type NfceRef } from "@/lib/nfceKey";
import { readNfceFromPhoto } from "@/lib/qrDecode";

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
