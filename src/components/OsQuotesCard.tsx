"use client";

import { useEffect, useState } from "react";
import { useQuery } from "@tanstack/react-query";
import { format } from "date-fns";
import { Receipt } from "lucide-react";
import { quoteService } from "@/services/supabase/quoteService";
import { QUOTE_STATUS_LABEL, roundMoney, type QuoteStatus } from "@/lib/quotes";

const brl = (n: number) => n.toLocaleString("pt-BR", { style: "currency", currency: "BRL" });

const STATUS_STYLE: Record<QuoteStatus, string> = {
  pendente: "bg-amber-100 text-amber-800 border-amber-200",
  aprovado: "bg-emerald-100 text-emerald-800 border-emerald-200",
  reprovado: "bg-red-100 text-red-800 border-red-200",
};

const STATUS_HINT: Record<QuoteStatus, string> = {
  pendente: "Aguardando a decisão do cliente.",
  aprovado: "Cliente aprovou: pode executar o que está no orçamento.",
  reprovado: "Cliente não aprovou.",
};

/**
 * Orçamentos gerados no SmartOS para a OS informada, só para consulta do técnico.
 * Não aparece nada quando a OS não tem orçamento (ou quando a consulta falha, ex.: sem sinal).
 */
export function OsQuotesCard({ osNumber }: { osNumber: string }) {
  // Espera o técnico terminar de digitar a OS antes de consultar.
  const [os, setOs] = useState("");
  useEffect(() => {
    const value = osNumber.trim();
    const timer = setTimeout(() => setOs(value.length >= 6 ? value : ""), 500);
    return () => clearTimeout(timer);
  }, [osNumber]);

  const { data: quotes = [] } = useQuery({
    queryKey: ["os-quotes", os],
    queryFn: () => quoteService.getForOs(os),
    enabled: os.length > 0,
    staleTime: 60_000,
    retry: false,
  });

  if (!os || quotes.length === 0) return null;

  return (
    <div className="space-y-2">
      {quotes.map(quote => (
        <div key={quote.id} className="rounded-lg border bg-card/60 p-3 text-sm space-y-2">
          <div className="flex flex-wrap items-center gap-2">
            <Receipt className="h-4 w-4 text-primary" />
            <span className="font-semibold">Orçamento do SmartOS</span>
            <span className={`rounded-full border px-2 py-0.5 text-[11px] font-semibold ${STATUS_STYLE[quote.status]}`}>{QUOTE_STATUS_LABEL[quote.status]}</span>
            <span className="ml-auto text-xs text-muted-foreground">{format(quote.createdAt, "dd/MM/yyyy")}</span>
          </div>
          <p className="text-xs text-muted-foreground">
            {STATUS_HINT[quote.status]}
            {quote.status === "reprovado" && quote.rejectReason ? ` Motivo: ${quote.rejectReason}` : ""}
          </p>
          {quote.items.length > 0 && (
            <ul className="divide-y rounded-md border bg-background/60">
              {quote.items.map((item, i) => (
                <li key={i} className="flex items-start justify-between gap-3 px-2.5 py-1.5">
                  <span className="min-w-0">
                    {item.code && <span className="font-mono text-xs text-muted-foreground mr-1.5">{item.code}</span>}
                    <span className="break-words">{item.description}</span>
                    <span className="text-xs text-muted-foreground"> · {item.kind === "peca" ? "peça" : "serviço"}{item.quantity !== 1 ? ` × ${item.quantity}` : ""}</span>
                  </span>
                  <span className="shrink-0 tabular-nums">{brl(roundMoney(item.value * item.quantity))}</span>
                </li>
              ))}
            </ul>
          )}
          <div className="flex items-center justify-between gap-3 text-sm">
            <span className="text-muted-foreground">{quote.discount > 0 ? `Desconto: ${brl(quote.discount)}` : ""}</span>
            <span className="font-semibold">Total: {brl(quote.totalAmount)}</span>
          </div>
        </div>
      ))}
    </div>
  );
}
