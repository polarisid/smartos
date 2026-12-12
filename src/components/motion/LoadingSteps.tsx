"use client";

import { useEffect, useState } from "react";
import { Check, Loader2 } from "lucide-react";
import { cn } from "@/lib/utils";

/** Etapas reais da otimização de rota, na ordem em que o sistema as faz. */
export const ROUTE_OPTIMIZE_STEPS = ["Localizando os endereços das paradas", "Medindo as distâncias pelas estradas", "Montando a melhor ordem de visitas", "Comparando com a ordem atual"];

/**
 * Espera longa: mostra o que o sistema está fazendo, passo a passo. Os passos avançam por tempo e o último fica
 * girando até o trabalho terminar de verdade (nada é atrasado por causa da animação).
 */
export function LoadingSteps({ steps, intervalMs = 1400, className }: { steps: string[]; intervalMs?: number; className?: string }) {
  const [active, setActive] = useState(0);

  useEffect(() => {
    const timer = setInterval(() => setActive(i => Math.min(i + 1, steps.length - 1)), intervalMs);
    return () => clearInterval(timer);
  }, [steps.length, intervalMs]);

  return (
    <ul role="status" aria-live="polite" className={cn("space-y-1 rounded-md border border-primary/20 bg-primary/5 px-3 py-2 text-xs", className)}>
      {steps.slice(0, active + 1).map((step, i) => (
        <li key={step} className={cn("flex items-center gap-2 animate-in fade-in slide-in-from-bottom-1", i < active ? "text-muted-foreground" : "font-medium")}>
          {i < active ? <Check className="h-3.5 w-3.5 text-success" /> : <Loader2 className="h-3.5 w-3.5 animate-spin text-primary" />}
          {step}
        </li>
      ))}
    </ul>
  );
}
