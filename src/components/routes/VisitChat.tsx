"use client";

import { useEffect, useRef } from "react";
import { useQuery } from "@tanstack/react-query";
import { ExternalLink, Loader2, MessagesSquare } from "lucide-react";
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
  const count = chat.data?.messages.length ?? 0;
  // Nova mensagem: rola para o fim (a mais recente).
  useEffect(() => { if (box.current) box.current.scrollTop = box.current.scrollHeight; }, [count]);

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
      <div ref={box} className="max-h-64 space-y-1.5 overflow-y-auto bg-muted/30 p-2">
        {chat.isLoading && <p className="flex items-center gap-1.5 text-xs text-muted-foreground"><Loader2 className="h-3.5 w-3.5 animate-spin" /> Carregando a conversa...</p>}
        {chat.error && <p className="text-xs text-destructive">{(chat.error as Error).message}</p>}
        {data && count === 0 && (
          <p className="text-xs text-muted-foreground">
            {data.code === "no_conversation" ? "A conversa ainda não apareceu no Chatwoot (a mensagem pode estar na fila de envio)." : "Ainda não há mensagens."}
          </p>
        )}
        {data?.messages.map(m => (
          <div key={m.id} className={cn("flex", m.from === "empresa" ? "justify-end" : "justify-start")}>
            <div className={cn("max-w-[85%] rounded-lg px-2.5 py-1.5 text-xs shadow-sm",
              m.from === "empresa" ? "bg-emerald-100 text-emerald-950 dark:bg-emerald-900/50 dark:text-emerald-50" : "bg-background")}>
              <p className="whitespace-pre-wrap break-words">{m.text}</p>
              <p className="mt-0.5 text-right text-[10px] text-muted-foreground">{m.from === "empresa" && m.author ? `${m.author} · ` : ""}{time(m.at)}</p>
            </div>
          </div>
        ))}
      </div>
    </div>
  );
}
