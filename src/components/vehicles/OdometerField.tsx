"use client";

// Campo do km (hodômetro) em destaque, com a leitura da IA na foto do painel: o km já vem preenchido e quem lança confere.

import { forwardRef, useCallback, useRef, useState } from "react";
import { CheckCircle2, Gauge, Loader2, Sparkles } from "lucide-react";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { parseKm } from "@/lib/odometer";
import { supabase } from "@/lib/supabase";

const kmFmt = (n: number) => n.toLocaleString("pt-BR");

export type OdometerAi =
  | { state: "idle" }
  | { state: "lendo" }
  | { state: "lido"; km: number }
  | { state: "falhou"; reason: "sem_internet" | "ilegivel" | "erro" };

async function blobToBase64(blob: Blob): Promise<string> {
  const bytes = new Uint8Array(await blob.arrayBuffer());
  let binary = "";
  for (let i = 0; i < bytes.length; i += 0x8000) binary += String.fromCharCode(...bytes.subarray(i, i + 0x8000));
  return btoa(binary);
}

async function readOdometer(photo: Blob): Promise<number | null> {
  const { data: { session } } = await supabase.auth.getSession();
  const res = await fetch("/api/vehicles/read-odometer", {
    method: "POST",
    headers: { "Content-Type": "application/json", Authorization: `Bearer ${session?.access_token || ""}` },
    body: JSON.stringify({ image: await blobToBase64(photo), mimeType: photo.type || "image/jpeg" }),
  });
  const data = await res.json().catch(() => ({}));
  if (!res.ok) throw new Error(data.error || "Não foi possível ler a foto.");
  return typeof data.odometerKm === "number" ? data.odometerKm : null;
}

/**
 * Lê o km da foto do painel. `onRead` recebe o número lido (quem chama decide se preenche o campo).
 * Uma foto nova cancela a leitura da anterior.
 */
export function useOdometerAi(onRead: (km: number) => void) {
  const [ai, setAi] = useState<OdometerAi>({ state: "idle" });
  const seq = useRef(0);
  const onReadRef = useRef(onRead);
  onReadRef.current = onRead;

  const read = useCallback(async (photo: Blob) => {
    const my = ++seq.current;
    if (typeof navigator !== "undefined" && !navigator.onLine) {
      setAi({ state: "falhou", reason: "sem_internet" });
      return;
    }
    setAi({ state: "lendo" });
    try {
      const km = await readOdometer(photo);
      if (my !== seq.current) return;
      if (km == null) {
        setAi({ state: "falhou", reason: "ilegivel" });
        return;
      }
      setAi({ state: "lido", km });
      onReadRef.current(km);
    } catch (e) {
      if (my !== seq.current) return;
      console.warn("Leitura do km pela IA falhou", e);
      setAi({ state: "falhou", reason: "erro" });
    }
  }, []);

  const reset = useCallback(() => { seq.current++; setAi({ state: "idle" }); }, []);
  return { ai, read, reset };
}

type Props = {
  id: string;
  label: string;
  value: string;
  onChange: (v: string) => void;
  ai: OdometerAi;
  /** Destaca em âmbar: o resto já está pronto e só falta o km. */
  missing?: boolean;
  /** Avisos e cálculos embaixo do campo (km rodado, menor que o anterior...). */
  children?: React.ReactNode;
};

export const OdometerField = forwardRef<HTMLInputElement, Props>(function OdometerField({ id, label, value, onChange, ai, missing, children }, ref) {
  const typed = parseKm(value);
  const differs = ai.state === "lido" && typed !== undefined && typed !== ai.km;

  return (
    <div className={`grid gap-2 rounded-lg border-2 p-3 ${missing ? "border-amber-500 bg-amber-500/10" : "border-primary/40 bg-primary/5"}`}>
      <Label htmlFor={id} className="flex items-center gap-2 text-base font-semibold"><Gauge className="h-5 w-5" /> {label}</Label>
      <p className="text-xs text-muted-foreground">O número do hodômetro, como aparece na foto do painel.</p>
      <Input
        ref={ref} id={id} inputMode="numeric" placeholder="Digite o km. Ex.: 90650"
        className="h-14 bg-background text-2xl font-semibold" value={value} onChange={e => onChange(e.target.value)}
      />
      {ai.state === "lendo" && (
        <p className="flex items-center gap-2 text-sm text-muted-foreground"><Loader2 className="h-4 w-4 animate-spin" /> Lendo o km na foto do painel...</p>
      )}
      {ai.state === "lido" && !differs && (
        <p className="flex items-center gap-2 text-sm text-green-700 dark:text-green-400">
          <CheckCircle2 className="h-4 w-4 shrink-0" /> A IA leu {kmFmt(ai.km)} km na foto do painel. Confira com o painel.
        </p>
      )}
      {ai.state === "lido" && differs && (
        <div className="flex flex-wrap items-center gap-2 text-sm text-amber-700 dark:text-amber-400">
          <span className="flex items-start gap-2"><Sparkles className="mt-0.5 h-4 w-4 shrink-0" /> A IA leu {kmFmt(ai.km)} km na foto, diferente do digitado.</span>
          <Button type="button" size="sm" variant="outline" className="h-8" onClick={() => onChange(String(ai.km))}>Usar {kmFmt(ai.km)}</Button>
        </div>
      )}
      {ai.state === "falhou" && (
        <p className="text-sm text-muted-foreground">
          {ai.reason === "sem_internet" ? "Sem internet: digite o km do painel." : "Não deu para ler o km na foto: digite o número do painel."}
        </p>
      )}
      {missing && <p className="text-sm font-semibold text-amber-700 dark:text-amber-400">Falta digitar o km.</p>}
      {children}
    </div>
  );
});
