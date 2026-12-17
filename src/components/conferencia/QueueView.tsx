"use client";

import { useEffect, useMemo, useState } from "react";
import dynamic from "next/dynamic";
import { format } from "date-fns";
import { useQueryClient } from "@tanstack/react-query";
import { ArrowDown, CheckCircle2, ChevronDown, ClipboardCheck, ClipboardList, Copy, FileSpreadsheet, LayoutList, Loader2, MapPin, MessageCircle, Phone, Route as RouteIcon, Search, Table2, Truck, X } from "lucide-react";
import { AnimatedNumber } from "@/components/motion/AnimatedNumber";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import { Card, CardContent } from "@/components/ui/card";
import { Checkbox } from "@/components/ui/checkbox";
import { Input } from "@/components/ui/input";
import { ListSkeleton } from "@/components/ui/list-skeleton";
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from "@/components/ui/select";
import { Table, TableBody, TableCell, TableHead, TableHeader, TableRow } from "@/components/ui/table";
import { TrackFiltersButton } from "@/components/conferencia/TrackFiltersButton";
import { TreatmentDialog } from "@/components/conferencia/TreatmentDialog";
import type { Drill } from "@/components/conferencia/TrackingPanel";
import { WindowLoading } from "@/components/WindowLoading";
import { useAuth } from "@/context/AuthContext";
import { useToast } from "@/hooks/use-toast";
import { useOpenedOnce } from "@/hooks/useOpenedOnce";
import type { RouteStop } from "@/lib/data";
import { formatPhone, isMobile, isoToBr, localTodayIso, normalizeOs, parsePhones, telHref, whatsappHref } from "@/lib/externalOrders";
import { useSearchHandoff } from "@/lib/searchHandoff";
import {
  QUEUES, QUEUE_SORT_LABEL, groupByCity, matchesQueueSearch, queueLabel, queueSheet, queueSummary, sortQueue,
  type Queue, type QueueRow, type QueueSort,
} from "@/lib/osQueue";
import { matchesTrackFilters, treatmentLabel, type ContactState, type OsTreatment, type TrackFilters, type TrackedRow } from "@/lib/osTracking";
import { downloadSpreadsheet } from "@/lib/spreadsheetXml";
import { cn } from "@/lib/utils";
import { externalOrderService } from "@/services/externalOrderService";

const RouteCreationWizard = dynamic(() => import("@/components/routes/RouteCreationWizard").then(m => m.RouteCreationWizard), { ssr: false, loading: () => <WindowLoading /> });

const PAGE = 100;

const TONE: Record<Queue, { number: string; bar: string; text: string }> = {
  rota: { number: "text-red-600 dark:text-red-400", bar: "bg-red-500", text: "text-red-700 dark:text-red-400" },
  retorno: { number: "text-amber-600 dark:text-amber-400", bar: "bg-amber-500", text: "text-amber-700 dark:text-amber-400" },
  data: { number: "text-violet-600 dark:text-violet-400", bar: "bg-violet-500", text: "text-violet-700 dark:text-violet-300" },
  baixar: { number: "text-emerald-600 dark:text-emerald-400", bar: "bg-emerald-500", text: "text-emerald-700 dark:text-emerald-400" },
  em_rota: { number: "text-sky-600 dark:text-sky-400", bar: "bg-sky-500", text: "text-sky-700 dark:text-sky-300" },
};

type Pick = Queue | "todas";
type ViewSort = QueueSort | "contato";
const VIEW_SORT_LABEL: Record<ViewSort, string> = { ...QUEUE_SORT_LABEL, contato: "Sem tratativa há mais tempo" };
const VIEW_KEY = "conferencia-os:view";

/** Nunca tratada primeiro; depois a tratativa mais antiga. */
const contactSort = (list: TrackedRow[]) =>
  [...list].sort((a, b) => (b.contact.daysSince ?? 9999) - (a.contact.daysSince ?? 9999) || (b.lateDays ?? -1) - (a.lateDays ?? -1));

const greeting = (row: QueueRow) => {
  const first = (row.customer || "").trim().split(/\s+/)[0];
  const name = first ? `, ${first.charAt(0).toUpperCase()}${first.slice(1).toLowerCase()}` : "";
  return `Olá${name}! Aqui é da assistência técnica, sobre a sua ordem de serviço ${row.os}.`;
};

