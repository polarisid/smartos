"use client";

import { useEffect, useMemo, useState } from "react";
import { AlertTriangle, Loader2, Search } from "lucide-react";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import { Dialog, DialogContent, DialogDescription, DialogFooter, DialogHeader, DialogTitle } from "@/components/ui/dialog";
import { Input } from "@/components/ui/input";
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from "@/components/ui/select";
import { useOpenOrders } from "@/hooks/useOpenOrders";
import { SITUATION_LABEL, normalizeOs, type Situation } from "@/lib/externalOrders";
import { ExternalOrderError } from "@/services/externalOrderService";
import type { RouteStop } from "@/lib/data";

const ALL = "all";
const SHOW = 300;

/**
 * Monta a rota a partir das OS abertas no GSPN (nuvem), sem colar planilha: filtra, marca e adiciona.
 * Por padrão mostra só as que ainda estão soltas (sem rota nem atendimento lançado no SmartOS).
 */
export function CloudOrdersPicker({ open, onOpenChange, existingOs, onAdd, preselect }: {
  open: boolean;
  onOpenChange: (open: boolean) => void;
  /** OS que já estão nesta rota (não podem ser escolhidas de novo). */
  existingOs: string[];
  onAdd: (stops: RouteStop[]) => void;
  /** OS que já abrem marcadas (ex.: as programadas na agenda para o dia da rota); mostra todas as situações. */
  preselect?: string[];
}) {
  // Só consulta quando o diálogo abre (a lista com as paradas prontas é pesada).
  return (
    <Dialog open={open} onOpenChange={onOpenChange}>
      <DialogContent className="max-w-3xl max-h-[90vh] flex flex-col">
        {open && <Picker existingOs={existingOs} preselect={preselect} onAdd={s => { onAdd(s); onOpenChange(false); }} onCancel={() => onOpenChange(false)} />}
      </DialogContent>
    </Dialog>
  );
}

