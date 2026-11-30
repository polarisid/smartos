import { cn } from "@/lib/utils";

/** Selo "NOVO" para destacar uma função recém-lançada. Some sozinho depois da data `until` (yyyy-MM-dd). */
export function NewBadge({ until, className }: { until: string; className?: string }) {
    if (new Date().getTime() > new Date(`${until}T23:59:59`).getTime()) return null;
    return (
        <span className={cn("ml-auto inline-flex shrink-0 items-center rounded-full bg-emerald-500 px-1.5 py-0.5 text-[9px] font-bold uppercase leading-none tracking-wide text-white", className)}>
            Novo
        </span>
    );
}
