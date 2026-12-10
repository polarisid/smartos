"use client";

import { useState } from "react";
import { useQuery, useQueryClient } from "@tanstack/react-query";
import { KeyRound, Trash2 } from "lucide-react";
import { Button } from "@/components/ui/button";
import { Card, CardContent, CardDescription, CardFooter, CardHeader, CardTitle } from "@/components/ui/card";
import { Input } from "@/components/ui/input";
import { useAuth } from "@/context/AuthContext";
import { useToast } from "@/hooks/use-toast";
import { chatwootService } from "@/services/chatwootService";

/**
 * Presets: chave da API de campanhas desta unidade. Os disparos da unidade saem em nome da conta/usuário da chave.
 * A chave só vai ao servidor; a tela mostra no máximo os 4 últimos caracteres.
 */
export function DisparosKeyCard() {
  const { appUser, activeUnidadeId } = useAuth();
  const isMaster = appUser?.role === "master";
  const noUnit = isMaster && !activeUnidadeId;
  const queryClient = useQueryClient();
  const { toast } = useToast();
  const { data, isLoading, isError } = useQuery({
    queryKey: ["disparos-key", activeUnidadeId, appUser?.uid],
    queryFn: () => chatwootService.getUnitKey(activeUnidadeId),
    enabled: !!appUser?.uid && !noUnit,
    retry: false,
  });
  const [draft, setDraft] = useState("");
  const [saving, setSaving] = useState(false);
  const [notice, setNotice] = useState<string | null>(null);

  const save = async (apiKey: string) => {
    setSaving(true);
    setNotice(null);
    try {
      const result = await chatwootService.setUnitKey(apiKey, isMaster ? activeUnidadeId : undefined);
      await Promise.all([
        queryClient.invalidateQueries({ queryKey: ["disparos-key"] }),
        queryClient.invalidateQueries({ queryKey: ["chatwoot-status"] }),
      ]);
      setDraft("");
      if (!result.configured) {
        toast({ title: "Chave removida desta unidade" });
      } else {
        toast({ title: `Chave ${result.hint} conferida e salva` });
        if (result.inboxVisible === false) {
          setNotice(`Atenção: a caixa ${result.inboxId} desta unidade não está entre as que o dono da chave enxerga (${(result.inboxes ?? []).map(i => `${i.id} ${i.name}${i.simulated ? " (teste)" : ""}`).join(", ") || "nenhuma"}). Ajuste a caixa abaixo.`);
        } else if (result.inboxId == null && result.inboxes?.length) {
          setNotice(`Caixas que essa chave enxerga: ${result.inboxes.map(i => `${i.id} ${i.name}${i.simulated ? " (teste)" : ""}`).join(", ")}.`);
        }
      }
    } catch (error) {
      toast({ variant: "destructive", title: "Chave não salva", description: (error as Error).message });
    } finally {
      setSaving(false);
    }
  };

  const blocked = noUnit || isLoading || isError || saving;

  return (
    <Card>
      <CardHeader>
        <CardTitle>Chave de disparo de WhatsApp (desta unidade)</CardTitle>
        <CardDescription>
          Chave gerada na aba API da ferramenta de campanhas. Com ela, as confirmações desta unidade saem em nome de quem gerou a chave, pelas caixas que essa pessoa enxerga.
          {" "}Sem chave aqui, vale a chave geral do servidor (se houver) ou o envio direto pelo Chatwoot.
        </CardDescription>
      </CardHeader>
      <CardContent className="space-y-1.5">
        {noUnit ? (
          <p className="text-xs text-muted-foreground">Escolha uma unidade no seletor no topo.</p>
        ) : isError ? (
          <p className="text-xs text-destructive">Não foi possível verificar a chave da unidade. Recarregue a página.</p>
        ) : data && (
          <p className="text-xs">
            {data.configured ? <>Chave salva: <span className="font-mono">{data.hint}</span>{data.updatedAt && ` (desde ${new Date(data.updatedAt).toLocaleDateString("pt-BR")})`}.</>
              : data.serverKey ? "Sem chave própria: usa a chave geral do servidor."
              : "Sem chave: esta unidade não envia pela API de campanhas."}
          </p>
        )}
        <Input
          type="password"
          autoComplete="off"
          value={draft}
          onChange={(e) => setDraft(e.target.value)}
          placeholder={data?.configured ? "Cole uma nova chave para trocar" : "Cole a chave aqui"}
          disabled={blocked}
          aria-label="Chave da API de campanhas"
        />
        {notice && <p className="text-xs text-amber-700 dark:text-amber-400">{notice}</p>}
      </CardContent>
      <CardFooter className="gap-2">
        <Button onClick={() => save(draft)} disabled={blocked || !draft.trim()}>
          <KeyRound className="mr-2 h-4 w-4" /> {saving ? "Conferindo..." : "Conferir e salvar"}
        </Button>
        {data?.configured && (
          <Button variant="outline" onClick={() => save("")} disabled={blocked}>
            <Trash2 className="mr-2 h-4 w-4" /> Remover
          </Button>
        )}
      </CardFooter>
    </Card>
  );
}
