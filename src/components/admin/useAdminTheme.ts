"use client";

import { useCallback, useEffect, useState } from "react";

const STORE = "adminTheme";
const CLASSES = ["dark", "admin-glow"];

const saved = () => {
  try { return localStorage.getItem(STORE) === "dark"; } catch { return false; }
};

/**
 * Tema escuro do painel (escolha guardada no aparelho; começa claro). A classe vai no <html> porque janelas e menus
 * são desenhados fora do painel, e sai ao deixar o painel: as telas do técnico continuam como são.
 */
export function useAdminTheme() {
  const [dark, setDark] = useState(() => typeof window !== "undefined" && saved());

  useEffect(() => {
    const root = document.documentElement;
    const on = () => { if (dark) root.classList.add(...CLASSES); };
    const off = () => root.classList.remove(...CLASSES);
    on();
    // Impressão e PDF saem sempre no claro.
    window.addEventListener("beforeprint", off);
    window.addEventListener("afterprint", on);
    return () => {
      window.removeEventListener("beforeprint", off);
      window.removeEventListener("afterprint", on);
      off();
    };
  }, [dark]);

  const toggle = useCallback(() => setDark(previous => {
    try { localStorage.setItem(STORE, previous ? "light" : "dark"); } catch { /* vale só até recarregar */ }
    return !previous;
  }), []);

  return { dark, toggle };
}
