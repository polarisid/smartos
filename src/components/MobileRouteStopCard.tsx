"use client";

import { useState } from "react";
import { format } from "date-fns";
import { useToast } from "@/hooks/use-toast";
import { fillVisitTemplate } from "@/lib/routePlanning";
import { Card } from "@/components/ui/card";
import { Button } from "@/components/ui/button";
import { Collapsible, CollapsibleContent, CollapsibleTrigger } from "@/components/ui/collapsible";
import { AlertDialog, AlertDialogAction, AlertDialogCancel, AlertDialogContent, AlertDialogDescription, AlertDialogFooter, AlertDialogHeader, AlertDialogTitle, AlertDialogTrigger } from "@/components/ui/alert-dialog";
import { Textarea } from "@/components/ui/textarea";
import { ChevronDown, MessageSquare, XCircle, Calendar, MapPin, History, Wrench, Copy, Package, User } from "lucide-react";
import { useRouter } from "next/navigation";
import { cn } from "@/lib/utils";
import type { ServiceOrder, RouteStop } from "@/lib/data";
import { copyToClipboard } from "@/lib/clipboard";
import { stateToUF } from "@/lib/brStates";
import { lentFromOrder, lentNotice } from "@/lib/partUsage";
import type { OrderHistory } from "@/lib/deliveryHistory";
import { OtherDeliveryNotice } from "@/components/routes/OtherDeliveryNotice";
import { StopOsExtras } from "@/components/routes/StopOsExtras";

const PART_DESCRIPTION_PREVIEW = 20;

// Peça da parada: a descrição aparece cortada em 20 caracteres; tocar na peça mostra a descrição inteira (e recolhe de novo).
function PartChip({ part, lent }: { part: RouteStop["parts"][number]; lent: string }) {
    const [expanded, setExpanded] = useState(false);
    const description = part.description || "";
    const isLong = description.length > PART_DESCRIPTION_PREVIEW;
    const shown = isLong && !expanded ? description.slice(0, PART_DESCRIPTION_PREVIEW).trimEnd() + "…" : description;
    const className = cn(
        "bg-background border shadow-sm rounded px-1.5 py-0.5 max-w-full text-left",
        lent && "border-sky-300 bg-sky-50 dark:bg-sky-950/30",
        isLong && "cursor-pointer active:bg-muted/60"
    );
    const body = (
        <>
            <div className="font-mono text-[10px] font-bold">{part.code} <span className="text-primary ml-1 opacity-80">x{part.quantity}</span></div>
            {description && <div className="text-[9px] leading-tight text-muted-foreground break-words">{shown}{isLong && <span className="ml-1 font-semibold text-primary">{expanded ? "ver menos" : "ver mais"}</span>}</div>}
            {lent && <div className="text-[9px] font-semibold leading-tight text-sky-700 dark:text-sky-300 break-words">{lent}</div>}
        </>
    );
    return isLong
        ? <button type="button" aria-expanded={expanded} onClick={() => setExpanded(e => !e)} className={className}>{body}</button>
        : <div className={className}>{body}</div>;
}

const ACTION = "h-12 flex-col gap-0.5 px-1 text-[11px] font-bold";

function InfoRow({ icon: Icon, label, children }: { icon: React.ElementType; label: string; children: React.ReactNode }) {
    return (
        <div className="flex gap-2">
            <Icon className="mt-px h-4 w-4 shrink-0 text-muted-foreground" aria-hidden />
            <div className="min-w-0 flex-1"><span className="sr-only">{label}: </span>{children}</div>
        </div>
    );
}

function Fact({ label, value }: { label: string; value: string }) {
    return (
        <span className="max-w-full rounded-md border bg-background/60 px-2 py-1 break-words">
            <span className="font-bold uppercase text-muted-foreground">{label}</span> <span className="font-semibold">{value}</span>
        </span>
    );
}

