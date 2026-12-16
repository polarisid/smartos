"use client";

import { useEffect, useMemo, useState } from "react";
import { useQueryClient } from "@tanstack/react-query";
import { format } from "date-fns";
import { CalendarPlus, Loader2, Search } from "lucide-react";
import { Button } from "@/components/ui/button";
import { Dialog, DialogContent, DialogDescription, DialogFooter, DialogHeader, DialogTitle } from "@/components/ui/dialog";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { Textarea } from "@/components/ui/textarea";
import { useAuth } from "@/context/AuthContext";
import { useToast } from "@/hooks/use-toast";
import { useOpenOrders } from "@/hooks/useOpenOrders";
import { SITUATION_LABEL, type ReconciledOrder } from "@/lib/externalOrders";
import { isScheduled, normalizeOs, type OsSchedule } from "@/lib/osSchedules";
import { cn } from "@/lib/utils";
import { SCHEDULES_KEY, osScheduleService } from "@/services/supabase/osScheduleService";

const TURNS = [{ v: "", label: "Sem turno" }, { v: "M", label: "Manhã" }, { v: "T", label: "Tarde" }, { v: "C", label: "Comercial" }];
const SHOW = 40;

/**
 * Programar um atendimento: escolhe uma OS aberta no GSPN (ou digita o número), o dia, o turno e uma observação.
 * A programação aparece na agenda e no aviso de quem montar a rota daquele dia.
 */
export function ScheduleDialog({ open, onOpenChange, day, existing }: {
    open: boolean;
    onOpenChange: (open: boolean) => void;
    /** Dia sugerido, "yyyy-MM-dd". */
    day: string;
    existing: OsSchedule[];
}) {
    return (
        <Dialog open={open} onOpenChange={onOpenChange}>
            <DialogContent className="flex max-h-[90vh] max-w-2xl flex-col">
                {open && <Form day={day} existing={existing} onDone={() => onOpenChange(false)} />}
            </DialogContent>
        </Dialog>
    );
}

