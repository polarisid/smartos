"use client";

import { useState } from "react";
import { useQueryClient } from "@tanstack/react-query";
import { Save } from "lucide-react";
import { Button } from "@/components/ui/button";
import { Card, CardContent, CardDescription, CardFooter, CardHeader, CardTitle } from "@/components/ui/card";
import { Textarea } from "@/components/ui/textarea";
import { useAuth } from "@/context/AuthContext";
import { useRouteConfirmationTemplate } from "@/hooks/queries";
import { useToast } from "@/hooks/use-toast";
import { CONFIRMATION_TEMPLATE_ID } from "@/lib/routeConfirmation";
import { configService } from "@/services/supabase/configService";

/** Presets: texto da mensagem de confirmação de visita que o botão de cada parada abre no WhatsApp. */
export function RouteConfirmationTemplateCard() {
  const { appUser, activeUnidadeId } = useAuth();
  const isMaster = appUser?.role === "master";
  const queryClient = useQueryClient();
  const { toast } = useToast();
  const { data, isLoading, isError } = useRouteConfirmationTemplate();
  // null = sem edição: mostra o que está salvo (da unidade escolhida).
  const [draft, setDraft] = useState<{ unidade: string | null; text: string } | null>(null);
  const [saving, setSaving] = useState(false);
  const unidade = activeUnidadeId ?? null;
  const text = draft && draft.unidade === unidade ? draft.text : data ?? "";

  const save = async () => {
    if (isMaster && !activeUnidadeId) {
      toast({ variant: "destructive", title: "Selecione uma unidade", description: "Escolha uma unidade no seletor no topo antes de salvar." });
      return;
    }
    setSaving(true);
    try {
      await configService.setTextTemplate(CONFIRMATION_TEMPLATE_ID, text, isMaster ? activeUnidadeId : undefined);
      await queryClient.invalidateQueries({ queryKey: ["route-confirmation-template"] });
      setDraft(null);
      toast({ title: "Mensagem de confirmação salva!" });
    } catch (error) {
      console.error("Error saving confirmation template:", error);
      toast({ variant: "destructive", title: "Erro ao Salvar", description: "Não foi possível salvar a mensagem." });
    } finally {
      setSaving(false);
    }
  };

  const code = (v: string) => <code className="mx-1 font-mono bg-muted p-1 rounded-sm text-xs">{`{{${v}}}`}</code>;

  return (
    <Card>
      <CardHeader>
        <CardTitle>Mensagem de Confirmação de Visita</CardTitle>
        <CardDescription>
          Texto que o botão de envio de cada parada abre no WhatsApp. Variáveis: {code("consumerName")}{code("serviceOrder")}{code("city")}{code("data")}{code("turno")}{code("periodo")} (já sai como "no período da manhã" ou "em horário comercial"){code("horario")}
        </CardDescription>
      </CardHeader>
      <CardContent>
        <Textarea value={text} onChange={(e) => setDraft({ unidade, text: e.target.value })} rows={5} disabled={isLoading || isError} />
        {isError && <p className="mt-1 text-xs text-destructive">Não foi possível carregar o modelo salvo. Recarregue a página.</p>}
      </CardContent>
      <CardFooter>
        <Button onClick={save} disabled={saving || isLoading || isError || !text.trim()}>
          <Save className="mr-2 h-4 w-4" /> {saving ? "Salvando..." : "Salvar Mensagem"}
        </Button>
      </CardFooter>
    </Card>
  );
}
