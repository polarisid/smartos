"use client";

import { useEffect, useMemo, useRef, useState } from "react";
import { useQuery } from "@tanstack/react-query";
import { Check, Copy, Loader2, MessageCircle, Send } from "lucide-react";
import { Button } from "@/components/ui/button";
import { Dialog, DialogContent, DialogDescription, DialogHeader, DialogTitle } from "@/components/ui/dialog";
import { Textarea } from "@/components/ui/textarea";
import { useAuth } from "@/context/AuthContext";
import { useRouteConfirmationTemplate } from "@/hooks/queries";
import { useServiceTypes } from "@/hooks/useServiceTypes";
import { useToast } from "@/hooks/use-toast";
import type { RouteStop } from "@/lib/data";
import { formatPhone, isMobile, parsePhones, whatsappHref } from "@/lib/externalOrders";
import { CHATWOOT_TEMPLATE_NAME, COLLECTION_TEMPLATE_NAMES, DEFAULT_COLLECTION_TEMPLATE, VISIT_KIND_LABEL, buildConfirmationMessage, chatwootTemplateValues, messageStatusOf, pendingMarkers, templateRows, visitKindOf, type VisitKind } from "@/lib/routeConfirmation";
import { chatwootService } from "@/services/chatwootService";
import { ExternalOrderError, externalOrderService } from "@/services/externalOrderService";
import { cn } from "@/lib/utils";
import { ManualPhoneForm } from "./ManualPhoneForm";
import { VisitChat } from "./VisitChat";

/**
 * Botão de uma parada: mostra a mensagem de confirmação pronta (dá para ajustar) e abre o WhatsApp do cliente.
 * Quem envia é a pessoa, no WhatsApp; abrir a conversa já marca a parada como "mensagem enviada".
 */
export function SendConfirmationButton({ stop, onSent, className }: { stop: RouteStop; onSent: () => void; className?: string }) {
  const [open, setOpen] = useState(false);
  const os = String(stop.serviceOrder || "").trim();
  if (!os) return null;

  return (
    <>
      <button
        type="button"
        onClick={() => setOpen(true)}
        className={cn("h-7 w-7 shrink-0 rounded border border-border/50 flex items-center justify-center text-emerald-700 dark:text-emerald-400 hover:bg-muted transition-all", className)}
        title="Enviar confirmação de visita pelo WhatsApp"
        aria-label="Enviar confirmação de visita pelo WhatsApp"
      >
        <Send className="h-3.5 w-3.5" />
      </button>
      {open && <ConfirmationDialog stop={stop} os={os} onSent={onSent} onClose={() => setOpen(false)} />}
    </>
  );
}

/** Um valor com botão de copiar; sem valor, avisa que falta preencher na parada. */
function CopyRow({ label, value, onCopy }: { label: string; value: string; onCopy: () => void }) {
  return (
    <div className="flex items-center gap-2 text-xs">
      <span className="w-24 shrink-0 text-muted-foreground">{label}</span>
      <span className={cn("flex-1 min-w-0 break-words font-medium", !value && "text-destructive")}>{value || "falta preencher na parada"}</span>
      <Button type="button" variant="ghost" size="icon" className="h-7 w-7 shrink-0" onClick={onCopy} disabled={!value} title={`Copiar ${label}`} aria-label={`Copiar ${label}`}>
        <Copy className="h-3.5 w-3.5" />
      </Button>
    </div>
  );
}