/** Uma fila por próxima ação, com seleção para agir em várias OS de uma vez. */
export function QueueView({ rows, isLoading, technicianName, treatments, focus }: {
  rows: TrackedRow[]; isLoading: boolean; technicianName: (id: string) => string | undefined;
  /** Tratativas por número de OS (normalizado), da mais nova para a mais antiga. */
  treatments: Map<string, OsTreatment[]>;
  /** Pedido do painel para abrir a fila num recorte; `n` muda a cada clique. */
  focus?: Drill & { n: number };
}) {
  const { activeUnidadeId } = useAuth();
  const { toast } = useToast();
  const queryClient = useQueryClient();

  const [picked, setPicked] = useState<Pick | null>(null);
  const [track, setTrack] = useState<TrackFilters>({});
  const [view, setView] = useState<"cartoes" | "tabela">("cartoes");
  const [treating, setTreating] = useState<TrackedRow | null>(null);
  useEffect(() => {
    const saved = window.localStorage.getItem(VIEW_KEY);
    if (saved === "tabela" || saved === "cartoes") setView(saved);
  }, []);
  const changeView = (v: "cartoes" | "tabela") => { setView(v); window.localStorage.setItem(VIEW_KEY, v); };
  const [search, setSearch] = useState("");
  useSearchHandoff("/admin/conferencia-os", term => { setSearch(term); setLimit(PAGE); });
  const [onlyLate, setOnlyLate] = useState(false);
  const [sort, setSort] = useState<ViewSort>("atraso");
  const [byCity, setByCity] = useState(false);
  const [limit, setLimit] = useState(PAGE);
  const [selected, setSelected] = useState<Set<string>>(new Set());
  const [expanded, setExpanded] = useState<Set<string>>(new Set());
  const [openCities, setOpenCities] = useState<Set<string>>(new Set());

  const [preparing, setPreparing] = useState(false);
  const [wizardOpen, setWizardOpen] = useState(false);
  const [wizardStops, setWizardStops] = useState<RouteStop[]>([]);
  const wizardUsed = useOpenedOnce(wizardOpen);

  // Clique no painel: abre a fila pedida com o recorte pedido, limpando o resto.
  useEffect(() => {
    if (!focus) return;
    setPicked(focus.queue);
    setTrack(focus.filters ?? {});
    setSearch(focus.search ?? "");
    setOnlyLate(!!focus.onlyLate);
    setSelected(new Set());
    setLimit(PAGE);
    setByCity(false);
  }, [focus]);

  const totals = useMemo(() => {
    const t = Object.fromEntries(QUEUES.map(q => [q.key, { all: 0, late: 0 }])) as Record<Queue, { all: number; late: number }>;
    rows.forEach(r => { t[r.queue].all++; if ((r.lateDays ?? 0) > 0) t[r.queue].late++; });
    return t;
  }, [rows]);
  const lateTotal = useMemo(() => rows.filter(r => (r.lateDays ?? 0) > 0).length, [rows]);
  // Sem escolha da pessoa, abre na primeira fila que tem trabalho.
  const queue: Pick = picked ?? QUEUES.find(q => totals[q.key].all > 0)?.key ?? "rota";
  const searching = search.trim().length > 0;

  const visible = useMemo(() => {
    // A busca olha todas as filas: quem procura uma OS não precisa saber onde ela está.
    const list = rows.filter(r =>
      (searching ? matchesQueueSearch(r, search) : queue === "todas" || r.queue === queue)
      && (!onlyLate || (r.lateDays ?? 0) > 0) && matchesTrackFilters(track, r));
    return sort === "contato" ? contactSort(list) : (sortQueue(list, sort) as TrackedRow[]);
  }, [rows, queue, search, searching, onlyLate, sort, track]);
  const multiQueue = searching || queue === "todas";
  const groups = useMemo(() => (byCity ? groupByCity(visible) : []), [byCity, visible]);

  // Só age sobre o que está à vista: filtro que esconde uma OS também a tira da ação.
  const chosen = useMemo(() => visible.filter(r => selected.has(r.os)), [visible, selected]);
  const canRoute = chosen.some(r => r.queue !== "baixar");

  const pickQueue = (q: Pick) => { setPicked(q); setSearch(""); setSelected(new Set()); setLimit(PAGE); setOpenCities(new Set()); };
  const toggleIn = (setter: React.Dispatch<React.SetStateAction<Set<string>>>, key: string) =>
    setter(prev => { const next = new Set(prev); if (next.has(key)) next.delete(key); else next.add(key); return next; });
  const selectMany = (list: QueueRow[], on: boolean) =>
    setSelected(prev => { const next = new Set(prev); list.forEach(r => (on ? next.add(r.os) : next.delete(r.os))); return next; });
  const checkState = (list: QueueRow[]): boolean | "indeterminate" => {
    const n = list.filter(r => selected.has(r.os)).length;
    return n === 0 ? false : n === list.length ? true : "indeterminate";
  };

  const copy = async (numbers: string[]) => {
    try {
      await navigator.clipboard.writeText(numbers.join("\n"));
      toast({ title: numbers.length === 1 ? `OS ${numbers[0]} copiada` : `${numbers.length} números copiados` });
    } catch {
      toast({ variant: "destructive", title: "Não foi possível copiar", description: "O navegador bloqueou a área de transferência." });
    }
  };

  const exportSheet = () => {
    const list = chosen.length > 0 ? chosen : visible;
    if (list.length === 0) {
      toast({ variant: "destructive", title: "Nada para exportar", description: "Ajuste os filtros." });
      return;
    }
    const sheet = queueSheet(list);
    sheet.headers.push("Última tratativa", "Quando", "Por", "Observação", "Retornar em");
    sheet.widths?.push(22, 16, 18, 40, 14);
    sheet.rows.forEach((row, i) => {
      const last = list[i].contact.last;
      row.values.push(
        last ? treatmentLabel(last.kind) : "", last ? format(last.createdAt, "dd/MM/yyyy HH:mm") : "", last?.createdByName ?? "",
        last?.note ?? "", isoToBr(last?.nextContactDate),
      );
    });
    downloadSpreadsheet(`conferencia-os-${format(new Date(), "yyyy-MM-dd")}`, [sheet]);
  };

  const createRoute = async () => {
    setPreparing(true);
    try {
      // As paradas completas (endereço, peças) só são buscadas quando se vai montar a rota.
      const { stops } = await externalOrderService.getOpenOrders(activeUnidadeId, { withStops: true });
      const wanted = chosen.filter(r => r.queue !== "baixar");
      const ready = wanted.map(r => stops?.[r.os]).filter((s): s is RouteStop => !!s).map(s => ({ ...s, source: "gspn" as const }));
      if (ready.length === 0) {
        toast({ variant: "destructive", title: "Não foi possível montar a rota", description: "As OS escolhidas não vieram do GSPN. Sincronize e tente de novo." });
        return;
      }
      if (ready.length < wanted.length) toast({ title: `${wanted.length - ready.length} OS ficaram de fora`, description: "Elas não vieram mais como abertas no GSPN." });
      setWizardStops(ready);
      setWizardOpen(true);
    } catch (error) {
      toast({ variant: "destructive", title: "Erro ao buscar as OS", description: (error as Error).message });
    } finally {
      setPreparing(false);
    }
  };

  const renderRow = (r: TrackedRow) => (
    <Row
      key={r.os} row={r} showQueue={multiQueue} checked={selected.has(r.os)} expanded={expanded.has(r.os)}
      onCheck={() => toggleIn(setSelected, r.os)} onExpand={() => toggleIn(setExpanded, r.os)} onCopy={() => copy([r.os])} technicianName={technicianName}
      onTreat={() => setTreating(r)}
    />
  );

  return (
    <div className="flex flex-col gap-4">
      <div className="stagger-in grid grid-cols-2 gap-3 sm:grid-cols-3 lg:grid-cols-6">
        {QUEUES.map(q => {
          const active = !searching && queue === q.key;
          return (
            <button
              key={q.key} type="button" onClick={() => pickQueue(q.key)} aria-pressed={active}
              className={cn("relative overflow-hidden rounded-xl border bg-card p-4 text-left transition-all active:scale-[0.98]", active ? "border-primary shadow-md ring-2 ring-primary/30" : "hover:border-primary/40 hover:shadow-sm")}
            >
              <span className={cn("absolute inset-x-0 top-0 h-1", TONE[q.key].bar, !active && "opacity-30")} />
              <span className={cn("block text-3xl font-bold", totals[q.key].all > 0 ? TONE[q.key].number : "text-muted-foreground/50")}>
                {isLoading ? "…" : <AnimatedNumber value={totals[q.key].all} />}
              </span>
              <span className="block text-sm font-semibold leading-tight">{q.label}</span>
              <span className="mt-0.5 block text-xs text-muted-foreground">{totals[q.key].late > 0 ? `${totals[q.key].late} atrasada(s)` : "sem atraso"}</span>
            </button>
          );
        })}
        <button
          type="button" onClick={() => pickQueue("todas")} aria-pressed={!searching && queue === "todas"}
          className={cn("relative overflow-hidden rounded-xl border bg-card p-4 text-left transition-all active:scale-[0.98]", !searching && queue === "todas" ? "border-primary shadow-md ring-2 ring-primary/30" : "hover:border-primary/40 hover:shadow-sm")}
        >
          <span className={cn("absolute inset-x-0 top-0 h-1 bg-muted-foreground", !(!searching && queue === "todas") && "opacity-30")} />
          <span className="block text-3xl font-bold">{isLoading ? "…" : <AnimatedNumber value={rows.length} />}</span>
          <span className="block text-sm font-semibold leading-tight">Todas as filas</span>
          <span className="mt-0.5 block text-xs text-muted-foreground">{lateTotal > 0 ? `${lateTotal} atrasada(s)` : "sem atraso"}</span>
        </button>
      </div>

      <div className="flex flex-wrap items-center gap-2">
        <div className="relative min-w-[220px] flex-1">
          <Search className="absolute left-2.5 top-2.5 h-4 w-4 text-muted-foreground" />
          <Input className="pl-8" placeholder="Buscar em todas as filas: OS, cliente, telefone, cidade..." value={search} onChange={e => { setSearch(e.target.value); setLimit(PAGE); }} />
        </div>
        <Select value={sort} onValueChange={v => setSort(v as ViewSort)}>
          <SelectTrigger className="w-[240px]"><SelectValue /></SelectTrigger>
          <SelectContent>
            {(Object.keys(VIEW_SORT_LABEL) as ViewSort[]).map(k => <SelectItem key={k} value={k}>{VIEW_SORT_LABEL[k]}</SelectItem>)}
          </SelectContent>
        </Select>
        <Button variant={onlyLate ? "default" : "outline"} onClick={() => { setOnlyLate(v => !v); setLimit(PAGE); }}>Só atrasadas</Button>
        <TrackFiltersButton rows={rows} value={track} onChange={v => { setTrack(v); setLimit(PAGE); }} />
        <Button variant={byCity ? "default" : "outline"} onClick={() => setByCity(v => !v)}><MapPin /> Por cidade</Button>
        <div className="flex rounded-md border p-0.5" role="group" aria-label="Modo de exibição">
          <Button size="sm" variant={view === "cartoes" ? "secondary" : "ghost"} className="h-8" onClick={() => changeView("cartoes")} aria-pressed={view === "cartoes"} title="Cartões"><LayoutList /></Button>
          <Button size="sm" variant={view === "tabela" ? "secondary" : "ghost"} className="h-8" onClick={() => changeView("tabela")} aria-pressed={view === "tabela"} title="Tabela compacta"><Table2 /></Button>
        </div>
        <Button variant="outline" onClick={exportSheet}><FileSpreadsheet /> Exportar</Button>
      </div>

      <div className="flex flex-wrap items-center gap-x-3 gap-y-1 text-sm text-muted-foreground">
        <label className="flex items-center gap-2 font-medium text-foreground">
          <Checkbox checked={checkState(visible)} onCheckedChange={v => selectMany(visible, v === true)} disabled={visible.length === 0} />
          Selecionar {visible.length} OS
        </label>
        <span>{searching ? "Resultado da busca em todas as filas." : queue === "todas" ? "Todas as OS abertas no GSPN, de todas as filas." : QUEUES.find(q => q.key === queue)!.hint}</span>
      </div>

      {isLoading ? <ListSkeleton rows={6} label="Carregando do outro sistema" /> : visible.length === 0 ? (
        <Card>
          <CardContent className="flex flex-col items-center gap-2 py-10 text-center">
            <CheckCircle2 className="h-9 w-9 text-success" />
            <p className="font-semibold">{searching || onlyLate || Object.keys(track).length > 0 ? "Nenhuma OS com esses filtros." : "Nada para fazer nesta fila."}</p>
          </CardContent>
        </Card>
      ) : view === "tabela" && !byCity ? (
        <>
          <CompactTable
            rows={visible.slice(0, limit)} showQueue={multiQueue} selected={selected} sort={sort} onSort={setSort}
            onCheck={os => toggleIn(setSelected, os)} onCopy={os => copy([os])} onTreat={setTreating}
          />
          {visible.length > limit && (
            <div className="text-center"><Button variant="outline" size="sm" onClick={() => setLimit(l => l + PAGE)}>Mostrar mais ({visible.length - limit})</Button></div>
          )}
        </>
      ) : byCity ? (
        <div className="space-y-2">
          {groups.map(group => {
            const open = openCities.has(group.city);
            return (
              <div key={group.city} className="rounded-xl border bg-card/60">
                <div className="flex items-center gap-3 p-3">
                  <Checkbox checked={checkState(group.rows)} onCheckedChange={v => selectMany(group.rows, v === true)} aria-label={`Selecionar todas de ${group.city}`} />
                  <button type="button" onClick={() => toggleIn(setOpenCities, group.city)} aria-expanded={open} className="flex flex-1 items-center justify-between gap-2 text-left">
                    <span className="font-semibold">{group.city} <span className="font-normal text-muted-foreground">· {group.rows.length} OS</span></span>
                    <ChevronDown className={cn("h-4 w-4 transition-transform", !open && "-rotate-90")} />
                  </button>
                </div>
                {open && <ul className="space-y-2 border-t p-2">{group.rows.map(renderRow)}</ul>}
              </div>
            );
          })}
        </div>
      ) : (
        <>
          <ul className="space-y-2">{visible.slice(0, limit).map(renderRow)}</ul>
          {visible.length > limit && (
            <div className="text-center"><Button variant="outline" size="sm" onClick={() => setLimit(l => l + PAGE)}>Mostrar mais ({visible.length - limit})</Button></div>
          )}
        </>
      )}

      {chosen.length > 0 && (
        <div className="sticky bottom-3 z-30 flex flex-wrap items-center gap-2 rounded-xl border border-primary/40 bg-card p-3 shadow-xl animate-in fade-in slide-in-from-bottom-4">
          <span className="mr-auto text-sm font-semibold">{chosen.length} selecionada(s)</span>
          <Button variant="ghost" size="sm" onClick={() => setSelected(new Set())}><X /> Limpar</Button>
          <Button variant="outline" size="sm" onClick={() => copy(chosen.map(r => r.os))}><Copy /> Copiar números</Button>
          <Button variant="outline" size="sm" onClick={exportSheet}><FileSpreadsheet /> Exportar</Button>
          {canRoute && (
            <Button size="sm" onClick={createRoute} disabled={preparing}>
              {preparing ? <Loader2 className="animate-spin" /> : <RouteIcon />} Criar rota com {chosen.filter(r => r.queue !== "baixar").length}
            </Button>
          )}
        </div>
      )}

      <TreatmentDialog
        target={treating}
        history={treating ? treatments.get(normalizeOs(treating.os)) ?? [] : []}
        onOpenChange={o => { if (!o) setTreating(null); }}
      />

      {wizardUsed && (
        <RouteCreationWizard
          open={wizardOpen}
          initialStops={wizardStops}
          onOpenChange={o => {
            setWizardOpen(o);
            // Rascunho salvo também muda a fila.
            if (!o) queryClient.invalidateQueries({ queryKey: ["routes"] });
          }}
          onCompleted={() => { setSelected(new Set()); queryClient.invalidateQueries({ queryKey: ["routes"] }); }}
        />
      )}
    </div>
  );
}

