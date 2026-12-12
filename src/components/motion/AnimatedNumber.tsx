"use client";

import { useEffect, useRef, useState } from "react";
import { cn } from "@/lib/utils";

const DURATION_MS = 650;
const defaultFormat = (n: number) => Math.round(n).toLocaleString("pt-BR");

/**
 * Número que "rola" até o valor novo. Se o valor mudar no meio do caminho, continua de onde está.
 * Depois da primeira carga, cada mudança ganha um realce curto.
 */
export function AnimatedNumber({ value, format = defaultFormat, className }: { value: number; format?: (n: number) => string; className?: string }) {
  const [shown, setShown] = useState(0);
  const [changes, setChanges] = useState(0);
  const current = useRef(0);
  const previous = useRef<number | null>(null);

  useEffect(() => {
    if (previous.current !== null && previous.current !== 0 && previous.current !== value) setChanges(c => c + 1);
    previous.current = value;

    const from = current.current;
    const set = (n: number) => { current.current = n; setShown(n); };
    if (from === value || !Number.isFinite(value) || window.matchMedia("(prefers-reduced-motion: reduce)").matches) {
      set(value);
      return;
    }
    let frame = 0;
    const start = performance.now();
    const tick = (now: number) => {
      const p = Math.min(1, Math.max(0, (now - start) / DURATION_MS));
      set(p < 1 ? from + (value - from) * (1 - Math.pow(1 - p, 3)) : value);
      if (p < 1) frame = requestAnimationFrame(tick);
    };
    frame = requestAnimationFrame(tick);
    // Aba em segundo plano não desenha quadros: garante o valor final.
    const safety = setTimeout(() => set(value), DURATION_MS + 250);
    return () => { cancelAnimationFrame(frame); clearTimeout(safety); };
  }, [value]);

  return <span key={changes} className={cn("tabular-nums", changes > 0 && "flash-change", className)}>{format(shown)}</span>;
}
