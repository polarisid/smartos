import { ArrowRightLeft } from "lucide-react";
import { cn } from "@/lib/utils";
import type { RouteStop } from "@/lib/data";
import { dropStaleReallocated } from "@/lib/routeStops";

/**
 * Nas listas de paradas, a OS realocada para outra rota não aparece mais como linha: fica só este aviso.
 * Ao abrir, mostra o número de cada uma e para onde foi.
 */
export function ReallocatedHint({ stops, className }: { stops?: RouteStop[] | null; className?: string }) {
  const moved = dropStaleReallocated(stops).filter(s => s.isReallocated);
  if (moved.length === 0) return null;

  return (
    <details className={cn("rounded-md border border-amber-200 bg-amber-50 px-3 py-1.5 text-xs text-amber-900 dark:border-amber-900 dark:bg-amber-950/30 dark:text-amber-200", className)}>
      <summary className="cursor-pointer select-none font-medium">
        <ArrowRightLeft className="mr-1.5 inline h-3.5 w-3.5 align-[-2px]" />
        {moved.length === 1 ? "1 OS foi realocada desta rota" : `${moved.length} OS foram realocadas desta rota`}
      </summary>
      <ul className="mt-1 space-y-0.5 pl-5">
        {moved.map((s, i) => (
          <li key={`${s.serviceOrder}-${i}`}>
            <span className="font-mono font-semibold">{s.serviceOrder}</span> → {s.reallocatedToRouteName || "outra rota"}
          </li>
        ))}
      </ul>
    </details>
  );
}
