"use client";

import { useMemo } from "react";
import { FilterX, ListFilter } from "lucide-react";
import { Button } from "@/components/ui/button";
import { Checkbox } from "@/components/ui/checkbox";
import { Popover, PopoverContent, PopoverTrigger } from "@/components/ui/popover";
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from "@/components/ui/select";
import { NO_VALUE, facetCounts } from "@/lib/externalOrders";
import { AGE_BUCKETS, CONTACT_FILTERS, LATE_BANDS, trackFilterCount, type TrackFilters, type TrackedRow } from "@/lib/osTracking";

const ALL = "all";

/** Filtros de acompanhamento da fila: técnico, rota, atraso, idade, tratativa e telefone. */
export function TrackFiltersButton({ rows, value, onChange }: { rows: TrackedRow[]; value: TrackFilters; onChange: (v: TrackFilters) => void }) {
  const engineers = useMemo(() => facetCounts(rows.map(r => r.engineer)), [rows]);
  const routes = useMemo(() => facetCounts(rows.map(r => r.route?.name)), [rows]);
  const types = useMemo(() => facetCounts(rows.map(r => r.serviceType?.trim().toUpperCase())), [rows]);
  const warranties = useMemo(() => facetCounts(rows.map(r => r.warranty?.trim().toUpperCase())), [rows]);
  const statuses = useMemo(() => facetCounts(rows.map(r => r.status)), [rows]);
  const reasons = useMemo(() => facetCounts(rows.map(r => r.reason)), [rows]);
  type ListKey = "serviceTypes" | "warranties" | "statuses" | "reasons";
  const toggle = (key: ListKey, v: string) => {
    const cur = value[key] ?? [];
    const next = cur.includes(v) ? cur.filter(x => x !== v) : [...cur, v];
    set({ [key]: next.length ? next : undefined });
  };
  const count = trackFilterCount(value);
  const set = (patch: Partial<TrackFilters>) => onChange({ ...value, ...patch });
  const pick = (v: string) => (v === ALL ? undefined : v);

  return (
    <Popover>
      <PopoverTrigger asChild>
        <Button variant={count > 0 ? "default" : "outline"}><ListFilter /> Mais filtros{count > 0 ? ` (${count})` : ""}</Button>
      </PopoverTrigger>
      <PopoverContent align="end" className="max-h-[min(80vh,640px)] w-96 space-y-2 overflow-y-auto">
        <Chips label="Tipo de serviço" empty="Sem tipo" facets={types} selected={value.serviceTypes} onToggle={v => toggle("serviceTypes", v)} />
        <Chips label="Garantia (Warranty)" empty="Sem garantia" facets={warranties} selected={value.warranties} onToggle={v => toggle("warranties", v)} />
        <CheckList label="Status no GSPN" empty="(sem status)" facets={statuses} selected={value.statuses} onToggle={v => toggle("statuses", v)} onClear={() => set({ statuses: undefined })} />
        <CheckList label="Sub-status (reason)" empty="(sem sub-status)" facets={reasons} selected={value.reasons} onToggle={v => toggle("reasons", v)} onClear={() => set({ reasons: undefined })} />
        <Select value={value.engineer ?? ALL} onValueChange={v => set({ engineer: pick(v) })}>
          <SelectTrigger><SelectValue /></SelectTrigger>
          <SelectContent>
            <SelectItem value={ALL}>Técnico no GSPN: todos</SelectItem>
            {engineers.map(f => <SelectItem key={f.value} value={f.value}>{f.value === NO_VALUE ? "(sem técnico)" : f.value} ({f.count})</SelectItem>)}
          </SelectContent>
        </Select>
        <Select value={value.route ?? ALL} onValueChange={v => set({ route: pick(v) })}>
          <SelectTrigger><SelectValue /></SelectTrigger>
          <SelectContent>
            <SelectItem value={ALL}>Rota: todas</SelectItem>
            {routes.map(f => <SelectItem key={f.value} value={f.value}>{f.value === NO_VALUE ? "(sem rota)" : f.value} ({f.count})</SelectItem>)}
          </SelectContent>
        </Select>
        <Select value={value.late ?? ALL} onValueChange={v => set({ late: pick(v) as TrackFilters["late"] })}>
          <SelectTrigger><SelectValue /></SelectTrigger>
          <SelectContent>
            <SelectItem value={ALL}>Atraso: qualquer</SelectItem>
            {LATE_BANDS.map(b => <SelectItem key={b.key} value={b.key}>{b.label}</SelectItem>)}
          </SelectContent>
        </Select>
        <Select value={value.age ?? ALL} onValueChange={v => set({ age: pick(v) as TrackFilters["age"] })}>
          <SelectTrigger><SelectValue /></SelectTrigger>
          <SelectContent>
            <SelectItem value={ALL}>Idade: qualquer</SelectItem>
            {AGE_BUCKETS.map(b => <SelectItem key={b.key} value={b.key}>{b.label}</SelectItem>)}
          </SelectContent>
        </Select>
        <Select value={value.contact ?? ALL} onValueChange={v => set({ contact: pick(v) as TrackFilters["contact"], actionOnly: undefined })}>
          <SelectTrigger><SelectValue /></SelectTrigger>
          <SelectContent>
            <SelectItem value={ALL}>Tratativa: qualquer</SelectItem>
            {CONTACT_FILTERS.map(c => <SelectItem key={c.key} value={c.key}>{c.label}</SelectItem>)}
          </SelectContent>
        </Select>
        {value.actionOnly && (value.contact === "nunca" || value.contact === "parada") && (
          <p className="px-1 text-[11px] text-muted-foreground">
            Aberto pelo painel: só as filas que pedem ação (sem as OS em rota).{" "}
            <button type="button" className="text-primary hover:underline" onClick={() => set({ actionOnly: undefined })}>Incluir as em rota</button>
          </p>
        )}
        <label className="flex items-center gap-2 px-1 text-sm"><Checkbox checked={!!value.noPhone} onCheckedChange={v => set({ noPhone: v === true || undefined })} /> Sem telefone</label>
        <label className="flex items-center gap-2 px-1 text-sm"><Checkbox checked={!!value.noMobile} onCheckedChange={v => set({ noMobile: v === true || undefined })} /> Sem celular (sem WhatsApp)</label>
        {count > 0 && <Button variant="ghost" size="sm" className="w-full" onClick={() => onChange({})}><FilterX /> Limpar estes filtros</Button>}
      </PopoverContent>
    </Popover>
  );
}

