import { Check } from "lucide-react";
import { cn } from "@/lib/utils";

/** Selo de "deu certo": o check chega esmagando e esticando, com um anel que se abre. */
export function SuccessMark({ className }: { className?: string }) {
  return (
    <span className={cn("relative inline-flex h-10 w-10 shrink-0 items-center justify-center", className)} aria-hidden>
      <span className="burst-ring absolute inset-0 rounded-full border-2 border-success" />
      <span className="pop-squash flex h-full w-full items-center justify-center rounded-full bg-success text-success-foreground">
        <Check className="h-2/3 w-2/3" strokeWidth={3} />
      </span>
    </span>
  );
}
