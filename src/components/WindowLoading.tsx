import { Loader2 } from "lucide-react";

/** Aviso imediato enquanto o código de uma janela grande ainda está chegando (só na primeira abertura). */
export function WindowLoading() {
  return (
    <div role="status" className="fixed inset-0 z-50 flex items-center justify-center bg-black/40">
      <span className="flex items-center gap-2 rounded-lg bg-card px-4 py-3 text-sm font-medium shadow-lg">
        <Loader2 className="h-4 w-4 animate-spin text-primary" /> Abrindo…
      </span>
    </div>
  );
}
