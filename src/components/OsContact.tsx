"use client";

import { useState } from "react";
import { useQuery } from "@tanstack/react-query";
import { Loader2, MessageCircle, Phone } from "lucide-react";
import { Button } from "@/components/ui/button";
import { useAuth } from "@/context/AuthContext";
import { formatPhone, isMobile, parsePhones, telHref, whatsappHref } from "@/lib/externalOrders";
import { ExternalOrderError, externalOrderService } from "@/services/externalOrderService";
import { cn } from "@/lib/utils";

/**
 * Telefone do cliente da OS (vem do outro sistema) com os botões Ligar e WhatsApp.
 * Só consulta quando a pessoa toca em "Ver telefone"; o que já foi consultado fica guardado e abre sem internet.
 */
export function OsContact({ serviceOrder, className }: { serviceOrder: string; className?: string }) {
  const { activeUnidadeId, appUser } = useAuth();
  const [requested, setRequested] = useState(false);
  const os = String(serviceOrder || "").trim();

  const { data, isFetching, error } = useQuery({
    queryKey: ["os-phone", os, activeUnidadeId, appUser?.uid],
    queryFn: async () => (await externalOrderService.getPhones([os], activeUnidadeId))[os] ?? null,
    enabled: requested && !!os,
    staleTime: 30 * 60 * 1000,
    retry: false,
  });

  if (!os || appUser?.role === "driver") return null;

  if (!requested) {
    return (
      <div className={className}>
        <Button type="button" variant="outline" size="sm" className="h-8 text-xs" onClick={() => setRequested(true)}>
          <Phone className="mr-1.5 h-3.5 w-3.5" /> Ver telefone
        </Button>
      </div>
    );
  }
  if (isFetching && !data) {
    return <p className={cn("flex items-center gap-2 text-xs text-muted-foreground", className)}><Loader2 className="h-3.5 w-3.5 animate-spin" /> Buscando telefone...</p>;
  }
  if (error) {
    const code = error instanceof ExternalOrderError ? error.code : undefined;
    const offline = typeof navigator !== "undefined" && !navigator.onLine;
    return (
      <p className={cn("text-xs text-muted-foreground", className)}>
        {offline ? "Sem internet: o telefone só aparece depois de consultado com sinal."
          : code === "not_configured" || code === "no_asc" ? "Telefone indisponível: a integração não está ligada para esta unidade."
          : "Não foi possível buscar o telefone agora."}
        {!offline && code !== "not_configured" && code !== "no_asc" && (
          <button type="button" className="ml-2 underline" onClick={() => setRequested(false)}>Tentar de novo</button>
        )}
      </p>
    );
  }

  const phones = data ? parsePhones(data.telefones.length ? data.telefones.join(" / ") : data.telefone) : [];
  if (!data || (phones.length === 0 && !data.telefone)) {
    return <p className={cn("text-xs text-muted-foreground", className)}>Sem telefone cadastrado para esta OS no outro sistema.</p>;
  }
  if (phones.length === 0) {
    return <p className={cn("text-xs", className)}>Telefone: <span className="font-medium">{data.telefone}</span></p>;
  }
  return (
    <div className={cn("space-y-1.5", className)}>
      {phones.map(p => (
        <div key={p} className="flex flex-wrap items-center gap-2">
          <span className="font-mono text-sm font-semibold">{formatPhone(p)}</span>
          <Button asChild size="sm" variant="outline" className="h-8 text-xs"><a href={telHref(p)}><Phone className="mr-1.5 h-3.5 w-3.5" /> Ligar</a></Button>
          {isMobile(p) && (
            <Button asChild size="sm" variant="outline" className="h-8 text-xs">
              <a href={whatsappHref(p)} target="_blank" rel="noopener noreferrer"><MessageCircle className="mr-1.5 h-3.5 w-3.5" /> WhatsApp</a>
            </Button>
          )}
        </div>
      ))}
    </div>
  );
}
