"use client";

import { useEffect, useRef } from "react";
import { useQuery } from "@tanstack/react-query";
import { Check, CheckCheck, ExternalLink, Loader2, MessagesSquare, X } from "lucide-react";
import { formatPhone } from "@/lib/externalOrders";
import { cn } from "@/lib/utils";
import { chatwootService } from "@/services/chatwootService";

const time = (iso: string) => {
  const d = new Date(iso);
  return Number.isNaN(d.getTime()) ? "" : d.toLocaleString("pt-BR", { day: "2-digit", month: "2-digit", hour: "2-digit", minute: "2-digit" });
};

/**
 * Mini chat (só leitura) da conversa do cliente no Chatwoot, para a OS que já recebeu a confirmação.
 * Atualiza a cada 15 s com a janela aberta. Responder continua sendo pelo Chatwoot (link no topo).
 */
export function VisitChat({ os, unidadeId, enabled }: { os: string; unidadeId: string | null | undefined; enabled: boolean }) {
  const chat = useQuery({
    queryKey: ["visit-chat", os, unidadeId],
    queryFn: () => chatwootService.conversation(os, unidadeId),
    enabled,
    refetchInterval: (q) => (q.state.error ? false : 15000),
    refetchIntervalInBackground: true,
    retry: false,
  });
  const box = useRef<HTMLDivElement>(null);
  const placed = useRef(false);
  const count = chat.data?.messages.length ?? 0;
  const lastVisitId = [...(chat.data?.messages || [])].reverse().find(m => m.visit)?.id;
  // Ao abrir: começa na última confirmação enviada (o que veio depois fica logo abaixo). Mensagem nova: vai para o fim.
  useEffect(() => {
    const el = box.current;
    if (!el || !count) return;
    const target = !placed.current && lastVisitId != null ? el.querySelector<HTMLElement>(`[data-msg="${lastVisitId}"]`) : null;
    if (target) el.scrollTop = Math.max(0, target.offsetTop - 8);
    else el.scrollTop = el.scrollHeight;
    placed.current = true;
  }, [count, lastVisitId]);

  if (!enabled) return null;
  const data = chat.data;

  return (
    <div className="rounded-md border">
      <div className="flex items-center justify-between gap-2 border-b px-2.5 py-1.5 text-xs">
        <span className="flex items-center gap-1.5 font-semibold">
          <MessagesSquare className="h-3.5 w-3.5" /> Conversa no WhatsApp
          {data?.phone && <span className="font-normal text-muted-foreground">· {formatPhone(data.phone)}{data.test ? " (teste)" : ""}</span>}
        </span>
        {data?.link && (
          <a href={data.link} target="_blank" rel="noopener noreferrer" className="flex shrink-0 items-center gap-1 text-primary underline">
            Responder no Chatwoot <ExternalLink className="h-3 w-3" />
          </a>
        )}
      </div>
      <div ref={box} className="relative max-h-80 space-y-1.5 overflow-y-auto bg-muted/30 p-2">
        {chat.isLoading && <p className="flex items-center gap-1.5 text-xs text-muted-foreground"><Loader2 className="h-3.5 w-3.5 animate-spin" /> Carregando a conversa...</p>}
        {chat.error && <p className="text-xs text-destructive">{(chat.error as Error).message}</p>}
        {data && count === 0 && (
          <p className="text-xs text-muted-foreground">
            {data.code === "no_conversation" ? "A conversa ainda não apareceu no Chatwoot (a mensagem pode estar na fila de envio)." : "Ainda não há mensagens."}
          </p>
        )}
        {data?.messages.map(m => (
          <div key={m.id} data-msg={m.id} className={cn("flex", m.from === "empresa" ? "justify-end" : "justify-start")}>
            <div className={cn("max-w-[85%] rounded-lg px-2.5 py-1.5 text-xs shadow-sm",
              m.from === "empresa" ? "bg-emerald-100 text-emerald-950 dark:bg-emerald-900/50 dark:text-emerald-50" : "bg-background",
              m.visit && "ring-2 ring-sky-400 dark:ring-sky-600", m.pending && "border border-dashed border-sky-400 opacity-90")}>
              {m.visit && <p className="mb-1 text-[10px] font-semibold uppercase tracking-wide text-sky-700 dark:text-sky-300">Confirmação de visita enviada</p>}
              <p className="whitespace-pre-wrap break-words">{m.text}</p>
              {m.pending && <p className="mt-1 text-[10px] italic text-sky-800 dark:text-sky-300">Registrada no SmartOS. No Chatwoot ela só aparece quando o cliente responder; a entrega aparece logo abaixo, em &ldquo;Pelo Chatwoot&rdquo;.</p>}
              {m.options && m.options.length > 0 && (
                <div className="mt-1.5 flex flex-wrap gap-1">
                  {m.options.map(o => <span key={o} className="rounded border border-emerald-300 bg-background/70 px-1.5 py-0.5 text-[10px] dark:border-emerald-800">{o}</span>)}
                </div>
              )}
              <p className="mt-0.5 flex items-center justify-end gap-1 text-[10px] text-muted-foreground">
                {m.from === "empresa" && m.author ? `${m.author} · ` : ""}{time(m.at)}
                {m.status && <DeliveryMark status={m.status} />}
              </p>
            </div>
          </div>
        ))}
      </div>
    </div>
  );
}

/** Entrega no WhatsApp, como no próprio app: ✓ enviada, ✓✓ entregue, ✓✓ azul lida. */
function DeliveryMark({ status }: { status: "enviada" | "entregue" | "lida" | "falhou" }) {
  const label = { enviada: "Enviada", entregue: "Entregue", lida: "Lida", falhou: "Não entregue" }[status];
  return (
    <span className={cn("inline-flex items-center gap-0.5", status === "lida" && "text-sky-600 dark:text-sky-400", status === "falhou" && "text-destructive")} title={label}>
      {status === "enviada" ? <Check className="h-3 w-3" /> : status === "falhou" ? <X className="h-3 w-3" /> : <CheckCheck className="h-3 w-3" />}
      {status !== "enviada" && status !== "entregue" && label.toLowerCase()}
    </span>
  );
}
