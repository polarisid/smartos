"use client";

import { useMemo, useState } from "react";
import { format } from "date-fns";
import { ArrowDown, ArrowUp, ArrowUpDown, FileSpreadsheet, Search } from "lucide-react";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import { Card, CardContent, CardDescription, CardHeader, CardTitle } from "@/components/ui/card";
import { Input } from "@/components/ui/input";
import { ListSkeleton } from "@/components/ui/list-skeleton";
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from "@/components/ui/select";
import { Table, TableBody, TableCell, TableHead, TableHeader, TableRow } from "@/components/ui/table";
import { useToast } from "@/hooks/use-toast";
import { DATE_CHECK_LABEL, dateCheckSheet, nextSort, partsText, sortBy, type DateCheckRow, type DateCheckStatus, type OrderPart, type SortDir } from "@/lib/externalOrders";
import { downloadSpreadsheet } from "@/lib/spreadsheetXml";
import { cn } from "@/lib/utils";

const ALL = "all";
const PAGE = 200;
type SortState = { key: string; dir: SortDir } | null;
const RANK: Record<DateCheckStatus, number> = { diferente: 0, sem_data_rota: 1, sem_agendamento: 2, fora_do_gspn: 3, ok: 4 };
const SORT: Record<string, (r: DateCheckRow) => string | number | null | undefined> = {
  os: r => r.os, rota: r => r.routeName, dataRota: r => r.stopIso, agendamento: r => r.gspnIso, primeira: r => r.firstIso,
  diferenca: r => (r.diffDays == null ? null : Math.abs(r.diffDays)), situacao: r => RANK[r.status], atraso: r => r.lateDays, pecas: r => r.parts?.length ?? 0,
};
const BADGE: Record<DateCheckStatus, string> = {
  ok: "bg-green-600/15 text-green-700 hover:bg-green-600/15 dark:text-green-400",
  diferente: "bg-red-600/15 text-red-700 hover:bg-red-600/15 dark:text-red-400",
  sem_agendamento: "bg-amber-500/15 text-amber-700 hover:bg-amber-500/15 dark:text-amber-400",
  sem_data_rota: "bg-amber-500/15 text-amber-700 hover:bg-amber-500/15 dark:text-amber-400",
  fora_do_gspn: "bg-sky-500/15 text-sky-700 hover:bg-sky-500/15 dark:text-sky-300",
};

const gspnShow = (v?: string) => (!v || v.trim() === "00/00/0000" ? "—" : v);

/** Parada por parada: a data na rota contra o agendamento do GSPN, incluindo o que a fila não mostra (fechadas lá, sem data). */
export function DatesView({ rows, isLoading, hasStops }: { rows: DateCheckRow[]; isLoading: boolean; hasStops: boolean }) {
  const { toast } = useToast();
  const [status, setStatus] = useState<DateCheckStatus | typeof ALL>("diferente");
  const [search, setSearch] = useState("");
  const [limit, setLimit] = useState(PAGE);
  const [onlyLate, setOnlyLate] = useState(false);
  const [sort, setSort] = useState<SortState>(null);

  const counts = useMemo(() => {
    const c: Record<DateCheckStatus, number> = { ok: 0, diferente: 0, sem_agendamento: 0, sem_data_rota: 0, fora_do_gspn: 0 };
    rows.forEach(r => { c[r.status]++; });
    return c;
  }, [rows]);
  const lateCount = useMemo(() => rows.filter(r => (r.lateDays ?? 0) > 0).length, [rows]);
  const visible = useMemo(() => {
    const q = search.trim().toLowerCase();
    return rows.filter(r => {
      if (status !== ALL && r.status !== status) return false;
      if (onlyLate && !(r.lateDays && r.lateDays > 0)) return false;
      return !q || [r.os, r.routeName, r.technicianName, r.consumer, r.city].some(v => (v || "").toLowerCase().includes(q));
    });
  }, [rows, status, search, onlyLate]);
  const sorted = useMemo(() => (sort && SORT[sort.key] ? sortBy(visible, SORT[sort.key], sort.dir) : visible), [visible, sort]);

  const exportSheet = () => {
    if (visible.length === 0) {
      toast({ variant: "destructive", title: "Nada para exportar", description: "Ajuste os filtros." });
      return;
    }
    downloadSpreadsheet(`datas-rotas-gspn-${format(new Date(), "yyyy-MM-dd")}`, [dateCheckSheet(visible)]);
  };

  const head = (label: string, k: string, right?: boolean) => {
    const active = sort?.key === k;
    return (
      <TableHead className={right ? "text-right" : undefined} aria-sort={active ? (sort!.dir === "asc" ? "ascending" : "descending") : "none"}>
        <button type="button" onClick={() => setSort(nextSort(sort, k))} title="Clique para ordenar" className={cn("inline-flex items-center gap-1 hover:text-foreground", right && "flex-row-reverse", active && "font-semibold text-foreground")}>
          {label}
          {active ? (sort!.dir === "asc" ? <ArrowUp className="h-3 w-3" /> : <ArrowDown className="h-3 w-3" />) : <ArrowUpDown className="h-3 w-3 opacity-40" />}
        </button>
      </TableHead>
    );
  };

  return (
    <Card>
      <CardHeader className="pb-3">
        <CardTitle className="text-base">Data da parada na rota x agendamento no GSPN</CardTitle>
        <CardDescription>
          Compara a data da visita de cada parada das rotas ativas com o último agendamento da OS no GSPN (sem agendamento, usa a 1ª visita).
        </CardDescription>
        <div className="flex flex-wrap gap-2 pt-2">
          <Select value={status} onValueChange={v => { setStatus(v as typeof status); setLimit(PAGE); }}>
            <SelectTrigger className="w-[260px]"><SelectValue /></SelectTrigger>
            <SelectContent>
              <SelectItem value={ALL}>Todas as situações ({rows.length})</SelectItem>
              {(Object.keys(DATE_CHECK_LABEL) as DateCheckStatus[]).map(k => <SelectItem key={k} value={k}>{DATE_CHECK_LABEL[k]} ({counts[k]})</SelectItem>)}
            </SelectContent>
          </Select>
          <Button variant={onlyLate ? "default" : "outline"} onClick={() => { setOnlyLate(v => !v); setLimit(PAGE); }} title="Paradas cuja data de visita já passou e que seguem abertas no GSPN">
            Só atrasadas ({lateCount})
          </Button>
          <div className="relative min-w-[200px] flex-1">
            <Search className="absolute left-2.5 top-2.5 h-4 w-4 text-muted-foreground" />
            <Input className="pl-8" placeholder="Buscar OS, rota, técnico, cliente..." value={search} onChange={e => { setSearch(e.target.value); setLimit(PAGE); }} />
          </div>
          <Button variant="outline" onClick={exportSheet}><FileSpreadsheet /> Exportar</Button>
        </div>
      </CardHeader>
      <CardContent>
        {isLoading ? <ListSkeleton label="Carregando do outro sistema" /> : visible.length === 0 ? (
          <p className="py-6 text-center text-sm text-muted-foreground">{!hasStops ? "Nenhuma OS em rotas ativas." : "Nenhuma parada com esses filtros."}</p>
        ) : (
          <>
            <p className="mb-2 text-xs text-muted-foreground">{visible.length} parada(s)</p>
            <Table>
              <TableHeader>
                <TableRow>
                  {head("OS", "os")}{head("Rota", "rota")}{head("Data na rota", "dataRota")}{head("GSPN: agendamento", "agendamento")}{head("GSPN: 1ª visita", "primeira")}
                  {head("Diferença", "diferenca", true)}{head("Situação", "situacao")}{head("Atraso", "atraso")}{head("Peças", "pecas")}
                </TableRow>
              </TableHeader>
              <TableBody>
                {sorted.slice(0, limit).map((r, i) => <DateRow key={`${r.os}-${r.routeName}-${i}`} r={r} />)}
              </TableBody>
            </Table>
            {visible.length > limit && (
              <div className="pt-3 text-center"><Button variant="outline" size="sm" onClick={() => setLimit(l => l + PAGE)}>Mostrar mais ({visible.length - limit})</Button></div>
            )}
          </>
        )}
      </CardContent>
    </Card>
  );
}