function ConfirmationDialog({ stop, os, onSent, onClose }: { stop: RouteStop; os: string; onSent: () => void; onClose: () => void }) {
  const { activeUnidadeId, appUser } = useAuth();
  const { toast } = useToast();
  const [edited, setEdited] = useState<string | null>(null);
  const types = useServiceTypes(useMemo(() => [stop], [stop]));
  const serviceType = types.of(stop);
  // Sem escolha feita, vale o sugerido (RH ou parada de coleta = coleta/troca).
  const [chosenKind, setKind] = useState<VisitKind | null>(null);
  const kind = chosenKind ?? visitKindOf(stop, serviceType);
  const [opened, setOpened] = useState(false);
  const [sending, setSending] = useState(false);
  const [sentDirect, setSentDirect] = useState(false);
  const [sendError, setSendError] = useState<string | null>(null);
  const [campaignId, setCampaignId] = useState<string | null>(null);
  // O envio demora: quem marca a parada tem que ser a versão atual do onSent, não a do momento do clique.
  const onSentRef = useRef(onSent);
  onSentRef.current = onSent;
  const direct = useQuery({ queryKey: ["chatwoot-status", activeUnidadeId, appUser?.uid], queryFn: () => chatwootService.status(activeUnidadeId), staleTime: 5 * 60 * 1000, retry: false });

  // Pela API de campanhas: acompanha a entrega a cada 30 s (o mínimo que a API permite) até um status final.
  const campaign = useQuery({
    queryKey: ["visit-campaign", campaignId, activeUnidadeId],
    queryFn: () => chatwootService.campaignStatus(campaignId!, activeUnidadeId),
    enabled: !!campaignId,
    retry: false,
    // Primeira consulta 30 s depois do envio (logo após ele a campanha ainda está começando), depois a cada 30 s
    // até um status final; continua mesmo com a pessoa olhando outra aba (o celular, o Chatwoot...).
    staleTime: 25000,
    refetchInterval: (q) => (q.state.data?.final || q.state.error ? false : 30000),
    refetchIntervalInBackground: true,
  });
  // Botão "atualizar agora": só depois de 30 s da última consulta (limite da API).
  const [now, setNow] = useState(() => Date.now());
  useEffect(() => {
    if (!campaignId || campaign.data?.final) return;
    const t = setInterval(() => setNow(Date.now()), 5000);
    return () => clearInterval(t);
  }, [campaignId, campaign.data?.final]);
  const canRefreshCampaign = !!campaign.dataUpdatedAt && now - campaign.dataUpdatedAt >= 30000 && !campaign.isFetching;

  // Respostas do cliente (o aviso do Chatwoot grava no nosso banco): a cada 15 s enquanto a janela está aberta.
  const replies = useQuery({
    queryKey: ["visit-confirmations", os, activeUnidadeId],
    queryFn: () => chatwootService.confirmations(os, activeUnidadeId),
    refetchInterval: 15000,
    refetchIntervalInBackground: true,
    retry: false,
  });
  const lastReply = replies.data?.find(r => r.status !== "sent");

  const template = useRouteConfirmationTemplate();
  const phoneQuery = useQuery({
    // Mesma chave do botão "Ver telefone": o que já foi consultado é reaproveitado.
    queryKey: ["os-phone", os, activeUnidadeId, appUser?.uid],
    queryFn: async () => (await externalOrderService.getPhones([os], activeUnidadeId))[os] ?? null,
    staleTime: 30 * 60 * 1000,
    retry: false,
  });

  const templateText = kind === "coleta" ? DEFAULT_COLLECTION_TEMPLATE : template.data;
  const built = templateText ? buildConfirmationMessage(templateText, stop) : null;
  const message = edited ?? built?.message ?? "";
  const markers = pendingMarkers(message);
  const data = phoneQuery.data;
  const phones = data ? parsePhones(data.telefones.length ? data.telefones.join(" / ") : data.telefone) : [];
  const mobiles = phones.filter(isMobile);
  const status = messageStatusOf(stop);
  const canSend = !!message.trim() && markers.length === 0;

  const copy = async (text: string, title: string) => {
    try {
      await navigator.clipboard.writeText(text);
      toast({ title });
    } catch {
      toast({ variant: "destructive", title: "Não foi possível copiar", description: "Selecione o texto e copie manualmente." });
    }
  };
  const markSent = () => { setOpened(true); onSentRef.current(); };

  // Pela API de campanhas o teste vai para todos os números de teste; pelo Chatwoot direto, só para o primeiro.
  const testList = direct.data?.via === "campaign" && direct.data.testPhones?.length ? direct.data.testPhones : direct.data?.testPhone ? [direct.data.testPhone] : [];
  const testTargets = testList.map(formatPhone).join(" e ");
  const values = chatwootTemplateValues(stop);
  const [, date, period] = values.map(v => v.value);
  const sendDirect = async (phone: string) => {
    setSending(true);
    setSendError(null);
    try {
      const { test, campaignId: id, duplicated } = await chatwootService.sendVisit({ serviceOrder: os, phone, date, period, kind, customerName: stop.consumerName, unidadeId: activeUnidadeId });
      setSentDirect(true);
      if (id) setCampaignId(id);
      // No teste o cliente não recebe nada: a parada não muda.
      if (!test) markSent();
      toast({
        title: test ? "Teste enviado" : duplicated ? "Esta confirmação já tinha sido enviada" : "Mensagem enviada",
        description: test ? "Foi para o número de teste; a parada não foi marcada."
          : duplicated ? "Mesma OS, data e período: não foi mandada de novo."
          : id ? "A situação da entrega aparece aqui na janela." : "Confira a entrega ao cliente na conversa do Chatwoot.",
      });
    } catch (e) {
      const maybe = e instanceof ExternalOrderError && e.code === "maybe_sent";
      const safeRetry = maybe && direct.data?.via === "campaign";
      setSendError(`${(e as Error).message}${safeRetry ? " A mensagem pode ter saído; tentar de novo não manda duas vezes." : maybe ? " A mensagem pode ter saído: confira no Chatwoot antes de tentar de novo." : ""}`);
    } finally {
      setSending(false);
    }
  };

  const chooseKind = (next: VisitKind) => {
    if (next === kind) return;
    setKind(next);
    // Outro aviso: o texto volta a ser o do modelo e o envio fica liberado de novo.
    setEdited(null);
    setSentDirect(false);
    setSendError(null);
  };

  const manualRows = (
    <div className="space-y-1.5">
      <p className="text-xs text-muted-foreground">Modelo <span className="font-mono break-all">{kind === "coleta" ? COLLECTION_TEMPLATE_NAMES[0] : CHATWOOT_TEMPLATE_NAME}</span>{kind === "coleta" && <> (se ainda não estiver aprovado, <span className="font-mono break-all">{COLLECTION_TEMPLATE_NAMES[1]}</span>)</>}</p>
      {mobiles.map(p => (
        <CopyRow key={p} label="Telefone" value={formatPhone(p)} onCopy={() => copy(`+55${p}`, "Telefone copiado")} />
      ))}
      {templateRows(stop, kind).map(v => (
        <CopyRow key={v.variable} label={`{{${v.variable}}} ${v.label}`} value={v.value} onCopy={() => copy(v.value, `${v.label} copiado(a)`)} />
      ))}
      <Button type="button" variant="outline" size="sm" className="w-full" onClick={markSent} disabled={status !== "none" || sending}>
        <Check className="mr-1.5 h-3.5 w-3.5" /> {status === "none" ? "Já enviei pelo Chatwoot: marcar como enviada" : status === "sent" ? "Marcada como enviada" : "Já confirmada"}
      </Button>
    </div>
  );

  return (
    <Dialog open onOpenChange={(v) => { if (!v && !sending) onClose(); }}>
      <DialogContent className="max-w-lg max-h-[90vh] overflow-y-auto">
        <DialogHeader>
          <DialogTitle>Confirmação de visita · OS {os}</DialogTitle>
          <DialogDescription>
            {stop.consumerName || "Cliente sem nome"}{serviceType ? ` · serviço ${serviceType}` : ""}. Envie pelo modelo do Chatwoot ou abra o WhatsApp com o texto pronto.
          </DialogDescription>
        </DialogHeader>

        {lastReply && (
          <div className={cn("rounded-md border px-2.5 py-1.5 text-xs",
            lastReply.status === "confirmed"
              ? "border-emerald-300 bg-emerald-50 text-emerald-800 dark:border-emerald-900 dark:bg-emerald-950/30 dark:text-emerald-300"
              : "border-sky-300 bg-sky-50 text-sky-800 dark:border-sky-900 dark:bg-sky-950/30 dark:text-sky-300")}>
            <p className="font-semibold">
              {lastReply.test ? "Teste: " : ""}{lastReply.status === "confirmed" ? "Confirmado pelo WhatsApp" : "Respondeu sem confirmar: leia no Chatwoot"}
              {lastReply.repliedAt && ` · ${new Date(lastReply.repliedAt).toLocaleString("pt-BR", { day: "2-digit", month: "2-digit", hour: "2-digit", minute: "2-digit" })}`}
            </p>
            <p className="break-words">{formatPhone(lastReply.phone)}: &ldquo;{lastReply.replyText}&rdquo;</p>
            {lastReply.test && <p className="text-muted-foreground">Resposta de um número de teste: a parada não foi alterada.</p>}
          </div>
        )}

        <VisitChat os={os} unidadeId={activeUnidadeId} enabled={!!replies.data?.length || sentDirect} />

        {status !== "none" && !opened && (
          <p className="rounded-md border border-amber-300 bg-amber-50 px-2.5 py-1.5 text-xs text-amber-800 dark:border-amber-900 dark:bg-amber-950/30 dark:text-amber-300">
            {status === "confirmed" ? "Esta parada já está confirmada por mensagem." : "Esta parada já está marcada como mensagem enviada."}
          </p>
        )}

        <div className="space-y-1.5">
          <div role="radiogroup" aria-label="Tipo de mensagem" className="grid grid-cols-2 gap-1 rounded-md border p-1">
            {(Object.keys(VISIT_KIND_LABEL) as VisitKind[]).map(k => (
              <button key={k} type="button" role="radio" aria-checked={k === kind} disabled={sending} onClick={() => chooseKind(k)}
                className={cn("rounded px-2 py-1.5 text-xs font-medium transition-colors disabled:opacity-50", k === kind ? "bg-primary text-primary-foreground" : "text-muted-foreground hover:bg-muted")}>
                {VISIT_KIND_LABEL[k]}
              </button>
            ))}
          </div>
          {kind === "coleta" && (
            <p className="text-xs text-muted-foreground">O modelo de coleta/troca pede para separar o produto, a nota fiscal e os acessórios.</p>
          )}
        </div>

        <section className="space-y-2 rounded-md border p-2.5">
          <h3 className="text-sm font-semibold">Pelo Chatwoot</h3>
          {phoneQuery.isSuccess && (mobiles.length === 0 || data?.manual) && (
            <ManualPhoneForm os={os} unidadeId={activeUnidadeId} current={data?.manual ?? null} />
          )}
          {direct.isLoading ? (
            <p className="flex items-center gap-2 text-xs text-muted-foreground"><Loader2 className="h-3.5 w-3.5 animate-spin" /> Verificando o envio direto...</p>
          ) : direct.data?.configured ? (
            <>
              {direct.data.testPhone && (
                <p className="rounded-md border border-amber-300 bg-amber-50 px-2.5 py-1.5 text-xs text-amber-800 dark:border-amber-900 dark:bg-amber-950/30 dark:text-amber-300">
                  Modo de teste: a mensagem vai para {testTargets}, não para o cliente.
                </p>
              )}
              {date && period ? (
                <p className="text-xs">{kind === "coleta" ? "Modelo de coleta/troca" : "Modelo de visita técnica"} para <strong>{date}</strong>, período: <strong>{period}</strong>.</p>
              ) : (
                <p className="text-xs text-destructive">Preencha a data da visita e o turno na parada para enviar.</p>
              )}
              {mobiles.map(p => (
                <Button key={p} type="button" className="w-full" disabled={!date || !period || types.loading || sending || sentDirect} onClick={() => sendDirect(p)}>
                  {sending ? <Loader2 className="mr-2 h-4 w-4 animate-spin" /> : sentDirect ? <Check className="mr-2 h-4 w-4" /> : <Send className="mr-2 h-4 w-4" />}
                  {sentDirect ? (direct.data.testPhone ? "Teste enviado para" : "Enviada para") : status === "none" ? "Enviar agora para" : "Enviar de novo para"} {sentDirect && direct.data.testPhone ? testTargets : formatPhone(p)}
                </Button>
              ))}
              {sendError && <p className="text-xs text-destructive">{sendError}</p>}
              {campaignId && (
                <p className="flex items-center gap-1.5 text-xs text-muted-foreground">
                  {campaign.isLoading || (campaign.data && !campaign.data.final) ? <Loader2 className="h-3.5 w-3.5 animate-spin" /> : <Check className="h-3.5 w-3.5" />}
                  <span className="flex-1">
                    {campaign.isError ? `Não foi possível ver a entrega: ${(campaign.error as Error).message}` : campaign.data?.summary ?? "Consultando a entrega..."}
                    {campaign.data && !campaign.data.final && " A situação atualiza a cada 30 segundos."}
                  </span>
                  {campaign.data && !campaign.data.final && (
                    <button type="button" className="shrink-0 underline disabled:no-underline disabled:opacity-50" disabled={!canRefreshCampaign} onClick={() => { campaign.refetch(); replies.refetch(); }}>
                      Atualizar
                    </button>
                  )}
                </p>
              )}
              <details>
                <summary className="cursor-pointer text-xs text-muted-foreground">Enviar à mão (copiar os valores)</summary>
                <div className="pt-2">{manualRows}</div>
              </details>
            </>
          ) : (
            <>
              <p className="text-xs text-muted-foreground">
                {direct.isError ? "Não foi possível verificar o envio direto."
                  : direct.data?.reason === "no_inbox" ? "Esta unidade ainda não tem a caixa do Chatwoot informada em Presets."
                  : direct.data?.reason === "no_unit" ? "Selecione uma unidade para enviar direto."
                  : "Envio direto ainda não configurado no servidor."} Copie os valores e envie por lá.
              </p>
              {manualRows}
            </>
          )}
        </section>

        <h3 className="text-sm font-semibold">Ou pelo WhatsApp, com texto comum</h3>

        {kind === "visita" && template.isLoading ? (
          <p className="flex items-center gap-2 text-xs text-muted-foreground"><Loader2 className="h-3.5 w-3.5 animate-spin" /> Carregando modelo...</p>
        ) : kind === "visita" && template.isError ? (
          <p className="text-xs text-destructive">
            Não foi possível carregar o modelo de mensagem. <button type="button" className="underline" onClick={() => template.refetch()}>Tentar de novo</button>
          </p>
        ) : (
          <div className="space-y-1">
            <Textarea value={message} onChange={(e) => setEdited(e.target.value)} rows={6} aria-label="Mensagem" />
            {markers.length > 0 && (
              <p className="text-xs text-destructive">Falta preencher: {markers.join(", ")}. Complete na parada ou troque o trecho entre colchetes no texto.</p>
            )}
          </div>
        )}

        <div className="space-y-2">
          {phoneQuery.isLoading ? (
            <p className="flex items-center gap-2 text-xs text-muted-foreground"><Loader2 className="h-3.5 w-3.5 animate-spin" /> Buscando telefone...</p>
          ) : phoneQuery.isError ? (
            <p className="text-xs text-destructive">
              {(phoneQuery.error as Error).message} <button type="button" className="underline" onClick={() => phoneQuery.refetch()}>Tentar de novo</button>
            </p>
          ) : mobiles.length === 0 ? (
            <p className="text-xs text-muted-foreground">
              Sem celular cadastrado para esta OS{phones.length ? ` (só ${phones.map(formatPhone).join(", ")})` : data?.telefone ? ` (cadastro: ${data.telefone})` : ""}. Adicione o número acima ou copie a mensagem.
            </p>
          ) : (
            mobiles.map(p => canSend ? (
              <Button key={p} asChild className="w-full bg-emerald-600 text-white hover:bg-emerald-700">
                <a href={whatsappHref(p, message)} target="_blank" rel="noopener noreferrer" onClick={markSent}>
                  <MessageCircle className="mr-2 h-4 w-4" /> Abrir WhatsApp {formatPhone(p)}
                </a>
              </Button>
            ) : (
              <Button key={p} type="button" className="w-full" disabled>
                <MessageCircle className="mr-2 h-4 w-4" /> Abrir WhatsApp {formatPhone(p)}
              </Button>
            ))
          )}
          {opened && status !== "confirmed" && (
            <p className="flex items-center gap-1.5 text-xs text-emerald-700 dark:text-emerald-400">
              <Check className="h-3.5 w-3.5" /> Parada marcada como mensagem enviada.
            </p>
          )}
          <div className="flex justify-between">
            <Button type="button" variant="outline" size="sm" onClick={() => copy(message, "Mensagem copiada")} disabled={!message}><Copy className="mr-1.5 h-3.5 w-3.5" /> Copiar texto</Button>
            <Button type="button" variant="ghost" size="sm" onClick={onClose}>Fechar</Button>
          </div>
        </div>
      </DialogContent>
    </Dialog>
  );
}