function Row({ row, showQueue, checked, expanded, onCheck, onExpand, onCopy, onTreat, technicianName }: {
  row: TrackedRow; showQueue: boolean; checked: boolean; expanded: boolean;
  onCheck: () => void; onExpand: () => void; onCopy: () => void; onTreat: () => void; technicianName: (id: string) => string | undefined;
}) {
  const phones = parsePhones(row.phone);
  const tone = TONE[row.queue];
  const parts = row.parts || [];
  return (
    <li className={cn("relative overflow-hidden rounded-xl border bg-card transition-colors", checked && "border-primary bg-primary/5")}>
      <span className={cn("absolute inset-y-0 left-0 w-1", tone.bar)} />
      <div className="flex gap-3 p-3 pl-4">
        <Checkbox checked={checked} onCheckedChange={onCheck} className="mt-1" aria-label={`Selecionar OS ${row.os}`} />
        <div className="grid min-w-0 flex-1 gap-x-4 gap-y-2 md:grid-cols-[minmax(0,1fr)_minmax(0,1.3fr)_auto]">
          <div className="min-w-0">
            <button type="button" onClick={onCopy} title="Copiar o número" className="group inline-flex items-center gap-1.5 font-mono font-bold">
              {row.os} <Copy className="h-3 w-3 text-muted-foreground opacity-40 group-hover:opacity-100" />
            </button>
            {row.serviceType && <span className="ml-1.5 text-[10px] text-muted-foreground">{row.serviceType}</span>}
            {row.warranty && <span className="ml-1 text-[10px] font-semibold text-muted-foreground" title="Garantia no GSPN">{row.warranty}</span>}
            <p className="truncate text-sm font-medium">{row.customer || "—"}</p>
            <p className="truncate text-xs text-muted-foreground">{[row.city, row.neighborhood, row.model].filter(Boolean).join(" · ") || "—"}</p>
          </div>

          <div className="min-w-0 space-y-1">
            <p className={cn("text-sm font-medium", tone.text)}>{queueSummary(row)}</p>
            <p className="truncate text-xs text-muted-foreground">
              {[row.route && `${row.route.name}${row.route.isDraft ? " (rascunho)" : ""}`, row.status, row.reason].filter(Boolean).join(" · ") || "—"}
            </p>
            <div className="flex flex-wrap gap-1.5">
              {showQueue && <Badge variant="outline">{queueLabel(row.queue)}</Badge>}
              {(row.lateDays ?? 0) > 0 && <Badge className="bg-red-600/15 text-red-700 hover:bg-red-600/15 dark:text-red-400">Atrasada {row.lateDays} dia(s)</Badge>}
              {row.agingDays != null && <Badge variant="secondary">{row.agingDays} dia(s) pendente</Badge>}
              {parts.length > 0 && <Badge variant="secondary">{parts.length} peça(s)</Badge>}
              {row.deliveryRouteName && <Badge variant="outline" className="gap-1" title="Consta nesta rota de entrega"><Truck className="h-3 w-3" /> {row.deliveryRouteName}</Badge>}
            </div>
            <ContactLine contact={row.contact} />
          </div>

          <div className="flex items-start gap-1 md:justify-end">
            {phones[0] && (
              <Button asChild variant="outline" size="icon" className="h-9 w-9"><a href={telHref(phones[0])} aria-label={`Ligar para ${formatPhone(phones[0])}`} title={`Ligar ${formatPhone(phones[0])}`}><Phone /></a></Button>
            )}
            {phones.find(isMobile) && (
              <Button asChild variant="outline" size="icon" className="h-9 w-9 text-emerald-600"><a href={whatsappHref(phones.find(isMobile)!, greeting(row))} target="_blank" rel="noopener noreferrer" aria-label="WhatsApp" title="Abrir WhatsApp com a saudação escrita"><MessageCircle /></a></Button>
            )}
            <Button variant="outline" size="icon" className={cn("h-9 w-9", row.contact.last && contactTone(row.contact))} onClick={onTreat} aria-label="Registrar tratativa" title={row.contact.last ? "Ver ou registrar tratativa" : "Registrar tratativa"}>{row.contact.last ? <ClipboardCheck /> : <ClipboardList />}</Button>
            <Button variant="ghost" size="icon" className="h-9 w-9" onClick={onExpand} aria-expanded={expanded} aria-label="Detalhes">
              <ChevronDown className={cn("transition-transform", expanded && "rotate-180")} />
            </Button>
          </div>
        </div>
      </div>

      {expanded && (
        <div className="grid gap-4 border-t bg-muted/30 p-3 pl-4 text-xs animate-in fade-in slide-in-from-top-1 md:grid-cols-3">
          <div className="space-y-1">
            <p className="font-semibold uppercase tracking-wide text-muted-foreground">No GSPN</p>
            <p>Solicitação: {row.requestDate || "—"}</p>
            <p>Agendamento: {row.visitIso ? isoToBr(row.visitIso) : "—"}</p>
            <p>Técnico lá: {row.engineer || "—"}</p>
            <p>Telefone: {phones.map(formatPhone).join(" / ") || row.phone || "—"}</p>
          </div>
          <div className="space-y-1">
            <p className="font-semibold uppercase tracking-wide text-muted-foreground">Peças</p>
            {parts.length === 0 ? <p>Nenhuma.</p> : parts.map(p => (
              <p key={p.code}><span className="font-mono">{p.code}</span>{p.quantity && p.quantity > 1 ? ` x${p.quantity}` : ""}{p.description ? ` — ${p.description}` : ""}</p>
            ))}
          </div>
          <div className="space-y-1">
            <p className="font-semibold uppercase tracking-wide text-muted-foreground">Atendimentos no SmartOS</p>
            {row.visits.length === 0 ? <p>Nenhum nesta abertura.</p> : row.visits.map(v => (
              <div key={v.id}>
                <p className="font-medium">{isoToBr(localTodayIso(v.date))} · {technicianName(v.technicianId) || "Técnico"} · {v.isFinalized === false ? "Pendência" : "Finalizada"}</p>
                {(v.pendingReason || v.observations) && <p className="text-muted-foreground">{[v.pendingReason, v.observations].filter(Boolean).join(" — ")}</p>}
              </div>
            ))}
          </div>
        </div>
      )}
    </li>
  );
}

