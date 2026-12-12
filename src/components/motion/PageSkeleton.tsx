import { Skeleton } from "@/components/ui/skeleton";
import { ListSkeleton } from "@/components/ui/list-skeleton";

/** Resposta imediata ao trocar de tela, enquanto a próxima ainda está chegando. */
export function PageSkeleton() {
  return (
    <div className="w-full space-y-4 p-4 md:p-6">
      <Skeleton className="h-8 w-56" />
      <Skeleton className="h-4 w-72 max-w-full" />
      <ListSkeleton rows={4} label="Abrindo a tela" />
    </div>
  );
}