function Picker({ existingOs, preselect, onAdd, onCancel }: { existingOs: string[]; preselect?: string[]; onAdd: (stops: RouteStop[]) => void; onCancel: () => void }) {
  const { rows, stops, isLoading, isFetching, error, needUnidade } = useOpenOrders({ withStops: true });
  const existing = useMemo(() => new Set(existingOs.map(normalizeOs)), [existingOs]);

  const [situation, setSituation] = useState<Situation | typeof ALL>(preselect && preselect.length > 0 ? ALL : "sem_rota");
  const [city, setCity] = useState(ALL);
  const [status, setStatus] = useState(ALL);
  const [search, setSearch] = useState("");
  const [selected, setSelected] = useState<Set<string>>(new Set());
  // Marca as OS pedidas assim que a lista chega (só as que podem entrar: fora desta rota e com parada pronta).
  const [preselected, setPreselected] = useState(false);
  useEffect(() => {
    if (preselected || !preselect?.length || !stops) return;
    const want = new Set(preselect.map(normalizeOs));
    setSelected(new Set(rows.filter(r => want.has(normalizeOs(r.os)) && !existing.has(normalizeOs(r.os)) && stops[r.os]).map(r => r.os)));
    setPreselected(true);
  }, [preselected, preselect, rows, stops, existing]);
  const [limit, setLimit] = useState(SHOW);

  const cities = useMemo(() => Array.from(new Set(rows.map(r => r.city).filter((c): c is string => !!c))).sort((a, b) => a.localeCompare(b)), [rows]);
  const statuses = useMemo(() => Array.from(new Set(rows.map(r => r.status).filter((c): c is string => !!c))).sort(), [rows]);

  const visible = useMemo(() => {
    const q = search.trim().toLowerCase();
    return rows.filter(r => {
      if (situation !== ALL && r.situation !== situation) return false;
      if (city !== ALL && r.city !== city) return false;
      if (status !== ALL && r.status !== status) return false;
      return !q || [r.os, r.customer, r.city, r.neighborhood, r.model].some(v => (v || "").toLowerCase().includes(q));
    });
  }, [rows, situation, city, status, search]);

  const selectable = useMemo(() => visible.filter(r => !existing.has(normalizeOs(r.os)) && stops?.[r.os]), [visible, existing, stops]);
  const allSelected = selectable.length > 0 && selectable.every(r => selected.has(r.os));
  const toggle = (os: string) => setSelected(prev => { const n = new Set(prev); if (n.has(os)) n.delete(os); else n.add(os); return n; });
  const toggleAll = () => setSelected(prev => {
    const n = new Set(prev);
    if (allSelected) selectable.forEach(r => n.delete(r.os)); else selectable.forEach(r => n.add(r.os));
    return n;
  });

  const confirm = () => {
    const chosen = rows.filter(r => selected.has(r.os)).map(r => stops?.[r.os]).filter((s): s is RouteStop => !!s).map(s => ({ ...s, source: "gspn" as const }));
    onAdd(chosen);
  };

  const errCode = error instanceof ExternalOrderError ? error.code : undefined;

  return (
    <>
      <DialogHeader>
        <DialogTitle>Buscar OS do GSPN</DialogTitle>
        <DialogDescription>
          OS abertas no GSPN (nuvem). Marque as que vão nesta rota: elas entram com cliente, endereço, peças e data da visita, como se tivessem sido coladas da planilha.
        </DialogDescription>
      </DialogHeader>

      {needUnidade ? (
        <p className="text-sm">Selecione uma unidade no seletor no topo para listar as OS dela.</p>
      ) : error ? (
        <div className="flex items-start gap-2 rounded-md border border-amber-500/50 bg-amber-500/10 p-3 text-sm">
          <AlertTriangle className="mt-0.5 h-4 w-4 shrink-0 text-amber-600" />
          <span>{errCode === "not_configured" ? "A integração com o outro sistema não está configurada no servidor." : errCode === "no_asc" ? "Esta unidade ainda não tem a assistência vinculada ao outro sistema." : (error as Error).message}</span>
        </div>
      ) : (
        <>
          <div className="flex flex-wrap gap-2">
            <Select value={situation} onValueChange={v => { setSituation(v as typeof situation); setLimit(SHOW); }}>
              <SelectTrigger className="w-[220px]"><SelectValue /></SelectTrigger>
              <SelectContent>
                <SelectItem value={ALL}>Todas as situações</SelectItem>
                {(Object.keys(SITUATION_LABEL) as Situation[]).map(s => <SelectItem key={s} value={s}>{SITUATION_LABEL[s]}</SelectItem>)}
              </SelectContent>
            </Select>
            <Select value={city} onValueChange={v => { setCity(v); setLimit(SHOW); }}>
              <SelectTrigger className="w-[170px]"><SelectValue placeholder="Cidade" /></SelectTrigger>
              <SelectContent>
                <SelectItem value={ALL}>Todas as cidades</SelectItem>
                {cities.map(c => <SelectItem key={c} value={c}>{c}</SelectItem>)}
              </SelectContent>
            </Select>
            <Select value={status} onValueChange={v => { setStatus(v); setLimit(SHOW); }}>
              <SelectTrigger className="w-[190px]"><SelectValue placeholder="Status no GSPN" /></SelectTrigger>
              <SelectContent>
                <SelectItem value={ALL}>Todos os status</SelectItem>
                {statuses.map(c => <SelectItem key={c} value={c}>{c}</SelectItem>)}
              </SelectContent>
            </Select>
            <div className="relative min-w-[160px] flex-1">
              <Search className="absolute left-2.5 top-2.5 h-4 w-4 text-muted-foreground" />
              <Input className="pl-8" placeholder="Buscar OS, cliente, bairro..." value={search} onChange={e => { setSearch(e.target.value); setLimit(SHOW); }} />
            </div>
          </div>

          <div className="flex items-center justify-between text-sm">
            <label className="flex items-center gap-2">
              <input type="checkbox" className="h-4 w-4" checked={allSelected} onChange={toggleAll} disabled={selectable.length === 0} />
              Selecionar todas as {selectable.length} listadas
            </label>
            <span className="text-muted-foreground">{selected.size} marcada(s)</span>
          </div>

          <div className="min-h-[160px] flex-1 overflow-y-auto rounded-md border">
            {isLoading || (isFetching && !stops) ? (
              <p className="flex items-center justify-center gap-2 p-8 text-sm text-muted-foreground"><Loader2 className="h-4 w-4 animate-spin" /> Carregando do GSPN...</p>
            ) : visible.length === 0 ? (
              <p className="p-8 text-center text-sm text-muted-foreground">Nenhuma OS com esses filtros.</p>
            ) : (
              visible.slice(0, limit).map(r => {
                const inThis = existing.has(normalizeOs(r.os));
                const ready = !!stops?.[r.os];
                return (
                  <label key={r.os} className={`flex cursor-pointer items-start gap-3 border-b px-3 py-2 text-sm last:border-0 ${inThis || !ready ? "opacity-50" : "hover:bg-muted/50"}`}>
                    <input type="checkbox" className="mt-1 h-4 w-4" checked={selected.has(r.os)} disabled={inThis || !ready} onChange={() => toggle(r.os)} />
                    <span className="min-w-0 flex-1">
                      <span className="flex flex-wrap items-center gap-2">
                        <span className="font-mono font-semibold">{r.os}</span>
                        <span className="truncate">{r.customer}</span>
                        {inThis && <Badge variant="secondary">já nesta rota</Badge>}
                        {!inThis && r.situation !== "sem_rota" && <Badge variant="outline">{SITUATION_LABEL[r.situation]}{r.routeName ? `: ${r.routeName}` : ""}</Badge>}
                      </span>
                      <span className="block text-xs text-muted-foreground">
                        {[r.city, r.neighborhood, r.model].filter(Boolean).join(" · ")}
                        {r.status ? ` · ${r.status}` : ""}{r.agingDays != null ? ` · ${r.agingDays} dia(s)` : ""}
                      </span>
                    </span>
                  </label>
                );
              })
            )}
            {visible.length > limit && (
              <div className="p-2 text-center"><Button variant="ghost" size="sm" onClick={() => setLimit(l => l + SHOW)}>Mostrar mais ({visible.length - limit})</Button></div>
            )}
          </div>
        </>
      )}

      <DialogFooter className="gap-2 sm:gap-0">
        <Button variant="outline" onClick={onCancel}>Cancelar</Button>
        <Button onClick={confirm} disabled={selected.size === 0}>Adicionar {selected.size > 0 ? `${selected.size} OS ` : ""}à rota</Button>
      </DialogFooter>
    </>
  );
}
