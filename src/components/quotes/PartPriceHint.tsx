"use client";

import { useQuery } from "@tanstack/react-query";
import { format } from "date-fns";
import { History } from "lucide-react";
import { useAuth } from "@/context/AuthContext";
import { normalizePartCode, quoteService, type PartPriceStats } from "@/services/supabase/quoteService";

const brl = (n: number) => n.toLocaleString("pt-BR", { style: "currency", currency: "BRL" });

/**
 * Preços das peças nos orçamentos já gerados da unidade (média por código).
 * A chave começa com "quotes": salvar/editar um orçamento invalida ["quotes"] e a média se atualiza junto.
 */
export function usePartPrices(enabled = true) {
  const { activeUnidadeId } = useAuth();
  const { data } = useQuery({
    queryKey: ["quotes", "part-prices", activeUnidadeId],
    queryFn: () => quoteService.getPartPrices(activeUnidadeId),
    enabled,
    staleTime: 5 * 60 * 1000,
  });
  return data;
}

export function findPartPrice(prices: Map<string, PartPriceStats> | undefined, code: string) {
  const key = normalizePartCode(code || "");
  if (!prices || !key) return undefined;
  return prices.get(key);
}

/**
 * Sugestão de valor ao digitar o código da peça: média dos orçamentos anteriores, faixa e último valor.
 * "Usar média" preenche o valor (e a descrição, se estiver vazia).
 */
export function PartPriceHint({ prices, code, currentValue, onApply, className }: {
  prices: Map<string, PartPriceStats> | undefined;
  code: string;
  currentValue: number;
  onApply: (value: number, description?: string) => void;
  className?: string;
}) {
  const key = normalizePartCode(code || "");
  if (!prices || key.length < 3) return null;
  const stats = prices.get(key);
  if (!stats) {
    return <p className={`text-[11px] text-muted-foreground ${className || ""}`}>Sem histórico de preço para este código.</p>;
  }
  const same = Math.abs(currentValue - stats.avgValue) < 0.005;
  const range = stats.minValue !== stats.maxValue ? ` (${brl(stats.minValue)} a ${brl(stats.maxValue)})` : "";
  return (
    <div className={`flex flex-wrap items-center gap-x-2 gap-y-1 rounded-md bg-primary/5 px-2 py-1 text-[11px] ${className || ""}`}>
      <History className="h-3 w-3 shrink-0 text-primary" />
      <span>
        Média <span className="font-semibold">{brl(stats.avgValue)}</span> em {stats.uses} {stats.uses === 1 ? "orçamento" : "orçamentos"}{range}
        {stats.uses > 1 && <> · último {brl(stats.lastValue)}{stats.lastAt ? ` em ${format(stats.lastAt, "dd/MM/yy")}` : ""}</>}
      </span>
      {!same && (
        <button type="button" className="font-semibold text-primary hover:underline" onClick={() => onApply(stats.avgValue, stats.lastDescription)}>
          Usar média
        </button>
      )}
      {stats.uses > 1 && Math.abs(currentValue - stats.lastValue) >= 0.005 && stats.lastValue !== stats.avgValue && (
        <button type="button" className="text-primary hover:underline" onClick={() => onApply(stats.lastValue, stats.lastDescription)}>
          Usar último
        </button>
      )}
    </div>
  );
}
