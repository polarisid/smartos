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
  const count = trackFilterCount(value);
  const set = (patch: Partial<TrackFilters>) => onChange({ ...value, ...patch });
  const pick = (v: string) => (v === ALL ? undefined : v);

  return (
    <Popover>
      <PopoverTrigger asChild>
        <Button variant={count > 0 ? "default" : "outline"}><ListFilter /> Mais filtros{count > 0 ? ` (${count})` : ""}</Button>
      </PopoverTrigger>
      <PopoverContent align="end" className="w-80 space-y-2">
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
        <Select value={value.contact ?? ALL} onValueChange={v => set({ contact: pick(v) as TrackFilters["contact"] })}>
          <SelectTrigger><SelectValue /></SelectTrigger>
          <SelectContent>
            <SelectItem value={ALL}>Tratativa: qualquer</SelectItem>
            {CONTACT_FILTERS.map(c => <SelectItem key={c.key} value={c.key}>{c.label}</SelectItem>)}
          </SelectContent>
        </Select>
        <label className="flex items-center gap-2 px-1 text-sm"><Checkbox checked={!!value.noPhone} onCheckedChange={v => set({ noPhone: v === true || undefined })} /> Sem telefone</label>
        <label className="flex items-center gap-2 px-1 text-sm"><Checkbox checked={!!value.noMobile} onCheckedChange={v => set({ noMobile: v === true || undefined })} /> Sem celular (sem WhatsApp)</label>
        {count > 0 && <Button variant="ghost" size="sm" className="w-full" onClick={() => onChange({})}><FilterX /> Limpar estes filtros</Button>}
      </PopoverContent>
    </Popover>
  );
}