function Form({ day: initialDay, existing, onDone }: { day: string; existing: OsSchedule[]; onDone: () => void }) {
    const { activeUnidadeId, appUser } = useAuth();
    const { toast } = useToast();
    const queryClient = useQueryClient();
    const { rows, isLoading, error, needUnidade } = useOpenOrders();

    const [search, setSearch] = useState("");
    const [picked, setPicked] = useState<ReconciledOrder | null>(null);
    const [os, setOs] = useState("");
    const [client, setClient] = useState("");
    const [city, setCity] = useState("");
    const [neighborhood, setNeighborhood] = useState("");
    const [day, setDay] = useState(initialDay || format(new Date(), "yyyy-MM-dd"));
    const [turn, setTurn] = useState("");
    const [note, setNote] = useState("");
    const [saving, setSaving] = useState(false);

    useEffect(() => {
        if (!picked) return;
        setOs(picked.os); setClient(picked.customer || ""); setCity(picked.city || ""); setNeighborhood(picked.neighborhood || "");
    }, [picked]);

    const matches = useMemo(() => {
        const q = search.trim().toLowerCase();
        if (!q) return rows.filter(r => r.situation === "sem_rota").slice(0, SHOW);
        return rows.filter(r => [r.os, r.customer, r.city, r.neighborhood, r.model].some(v => (v || "").toLowerCase().includes(q))).slice(0, SHOW);
    }, [rows, search]);

    const duplicate = os.trim() !== "" && day !== "" && isScheduled(existing, os, day);
    const canSave = os.trim() !== "" && /^\d{4}-\d{2}-\d{2}$/.test(day) && !duplicate && !saving;

    const save = async () => {
        if (!canSave) return;
        setSaving(true);
        try {
            await osScheduleService.create({ osNumber: os, day, turn, clientName: client, city, neighborhood, note, createdByName: appUser?.name }, activeUnidadeId);
            await queryClient.invalidateQueries({ queryKey: [SCHEDULES_KEY] });
            toast({ title: "Atendimento programado", description: "OS " + os.trim() + " para " + day.split("-").reverse().join("/") + "." });
            onDone();
        } catch (e: any) {
            toast({ variant: "destructive", title: "Não foi possível programar", description: e?.message || String(e) });
        } finally {
            setSaving(false);
        }
    };

    return (
        <>
            <DialogHeader>
                <DialogTitle className="flex items-center gap-2"><CalendarPlus className="h-5 w-5" /> Programar atendimento</DialogTitle>
                <DialogDescription>Escolha a OS no GSPN e o dia. Quem montar a rota desse dia verá esta programação.</DialogDescription>
            </DialogHeader>

            <div className="min-h-0 flex-1 space-y-3 overflow-y-auto pr-1">
                <div className="space-y-1.5">
                    <Label>Buscar OS aberta no GSPN</Label>
                    <div className="relative">
                        <Search className="absolute left-2 top-2.5 h-4 w-4 text-muted-foreground" />
                        <Input className="pl-8" placeholder="OS, cliente, cidade, bairro ou modelo…" value={search} onChange={e => setSearch(e.target.value)} />
                    </div>
                    <div className="max-h-56 overflow-y-auto rounded-md border">
                        {isLoading ? (
                            <p className="flex items-center gap-2 p-3 text-xs text-muted-foreground"><Loader2 className="h-3.5 w-3.5 animate-spin" /> Carregando as OS do GSPN…</p>
                        ) : needUnidade ? (
                            <p className="p-3 text-xs text-muted-foreground">Escolha a unidade no topo para buscar as OS.</p>
                        ) : error ? (
                            <p className="p-3 text-xs text-red-600">Não foi possível carregar as OS do GSPN. Digite o número da OS abaixo.</p>
                        ) : matches.length === 0 ? (
                            <p className="p-3 text-xs text-muted-foreground">Nenhuma OS encontrada. Você pode digitar o número abaixo.</p>
                        ) : (
                            <>
                                {!search.trim() && <p className="border-b px-2 py-1 text-[10px] uppercase tracking-wider text-muted-foreground">Sem rota nem atendimento</p>}
                                {matches.map(r => (
                                    <button key={r.os} type="button" onClick={() => setPicked(r)}
                                        className={cn("flex w-full items-center gap-2 border-b px-2 py-1.5 text-left text-xs last:border-0 hover:bg-muted/50", normalizeOs(os) === normalizeOs(r.os) && "bg-primary/10")}>
                                        <span className="w-24 shrink-0 font-mono font-semibold">{r.os}</span>
                                        <span className="min-w-0 flex-1 truncate">{r.customer}</span>
                                        <span className="hidden w-36 shrink-0 truncate text-muted-foreground sm:block">{[r.city, r.neighborhood].filter(Boolean).join(" · ")}</span>
                                        <span className="w-24 shrink-0 truncate text-[10px] text-muted-foreground" title={r.routeName}>{r.situation === "sem_rota" ? r.serviceType || "" : SITUATION_LABEL[r.situation]}</span>
                                    </button>
                                ))}
                            </>
                        )}
                    </div>
                </div>

                <div className="grid gap-3 sm:grid-cols-2">
                    <div className="space-y-1.5">
                        <Label>OS *</Label>
                        <Input className="font-mono" value={os} onChange={e => { setOs(e.target.value); setPicked(null); }} placeholder="Número da OS" />
                    </div>
                    <div className="space-y-1.5">
                        <Label>Cliente</Label>
                        <Input value={client} onChange={e => setClient(e.target.value)} />
                    </div>
                    <div className="space-y-1.5">
                        <Label>Cidade</Label>
                        <Input value={city} onChange={e => setCity(e.target.value)} />
                    </div>
                    <div className="space-y-1.5">
                        <Label>Bairro</Label>
                        <Input value={neighborhood} onChange={e => setNeighborhood(e.target.value)} />
                    </div>
                    <div className="space-y-1.5">
                        <Label>Dia *</Label>
                        <Input type="date" value={day} onChange={e => setDay(e.target.value)} />
                    </div>
                    <div className="space-y-1.5">
                        <Label>Turno</Label>
                        <div className="flex gap-1">
                            {TURNS.map(t => (
                                <Button key={t.v} type="button" size="sm" variant={turn === t.v ? "default" : "outline"} className="h-9 flex-1 px-1 text-xs" onClick={() => setTurn(t.v)}>{t.label}</Button>
                            ))}
                        </div>
                    </div>
                </div>
                <div className="space-y-1.5">
                    <Label>Observação para quem for roteirizar</Label>
                    <Textarea rows={3} value={note} onChange={e => setNote(e.target.value)} placeholder="Ex.: cliente só pode depois das 14h; levar a peça X; confirmar antes por telefone." />
                </div>
                {duplicate && <p className="text-xs font-medium text-amber-700 dark:text-amber-400">Esta OS já está programada para este dia.</p>}
            </div>

            <DialogFooter>
                <Button variant="ghost" onClick={onDone}>Cancelar</Button>
                <Button onClick={save} disabled={!canSave}>{saving && <Loader2 className="mr-2 h-4 w-4 animate-spin" />} Programar</Button>
            </DialogFooter>
        </>
    );
}
