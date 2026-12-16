"use client";

import { useEffect, useMemo, useRef, useState } from "react";
import { useQuery } from "@tanstack/react-query";
import { Check, Loader2, Send, X } from "lucide-react";
import { Button } from "@/components/ui/button";
import { Checkbox } from "@/components/ui/checkbox";
import { Dialog, DialogContent, DialogDescription, DialogFooter, DialogHeader, DialogTitle } from "@/components/ui/dialog";
import { useAuth } from "@/context/AuthContext";
import { useServiceTypes } from "@/hooks/useServiceTypes";
import { useToast } from "@/hooks/use-toast";
import type { RouteStop } from "@/lib/data";
import { BULK_SKIP_LABEL, bulkRows } from "@/lib/bulkConfirmation";
import { formatPhone } from "@/lib/externalOrders";
import { VISIT_KIND_LABEL, type VisitKind } from "@/lib/routeConfirmation";
import { cn } from "@/lib/utils";
import { chatwootService } from "@/services/chatwootService";
import { ExternalOrderError, externalOrderService } from "@/services/externalOrderService";

type Outcome = { state: "sending" } | { state: "ok"; note: string } | { state: "error"; note: string };

/**
 * Envia a confirmação de visita (modelo do Chatwoot) para todos os clientes da rota de uma vez.
 * Fica de fora quem já recebeu ou confirmou, quem não tem celular e a parada sem data/período.
 * Um envio por vez; cada um que sai marca a parada como "mensagem enviada" (no modo de teste, não marca).
 */
export function BulkConfirmationButton({ stops, onSent }: { stops: RouteStop[]; onSent: (serviceOrder: string) => void }) {
  const [open, setOpen] = useState(false);
  if (!stops.some(s => !s.isReallocated)) return null;
  return (
    <>
      <Button type="button" variant="outline" size="sm" className="h-7 gap-1.5 px-2 text-xs" onClick={() => setOpen(true)} title="Enviar a confirmação de visita pelo WhatsApp para todos os clientes desta rota">
        <Send className="h-3.5 w-3.5 text-emerald-600" /> Confirmar todos
      </Button>
      {open && <BulkDialog stops={stops} onSent={onSent} onClose={() => setOpen(false)} />}
    </>
  );
}

