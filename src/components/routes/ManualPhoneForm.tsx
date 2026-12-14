"use client";

import { useState, type FormEvent } from "react";
import { useQueryClient } from "@tanstack/react-query";
import { Loader2, Save } from "lucide-react";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { useToast } from "@/hooks/use-toast";
import { formatPhone, parseMobile } from "@/lib/externalOrders";
import { externalOrderService } from "@/services/externalOrderService";

/** Celular da OS digitado à mão: aparece quando a base não tem celular (`current` = o que já foi adicionado assim). */
export function ManualPhoneForm({ os, unidadeId, current }: { os: string; unidadeId: string | null; current: string | null }) {
  const queryClient = useQueryClient();
  const { toast } = useToast();
  const [editing, setEditing] = useState(false);
  const [text, setText] = useState("");
  const [saving, setSaving] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const phone = parseMobile(text);

  const save = async (value: string | null) => {
    setSaving(true);
    setError(null);
    try {
      await externalOrderService.setManualPhone(os, value, unidadeId);
      await Promise.all([
        queryClient.invalidateQueries({ queryKey: ["os-phone", os] }),
        queryClient.invalidateQueries({ queryKey: ["os-phones-bulk"] }),
      ]);
      setEditing(false);
      setText("");
      toast({ title: value ? "Número salvo nesta OS" : "Número removido" });
    } catch (e) {
      setError((e as Error).message);
    } finally {
      setSaving(false);
    }
  };

  const submit = (e: FormEvent) => {
    e.preventDefault();
    // O evento não pode subir para um formulário da tela que abriu a janela.
    e.stopPropagation();
    if (phone) save(phone);
  };

  if (current && !editing) {
    return (
      <p className="text-xs text-muted-foreground">
        {formatPhone(current)} foi adicionado à mão.
        <button type="button" className="ml-2 underline" disabled={saving} onClick={() => { setText(formatPhone(current)); setEditing(true); }}>Trocar</button>
        <button type="button" className="ml-2 underline" disabled={saving} onClick={() => save(null)}>Remover</button>
        {error && <span className="block text-destructive">{error}</span>}
      </p>
    );
  }

  return (
    <form onSubmit={submit} className="space-y-1">
      <label htmlFor={`fone-${os}`} className="text-xs font-medium">{current ? "Novo número" : "Adicionar o celular do cliente"}</label>
      <div className="flex gap-2">
        <Input id={`fone-${os}`} type="tel" inputMode="tel" autoComplete="off" value={text} onChange={(e) => setText(e.target.value)} placeholder="(79) 99999-0000" className="h-9 text-sm" />
        <Button type="submit" size="sm" className="h-9 shrink-0" disabled={!phone || saving}>
          {saving ? <Loader2 className="mr-1.5 h-3.5 w-3.5 animate-spin" /> : <Save className="mr-1.5 h-3.5 w-3.5" />} Salvar
        </Button>
        {current && <Button type="button" variant="ghost" size="sm" className="h-9 shrink-0" onClick={() => { setEditing(false); setError(null); }}>Cancelar</Button>}
      </div>
      {text.trim() && !phone && <p className="text-xs text-muted-foreground">Celular com DDD: 11 dígitos, começando por 9 depois do DDD.</p>}
      {error && <p className="text-xs text-destructive">{error}</p>}
    </form>
  );
}