type Facet = { value: string; count: number };

/** Poucos valores (tipo, garantia): botões que ligam e desligam. */
function Chips({ label, empty, facets, selected, onToggle }: { label: string; empty: string; facets: Facet[]; selected?: string[]; onToggle: (v: string) => void }) {
  if (facets.length === 0) return null;
  return (
    <div className="space-y-1.5 pb-1">
      <p className="px-1 text-xs font-medium text-muted-foreground">{label}</p>
      <div className="flex flex-wrap gap-1.5">
        {facets.map(t => {
          const on = selected?.includes(t.value) ?? false;
          return (
            <Button key={t.value} type="button" size="sm" variant={on ? "default" : "outline"} className="h-7 px-2.5 text-xs" aria-pressed={on} onClick={() => onToggle(t.value)}>
              {t.value === NO_VALUE ? empty : t.value} <span className="opacity-70">{t.count}</span>
            </Button>
          );
        })}
      </div>
    </div>
  );
}

/** Muitos valores (status, sub-status): lista com caixas de marcar, podendo escolher vários. */
function CheckList({ label, empty, facets, selected, onToggle, onClear }: {
  label: string; empty: string; facets: Facet[]; selected?: string[]; onToggle: (v: string) => void; onClear: () => void;
}) {
  if (facets.length === 0) return null;
  const n = selected?.length ?? 0;
  return (
    <div className="space-y-1 pb-1">
      <div className="flex items-center justify-between px-1">
        <p className="text-xs font-medium text-muted-foreground">{label}{n > 0 ? ` · ${n} marcado${n > 1 ? "s" : ""}` : ""}</p>
        {n > 0 && <button type="button" className="text-[11px] text-primary hover:underline" onClick={onClear}>limpar</button>}
      </div>
      <div className="max-h-40 overflow-y-auto rounded-md border p-1">
        {facets.map(f => (
          <label key={f.value} className="flex cursor-pointer items-center gap-2 rounded px-1.5 py-1 text-xs hover:bg-muted/50">
            <Checkbox checked={selected?.includes(f.value) ?? false} onCheckedChange={() => onToggle(f.value)} />
            <span className="min-w-0 flex-1 truncate" title={f.value === NO_VALUE ? empty : f.value}>{f.value === NO_VALUE ? empty : f.value}</span>
            <span className="tabular-nums text-muted-foreground">{f.count}</span>
          </label>
        ))}
      </div>
    </div>
  );
}
