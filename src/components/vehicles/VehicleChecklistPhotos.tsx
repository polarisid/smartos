"use client";

import { useEffect, useState, type Dispatch, type SetStateAction } from "react";
import { Camera, CheckCircle2, Plus, X } from "lucide-react";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { useToast } from "@/hooks/use-toast";
import type { ChecklistPhotoSet } from "@/lib/checklistPhotoStore";
import { compressImageIfNeeded } from "@/lib/imageCompression";
import { CHECKLIST_SLOTS, MAX_EXTRA_PHOTOS, missingSlots, missingSummary, type ChecklistSlot } from "@/lib/vehicleChecklist";

// Seis fotos por checklist (e mais ~7 MB no aparelho, se estiver sem internet): cada uma é reduzida antes de guardar.
const PHOTO_MAX_BYTES = 1024 * 1024;

export type ChecklistDraft = {
  slots: Partial<Record<ChecklistSlot, File>>;
  extras: { key: string; file: File; label: string }[];
};

export const emptyChecklistDraft = (): ChecklistDraft => ({ slots: {}, extras: [] });
export const checklistDraftMissing = (d: ChecklistDraft): ChecklistSlot[] => missingSlots(d.slots);
export const checklistDraftSummary = (d: ChecklistDraft): string => missingSummary(d.slots);
export const checklistDraftToPhotos = (d: ChecklistDraft): ChecklistPhotoSet => ({
  slots: d.slots,
  extras: d.extras.map(e => ({ blob: e.file, ...(e.label.trim() ? { label: e.label.trim() } : {}) })),
});

function useObjectUrl(file: File | null): string | null {
  const [url, setUrl] = useState<string | null>(null);
  useEffect(() => {
    if (!file) { setUrl(null); return; }
    const u = URL.createObjectURL(file);
    setUrl(u);
    return () => URL.revokeObjectURL(u);
  }, [file]);
  return url;
}

function PhotoTile({ id, label, hint, file, onPick }: { id: string; label: string; hint: string; file: File | null; onPick: (f: File | null) => void }) {
  const url = useObjectUrl(file);
  return (
    <div className="grid gap-1">
      <label
        htmlFor={id}
        className={`relative flex min-h-28 cursor-pointer flex-col items-center justify-center gap-1 overflow-hidden rounded-md border p-2 text-center text-xs ${file ? "border-green-600/60" : "border-dashed text-muted-foreground"}`}
      >
        {url ? (
          <>
            {/* eslint-disable-next-line @next/next/no-img-element */}
            <img src={url} alt={label} className="max-h-28 w-full object-contain" />
            <CheckCircle2 className="absolute right-1 top-1 h-5 w-5 rounded-full bg-background text-green-600" />
          </>
        ) : (
          <><Camera className="h-6 w-6" /> {hint}</>
        )}
      </label>
      <Label htmlFor={id} className="text-sm">{label}</Label>
      <input id={id} type="file" accept="image/*" capture="environment" className="sr-only" onChange={e => { onPick(e.target.files?.[0] ?? null); e.target.value = ""; }} />
    </div>
  );
}

function ExtraRow({ file, label, onLabel, onRemove }: { file: File; label: string; onLabel: (v: string) => void; onRemove: () => void }) {
  const url = useObjectUrl(file);
  return (
    <div className="flex items-center gap-2">
      {/* eslint-disable-next-line @next/next/no-img-element */}
      {url && <img src={url} alt="Foto extra" className="h-14 w-14 shrink-0 rounded-md border object-cover" />}
      <Input className="h-11" placeholder="O que é? (opcional)" maxLength={80} value={label} onChange={e => onLabel(e.target.value)} />
      <Button type="button" variant="ghost" size="icon" className="shrink-0" aria-label="Remover foto" onClick={onRemove}><X className="h-4 w-4" /></Button>
    </div>
  );
}

type Props = {
  draft: ChecklistDraft;
  onChange: Dispatch<SetStateAction<ChecklistDraft>>;
  idPrefix: string;
  /** Avisa a foto escolhida em cada posição (ex.: a do painel, para a IA ler o km). */
  onSlotPicked?: (slot: ChecklistSlot, photo: Blob) => void;
};

/** As 6 fotos obrigatórias do checklist do veículo (km, frente, laterais, traseira e cabine) e as extras opcionais. */
export function VehicleChecklistPhotos({ draft, onChange, idPrefix, onSlotPicked }: Props) {
  const { toast } = useToast();
  const missing = checklistDraftMissing(draft);
  const done = CHECKLIST_SLOTS.length - missing.length;

  const compress = async (file: File | null): Promise<File | null> => {
    if (!file) return null;
    const r = await compressImageIfNeeded(file, PHOTO_MAX_BYTES);
    if (r.unreadable) {
      toast({ variant: "destructive", title: "Não deu para ler a foto", description: "Tire outra foto." });
      return null;
    }
    return r.file;
  };

  const pickSlot = async (key: ChecklistSlot, file: File | null) => {
    const f = await compress(file);
    if (!f) return;
    onChange(d => ({ ...d, slots: { ...d.slots, [key]: f } }));
    onSlotPicked?.(key, f);
  };

  const addExtra = async (file: File | null) => {
    const f = await compress(file);
    if (f) onChange(d => (d.extras.length >= MAX_EXTRA_PHOTOS ? d : { ...d, extras: [...d.extras, { key: `${Date.now()}-${Math.random().toString(36).slice(2, 7)}`, file: f, label: "" }] }));
  };

  return (
    <div className="grid gap-3">
      <div className="flex items-center justify-between gap-2">
        <p className="text-sm font-medium">Fotos do veículo (obrigatórias)</p>
        <span className={`text-sm font-semibold ${missing.length === 0 ? "text-green-600" : "text-amber-600"}`}>{done} de {CHECKLIST_SLOTS.length}</span>
      </div>
      <div className="grid grid-cols-2 gap-3">
        {CHECKLIST_SLOTS.map(s => (
          <PhotoTile key={s.key} id={`${idPrefix}-${s.key}`} label={s.label} hint={s.hint} file={draft.slots[s.key] ?? null} onPick={f => pickSlot(s.key, f)} />
        ))}
      </div>
      {missing.length > 0 && <p className="text-xs text-amber-600">{missingSummary(draft.slots)}</p>}

      <div className="grid gap-2">
        <p className="text-sm font-medium">Fotos extras (opcional)</p>
        <p className="text-xs text-muted-foreground">Algum risco, amassado ou detalhe que valha registrar.</p>
        {draft.extras.map(e => (
          <ExtraRow
            key={e.key} file={e.file} label={e.label}
            onLabel={v => onChange(d => ({ ...d, extras: d.extras.map(x => (x.key === e.key ? { ...x, label: v } : x)) }))}
            onRemove={() => onChange(d => ({ ...d, extras: d.extras.filter(x => x.key !== e.key) }))}
          />
        ))}
        {draft.extras.length < MAX_EXTRA_PHOTOS && (
          <>
            <label htmlFor={`${idPrefix}-extra`} className="flex h-11 cursor-pointer items-center justify-center gap-2 rounded-md border border-dashed text-sm text-muted-foreground">
              <Plus className="h-4 w-4" /> Adicionar foto extra
            </label>
            <input id={`${idPrefix}-extra`} type="file" accept="image/*" capture="environment" className="sr-only" onChange={e => { void addExtra(e.target.files?.[0] ?? null); e.target.value = ""; }} />
          </>
        )}
      </div>
    </div>
  );
}