function DateRow({ r }: { r: DateCheckRow }) {
  return (
    <TableRow>
      <TableCell className="font-mono font-semibold">{r.os}{r.serviceType && <span className="ml-1.5 font-sans text-[10px] font-normal text-muted-foreground">{r.serviceType}</span>}<span className="block font-sans text-xs font-normal text-muted-foreground">{r.consumer}</span></TableCell>
      <TableCell className="text-sm">{r.routeName}{r.technicianName && <span className="block text-xs text-muted-foreground">{r.technicianName}</span>}</TableCell>
      <TableCell className="whitespace-nowrap">{r.stopDate?.trim() || "—"}</TableCell>
      <TableCell className={`whitespace-nowrap ${r.gspnField === "agendamento" ? "font-semibold" : "text-muted-foreground"}`}>{gspnShow(r.appointment)}</TableCell>
      <TableCell className={`whitespace-nowrap ${r.gspnField === "primeira_visita" ? "font-semibold" : "text-muted-foreground"}`}>{gspnShow(r.firstVisit)}</TableCell>
      <TableCell className="whitespace-nowrap text-right">{r.diffDays == null ? "—" : r.diffDays === 0 ? "0" : `${r.diffDays > 0 ? "+" : ""}${r.diffDays} dia(s)`}</TableCell>
      <TableCell><Badge className={BADGE[r.status]}>{DATE_CHECK_LABEL[r.status]}</Badge>{r.gspnStatus && <span className="mt-1 block text-xs text-muted-foreground">{r.gspnStatus}{r.reason ? ` · ${r.reason}` : ""}</span>}</TableCell>
      <TableCell className="whitespace-nowrap text-sm">{r.lateDays ? <Badge className={BADGE.diferente}>Atrasada {r.lateDays} dia(s)</Badge> : <span className="text-muted-foreground">—</span>}</TableCell>
      <PartsCell parts={r.parts} />
    </TableRow>
  );
}

function PartsCell({ parts }: { parts?: OrderPart[] }) {
  if (!parts || parts.length === 0) return <TableCell className="text-sm text-muted-foreground">—</TableCell>;
  const shown = parts.slice(0, 2);
  return (
    <TableCell className="whitespace-nowrap font-mono text-xs" title={partsText(parts)}>
      {shown.map(p => <span key={p.code} className="block">{p.code}{p.quantity && p.quantity > 1 ? ` (x${p.quantity})` : ""}</span>)}
      {parts.length > shown.length && <span className="block font-sans text-muted-foreground">+{parts.length - shown.length} peça(s)</span>}
    </TableCell>
  );
}