function BulkDialog({ stops, onSent, onClose }: { stops: RouteStop[]; onSent: (serviceOrder: string) => void; onClose: () => void }) {
  const { activeUnidadeId, appUser } = useAuth();
  const { toast } = useToast();
  const onSentRef = useRef(onSent);
  onSentRef.current = onSent;
  // As paradas são lidas só ao abrir: marcar "enviada" durante o envio não pode tirar a linha da lista.
  const [snapshot] = useState(stops);
  const osList = useMemo(() => Array.from(new Set(snapshot.filter(s => !s.isReallocated).map(s => String(s.serviceOrder || "").trim()).filter(Boolean))), [snapshot]);

  const direct = useQuery({ queryKey: ["chatwoot-status", activeUnidadeId, appUser?.uid], queryFn: () => chatwootService.status(activeUnidadeId), staleTime: 5 * 60 * 1000, retry: false });
  const phones = useQuery({
    queryKey: ["os-phones-bulk", osList.join(","), activeUnidadeId],
    queryFn: () => externalOrderService.getPhones(osList, activeUnidadeId),
    staleTime: 10 * 60 * 1000,
    retry: false,
  });

  const types = useServiceTypes(snapshot);
  const rows = useMemo(() => bulkRows(snapshot, phones.data || {}, types.of), [snapshot, phones.data, types.of]);
  const sendable = rows.filter(r => !r.skip);
  const [picked, setPicked] = useState<Set<string> | null>(null);
  useEffect(() => { if (phones.data && picked === null) setPicked(new Set(sendable.map(r => r.os))); }, [phones.data]); // eslint-disable-line react-hooks/exhaustive-deps
  const chosen = sendable.filter(r => picked?.has(r.os));
  // Aviso de cada cliente: começa pelo tipo da parada e dá para trocar na lista.
  const [kinds, setKinds] = useState<Record<string, VisitKind>>({});
  const kindOf = (r: { os: string; kind: VisitKind }) => kinds[r.os] ?? r.kind;

  const [outcome, setOutcome] = useState<Record<string, Outcome>>({});
  const [running, setRunning] = useState(false);
  const [done, setDone] = useState(false);
  const stopRef = useRef(false);

  const testList = direct.data?.via === "campaign" && direct.data.testPhones?.length ? direct.data.testPhones : direct.data?.testPhone ? [direct.data.testPhone] : [];
  const test = testList.length > 0;
  const configured = !!direct.data?.configured;

  const run = async () => {
    setRunning(true);
    stopRef.current = false;
    let ok = 0, failed = 0;
    for (const r of chosen) {
      if (stopRef.current) break;
      setOutcome(o => ({ ...o, [r.os]: { state: "sending" } }));
      try {
        const res = await chatwootService.sendVisit({ serviceOrder: r.os, phone: r.phone!, date: r.date, period: r.period, kind: kindOf(r), customerName: r.name, unidadeId: activeUnidadeId });
        if (!res.test) onSentRef.current(r.os);
        ok++;
        setOutcome(o => ({ ...o, [r.os]: { state: "ok", note: res.test ? "teste enviado" : res.duplicated ? "já tinha sido enviada" : "enviada" } }));
      } catch (e) {
        failed++;
        const maybe = e instanceof ExternalOrderError && e.code === "maybe_sent";
        setOutcome(o => ({ ...o, [r.os]: { state: "error", note: (e as Error).message + (maybe ? " (pode ter saído; tentar de novo não manda duas vezes)" : "") } }));
      }
      // Um respiro entre envios: não atropela a API de disparos.
      if (!stopRef.current) await new Promise(res => setTimeout(res, 1200));
    }
    setRunning(false);
    setDone(true);
    toast({
      variant: failed ? "destructive" : "default",
      title: test ? `Teste: ${ok} enviada(s)` : `${ok} confirmação(ões) enviada(s)`,
      description: failed ? `${failed} não saiu(saíram): veja o motivo na lista.` : test ? "Foram para o número de teste; as paradas não foram marcadas." : "As paradas foram marcadas como mensagem enviada.",
    });
  };

  const toggle = (os: string, on: boolean) => setPicked(p => { const n = new Set(p || []); if (on) n.add(os); else n.delete(os); return n; });

  return (
    <Dialog open onOpenChange={(v) => { if (!v && !running) onClose(); }}>
      <DialogContent className="max-w-2xl max-h-[90vh] overflow-y-auto">
        <DialogHeader>
          <DialogTitle>Confirmar visita de todos da rota</DialogTitle>
          <DialogDescription>
            Envia o modelo do WhatsApp para cada cliente marcado, um por vez: coleta/troca nos serviços RH e nas paradas de coleta, visita técnica nos demais (dá para trocar em cada linha). Quem já recebeu, já confirmou ou não tem celular fica de fora.
          </DialogDescription>
        </DialogHeader>

        {direct.isLoading || phones.isLoading || types.loading ? (
          <p className="flex items-center gap-2 text-sm text-muted-foreground"><Loader2 className="h-4 w-4 animate-spin" /> Buscando telefones e conferindo o envio...</p>
        ) : direct.data?.reason === "no_unit" ? (
          <p className="rounded-md border border-destructive/40 bg-destructive/5 px-3 py-2 text-sm text-destructive">Selecione uma unidade no topo para ver os clientes e enviar.</p>
        ) : phones.error ? (
          <p className="text-sm text-destructive">Não foi possível buscar os telefones: {(phones.error as Error).message}</p>
        ) : (
          <>
            {!configured && (
              <p className="rounded-md border border-destructive/40 bg-destructive/5 px-3 py-2 text-sm text-destructive">
                {direct.data?.reason === "no_inbox" ? "Esta unidade não tem caixa do Chatwoot informada em Presets." : "O envio pelo Chatwoot não está configurado no servidor."}
              </p>
            )}
            {test && (
              <p className="rounded-md border border-amber-300 bg-amber-50 px-2.5 py-1.5 text-xs text-amber-800 dark:border-amber-900 dark:bg-amber-950/30 dark:text-amber-300">
                Modo de teste: cada mensagem vai para {testList.map(formatPhone).join(" e ")}, não para o cliente. As paradas não serão marcadas.
              </p>
            )}
            <div className="divide-y rounded-md border text-xs">
              {rows.map((r, i) => {
                const out = outcome[r.os];
                const can = !r.skip;
                return (
                  <label key={`${r.os}-${i}`} className={cn("flex items-start gap-2.5 px-2.5 py-2", can ? "cursor-pointer" : "opacity-60")}>
                    <Checkbox className="mt-0.5" checked={can && !!picked?.has(r.os)} disabled={!can || running || done} onCheckedChange={(v) => toggle(r.os, v === true)} />
                    <div className="min-w-0 flex-1">
                      <p>
                        <span className="font-mono font-semibold">{r.os}</span> · {r.name || "Cliente sem nome"}
                        <span title="Tipo de serviço" className={cn("ml-1.5 inline-block rounded border px-1.5 text-[10px] font-semibold",
                          r.serviceType === "RH" ? "border-amber-300 bg-amber-50 text-amber-800 dark:border-amber-900 dark:bg-amber-950/40 dark:text-amber-300"
                            : r.serviceType ? "border-primary/30 bg-primary/10 text-primary" : "text-muted-foreground")}>
                          {r.serviceType || "sem tipo"}
                        </span>
                      </p>
                      <p className="text-muted-foreground">
                        {r.skip ? BULK_SKIP_LABEL[r.skip] : `${formatPhone(r.phone!)} · ${r.date}, ${r.period}`}
                      </p>
                      {can && (
                        <button type="button" disabled={running || done} title="Trocar o modelo da mensagem"
                          onClick={() => setKinds(k => ({ ...k, [r.os]: kindOf(r) === "coleta" ? "visita" : "coleta" }))}
                          className={cn("mt-1 rounded border px-1.5 py-0.5 text-[10px] font-medium transition-colors hover:bg-muted disabled:pointer-events-none",
                            kindOf(r) === "coleta" ? "border-amber-300 text-amber-800 dark:border-amber-900 dark:text-amber-300" : "text-muted-foreground")}>
                          {VISIT_KIND_LABEL[kindOf(r)]} · trocar
                        </button>
                      )}
                      {out?.state === "error" && <p className="text-destructive">{out.note}</p>}
                    </div>
                    <span className="shrink-0 pt-0.5">
                      {out?.state === "sending" && <Loader2 className="h-4 w-4 animate-spin text-muted-foreground" />}
                      {out?.state === "ok" && <span className="flex items-center gap-1 text-emerald-700 dark:text-emerald-400"><Check className="h-4 w-4" />{out.note}</span>}
                      {out?.state === "error" && <X className="h-4 w-4 text-destructive" />}
                    </span>
                  </label>
                );
              })}
            </div>
          </>
        )}

        <DialogFooter className="gap-2 sm:gap-2">
          {running ? (
            <Button type="button" variant="outline" onClick={() => { stopRef.current = true; }}>Parar depois desta</Button>
          ) : (
            <Button type="button" variant="outline" onClick={onClose}>{done ? "Fechar" : "Cancelar"}</Button>
          )}
          {!done && (
            <Button type="button" onClick={run} disabled={running || !configured || types.loading || chosen.length === 0}>
              {running ? <Loader2 className="mr-1.5 h-4 w-4 animate-spin" /> : <Send className="mr-1.5 h-4 w-4" />}
              {running ? "Enviando..." : test ? `Enviar ${chosen.length} teste(s)` : `Enviar para ${chosen.length} cliente(s)`}
            </Button>
          )}
        </DialogFooter>
      </DialogContent>
    </Dialog>
  );
}