export function MobileRouteStopCard({ 
    stop, 
    index, 
    serviceOrders, 
    routeCreatedAt, 
    otherDelivery,
    visitTemplate, 
    blockedOrders, 
    onBlock, 
    onUnblock,
    showOsExtras = false,
}: { 
    stop: RouteStop, 
    index: number, 
    serviceOrders: ServiceOrder[], 
    routeCreatedAt: Date,
    /** O que a OS já levou em outras rotas de entrega (peça já enviada / peça que só foi lá). */
    otherDelivery?: OrderHistory,
    visitTemplate: string,
    blockedOrders: Record<string, string>,
    onBlock: (serviceOrder: string, reason: string) => void,
    onUnblock: (serviceOrder: string) => void,
    /** Mostra, no menu expandido, os dados completos da OS, o relatório técnico e o orçamento do SmartOS (tela do técnico). */
    showOsExtras?: boolean,
}) {
    const { toast } = useToast();
    const router = useRouter();

    // Separate service orders into "this route" vs "previous visits"
    const allRelatedOs = serviceOrders
        .filter(os => os.serviceOrderNumber === stop.serviceOrder)
        .sort((a, b) => b.date.getTime() - a.date.getTime());
    
    const currentRouteOs = allRelatedOs.filter(os => os.date.getTime() >= routeCreatedAt.getTime() && !os.ignoreInRoute);
    const previousVisits = allRelatedOs.filter(os => os.date.getTime() < routeCreatedAt.getTime());
    
    // Status based ONLY on current route visits
    const currentOs = currentRouteOs.length > 0 ? currentRouteOs[0] : null;
    const isPending = currentOs && (currentOs.isFinalized === false);
    const isCompleted = currentOs && (currentOs.isFinalized !== false);
    
    // Previous visit info
    const hasPreviousVisits = previousVisits.length > 0;
    
    const isBlocked = !!blockedOrders[stop.serviceOrder];
    const blockReason = blockedOrders[stop.serviceOrder] || "";
    const [pendingReason, setPendingReason] = useState(blockReason);

    // Build the most precise address query possible:
    // Priority: CEP (zip) > addressDetails + city > neighborhood + city
    const buildAddressQuery = () => {
        if (stop.zipCode) {
            const parts: string[] = [stop.zipCode, 'Brasil'];
            if (stop.addressDetails) parts.unshift(stop.addressDetails);
            return encodeURIComponent(parts.join(', '));
        }
        if (stop.addressDetails) {
            return encodeURIComponent(`${stop.addressDetails}, ${stop.neighborhood}, ${stop.city}`);
        }
        return encodeURIComponent(`${stop.neighborhood ? stop.neighborhood + ', ' : ''}${stop.city}`);
    };
    const addressQuery = buildAddressQuery();

    const handleCopyVisitText = () => {
        const textToCopy = fillVisitTemplate(visitTemplate, stop);
        navigator.clipboard.writeText(textToCopy);
        toast({ title: "Texto copiado!", description: "O anúncio de visita foi copiado." });
    };

    const getCardClass = () => {
        if (stop.isReallocated) return "border-slate-300 bg-slate-50 dark:bg-slate-900/30 opacity-70";
        if (isBlocked || isPending) return "border-red-400 bg-red-50 dark:bg-red-900/20";
        if (isCompleted) return "border-green-300 bg-green-50 dark:bg-green-900/20";
        if (hasPreviousVisits) return "border-violet-300 bg-violet-50/50 dark:bg-violet-900/10";
        switch (stop.stopType) {
            case 'coleta': return 'border-yellow-300 bg-yellow-50 dark:bg-yellow-900/20';
            case 'entrega': return 'border-blue-300 bg-blue-50 dark:bg-blue-900/20';
            default: return '';
        }
    };

    const hasVisitDate = !!stop.firstVisitDate && !/^0{1,2}\/0{1,2}\/0{2,4}$/.test(stop.firstVisitDate.trim());
    const showAsc = !!stop.ascJobNumber && stop.ascJobNumber.trim() !== "";
    const cityLine = [stop.city, stateToUF(stop.state)].filter(Boolean).join(' / ');

    const stopTypeLabels = {
        padrao: 'Padrão',
        coleta: 'Coleta',
        entrega: 'Entrega'
    };

    return (
        <Card className={cn("overflow-hidden border", getCardClass())}>
            <div className="p-2.5 space-y-2">
                <div className="flex justify-between items-start">
                    <div>
                        <div className="flex flex-wrap items-center gap-1 mb-0.5">
                            <span className="text-[10px] font-bold text-muted-foreground uppercase tracking-wider">{stopTypeLabels[stop.stopType || 'padrao']}</span>
                            {stop.ts && <span className="text-[9px] font-bold bg-primary/10 text-primary px-1.5 py-0.5 rounded">{stop.ts}</span>}
                            {stop.warrantyType && <span className="text-[9px] font-bold bg-secondary text-secondary-foreground px-1.5 py-0.5 rounded">{stop.warrantyType}</span>}
                            {showAsc && <span title="ASC Job" className="font-mono text-[10px] font-bold bg-muted text-foreground/80 px-1.5 py-0.5 rounded">{stop.ascJobNumber}</span>}
                            {hasVisitDate && <span className="text-[9px] font-bold bg-blue-100 text-blue-800 dark:bg-blue-900/30 dark:text-blue-300 px-1.5 py-0.5 rounded flex items-center gap-1"><Calendar className="h-3 w-3" />{stop.firstVisitDate}</span>}
                            {stop.turn && <span className="text-[9px] font-bold bg-purple-100 text-purple-800 dark:bg-purple-900/30 dark:text-purple-300 px-1.5 py-0.5 rounded">{stop.turn}</span>}
                            {stop.warrantyType === 'LP' && stop.ts?.toUpperCase() === 'IH' && (
                                <button
                                    type="button"
                                    onClick={async (e) => {
                                        e.preventDefault();
                                        e.stopPropagation();
                                        await copyToClipboard(stop.serviceOrder);
                                        toast({
                                            title: "OS Copiada! 📋",
                                            description: `Número ${stop.serviceOrder} copiado para a área de transferência.`,
                                        });
                                        window.open("https://samsungcontigo.com/#/account/signTechnician", "_blank", "noopener,noreferrer");
                                    }}
                                    className="focus:outline-none"
                                >
                                    <span className="text-[9px] font-bold bg-amber-100 text-amber-800 dark:bg-amber-900/30 dark:text-amber-300 px-1.5 py-0.5 rounded flex items-center gap-1 border border-amber-300 cursor-pointer hover:bg-amber-200 transition-colors">
                                        📋 Pesquisa LP
                                    </span>
                                </button>
                            )}
                        </div>
                        <button
                            type="button"
                            title="Toque para copiar o número da OS"
                            aria-label={"Copiar OS " + stop.serviceOrder}
                            onClick={async () => {
                                if (await copyToClipboard(stop.serviceOrder)) toast({ title: "OS copiada", description: stop.serviceOrder });
                            }}
                            className="flex items-center gap-2 text-left active:opacity-70"
                        >
                            <span className={cn("font-mono font-black text-base tracking-tight text-foreground leading-none", (isCompleted || stop.isReallocated) && "line-through opacity-60")}>{stop.serviceOrder}</span>
                            <Copy className="h-4 w-4 shrink-0 text-muted-foreground" />
                        </button>
                    </div>
                    <div className="flex items-center gap-2">
                        <div className="flex flex-col items-end gap-1">
                            {stop.isReallocated && <div className="text-[10px] bg-slate-200 text-slate-700 dark:bg-slate-800 dark:text-slate-300 px-2 py-0.5 rounded-full font-bold uppercase">Realocado</div>}
                            {isCompleted && <div className="text-[10px] bg-green-200 text-green-800 px-2 py-0.5 rounded-full font-bold uppercase">Concluída</div>}
                            {isPending && <div className="text-[10px] bg-red-200 text-red-800 px-2 py-0.5 rounded-full font-bold uppercase">Pendência</div>}
                            {isBlocked && <div className="text-[10px] bg-red-200 text-red-800 px-2 py-0.5 rounded-full font-bold uppercase flex items-center gap-1"><XCircle className="h-3 w-3"/>Bloqueada</div>}
                            {hasPreviousVisits && !isCompleted && !isPending && !stop.isReallocated && (
                                <div className="text-[10px] bg-violet-200 text-violet-800 dark:bg-violet-900/40 dark:text-violet-300 px-2 py-0.5 rounded-full font-bold uppercase flex items-center gap-1">
                                    <History className="h-3 w-3" />Já Visitada
                                </div>
                            )}
                        </div>
                    </div>
                </div>
                
                <div className="space-y-1.5 rounded-lg border border-border/40 bg-background/60 p-2 text-[13px] leading-tight">
                    <InfoRow icon={MapPin} label="Local">
                        <p className="font-bold break-words">{[cityLine, stop.neighborhood].filter(Boolean).join(' · ') || "—"}</p>
                        {stop.addressDetails && <p className="mt-0.5 text-xs text-foreground/70 break-words">{stop.addressDetails}</p>}
                    </InfoRow>
                    {stop.consumerName && (
                        <InfoRow icon={User} label="Cliente"><p className="font-semibold break-words">{stop.consumerName}</p></InfoRow>
                    )}
                    {stop.model && (
                        <InfoRow icon={Package} label="Produto"><p className="font-mono text-xs font-semibold break-all">{stop.model}</p></InfoRow>
                    )}
                    {(stop.statusComment || stop.observations) && (
                        <div className="rounded bg-amber-50 dark:bg-amber-900/10 border border-amber-200/70 dark:border-amber-900/40 px-2 py-1">
                            {stop.statusComment && <p className="text-[11px] leading-snug break-words"><span className="font-bold uppercase text-[9px] text-amber-800 dark:text-amber-400">Status ASC: </span>{stop.statusComment}</p>}
                            {stop.observations && <p className="text-[11px] leading-snug break-words mt-0.5"><span className="font-bold uppercase text-[9px] text-amber-800 dark:text-amber-400">Obs: </span>{stop.observations}</p>}
                        </div>
                    )}
                </div>

                {stop.parts && stop.parts.length > 0 && (
                    <div>
                        <div className="flex flex-wrap gap-1">
                            {stop.parts.map((part, pIndex) => {
                                const lent = lentNotice(lentFromOrder(stop.serviceOrder, part.code, serviceOrders, routeCreatedAt));
                                return <PartChip key={pIndex} part={part} lent={lent} />;
                            })}
                        </div>
                    </div>
                )}

                <OtherDeliveryNotice history={otherDelivery} parts={stop.parts || []} />

                <div className="grid grid-cols-3 gap-2">
                    <Button
                        variant="outline"
                        className={cn(ACTION, "text-primary border-primary/30 bg-primary/5 hover:bg-primary/10 hover:text-primary")}
                        onClick={() => router.push(`/?os=${encodeURIComponent(stop.serviceOrder)}`)}
                    >
                        <Wrench />
                        Lançar OS
                    </Button>
                    <Button
                        className={ACTION}
                        onClick={handleCopyVisitText}
                        title="Copia o texto de aviso de visita para enviar ao cliente"
                    >
                        <MessageSquare />
                        Anúncio
                    </Button>
                    <Button
                        variant="outline"
                        className={cn(ACTION, "text-blue-600 border-blue-200 bg-blue-50 dark:bg-blue-900/30 hover:bg-blue-100 hover:text-blue-700")}
                        onClick={() => window.open(`https://www.google.com/maps/search/?api=1&query=${addressQuery}`, '_blank')}
                        title="Abrir no Google Maps"
                    >
                        <MapPin />
                        Mapa
                    </Button>
                </div>

                {isBlocked && (
                    <div className="bg-red-100 dark:bg-red-900/30 border border-red-300 rounded p-2">
                        <p className="text-[10px] uppercase font-bold text-red-700 dark:text-red-400 mb-0.5">Motivo do Bloqueio:</p>
                        <p className="text-xs text-red-800 dark:text-red-300 font-medium leading-tight">{blockReason}</p>
                    </div>
                )}

                <Collapsible>
                    <CollapsibleTrigger asChild>
                        <Button variant="ghost" size="sm" className="group w-full h-8 gap-1 text-xs font-semibold text-muted-foreground">
                            {showOsExtras ? "Contato, orçamento e detalhes" : "Mais detalhes"}
                            <ChevronDown className="transition-transform group-data-[state=open]:rotate-180" />
                        </Button>
                    </CollapsibleTrigger>
                    <CollapsibleContent className="pt-2 mt-1 border-t border-border/50 space-y-2">
                        {stop.isReallocated && (
                            <div className="rounded-md bg-amber-50 dark:bg-amber-955/10 border border-amber-200 dark:border-amber-900 p-2 text-xs">
                                <p className="font-semibold text-amber-800 dark:text-amber-400">
                                    ⚠️ Este atendimento foi realocado para a rota: <span className="font-bold">{stop.reallocatedToRouteName}</span>
                                </p>
                            </div>
                        )}
                        <div className="flex flex-wrap gap-1.5 text-[11px]">
                            {stop.zipCode && <Fact label="CEP" value={stop.zipCode} />}
                            {stop.tat && <Fact label="TAT" value={stop.tat} />}
                            {stop.requestDate && <Fact label="Solicitada" value={stop.requestDate} />}
                            {stop.replacedPart && <Fact label="Peça trocada" value={stop.replacedPart} />}
                            {!showOsExtras && stop.productType && <Fact label="Produto" value={stop.productType} />}
                        </div>
                        {isPending && (
                            <div className="rounded-md bg-red-50 dark:bg-red-900/20 border border-red-200 dark:border-red-800 p-2 space-y-1">
                                <p className="font-bold text-[10px] uppercase text-red-700 dark:text-red-400 mb-1">Registro do Técnico (Pendência):</p>
                                {currentOs?.pendingReason && (
                                    <p className="text-xs text-red-800 dark:text-red-300">
                                        <span className="font-bold">Motivo: </span>{currentOs.pendingReason}
                                    </p>
                                )}
                                {currentOs?.observations && (
                                    <p className="text-xs text-red-800 dark:text-red-300">
                                        <span className="font-bold">Observações: </span>{currentOs.observations}
                                    </p>
                                )}
                                {!currentOs?.pendingReason && !currentOs?.observations && (
                                    <p className="text-xs text-muted-foreground">Nenhuma observação registrada pelo técnico.</p>
                                )}
                            </div>
                        )}
                        
                        {/* Histórico de visitas anteriores */}
                        {hasPreviousVisits && (
                            <div className="rounded-md bg-violet-50 dark:bg-violet-900/20 border border-violet-200 dark:border-violet-800 p-2 space-y-2">
                                <p className="font-bold text-[10px] uppercase text-violet-700 dark:text-violet-400 flex items-center gap-1">
                                    <History className="h-3 w-3" />
                                    Histórico de Visitas Anteriores ({previousVisits.length})
                                </p>
                                {previousVisits.map((visit, vIndex) => (
                                    <div key={vIndex} className="bg-white/60 dark:bg-background/40 rounded p-2 space-y-0.5 border border-violet-100 dark:border-violet-800/50">
                                        <div className="flex items-center justify-between gap-2">
                                            <p className="text-[10px] text-violet-600 dark:text-violet-400 font-semibold">
                                                {format(visit.date, "dd/MM/yyyy")}
                                            </p>
                                            <span className={cn(
                                                "text-[9px] font-bold px-1.5 py-0.5 rounded-full uppercase",
                                                visit.isFinalized === false
                                                    ? "bg-red-200 text-red-800"
                                                    : "bg-green-200 text-green-800"
                                            )}>
                                                {visit.isFinalized === false ? "Pendência" : "Finalizada"}
                                            </span>
                                        </div>
                                        {visit.isFinalized === false && visit.pendingReason && (
                                            <p className="text-xs text-foreground/80">
                                                <span className="font-bold">Motivo: </span>{visit.pendingReason}
                                            </p>
                                        )}
                                        {visit.observations && (
                                            <p className="text-xs text-foreground/80">
                                                <span className="font-bold">Obs: </span>{visit.observations}
                                            </p>
                                        )}
                                        {!visit.pendingReason && !visit.observations && (
                                            <p className="text-xs text-muted-foreground italic">Sem observações registradas.</p>
                                        )}
                                    </div>
                                ))}
                            </div>
                        )}

                        {showOsExtras && <StopOsExtras stop={stop} visitTemplate={visitTemplate} />}
                    </CollapsibleContent>
                </Collapsible>
            </div>
        </Card>
    );
}
