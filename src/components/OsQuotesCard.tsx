"use client";

import { useEffect, useState } from "react";
import { useQuery } from "@tanstack/react-query";
import { format } from "date-fns";
import { Package, Receipt, Wrench } from "lucide-react";
import { quoteService } from "@/services/supabase/quoteService";
import { QUOTE_STATUS_LABEL, roundMoney, type QuoteStatus } from "@/lib/quotes";

const brl = (n: number) => n.toLocaleString("pt-BR", { style: "currency", currency: "BRL" });

// O estado do orçamento pinta o cabeçalho: dá para ver de longe se pode executar.
const STATUS_STYLE: Record<QuoteStatus, string> = {
  pendente: "border-l-amber-500 bg-amber-50 text-amber-900 dark:bg-amber-950/40 dark:text-amber-200",
  aprovado: "border-l-emerald-500 bg-emerald-50 text-emerald-900 dark:bg-emerald-950/40 dark:text-emerald-200",
  reprovado: "border-l-red-500 bg-red-50 text-red-900 dark:bg-red-950/40 dark:text-red-200",
};

const STATUS_HINT: Record<QuoteStatus, string> = {
  pendente: "aguardando o cliente",
  aprovado: "pode executar",
  reprovado: "o cliente não aprovou",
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
        <div key={quote.id} className="overflow-hidden rounded-lg border bg-card text-sm">
          <div className={`flex items-center gap-2 border-l-4 px-3 py-2 ${STATUS_STYLE[quote.status]}`}>
            <Receipt className="h-5 w-5 shrink-0" />
            <div className="min-w-0 flex-1 leading-tight">
              <p className="font-bold">Orçamento {QUOTE_STATUS_LABEL[quote.status].toLowerCase()}</p>
              <p className="text-[11px] opacity-80">{format(quote.createdAt, "dd/MM")} · {STATUS_HINT[quote.status]}</p>
            </div>
            <p className="shrink-0 text-lg font-black tabular-nums">{brl(quote.totalAmount)}</p>
          </div>
          {quote.items.length > 0 && (
            <ul className="divide-y">
              {quote.items.map((item, i) => {
                const Icon = item.kind === "peca" ? Package : Wrench;
                return (
                  <li key={i} className="flex items-center gap-2 px-3 py-1.5 leading-tight">
                    <Icon className="h-4 w-4 shrink-0 text-muted-foreground" aria-label={item.kind === "peca" ? "Peça" : "Serviço"} />
                    <span className="min-w-0 flex-1">
                      <span className="block break-words text-[13px] font-medium">{item.description}{item.quantity !== 1 ? ` × ${item.quantity}` : ""}</span>
                      {item.code && <span className="block font-mono text-[11px] text-muted-foreground">{item.code}</span>}
                    </span>
                    <span className="shrink-0 text-[13px] tabular-nums">{brl(roundMoney(item.value * item.quantity))}</span>
                  </li>
                );
              })}
            </ul>
          )}
          {quote.discount > 0 && <p className="border-t px-3 py-1 text-right text-xs text-muted-foreground">Desconto aplicado: − {brl(quote.discount)}</p>}
          {quote.status === "reprovado" && quote.rejectReason && <p className="border-t px-3 py-1.5 text-xs">Motivo: {quote.rejectReason}</p>}
        </div>
      ))}
    </div>
  );
}
