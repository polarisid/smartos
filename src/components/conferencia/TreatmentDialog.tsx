"use client";

import { useEffect, useState } from "react";
import { useQueryClient } from "@tanstack/react-query";
import { Loader2, Trash2 } from "lucide-react";
import { Button } from "@/components/ui/button";
import { Dialog, DialogContent, DialogDescription, DialogFooter, DialogHeader, DialogTitle } from "@/components/ui/dialog";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { Textarea } from "@/components/ui/textarea";
import { useAuth } from "@/context/AuthContext";
import { useToast } from "@/hooks/use-toast";
import { isoToBr, localTodayIso } from "@/lib/externalOrders";
import { TREATMENT_KINDS, treatmentLabel, type OsTreatment, type TreatmentKind } from "@/lib/osTracking";
import { cn } from "@/lib/utils";
import { osTreatmentService } from "@/services/supabase/osTreatmentService";

export const TREATMENTS_KEY = "os-treatments";

/** Registra o que foi feito com a OS (contato, reagendamento, peça...) e mostra o histórico desta abertura. */
export function TreatmentDialog({ target, history, onOpenChange }: {
  target: { os: string; customer?: string } | null;
  history: OsTreatment[];
  onOpenChange: (open: boolean) => void;
}) {
  const { activeUnidadeId, appUser } = useAuth();
  const { toast } = useToast();
  const queryClient = useQueryClient();
  const [kind, setKind] = useState<TreatmentKind>("contato");
  const [note, setNote] = useState("");
  const [next, setNext] = useState("");
  const [saving, setSaving] = useState(false);
  const [removing, setRemoving] = useState<string | null>(null);

  useEffect(() => {
    if (target) { setKind("contato"); setNote(""); setNext(""); }
  }, [target]);

  const refresh = () => queryClient.invalidateQueries({ queryKey: [TREATMENTS_KEY] });

  const save = async () => {
    if (!target) return;
    if (kind === "outro" && !note.trim()) {
      toast({ variant: "destructive", title: "Descreva a providência", description: "Em \"Outra providência\" a observação é obrigatória." });
      return;
    }
    setSaving(true);
    try {
      await osTreatmentService.create({ osNumber: target.os, kind, note, nextContactDate: next || undefined, createdByName: appUser?.name }, activeUnidadeId);
      await refresh();
      toast({ title: `Tratativa registrada na OS ${target.os}` });
      onOpenChange(false);
    } catch (error) {
      toast({ variant: "destructive", title: "Não foi possível registrar", description: (error as Error).message });
    } finally {
      setSaving(false);
    }
  };

  const remove = async (t: OsTreatment) => {
    setRemoving(t.id);
    try {
      await osTreatmentService.remove(t.id);
      await refresh();
    } catch (error) {
      toast({ variant: "destructive", title: "Não foi possível apagar", description: (error as Error).message });
    } finally {
      setRemoving(null);
    }
  };

  return (
    <Dialog open={!!target} onOpenChange={onOpenChange}>
      <DialogContent className="max-w-lg">
        <DialogHeader>
          <DialogTitle>Tratativa da OS {target?.os}</DialogTitle>
          <DialogDescription>{target?.customer || "Registre o que foi feito e, se for o caso, quando falar de novo."}</DialogDescription>
        </DialogHeader>

        <div className="space-y-3">
          <div className="flex flex-wrap gap-1.5">
            {TREATMENT_KINDS.map(k => (
              <Button key={k.key} type="button" size="sm" variant={kind === k.key ? "default" : "outline"} onClick={() => setKind(k.key)}>{k.label}</Button>
            ))}
          </div>
          <div className="space-y-1">
            <Label htmlFor="treat-note">Observação</Label>
            <Textarea id="treat-note" rows={3} maxLength={500} placeholder="Ex.: cliente pediu visita depois das 14h" value={note} onChange={e => setNote(e.target.value)} />
          </div>
          <div className="flex flex-wrap items-end gap-2">
            <div className="space-y-1">
              <Label htmlFor="treat-next">Retornar contato em</Label>
              <Input id="treat-next" type="date" min={localTodayIso()} value={next} onChange={e => setNext(e.target.value)} className="w-[180px]" />
            </div>
            {[1, 2, 3].map(d => {
              const iso = localTodayIso(new Date(Date.now() + d * 86_400_000));
              return <Button key={d} type="button" size="sm" variant="ghost" className={cn(next === iso && "bg-accent")} onClick={() => setNext(iso)}>+{d} dia{d > 1 ? "s" : ""}</Button>;
            })}
          </div>
        </div>

        {history.length > 0 && (
          <div className="max-h-56 space-y-1 overflow-y-auto rounded-lg border bg-muted/30 p-2 text-sm">
            <p className="px-1 text-xs font-semibold uppercase tracking-wide text-muted-foreground">Histórico</p>
            {history.map(t => (
              <div key={t.id} className="group flex items-start gap-2 rounded-md px-1 py-1 hover:bg-muted/60">
                <div className="min-w-0 flex-1">
                  <p><span className="font-medium">{treatmentLabel(t.kind)}</span>{t.nextContactDate && <span className="text-muted-foreground"> · retornar em {isoToBr(t.nextContactDate)}</span>}</p>
                  {t.note && <p className="text-muted-foreground">{t.note}</p>}
                  <p className="text-xs text-muted-foreground">{t.createdByName || "—"} · {t.createdAt.toLocaleString("pt-BR", { day: "2-digit", month: "2-digit", year: "2-digit", hour: "2-digit", minute: "2-digit" })}</p>
                </div>
                <Button variant="ghost" size="icon" className="h-7 w-7 opacity-0 group-hover:opacity-100 focus-visible:opacity-100" aria-label="Apagar tratativa" disabled={removing === t.id} onClick={() => remove(t)}>
                  {removing === t.id ? <Loader2 className="animate-spin" /> : <Trash2 />}
                </Button>
              </div>
            ))}
          </div>
        )}

        <DialogFooter>
          <Button variant="ghost" onClick={() => onOpenChange(false)}>Cancelar</Button>
          <Button onClick={save} disabled={saving}>{saving && <Loader2 className="animate-spin" />} Registrar</Button>
        </DialogFooter>
      </DialogContent>
    </Dialog>
  );
}
