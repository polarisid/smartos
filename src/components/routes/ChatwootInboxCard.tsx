"use client";

import { useState } from "react";
import { useQuery, useQueryClient } from "@tanstack/react-query";
import { Save } from "lucide-react";
import { Button } from "@/components/ui/button";
import { Card, CardContent, CardDescription, CardFooter, CardHeader, CardTitle } from "@/components/ui/card";
import { Input } from "@/components/ui/input";
import { useAuth } from "@/context/AuthContext";
import { useToast } from "@/hooks/use-toast";
import { parseInboxId } from "@/lib/routeConfirmation";
import { configService } from "@/services/supabase/configService";

/** Presets: caixa de WhatsApp do Chatwoot desta unidade, por onde sai a confirmação de visita. */
export function ChatwootInboxCard() {
  const { appUser, activeUnidadeId } = useAuth();
  const isMaster = appUser?.role === "master";
  const noUnit = isMaster && !activeUnidadeId;
  const unidade = activeUnidadeId ?? null;
  const queryClient = useQueryClient();
  const { toast } = useToast();
  const { data, isLoading, isError } = useQuery({
    queryKey: ["chatwoot-inbox", unidade, appUser?.uid],
    queryFn: () => configService.getChatwootInbox(unidade),
    enabled: !!appUser?.uid && !noUnit,
  });
  // null = sem edição: mostra o que está salvo (da unidade escolhida).
  const [draft, setDraft] = useState<{ unidade: string | null; text: string } | null>(null);
  const [saving, setSaving] = useState(false);
  const text = draft && draft.unidade === unidade ? draft.text : data ? String(data) : "";
  const parsed = parseInboxId(text);
  const invalid = !!text.trim() && !parsed;

  const save = async () => {
    setSaving(true);
    try {
      await configService.setChatwootInbox(parsed, isMaster ? activeUnidadeId : undefined);
      await Promise.all([
        queryClient.invalidateQueries({ queryKey: ["chatwoot-inbox"] }),
        queryClient.invalidateQueries({ queryKey: ["chatwoot-status"] }),
      ]);
      setDraft(null);
      toast({ title: parsed ? `Caixa ${parsed} salva para esta unidade` : "Envio direto desligado nesta unidade" });
    } catch (error) {
      console.error("Error saving Chatwoot inbox:", error);
      toast({ variant: "destructive", title: "Erro ao Salvar", description: "Não foi possível salvar a caixa." });
    } finally {
      setSaving(false);
    }
  };

  const blocked = noUnit || isLoading || isError;

  return (
    <Card>
      <CardHeader>
        <CardTitle>WhatsApp no Chatwoot (desta unidade)</CardTitle>
        <CardDescription>
          Caixa de entrada por onde sai a confirmação de visita. No Chatwoot, abra a caixa do WhatsApp da unidade e cole aqui o endereço da página (ou só o número depois de <code className="font-mono text-xs">/inbox/</code>). Em branco, esta unidade não envia direto.
        </CardDescription>
      </CardHeader>
      <CardContent className="space-y-1">
        <Input value={text} onChange={(e) => setDraft({ unidade, text: e.target.value })} placeholder="Ex.: 29" disabled={blocked} aria-label="Caixa de entrada do Chatwoot" />
        {noUnit && <p className="text-xs text-muted-foreground">Escolha uma unidade no seletor no topo.</p>}
        {isError && <p className="text-xs text-destructive">Não foi possível carregar a caixa salva. Recarregue a página.</p>}
        {invalid && <p className="text-xs text-destructive">Não achei o número da caixa nesse texto.</p>}
        {!!parsed && parsed !== data && text.trim() !== String(parsed) && <p className="text-xs text-muted-foreground">Será salva a caixa {parsed}.</p>}
      </CardContent>
      <CardFooter>
        <Button onClick={save} disabled={blocked || saving || invalid || parsed === (data ?? null)}>
          <Save className="mr-2 h-4 w-4" /> {saving ? "Salvando..." : "Salvar Caixa"}
        </Button>
      </CardFooter>
    </Card>
  );
}
