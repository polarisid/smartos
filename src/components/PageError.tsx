"use client";

import { useEffect } from "react";
import { AlertTriangle, RefreshCw } from "lucide-react";
import { Button } from "@/components/ui/button";

/** Tela mostrada quando uma página quebra: em vez de branco, explica e deixa tentar de novo. */
export function PageError({ error, reset }: { error: Error & { digest?: string }; reset: () => void }) {
  useEffect(() => {
    console.error(error);
  }, [error]);

  return (
    <div role="alert" className="flex min-h-[60vh] flex-col items-center justify-center gap-3 p-6 text-center">
      <div className="rounded-full bg-destructive/10 p-4">
        <AlertTriangle className="h-8 w-8 text-destructive" />
      </div>
      <h2 className="text-xl font-bold">Esta tela não carregou</h2>
      <p className="max-w-md text-sm text-muted-foreground">
        Confira a internet e tente de novo. Se continuar, recarregue a página: pode ter saído uma versão nova do sistema.
      </p>
      <div className="flex flex-wrap justify-center gap-2">
        <Button onClick={reset}>
          <RefreshCw /> Tentar de novo
        </Button>
        <Button variant="outline" onClick={() => window.location.reload()}>
          Recarregar a página
        </Button>
      </div>
      {error.digest && <p className="text-xs text-muted-foreground">Código do erro: {error.digest}</p>}
    </div>
  );
}