/** Quando foi a tratativa, sem deixar dúvida: "hoje às 14:32", "ontem às 09:10", "há 4 dias (11/12 às 16:05)". */
function treatedWhen(at: Date, daysSince: number | null): string {
  const hour = format(at, "HH:mm");
  if (daysSince === 0) return `hoje às ${hour}`;
  if (daysSince === 1) return `ontem às ${hour}`;
  return `há ${daysSince} dias (${format(at, "dd/MM")} às ${hour})`;
}

/** Tom da tratativa: verde = baixada/finalizada, azul = em dia, âmbar = parada ou nunca tratada. */
function contactTone(contact: ContactState): string {
  if (contact.last?.kind === "finalizada") return "border-emerald-500/40 bg-emerald-500/10 text-emerald-800 dark:text-emerald-300";
  if (contact.stale) return "border-amber-500/40 bg-amber-500/10 text-amber-800 dark:text-amber-300";
  return "border-sky-500/40 bg-sky-500/10 text-sky-800 dark:text-sky-300";
}

/** Última tratativa em destaque: o que foi feito, quando (dia e hora), por quem e a observação. */
function ContactLine({ contact, compact }: { contact: ContactState; compact?: boolean }) {
  const { last, daysSince, due, stale } = contact;
  const Icon = last ? ClipboardCheck : ClipboardList;
  const dueBadge = due && <Badge className="h-5 shrink-0 bg-red-600/15 px-1.5 text-[11px] text-red-700 hover:bg-red-600/15 dark:text-red-400">Retornar {isoToBr(last!.nextContactDate)}</Badge>;

  if (!last && !stale) return compact ? <span className="text-xs text-muted-foreground">—</span> : null;

  if (compact) {
    return (
      <div className="flex flex-wrap items-center gap-1">
        <span className={cn("inline-flex max-w-full items-center gap-1 rounded-md border px-1.5 py-0.5 text-[11px] font-medium", contactTone(contact))} title={last ? [treatedWhen(last.createdAt, daysSince), last.createdByName, last.note].filter(Boolean).join(" · ") : undefined}>
          <Icon className="h-3 w-3 shrink-0" />
          <span className="truncate">{last ? `${treatmentLabel(last.kind)} · ${daysSince === 0 ? "hoje" : daysSince === 1 ? "ontem" : `${daysSince} d`}` : "Nunca tratada"}</span>
        </span>
        {dueBadge}
      </div>
    );
  }

  return (
    <div className="flex flex-wrap items-start gap-1.5 pt-1">
      <div className={cn("min-w-0 max-w-full rounded-lg border px-2.5 py-1.5 text-xs", contactTone(contact))}>
        {last ? (
          <>
            <p className="flex flex-wrap items-center gap-x-1.5 font-semibold">
              <Icon className="h-3.5 w-3.5 shrink-0" />
              {treatmentLabel(last.kind)}
              <span className="font-normal opacity-90">· {treatedWhen(last.createdAt, daysSince)}{last.createdByName ? ` · ${last.createdByName}` : ""}</span>
            </p>
            {last.note && <p className="mt-0.5 line-clamp-2 pl-5 opacity-90">{last.note}</p>}
          </>
        ) : (
          <p className="flex items-center gap-1.5 font-semibold"><Icon className="h-3.5 w-3.5" /> Nunca tratada</p>
        )}
      </div>
      {dueBadge}
    </div>
  );
}

