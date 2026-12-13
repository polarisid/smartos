"use client";

import { useEffect, useRef } from "react";

// A busca do topo entrega o termo para a tela de destino, esteja ela já aberta ou prestes a abrir.
const EVENT = "smartos:search";
let pending: { path: string; term: string } | null = null;

export function sendSearch(path: string, term: string) {
  pending = { path, term };
  window.dispatchEvent(new Event(EVENT));
}

/** Termo que está a caminho desta tela, sem consumir (para o primeiro carregamento). */
export const peekSearch = (path: string): string | null => (pending?.path === path ? pending.term : null);

export function useSearchHandoff(path: string, apply: (term: string) => void) {
  const applyRef = useRef(apply);
  applyRef.current = apply;
  useEffect(() => {
    const run = () => {
      const term = peekSearch(path);
      if (term === null) return;
      pending = null;
      applyRef.current(term);
    };
    run();
    window.addEventListener(EVENT, run);
    return () => window.removeEventListener(EVENT, run);
  }, [path]);
}
