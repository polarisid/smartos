"use client";

import { useMemo } from "react";
import { FilterX, SlidersHorizontal } from "lucide-react";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Popover, PopoverContent, PopoverTrigger } from "@/components/ui/popover";
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from "@/components/ui/select";
import { NO_VALUE, activeFilterCount, facetCounts, type OrderFilters, type ReconciledOrder } from "@/lib/externalOrders";

const ALL = "all";

/** Filtros que vêm do GSPN (tipo, status, sub-status e peças), recolhidos num botão: valem para as duas visões. */
export function GspnFilters({ rows, value, onChange }: { rows: Pick<ReconciledOrder, "serviceType" | "status" | "reason">[]; value: OrderFilters; onChange: (v: OrderFilters) => void }) {
  const typeFacets = useMemo(() => facetCounts(rows.map(r => r.serviceType)), [rows]);
  const statusFacets = useMemo(() => facetCounts(rows.map(r => r.status)), [rows]);
  const reasonFacets = useMemo(() => facetCounts(rows.map(r => r.reason)), [rows]);
  const count = activeFilterCount(value);
  const set = (patch: Partial<OrderFilters>) => onChange({ ...value, ...patch });

  return (
    <Popover>
      <PopoverTrigger asChild>
        <Button variant={count > 0 ? "default" : "outline"} size="sm">
          <SlidersHorizontal /> Filtros{count > 0 ? ` (${count})` : ""}
        </Button>
      </PopoverTrigger>
      <PopoverContent align="end" className="w-80 space-y-2">
        <Facet label="Tipo de serviço" empty="(sem tipo)" value={value.serviceType} facets={typeFacets} onChange={v => set({ serviceType: v })} />
        <Facet label="Status" empty="(sem status)" value={value.status} facets={statusFacets} onChange={v => set({ status: v })} />
        <Facet label="Sub-status" empty="(sem sub-status)" value={value.reason} facets={reasonFacets} onChange={v => set({ reason: v })} />
        <Select value={value.parts ?? ALL} onValueChange={v => set({ parts: v === ALL ? undefined : (v as "with" | "without") })}>
          <SelectTrigger><SelectValue /></SelectTrigger>
          <SelectContent>
            <SelectItem value={ALL}>Peças: todas</SelectItem>
            <SelectItem value="with">Com peças</SelectItem>
            <SelectItem value="without">Sem peças</SelectItem>
          </SelectContent>
        </Select>
        <Input placeholder="Código ou nome da peça" value={value.partText ?? ""} onChange={e => set({ partText: e.target.value })} />
        {count > 0 && (
          <Button variant="ghost" size="sm" className="w-full" onClick={() => onChange({})}>
            <FilterX /> Limpar filtros
          </Button>
        )}
      </PopoverContent>
    </Popover>
  );
}

function Facet({ label, empty, value, facets, onChange }: {
  label: string; empty: string; value?: string; facets: { value: string; count: number }[]; onChange: (v?: string) => void;
}) {
  return (
    <Select value={value ?? ALL} onValueChange={v => onChange(v === ALL ? undefined : v)}>
      <SelectTrigger><SelectValue placeholder={label} /></SelectTrigger>
      <SelectContent>
        <SelectItem value={ALL}>{label}: todos</SelectItem>
        {facets.map(f => <SelectItem key={f.value} value={f.value}>{f.value === NO_VALUE ? empty : f.value} ({f.count})</SelectItem>)}
      </SelectContent>
    </Select>
  );
}