function CompactTable({ rows, showQueue, selected, sort, onSort, onCheck, onCopy, onTreat }: {
  rows: TrackedRow[]; showQueue: boolean; selected: Set<string>; sort: ViewSort; onSort: (s: ViewSort) => void;
  onCheck: (os: string) => void; onCopy: (os: string) => void; onTreat: (r: TrackedRow) => void;
}) {
  // Cabeçalho que ordena: clicar escolhe a mesma ordenação do seletor.
  const Head = ({ by, children, className }: { by?: ViewSort; children: React.ReactNode; className?: string }) => (
    <TableHead className={cn("h-9 whitespace-nowrap px-2 text-xs", className)}>
      {by ? (
        <button type="button" onClick={() => onSort(by)} className={cn("inline-flex items-center gap-1 hover:text-foreground", sort === by && "font-semibold text-foreground")}>
          {children}{sort === by && <ArrowDown className="h-3 w-3" />}
        </button>
      ) : children}
    </TableHead>
  );
  return (
    <div className="overflow-x-auto rounded-xl border bg-card">
      <Table className="text-sm">
        <TableHeader>
          <TableRow>
            <TableHead className="h-9 w-8 px-2" />
            <Head>OS</Head>
            <Head by="cidade">Cliente / cidade</Head>
            {showQueue && <Head>Fila</Head>}
            <Head>Situação</Head>
            <Head by="agendamento">Agend. GSPN</Head>
            <Head by="atraso" className="text-right">Atraso</Head>
            <Head by="pendente" className="text-right">Idade</Head>
            <Head by="contato">Última tratativa</Head>
            <TableHead className="h-9 w-10 px-2" />
          </TableRow>
        </TableHeader>
        <TableBody>
          {rows.map(r => {
            const tone = TONE[r.queue];
            const mobile = parsePhones(r.phone).find(isMobile);
            return (
              <TableRow key={r.os} data-state={selected.has(r.os) ? "selected" : undefined} className="group">
                <TableCell className="relative px-2 py-1.5">
                  <span className={cn("absolute inset-y-0 left-0 w-1", tone.bar)} />
                  <Checkbox checked={selected.has(r.os)} onCheckedChange={() => onCheck(r.os)} aria-label={`Selecionar OS ${r.os}`} />
                </TableCell>
                <TableCell className="whitespace-nowrap px-2 py-1.5">
                  <button type="button" onClick={() => onCopy(r.os)} title="Copiar o número" className="font-mono font-semibold hover:underline">{r.os}</button>
                  {r.serviceType && <span className="ml-1 text-[10px] text-muted-foreground">{r.serviceType}</span>}
                  {r.warranty && <span className="ml-1 text-[10px] font-semibold text-muted-foreground" title="Garantia no GSPN">{r.warranty}</span>}
                </TableCell>
                <TableCell className="max-w-[220px] px-2 py-1.5">
                  <p className="truncate font-medium">{r.customer || "—"}</p>
                  <p className="truncate text-xs text-muted-foreground">{[r.city, r.neighborhood].filter(Boolean).join(" · ") || "—"}</p>
                </TableCell>
                {showQueue && <TableCell className={cn("whitespace-nowrap px-2 py-1.5 text-xs font-medium", tone.text)}>{queueLabel(r.queue)}</TableCell>}
                <TableCell className="max-w-[260px] px-2 py-1.5">
                  <p className={cn("truncate text-xs font-medium", tone.text)} title={queueSummary(r)}>{queueSummary(r)}</p>
                  <p className="truncate text-xs text-muted-foreground">{[r.route?.name, r.status, r.reason].filter(Boolean).join(" · ")}</p>
                </TableCell>
                <TableCell className="whitespace-nowrap px-2 py-1.5 text-xs tabular-nums">{r.visitIso ? isoToBr(r.visitIso) : "—"}</TableCell>
                <TableCell className={cn("whitespace-nowrap px-2 py-1.5 text-right text-xs tabular-nums", (r.lateDays ?? 0) > 0 && "font-semibold text-red-700 dark:text-red-400")}>{(r.lateDays ?? 0) > 0 ? `${r.lateDays} d` : "—"}</TableCell>
                <TableCell className={cn("whitespace-nowrap px-2 py-1.5 text-right text-xs tabular-nums", r.age === "31_mais" && "font-semibold")}>{r.agingDays != null ? `${r.agingDays} d` : "—"}</TableCell>
                <TableCell className="min-w-[260px] px-2 py-1.5"><ContactLine contact={r.contact} compact /></TableCell>
                <TableCell className="whitespace-nowrap px-2 py-1.5 text-right">
                  {mobile && (
                    <Button asChild variant="ghost" size="icon" className="h-7 w-7 text-emerald-600"><a href={whatsappHref(mobile, greeting(r))} target="_blank" rel="noopener noreferrer" aria-label="WhatsApp" title="Abrir WhatsApp"><MessageCircle /></a></Button>
                  )}
                  <Button variant="ghost" size="icon" className="h-7 w-7" onClick={() => onTreat(r)} aria-label="Registrar tratativa" title="Registrar tratativa"><ClipboardList /></Button>
                </TableCell>
              </TableRow>
            );
          })}
        </TableBody>
      </Table>
    </div>
  );
}
