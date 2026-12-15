

"use client";

import { useState, useEffect, useMemo } from "react";
import Link from "next/link";
import { Button } from "@/components/ui/button";
import { Card, CardContent, CardDescription, CardHeader, CardTitle } from "@/components/ui/card";
import { Collapsible, CollapsibleContent, CollapsibleTrigger } from "@/components/ui/collapsible";
import { Input } from "@/components/ui/input";
import { Table, TableBody, TableCell, TableHead, TableHeader, TableRow } from "@/components/ui/table";
import { useToast } from "@/hooks/use-toast";
import { startOfDay, subDays, format } from "date-fns";
import { useQuery } from "@tanstack/react-query";
import { routeService } from "@/services/supabase/routeService";
import { type Route, type RouteStop, type RoutePart, type Technician, type ServiceOrder } from "@/lib/data";
import { serviceOrderService } from "@/services/supabase/serviceOrderService";
import { entriesFromCodes, mergeServerCodes } from "@/lib/trackingCodes";
import { borrowedFromOrder, lentFromOrder, lentNotice, partUsageInStop } from "@/lib/partUsage";
import { Printer, Smartphone, Table as TableIcon, Activity, CheckCircle2, AlertCircle, FileBarChart2, Search, ChevronDown, PackageSearch, Save, FileDown, CheckCircle, ScanLine, Copy, Loader2, Route as RouteIcon, XCircle, Share2 } from "lucide-react";
import { matchesRouteCode, routeCode } from "@/lib/routeCode";
import { RouteCodeTag } from "@/components/routes/RouteCodeTag";
import { buildPriorDispatchLookup, describePriorDispatches, type PriorDispatch } from "@/lib/partDispatchHistory";
import { makeOtherDeliveryLookup, sentBeforeOf, extraPartsOf, type OrderHistory } from "@/lib/deliveryHistory";
import { useAuth } from "@/context/AuthContext";
import { Tabs, TabsContent, TabsList, TabsTrigger } from "@/components/ui/tabs";
import { Label } from "@/components/ui/label";
import { cn } from "@/lib/utils";
import dynamic from "next/dynamic";
import { Badge } from "@/components/ui/badge";
import { isAfter, startOfMonth, endOfMonth, isWithinInterval, getMonth, getYear, setMonth, setYear } from "date-fns";
import { ptBR } from "date-fns/locale";
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from "@/components/ui/select";
import { activeStops, withoutReallocated } from "@/lib/routeStops";
import { useRouteOrders } from "@/hooks/useRouteOrders";
import { mergeOrders, orderNumbersOf } from "@/lib/orderScope";
import { defectivePartsText } from "@/lib/pendingReason";

// jsPDF e xlsx são pesados: só baixam quando o usuário gera o PDF / a planilha.
async function loadJsPdf() {
    const { default: jsPDF } = await import('jspdf');
    await import('jspdf-autotable');
    return jsPDF;
}


const ScannerDialog = dynamic(
  () => import('@/components/ScannerDialog').then(mod => mod.ScannerDialog),
  { ssr: false }
);


function RouteList({ getPriorDispatches, getOtherDelivery, routes, onSaveChanges, onSavePart, isSubmitting, trackingCodes, onTrackingCodeChange, onGeneratePdf, onOpenScanner, onShareLink, externalFilter, isHistory = false }: {
    routes: Route[],
    onSaveChanges?: (routeId: string) => void,
    onSavePart: (routeId: string, stopServiceOrder: string, part: RoutePart) => Promise<void>,
    isSubmitting: boolean,
    trackingCodes: Record<string, Record<string, Record<string, string>>>,
    onTrackingCodeChange: (routeId: string, stopServiceOrder: string, partCode: string, value: string) => void,
    onGeneratePdf: (route: Route) => void,
    getPriorDispatches: (route: Route, serviceOrder: string, partCode: string) => PriorDispatch[],
    getOtherDelivery: (route: Route, serviceOrder: string) => OrderHistory | undefined,
    onOpenScanner: (target: { routeId: string, stopServiceOrder: string, partCode: string }) => void,
    onShareLink: (routeId: string, routeName: string) => void,
    externalFilter: string;
    isHistory?: boolean
}) {

    if (routes.length === 0) {
        return (
            <Card>
                <CardContent className="text-center text-muted-foreground py-10">
                    <p>Nenhuma rota encontrada para esta categoria ou filtro.</p>
                </CardContent>
            </Card>
        );
    }
    
    return (
         <div className="space-y-4">
            {routes.map((route) => {
                // Código (RT-…) ou nome da rota no filtro: mostra a rota inteira em vez de filtrar OS dentro dela.
                const routeHit = !!externalFilter && (matchesRouteCode(externalFilter, route) || (route.name || "").toLowerCase().includes(externalFilter.toLowerCase()));
                const filteredStops = externalFilter && !routeHit ? route.stops.filter(stop => 
                    stop.serviceOrder.toLowerCase().includes(externalFilter.toLowerCase()) ||
                    stop.consumerName.toLowerCase().includes(externalFilter.toLowerCase()) ||
                    stop.model.toLowerCase().includes(externalFilter.toLowerCase()) ||
                    (stop.parts || []).some(part => part.code.toLowerCase().includes(externalFilter.toLowerCase()))
                ) : route.stops;
                
                const allPartsInRoute = route.stops.flatMap(stop => 
                    (stop.parts || []).map(part => ({ ...part, serviceOrder: stop.serviceOrder }))
                );

                const areAllPartsTracked = allPartsInRoute.length > 0 && allPartsInRoute.every(part => {
                    const code = trackingCodes[route.id]?.[part.serviceOrder]?.[part.code] || "";
                    return code.trim() !== "";
                });

                if (filteredStops.length === 0) {
                    return null;
                }

                return (
                    <Card key={route.id} className={cn(areAllPartsTracked && "bg-green-100 dark:bg-green-900/50")}>
                        <CardHeader className="flex flex-row items-start justify-between gap-3">
                            <div>
                                <CardTitle className="flex items-center gap-2">
                                    {areAllPartsTracked && <CheckCircle className="h-6 w-6 text-green-600" />}
                                    {route.name} <RouteCodeTag route={route} />
                                </CardTitle>
                                <CardDescription>
                                    Rota criada em {route.createdAt instanceof Date ? route.createdAt.toLocaleDateString('pt-BR') : 'N/A'} com {route.stops.length} paradas.
                                </CardDescription>
                            </div>
                            {!isHistory && (
                                <Button
                                    type="button"
                                    variant="outline"
                                    size="sm"
                                    className="shrink-0"
                                    onClick={() => onShareLink(route.id, route.name)}
                                >
                                    <Share2 className="mr-2 h-4 w-4" /> Compartilhar Link
                                </Button>
                            )}
                        </CardHeader>
                        <CardContent>
                            <Collapsible className="space-y-2">
                                <CollapsibleTrigger asChild>
                                    <Button variant="outline" className="w-full">
                                        <PackageSearch className="mr-2 h-4 w-4" />
                                        {isHistory ? "Ver Peças da Rota" : "Ver e Inserir Rastreios das Peças"}
                                        <ChevronDown className="ml-auto h-4 w-4 transition-transform [&[data-state=open]]:rotate-180" />
                                    </Button>
                                </CollapsibleTrigger>
                                <CollapsibleContent className="mt-4 space-y-4">
                                    {filteredStops.filter(stop => stop.parts && stop.parts.length > 0).map(stop => {
                                        const areAllPartsInStopTracked = stop.parts.length > 0 && stop.parts.every(part => {
                                            const code = trackingCodes[route.id]?.[stop.serviceOrder]?.[part.code] || "";
                                            return code.trim() !== "";
                                        });

                                        return (
                                        <div key={stop.serviceOrder} className={cn(
                                            "border p-3 rounded-lg",
                                            areAllPartsInStopTracked && "bg-green-100/50 dark:bg-green-900/30"
                                        )}>
                                            <div className="flex flex-wrap items-baseline gap-x-4">
                                                <h3 className="font-semibold text-lg">{stop.serviceOrder}</h3>
                                                <p className="text-sm text-muted-foreground">{stop.model}</p>
                                            </div>
                                            <p className="text-sm text-muted-foreground mb-4">{stop.consumerName}</p>
                                            
                                            <div className="space-y-3">
                                                {stop.parts.map(part => {
                                                    const trackingCodeValue = trackingCodes[route.id]?.[stop.serviceOrder]?.[part.code] || "";
                                                    return (
                                                        <div key={part.code} className="border-t pt-3">
                                                            <div className="flex flex-col sm:flex-row sm:items-end sm:gap-4 space-y-2 sm:space-y-0">
                                                                <div className="flex-1 space-y-1">
                                                                     <div className="flex items-baseline gap-4">
                                                                        <div className="flex-1">
                                                                            <Label className="text-xs sm:hidden">Peça:</Label>
                                                                            <p className="font-mono">{part.code}</p>
                                                                            <p className="text-xs text-muted-foreground">{part.description}</p>
                                                                            {(() => {
                                                                                const prior = describePriorDispatches(getPriorDispatches(route, stop.serviceOrder, part.code));
                                                                                if (!prior) return null;
                                                                                return (
                                                                                    <p className={cn(
                                                                                        "mt-1 inline-block rounded px-1.5 py-0.5 text-[11px] font-semibold",
                                                                                        prior.allUsed
                                                                                            ? "bg-amber-100 text-amber-800 dark:bg-amber-950/40 dark:text-amber-300"
                                                                                            : "bg-red-100 text-red-700 dark:bg-red-950/40 dark:text-red-300"
                                                                                    )}>
                                                                                        {prior.text}
                                                                                    </p>
                                                                                );
                                                                            })()}
                                                                        {(() => {
                                                                            const sent = sentBeforeOf(getOtherDelivery(route, stop.serviceOrder), part.code)?.before;
                                                                            if (!sent) return null;
                                                                            return (
                                                                                <p className="mt-1 inline-block rounded px-1.5 py-0.5 text-[11px] font-semibold bg-red-100 text-red-700 dark:bg-red-950/40 dark:text-red-300">
                                                                                    JÁ ENVIADA em {sent.routeName} ({sent.routeDate.toLocaleDateString("pt-BR", { day: "2-digit", month: "2-digit" })}) · rastreio {sent.trackingCode}
                                                                                </p>
                                                                            );
                                                                        })()}
                                                                        </div>
                                                                        <div className="text-right">
                                                                            <Label className="text-xs sm:hidden">Qtd:</Label>
                                                                            <p className="font-semibold">x{part.quantity}</p>
                                                                        </div>
                                                                    </div>
                                                                </div>
                                                                <div className="flex-1 flex items-end gap-2">
                                                                    <div className="flex-1 space-y-1">
                                                                        <Label className="text-xs sm:hidden">Rastreio:</Label>
                                                                        <Input
                                                                            placeholder={isHistory ? "Sem rastreio" : "Insira o cód. de rastreio"}
                                                                            value={trackingCodeValue}
                                                                            onChange={(e) => onTrackingCodeChange(route.id, stop.serviceOrder, part.code, e.target.value)}
                                                                            disabled={isHistory}
                                                                        />
                                                                    </div>
                                                                    {!isHistory && (
                                                                        <>
                                                                             <Button 
                                                                                size="icon" 
                                                                                variant="outline"
                                                                                type="button"
                                                                                onClick={() => onOpenScanner({ routeId: route.id, stopServiceOrder: stop.serviceOrder, partCode: part.code })}
                                                                                disabled={isSubmitting}
                                                                            >
                                                                                <ScanLine className="h-4 w-4" />
                                                                            </Button>
                                                                            <Button 
                                                                                size="icon" 
                                                                                onClick={() => onSavePart(route.id, stop.serviceOrder, { ...part, trackingCode: trackingCodeValue })}
                                                                                disabled={isSubmitting || !trackingCodeValue}
                                                                            >
                                                                                <Save className="h-4 w-4" />
                                                                            </Button>
                                                                        </>
                                                                    )}
                                                                </div>
                                                            </div>
                                                        </div>
                                                    )
                                                })}
                                            </div>
                                        {(() => {
                                            const extra = extraPartsOf(getOtherDelivery(route, stop.serviceOrder));
                                            if (extra.length === 0) return null;
                                            return (
                                                <p className="mt-3 rounded bg-sky-50 px-2 py-1 text-[11px] text-sky-800 dark:bg-sky-950/40 dark:text-sky-300">
                                                    <strong>Também em outra rota de entrega (não está nesta):</strong>{" "}
                                                    {extra.map(d => d.code + (d.before ? " (" + d.before.routeName + ", rastreio " + d.before.trackingCode + ")" : "")).join("; ")}
                                                </p>
                                            );
                                        })()}
                                        </div>
                                    )})}
                                    <div className="flex flex-col sm:flex-row gap-2">
                                        {!isHistory && onSaveChanges && (
                                            <Button onClick={() => onSaveChanges(route.id)} disabled={isSubmitting} className="w-full sm:w-auto">
                                                <Save className="mr-2 h-4 w-4" />
                                                {isSubmitting ? "Salvando..." : "Salvar Todos os Rastreios da Rota"}
                                            </Button>
                                        )}
                                        <Button variant="secondary" onClick={() => onGeneratePdf(route)} className="w-full sm:w-auto">
                                            <FileDown className="mr-2 h-4 w-4" />
                                            Gerar Extrato PDF
                                        </Button>
                                    </div>
                                </CollapsibleContent>
                            </Collapsible>
                        </CardContent>
                    </Card>
                )
            })}
        </div>
    );
}

function MonthlyPartsSummary({ routes }: { routes: Route[] }) {
    const [selectedDate, setSelectedDate] = useState(new Date());
    // O resumo soma TODAS as OS do mês escolhido, inclusive as que não estão em nenhuma rota: busca pelo mês.
    const { activeUnidadeId, appUser } = useAuth();
    const { data: serviceOrders = [] } = useQuery({
        queryKey: ['service-orders', 'month', format(selectedDate, 'yyyy-MM'), activeUnidadeId, appUser?.uid],
        queryFn: () => serviceOrderService.getByDateRange(startOfMonth(selectedDate), endOfMonth(selectedDate), activeUnidadeId),
        enabled: !!appUser?.uid,
        staleTime: 60 * 1000,
    });

    const monthlyUsedParts = useMemo(() => {
        const start = startOfMonth(selectedDate);
        const end = endOfMonth(selectedDate);

        const osThisMonth = serviceOrders.filter(os => os.date && isWithinInterval(os.date, { start, end }));
        
        const osDataMap = new Map<string, { warrantyType?: string, model?: string }>();
        routes.forEach(route => {
            route.stops.forEach(stop => {
                osDataMap.set(stop.serviceOrder, {
                    warrantyType: stop.warrantyType,
                    model: stop.model
                });
            });
        });

        const partsCount: { [key: string]: { partCode: string, model: string, symptom: string, lp: number, ow: number } } = {};

        osThisMonth.forEach(os => {
            if (os.replacedPart) {
                const parts = os.replacedPart.split(',').map(p => p.trim()).filter(Boolean);
                parts.forEach(partCodeRaw => {
                    const partCodeMatch = partCodeRaw.match(/^([a-zA-Z0-9/-]+)/);
                    const partCode = partCodeMatch ? partCodeMatch[0] : partCodeRaw;

                    const osData = osDataMap.get(os.serviceOrderNumber) || {};
                    const model = osData.model || '-';
                    const symptom = os.symptomCode || '-';
                    const key = `${partCode}-${model}-${symptom}`;

                    if (!partsCount[key]) {
                        partsCount[key] = { partCode, model, symptom, lp: 0, ow: 0 };
                    }
                    const warrantyType = osData.warrantyType || os.samsungRepairType;
                    if (warrantyType === 'LP') {
                        partsCount[key].lp++;
                    } else if (warrantyType === 'OW') {
                        partsCount[key].ow++;
                    }
                });
            }
        });

        return Object.values(partsCount)
            .map(({ partCode, model, symptom, lp, ow }) => ({
                "Código da Peça": partCode,
                "Modelo": model,
                "Sintoma": symptom,
                "Quantidade Usada (LP)": lp,
                "Quantidade Usada (OW)": ow,
            }))
            .filter(item => item["Quantidade Usada (LP)"] > 0 || item["Quantidade Usada (OW)"] > 0)
            .sort((a, b) => a["Código da Peça"].localeCompare(b["Código da Peça"]));

    }, [serviceOrders, routes, selectedDate]);
    
    const years = Array.from({ length: 5 }, (_, i) => getYear(new Date()) - i);
    const months = Array.from({ length: 12 }, (_, i) => ({
        value: i,
        label: new Date(0, i).toLocaleString('pt-BR', { month: 'long' }),
    }));
    
    const handleDownloadSheet = async () => {
        if (monthlyUsedParts.length === 0) {
            return;
        }
        const XLSX = await import('xlsx');
        const worksheet = XLSX.utils.json_to_sheet(monthlyUsedParts);
        const workbook = XLSX.utils.book_new();
        XLSX.utils.book_append_sheet(workbook, worksheet, "Peças Usadas");
        
        const monthLabel = months.find(m => m.value === getMonth(selectedDate))?.label || '';
        const yearLabel = getYear(selectedDate);
        
        XLSX.writeFile(workbook, `relatorio-pecas-usadas-${monthLabel}-${yearLabel}.xlsx`);
    };


    return (
        <Card className="mb-6">
             <Collapsible>
                <CollapsibleTrigger asChild>
                     <CardHeader className="flex-row items-center justify-between cursor-pointer">
                        <div>
                            <CardTitle>Relatório Mensal de Peças Usadas</CardTitle>
                            <CardDescription>Total de peças utilizadas em todas as ordens de serviço finalizadas no período selecionado.</CardDescription>
                        </div>
                        <ChevronDown className="h-5 w-5 transition-transform [&[data-state=open]]:rotate-180" />
                    </CardHeader>
                </CollapsibleTrigger>
                <CollapsibleContent>
                    <CardContent>
                        <div className="flex flex-col sm:flex-row gap-4 mb-6 p-4 border rounded-lg bg-muted/50 items-end">
                            <div className="flex-1 space-y-2">
                                <Label>Mês</Label>
                                <Select
                                    value={String(getMonth(selectedDate))}
                                    onValueChange={(value) => setSelectedDate(prev => setMonth(prev, Number(value)))}
                                >
                                    <SelectTrigger><SelectValue /></SelectTrigger>
                                    <SelectContent>
                                        {months.map(month => (
                                            <SelectItem key={month.value} value={String(month.value)}>
                                                {month.label.charAt(0).toUpperCase() + month.label.slice(1)}
                                            </SelectItem>
                                        ))}
                                    </SelectContent>
                                </Select>
                            </div>
                             <div className="flex-1 space-y-2">
                                <Label>Ano</Label>
                                <Select
                                    value={String(getYear(selectedDate))}
                                    onValueChange={(value) => setSelectedDate(prev => setYear(prev, Number(value)))}
                                >
                                    <SelectTrigger><SelectValue /></SelectTrigger>
                                    <SelectContent>
                                        {years.map(year => (
                                            <SelectItem key={year} value={String(year)}>{year}</SelectItem>
                                        ))}
                                    </SelectContent>
                                </Select>
                            </div>
                             <div className="flex-none">
                                <Button onClick={handleDownloadSheet} disabled={monthlyUsedParts.length === 0}>
                                    <FileDown className="mr-2 h-4 w-4" /> Baixar Planilha
                                </Button>
                            </div>
                        </div>

                        {monthlyUsedParts.length === 0 ? (
                             <p className="text-center text-muted-foreground py-10">Nenhuma peça usada encontrada para o período selecionado.</p>
                        ) : (
                            <Table>
                                <TableHeader>
                                    <TableRow>
                                        <TableHead>Código da Peça</TableHead>
                                        <TableHead>Modelo</TableHead>
                                        <TableHead>Sintoma</TableHead>
                                        <TableHead className="text-right">Qtd. Usada (LP)</TableHead>
                                        <TableHead className="text-right">Qtd. Usada (OW)</TableHead>
                                    </TableRow>
                                </TableHeader>
                                <TableBody>
                                    {monthlyUsedParts.map(item => (
                                        <TableRow key={`${item["Código da Peça"]}-${item["Modelo"]}-${item["Sintoma"]}`}>
                                            <TableCell className="font-mono">{item["Código da Peça"]}</TableCell>
                                            <TableCell className="text-muted-foreground">{item["Modelo"]}</TableCell>
                                            <TableCell className="text-muted-foreground">{item["Sintoma"]}</TableCell>
                                            <TableCell className="text-right font-semibold">{item["Quantidade Usada (LP)"]}</TableCell>
                                            <TableCell className="text-right font-semibold">{item["Quantidade Usada (OW)"]}</TableCell>
                                        </TableRow>
                                    ))}
                                </TableBody>
                            </Table>
                        )}
                    </CardContent>
                 </CollapsibleContent>
            </Collapsible>
        </Card>
    );
}


function PartsSummary({ routes, serviceOrders }: { routes: Route[], serviceOrders: ServiceOrder[] }) {
    const { toast } = useToast();

    const summaryData = useMemo(() => {
        return routes.map(route => {
            const allStopsWithParts = route.stops.filter(s => s.parts && s.parts.length > 0);
            
            const plannedParts: { [partCode: string]: { description: string, quantity: number } } = {};
            allStopsWithParts.forEach(stop => {
                (stop.parts || []).forEach(part => {
                    if (plannedParts[part.code]) {
                        plannedParts[part.code].quantity += part.quantity;
                    } else {
                        plannedParts[part.code] = { description: part.description, quantity: part.quantity };
                    }
                });
            });

            const usedParts: { [partCode: string]: { count: number; osNumbers: string[] } } = {};
            const routeStopOSNumbers = new Set(route.stops.map(s => s.serviceOrder));
            const createdAtDate = new Date(route.createdAt);

            serviceOrders.forEach(os => {
                if (
                    routeStopOSNumbers.has(os.serviceOrderNumber) && 
                    !os.ignoreInRoute && 
                    os.replacedPart && 
                    createdAtDate && 
                    isAfter(os.date, createdAtDate)
                ) {
                    const partsUsedInOS = os.replacedPart.split(',').map(p => p.trim());
                    partsUsedInOS.forEach(partCodeRaw => {
                        const partCodeMatch = partCodeRaw.match(/^([a-zA-Z0-9/-]+)/);
                        const partCode = partCodeMatch ? partCodeMatch[0] : partCodeRaw;

                        if (usedParts[partCode]) {
                            usedParts[partCode].count++;
                            if (!usedParts[partCode].osNumbers.includes(os.serviceOrderNumber)) {
                                usedParts[partCode].osNumbers.push(os.serviceOrderNumber);
                            }
                        } else {
                            usedParts[partCode] = { count: 1, osNumbers: [os.serviceOrderNumber] };
                        }
                    });
                }
            });
            
            // Peças marcadas como "Peça nova com defeito" nas pendências.
            const defectiveParts: { [partCode: string]: { osNumbers: string[] } } = {};
            serviceOrders.forEach(os => {
                if (
                    routeStopOSNumbers.has(os.serviceOrderNumber) &&
                    !os.ignoreInRoute &&
                    defectivePartsText(os.pendingReason) &&
                    createdAtDate &&
                    isAfter(os.date, createdAtDate)
                ) {
                    Object.keys(plannedParts).forEach(code => {
                        if (defectivePartsText(os.pendingReason).includes(code)) {
                            if (!defectiveParts[code]) defectiveParts[code] = { osNumbers: [] };
                            if (!defectiveParts[code].osNumbers.includes(os.serviceOrderNumber)) {
                                defectiveParts[code].osNumbers.push(os.serviceOrderNumber);
                            }
                        }
                    });
                }
            });

            const totalPlanned = Object.values(plannedParts).reduce((sum, part) => sum + part.quantity, 0);
            const totalUsed = Object.values(usedParts).reduce((sum, part) => sum + part.count, 0);
            const utilizationRate = totalPlanned > 0 ? (totalUsed / totalPlanned) * 100 : 0;


            const summary = Object.entries(plannedParts).map(([partCode, partData]) => {
                const usedInfo = usedParts[partCode] || { count: 0, osNumbers: [] };
                const defectiveInfo = defectiveParts[partCode];
                let status: 'usada' | 'nova' | 'parcial' | 'defeito' = 'nova';

                if (defectiveInfo) {
                    status = 'defeito';
                } else if (usedInfo.count === 0) {
                    status = 'nova';
                } else if (usedInfo.count >= partData.quantity) {
                    status = 'usada';
                } else {
                    status = 'parcial';
                }

                return {
                    partCode,
                    description: partData.description,
                    plannedQty: partData.quantity,
                    usedQty: Math.min(usedInfo.count, partData.quantity), // Cap at planned quantity
                    osNumbers: status === 'defeito' ? defectiveInfo!.osNumbers : usedInfo.osNumbers,
                    status
                };
            });

            return {
                route,
                summary,
                utilizationRate,
            };
        }).filter(item => item.summary.length > 0);
    }, [routes, serviceOrders]);

    if (summaryData.length === 0) {
        return (
             <Card>
                <CardContent className="text-center text-muted-foreground py-10">
                    <p>Nenhuma rota com peças encontradas para gerar um resumo.</p>
                </CardContent>
            </Card>
        );
    }
    
    const handleGenerateSummaryPdf = async (route: Route) => {
        try {
            const jsPDF = await loadJsPdf();
            const doc = new jsPDF();
            const pageWidth = doc.internal.pageSize.getWidth();
            const pageHeight = doc.internal.pageSize.getHeight();
            const marginX = 14;

            // Paleta SmartOS
            const ink = { r: 11, g: 20, b: 32 };
            const teal = { r: 23, g: 233, b: 176 };
            const muted = { r: 120, g: 128, b: 140 };

            // ── Faixa de cabeçalho (clara, economiza tinta na impressão) ──
            doc.setFillColor(244, 246, 249);
            doc.rect(0, 0, pageWidth, 24, 'F');
            doc.setFillColor(teal.r, teal.g, teal.b);
            doc.rect(0, 24, pageWidth, 0.8, 'F');
            doc.setFont('helvetica', 'bold');
            doc.setFontSize(8);
            doc.setTextColor(muted.r, muted.g, muted.b);
            doc.text('SMARTOS', marginX, 10);
            doc.setFontSize(15);
            doc.setTextColor(ink.r, ink.g, ink.b);
            doc.text('Resumo de Utilização de Peças', marginX, 18);
            // Código único da rota, no canto direito do cabeçalho (para achar a rota depois pela busca).
            doc.setFont('helvetica', 'normal');
            doc.setFontSize(7);
            doc.setTextColor(muted.r, muted.g, muted.b);
            doc.text('CÓDIGO DA ROTA', pageWidth - marginX, 10, { align: 'right' });
            doc.setFont('courier', 'bold');
            doc.setFontSize(12);
            doc.setTextColor(ink.r, ink.g, ink.b);
            doc.text(routeCode(route), pageWidth - marginX, 17, { align: 'right' });

            // ── Nome da rota (com quebra) ──
            doc.setTextColor(ink.r, ink.g, ink.b);
            doc.setFontSize(11);
            doc.setFont('helvetica', 'bold');
            const nameLines = doc.splitTextToSize(route.name, pageWidth - marginX * 2) as string[];
            doc.text(nameLines, marginX, 34);
            let cursorY = 34 + nameLines.length * 5.5 + 2;

            const createdAtDate = new Date(route.createdAt);
            const departureDate = route.departureDate ? new Date(route.departureDate) : null;

            type Row = any[];
            const tableBody: Row[] = [];

            const routeStopsWithParts = route.stops.filter(s => s.parts && s.parts.length > 0);
            let usedCount = 0;
            let defectiveCount = 0;
            let totalItems = 0;

            routeStopsWithParts.forEach(stop => {
                stop.parts.forEach(part => {
                    // Mesma leitura da tela de resumo: olha todas as OS lançadas para a parada depois da
                    // criação da rota (a mais recente pode ser uma visita sem peça e escondia o uso).
                    const { used: isUsed, defective: isDefective } = partUsageInStop(stop.serviceOrder, part.code, serviceOrders, createdAtDate);
                    // Peça que o técnico usou em OUTRA OS da rota ("Usei peça de outra OS"): sai como usada, com o destino.
                    const lent = lentFromOrder(stop.serviceOrder, part.code, serviceOrders, createdAtDate);
                    const lentQty = lent.reduce((a, l) => a + l.quantity, 0);
                    const lentTo = [...new Set(lent.map(l => l.toOrder))].join(", ");
                    const lentAll = !isUsed && !isDefective && lentQty > 0 && lentQty >= (part.quantity || 1);
                    const status = isDefective ? "Defeito" : isUsed ? "Usada" : lentAll ? "Usada na OS " + lentTo : lentQty > 0 ? "Nova (" + lentQty + " usada na OS " + lentTo + ")" : "Nova";
                    if (isDefective) defectiveCount++;
                    else if (isUsed || lentAll) usedCount++;
                    totalItems += part.quantity || 0;

                    tableBody.push([
                        stop.serviceOrder,
                        part.code,
                        part.description,
                        { content: String(part.quantity), styles: { halign: 'center' } },
                        part.trackingCode || '—',
                        status,
                    ]);
                });
            });

            // ── Linha de metadados ──
            const metaItems: [string, string][] = [
                ['Técnico', route.technicianName || '—'],
                ['Condutor', route.driverName || '—'],
                ['Saída', departureDate ? departureDate.toLocaleDateString('pt-BR') : createdAtDate.toLocaleDateString('pt-BR')],
                ['Total de itens', String(totalItems)],
                ['Usadas', String(usedCount)],
                ['Defeito', String(defectiveCount)],
            ];
            const colWidth = (pageWidth - marginX * 2) / metaItems.length;
            metaItems.forEach(([label, value], i) => {
                const mx = marginX + i * colWidth;
                doc.setFontSize(7.5);
                doc.setFont('helvetica', 'normal');
                doc.setTextColor(muted.r, muted.g, muted.b);
                doc.text(label.toUpperCase(), mx, cursorY);
                doc.setFontSize(9.5);
                doc.setFont('helvetica', 'bold');
                doc.setTextColor(ink.r, ink.g, ink.b);
                const valLines = doc.splitTextToSize(value, colWidth - 4) as string[];
                doc.text(valLines[0], mx, cursorY + 5);
            });
            cursorY += 11;

            if (tableBody.length > 0) {
                (doc as any).autoTable({
                    startY: cursorY,
                    head: [['OS', 'Peça', 'Descrição', 'Qtd', 'Cód. Rastreio', 'Status']],
                    body: tableBody,
                    theme: 'grid',
                    styles: { fontSize: 8.5, cellPadding: 2.5, textColor: [ink.r, ink.g, ink.b], lineColor: [0, 0, 0], lineWidth: 0.2 },
                    headStyles: { fillColor: [teal.r, teal.g, teal.b], textColor: [ink.r, ink.g, ink.b], fontStyle: 'bold', fontSize: 8.5, lineColor: [0, 0, 0], lineWidth: 0.2 },
                    alternateRowStyles: { fillColor: [246, 248, 250] },
                    columnStyles: {
                        0: { cellWidth: 26 },
                        1: { cellWidth: 30 },
                        3: { cellWidth: 12, halign: 'center' },
                        4: { cellWidth: 28 },
                        5: { cellWidth: 24, halign: 'center', fontStyle: 'bold' },
                    },
                    // Realça as peças usadas (âmbar) pra facilitar a conferência de retorno
                    didParseCell: (data: any) => {
                        if (data.section === 'body' && data.column.index === 5) {
                            if (data.cell.raw === 'Defeito') {
                                data.cell.styles.textColor = [185, 28, 28];
                                data.cell.styles.fillColor = [254, 226, 226];
                            } else if (typeof data.cell.raw === 'string' && data.cell.raw.startsWith('Usada')) {
                                data.cell.styles.textColor = [180, 83, 9];
                                data.cell.styles.fillColor = [254, 243, 199];
                            } else {
                                data.cell.styles.textColor = [0, 0, 0];
                            }
                        }
                    },
                    margin: { left: marginX, right: marginX, bottom: 18 },
                });
            } else {
                doc.setFontSize(11);
                doc.setTextColor(muted.r, muted.g, muted.b);
                doc.text("Nenhuma peça encontrada para esta rota.", marginX, cursorY + 6);
            }

            // ── Rodapé em todas as páginas ──
            const totalPages = doc.getNumberOfPages();
            const now = new Date();
            const genStr = `Gerado em ${now.toLocaleDateString('pt-BR')} às ${now.toLocaleTimeString('pt-BR', { hour: '2-digit', minute: '2-digit' })}`;
            for (let p = 1; p <= totalPages; p++) {
                doc.setPage(p);
                doc.setDrawColor(230, 232, 236);
                doc.setLineWidth(0.2);
                doc.line(marginX, pageHeight - 12, pageWidth - marginX, pageHeight - 12);
                doc.setFont('helvetica', 'normal');
                doc.setFontSize(7.5);
                doc.setTextColor(muted.r, muted.g, muted.b);
                doc.text(genStr, marginX, pageHeight - 7);
                doc.text(`Página ${p} de ${totalPages}`, pageWidth - marginX, pageHeight - 7, { align: 'right' });
            }

            doc.save(`resumo-detalhado-pecas-${route.name.replace(/\s+/g, '-')}.pdf`);

        } catch (error) {
            console.error("Error generating PDF:", error);
            toast({
                variant: "destructive",
                title: "Erro ao gerar PDF",
                description: "Não foi possível gerar o arquivo PDF do resumo.",
            });
        }
    };


    const getStatusBadge = (status: 'usada' | 'nova' | 'parcial' | 'defeito') => {
        switch (status) {
            case 'usada': return <Badge variant="default" className="bg-green-600">Usada</Badge>;
            case 'nova': return <Badge variant="secondary">Nova</Badge>;
            case 'parcial': return <Badge variant="default">Parcial</Badge>;
            case 'defeito': return <Badge variant="destructive" className="bg-red-600 hover:bg-red-600">Defeito</Badge>;
        }
    };

    return (
        <div className="space-y-4">
            {summaryData.map(({ route, summary, utilizationRate }) => (
                <Card key={route.id}>
                    <CardHeader>
                        <div className="flex flex-wrap items-start justify-between gap-4">
                            <div>
                                <CardTitle className="flex flex-wrap items-center gap-2">{route.name} <RouteCodeTag route={route} /></CardTitle>
                                <CardDescription>
                                    {`Criação: ${route.createdAt instanceof Date ? route.createdAt.toLocaleDateString('pt-BR') : 'N/A'} | Retorno: ${route.arrivalDate instanceof Date ? route.arrivalDate.toLocaleDateString('pt-BR') : 'Pendente'}`}
                                </CardDescription>
                            </div>
                            <div className="flex flex-col items-end gap-2">
                                <Badge variant={utilizationRate > 80 ? "default" : "destructive"} className="text-base py-1 px-3">
                                    Aproveitamento: {utilizationRate.toFixed(1)}%
                                </Badge>
                                 <Button variant="outline" size="sm" onClick={() => handleGenerateSummaryPdf(route)}>
                                    <FileDown className="mr-2 h-4 w-4" />
                                    Exportar Resumo PDF
                                </Button>
                            </div>
                        </div>
                    </CardHeader>
                    <CardContent>
                        <Table>
                            <TableHeader>
                                <TableRow>
                                    <TableHead>Peça</TableHead>
                                    <TableHead>Descrição</TableHead>
                                    <TableHead>Ordens de Serviço (OS)</TableHead>
                                    <TableHead className="text-center">Qtd. Solicitada</TableHead>
                                    <TableHead className="text-center">Qtd. Usada</TableHead>
                                    <TableHead className="text-right">Status</TableHead>
                                </TableRow>
                            </TableHeader>
                            <TableBody>
                                {summary.map(item => (
                                    <TableRow key={item.partCode}>
                                        <TableCell className="font-mono">{item.partCode}</TableCell>
                                        <TableCell className="text-xs text-muted-foreground">{item.description}</TableCell>
                                        <TableCell className="font-mono text-xs">{item.osNumbers.join(', ')}</TableCell>
                                        <TableCell className="text-center font-semibold">{item.plannedQty}</TableCell>
                                        <TableCell className="text-center font-semibold">{item.usedQty}</TableCell>
                                        <TableCell className="text-right">{getStatusBadge(item.status)}</TableCell>
                                    </TableRow>
                                ))}
                            </TableBody>
                        </Table>
                    </CardContent>
                </Card>
            ))}
        </div>
    );
}

// ─── Busca de OS em Rotas ───────────────────────────────────────────────────
function OsRouteSearch() {
    const { activeUnidadeId } = useAuth();
    const [searchTerm, setSearchTerm] = useState("");
    const [isSearching, setIsSearching] = useState(false);
    const [results, setResults] = useState<{ route: Route; stop: RouteStop; osStatus: string; usedPartsSet: Set<string>; lentByCode?: Record<string, string>; pendingReason?: string; pendingObservations?: string }[]>([]);
    const [searched, setSearched] = useState(false);
    // Rascunhos (rotas ainda não publicadas) ficam fora da busca; dá para incluí-los, e aí aparecem avisados como rascunho.
    const [includeDrafts, setIncludeDrafts] = useState(false);

    const handleSearch = async () => {
        if (!searchTerm.trim()) return;
        setIsSearching(true);
        setSearched(true);
        setResults([]);

        try {
            // Busca todas as rotas (ativas e finalizadas) que contenham a OS no campo stops
            const routesSnapshot = await routeService.getAll(activeUnidadeId, { includeDelivery: true });

            const found: { route: Route; stop: RouteStop; osStatus: string; usedPartsSet: Set<string> }[] = [];
            const term = searchTerm.trim().toLowerCase();

            routesSnapshot.forEach(route => {
                if (route.isDraft && !includeDrafts) return;

                activeStops(route.stops).forEach(stop => {
                    const matchesPart = (stop.parts || []).some(
                        part =>
                            part.code?.toLowerCase().includes(term) ||
                            part.trackingCode?.toLowerCase().includes(term)
                    );
                    if (
                        matchesRouteCode(term, route) ||
                        stop.serviceOrder.toLowerCase().includes(term) ||
                        stop.consumerName?.toLowerCase().includes(term) ||
                        stop.model?.toLowerCase().includes(term) ||
                        matchesPart
                    ) {
                        // Determina status da OS dentro da rota
                        // A rota não tem serviceOrders enriquecidos aqui, então usamos heurística dos campos do stop
                        const osStatus = "A Fazer"; // fallback — status real vem do serviceOrders collection
                        found.push({ route, stop, osStatus, usedPartsSet: new Set<string>() });
                    }
                });
            });

            // Agora busca os dados reais das OS para obter o status correto
            if (found.length > 0) {
                const osNumbers = [...new Set(found.map(f => f.stop.serviceOrder))];
                const ordersSnapshot = await serviceOrderService.getByNumbers(osNumbers);
                // Peças que esta OS cedeu para outras (lançamentos "[da OS N]"); se falhar, só some o aviso.
                const borrowingOrders = await serviceOrderService.getBorrowingOrders(activeUnidadeId).catch(() => [] as ServiceOrder[]);

                // Guardar TODAS as ServiceOrders por número (pode haver múltiplas para o mesmo número em rotas diferentes)
                const osListMap = new Map<string, ServiceOrder[]>();
                ordersSnapshot.forEach(os => {
                    const normalized = { ...os } as ServiceOrder;
                    if (!osListMap.has(os.serviceOrderNumber)) {
                        osListMap.set(os.serviceOrderNumber, []);
                    }
                    osListMap.get(os.serviceOrderNumber)!.push(normalized);
                });

                // Para cada OS, montar a lista de rotas ordenadas por data (para calcular janela de validade)
                // Mapa: osNumber -> rotas ordenadas por createdAt ASC
                const osRouteTimeline = new Map<string, { routeDate: Date; isActive: boolean }[]>();
                found.forEach(f => {
                    const routeDate = f.route.createdAt instanceof Date ? f.route.createdAt : null;
                    if (!routeDate) return;
                    if (!osRouteTimeline.has(f.stop.serviceOrder)) {
                        osRouteTimeline.set(f.stop.serviceOrder, []);
                    }
                    osRouteTimeline.get(f.stop.serviceOrder)!.push({ routeDate, isActive: f.route.isActive });
                });
                // Ordenar cada timeline por data ASC
                osRouteTimeline.forEach(list => list.sort((a, b) => a.routeDate.getTime() - b.routeDate.getTime()));

                // Para cada resultado, encontrar a ServiceOrder dentro da janela correta
                const enriched = found.map(f => {
                    const routeDate = new Date(f.route.createdAt);

                    // Calcular o limite superior da janela:
                    // Se a rota está ATIVA → sem limite (aceita qualquer OS após createdAt)
                    // Se a rota está FINALIZADA → fecha na data da próxima rota que contém essa mesma OS
                    let windowEnd: Date | null = null;
                    if (!f.route.isActive && routeDate) {
                        const timeline = osRouteTimeline.get(f.stop.serviceOrder) || [];
                        const nextRoute = timeline.find(t => t.routeDate.getTime() > routeDate.getTime());
                        if (nextRoute) {
                            windowEnd = nextRoute.routeDate;
                        } else {
                            // Se a rota está finalizada e não há outra rota depois, 
                            // a janela de tempo se fecha logo após o fim da rota (ex: arrivalDate + 2 dias)
                            // Isso impede que lançamentos de hoje reflitam em rotas de meses atrás.
                            const baseDate = (f.route.arrivalDate instanceof Date) ? f.route.arrivalDate : 
                                             (f.route.departureDate instanceof Date) ? f.route.departureDate : routeDate;
                            windowEnd = new Date(baseDate.getTime() + (2 * 24 * 60 * 60 * 1000));
                        }
                    }

                    const candidates = osListMap.get(f.stop.serviceOrder) || [];
                    const relatedList = candidates.filter(os => {
                        if (os.ignoreInRoute) return false; // lançamento desconsiderado na rota
                        const osDate = os.date as Date;
                        if (routeDate && !isAfter(osDate, routeDate)) return false; // deve ser após a criação da rota
                        if (windowEnd && !isAfter(windowEnd, osDate)) return false; // deve ser antes da próxima rota
                        return true;
                    });
                    relatedList.sort((a, b) => ((b.date as Date).getTime()) - ((a.date as Date).getTime()));
                    const relatedOs = relatedList.length > 0 ? relatedList[0] : null;

                    let osStatus = "A Fazer";
                    if (relatedOs) {
                        if (relatedOs.isFinalized) osStatus = "Finalizada";
                        else if (relatedOs.isFinalized === false) osStatus = "Pendente";
                    }

                    const usedSet = new Set<string>();
                    if (relatedOs?.replacedPart) {
                        relatedOs.replacedPart.split(',').forEach(raw => {
                            if (borrowedFromOrder(raw)) return; // peça que veio de outra OS não é a desta parada
                            const codeMatch = raw.trim().match(/^([a-zA-Z0-9/-]+)/);
                            if (codeMatch) usedSet.add(codeMatch[0].toUpperCase());
                        });
                    }

                    const lentByCode: Record<string, string> = {};
                    (f.stop.parts || []).forEach(part => {
                        const notice = lentNotice(lentFromOrder(f.stop.serviceOrder, part.code, borrowingOrders, routeDate));
                        if (notice) lentByCode[part.code.toUpperCase()] = notice;
                    });

                    return {
                        ...f,
                        osStatus,
                        usedPartsSet: usedSet,
                        lentByCode,
                        pendingReason: relatedOs?.isFinalized === false ? (relatedOs.pendingReason || undefined) : undefined,
                        pendingObservations: relatedOs?.isFinalized === false ? (relatedOs.observations || undefined) : undefined,
                    };
                });

                // Ordenar do mais recente ao mais antigo (pela data de saída da rota)
                enriched.sort((a, b) => {
                    const dateA = a.route.departureDate instanceof Date ? a.route.departureDate
                        : a.route.createdAt instanceof Date ? a.route.createdAt : new Date(0);
                    const dateB = b.route.departureDate instanceof Date ? b.route.departureDate
                        : b.route.createdAt instanceof Date ? b.route.createdAt : new Date(0);
                    return dateB.getTime() - dateA.getTime();
                });
                setResults(enriched);


            } else {
                setResults([]);
            }
        } catch (err) {
            console.error("Erro ao buscar OS nas rotas:", err);
        } finally {
            setIsSearching(false);
        }
    };

    const getOsStatusBadge = (status: string) => {
        switch (status) {
            case "Finalizada":
                return <Badge className="bg-green-600 hover:bg-green-700 text-white"><CheckCircle className="mr-1 h-3 w-3" />Finalizada</Badge>;
            case "Pendente":
                return <Badge variant="destructive"><XCircle className="mr-1 h-3 w-3" />Pendente</Badge>;
            default:
                return <Badge variant="secondary"><AlertCircle className="mr-1 h-3 w-3" />A Fazer</Badge>;
        }
    };

    const getRouteStatusBadge = (isActive: boolean, isCanceled?: boolean, isDraft?: boolean) => {
        if (isDraft && !isCanceled) {
            return <Badge variant="outline" className="border-amber-400 bg-amber-50 text-amber-800 dark:bg-amber-950/40 dark:text-amber-300"><AlertCircle className="mr-1 h-3 w-3" />Rascunho</Badge>;
        }
        if (isCanceled) {
            return <Badge variant="destructive"><XCircle className="mr-1 h-3 w-3" />Cancelada</Badge>;
        }
        return isActive
            ? <Badge className="bg-blue-600 hover:bg-blue-700 text-white"><RouteIcon className="mr-1 h-3 w-3" />Ativa</Badge>
            : <Badge variant="outline"><CheckCircle2 className="mr-1 h-3 w-3" />Finalizada</Badge>;
    };

    return (
        <div className="space-y-4">
            <Card>
                <CardHeader>
                    <CardTitle>Buscar OS em Rotas</CardTitle>
                    <CardDescription>Pesquise pelo número da OS, nome do cliente, modelo, código de peça ou código de rastreio para encontrar em qual rota ela está (ativa ou finalizada).</CardDescription>
                </CardHeader>
                <CardContent>
                    <div className="flex gap-2">
                        <div className="relative flex-1">
                            <Search className="absolute left-2.5 top-2.5 h-4 w-4 text-muted-foreground" />
                            <Input
                                placeholder="Ex: 4000123456, João Silva, UN55, BN96..., rastreio"
                                value={searchTerm}
                                onChange={e => setSearchTerm(e.target.value)}
                                onKeyDown={e => e.key === "Enter" && handleSearch()}
                                className="pl-8"
                            />
                        </div>
                        <Button onClick={handleSearch} disabled={isSearching || !searchTerm.trim()}>
                            {isSearching ? <Loader2 className="h-4 w-4 animate-spin" /> : <Search className="h-4 w-4" />}
                            <span className="ml-2 hidden sm:inline">Buscar</span>
                        </Button>
                    </div>
                    <label className="mt-3 flex cursor-pointer items-center gap-2 text-sm text-muted-foreground">
                        <input type="checkbox" checked={includeDrafts} onChange={e => setIncludeDrafts(e.target.checked)} />
                        Incluir rotas em rascunho (ainda não publicadas)
                    </label>
                </CardContent>
            </Card>

            {isSearching && (
                <div className="flex items-center justify-center py-10 text-muted-foreground">
                    <Loader2 className="mr-2 h-5 w-5 animate-spin" />
                    Buscando em todas as rotas...
                </div>
            )}

            {!isSearching && searched && results.length === 0 && (
                <Card>
                    <CardContent className="text-center text-muted-foreground py-10">
                        <XCircle className="mx-auto h-8 w-8 mb-2 opacity-40" />
                        <p>Nenhuma rota encontrada para <strong>&quot;{searchTerm}&quot;</strong>.</p>
                    </CardContent>
                </Card>
            )}

            {!isSearching && results.length > 0 && (
                <div className="space-y-3">
                    <p className="text-sm text-muted-foreground">{results.length} resultado(s) encontrado(s) para <strong>&quot;{searchTerm}&quot;</strong>.</p>
                    {results.map((r, i) => (
                        <Card key={i} className="border-l-4" style={{ borderLeftColor: r.route.isCanceled ? '#dc2626' : r.route.isDraft ? '#d97706' : r.route.isActive ? '#2563eb' : '#6b7280' }}>
                            <CardHeader className="pb-2">
                                <div className="flex flex-wrap items-center justify-between gap-2">
                                    <div className="flex items-center gap-2">
                                        <RouteIcon className="h-4 w-4 text-muted-foreground" />
                                        <CardTitle className="text-base">{r.route.name}</CardTitle>
                                        <span className="rounded border bg-muted/50 px-1.5 font-mono text-[10px] font-semibold text-muted-foreground">{routeCode(r.route)}</span>
                                        {getRouteStatusBadge(r.route.isActive, r.route.isCanceled, r.route.isDraft)}
                                    </div>
                                    {getOsStatusBadge(r.osStatus)}
                                </div>
                                {r.route.isDraft && !r.route.isCanceled && (
                                    <p className="rounded-md border border-amber-300 bg-amber-50 px-2.5 py-1.5 text-xs text-amber-800 dark:border-amber-900 dark:bg-amber-950/30 dark:text-amber-300">
                                        Esta rota ainda é um <strong>rascunho</strong> (não foi publicada para o técnico). A situação da OS abaixo é só uma previsão.
                                    </p>
                                )}
                                <CardDescription>
                                    {r.route.departureDate instanceof Date
                                        ? `Saída: ${r.route.departureDate.toLocaleDateString('pt-BR')}`
                                        : r.route.createdAt instanceof Date
                                            ? `Criada em: ${r.route.createdAt.toLocaleDateString('pt-BR')}`
                                            : ''}
                                </CardDescription>
                            </CardHeader>
                            <CardContent>
                                <div className="grid grid-cols-2 sm:grid-cols-4 gap-3 text-sm">
                                    <div>
                                        <p className="text-xs text-muted-foreground">OS</p>
                                        <p className="font-mono font-semibold">{r.stop.serviceOrder}</p>
                                    </div>
                                    <div>
                                        <p className="text-xs text-muted-foreground">Cliente</p>
                                        <p className="font-medium">{r.stop.consumerName || '—'}</p>
                                    </div>
                                    <div>
                                        <p className="text-xs text-muted-foreground">Modelo</p>
                                        <p className="font-medium">{r.stop.model || '—'}</p>
                                    </div>
                                    <div>
                                        <p className="text-xs text-muted-foreground">Cidade</p>
                                        <p className="font-medium">{r.stop.city || '—'}</p>
                                    </div>
                                </div>

                                {/* Peças e Rastreios */}
                                {r.stop.parts && r.stop.parts.length > 0 ? (
                                    <div className="mt-4">
                                        <p className="text-xs font-semibold text-muted-foreground uppercase tracking-wide mb-2">Peças da OS</p>
                                        <div className="rounded-md border overflow-hidden">
                                            <Table>
                                                <TableHeader>
                                                    <TableRow className="bg-muted/50">
                                                        <TableHead className="text-xs py-2">Código</TableHead>
                                                        <TableHead className="text-xs py-2">Descrição</TableHead>
                                                        <TableHead className="text-xs py-2 text-center">Qtd</TableHead>
                                                        <TableHead className="text-xs py-2 text-center">Status</TableHead>
                                                        <TableHead className="text-xs py-2">Rastreio</TableHead>
                                                    </TableRow>
                                                </TableHeader>
                                                <TableBody>
                                                    {r.stop.parts.map(part => {
                                                        const isUsed = r.usedPartsSet.has(part.code.toUpperCase());
                                                        const lentNote = r.lentByCode?.[part.code.toUpperCase()];
                                                        return (
                                                            <TableRow key={part.code}>
                                                                <TableCell className="font-mono text-xs py-2">{part.code}</TableCell>
                                                                <TableCell className="text-xs text-muted-foreground py-2">{part.description}</TableCell>
                                                                <TableCell className="text-center text-xs font-semibold py-2">x{part.quantity}</TableCell>
                                                                <TableCell className="text-center py-2">
                                                                    {isUsed ? (
                                                                        <Badge className="bg-green-600 hover:bg-green-700 text-white text-xs px-2 py-0.5">
                                                                            <CheckCircle className="mr-1 h-3 w-3" />Usada
                                                                        </Badge>
                                                                    ) : (
                                                                        <Badge variant="secondary" className="text-xs px-2 py-0.5">
                                                                            Nova
                                                                        </Badge>
                                                                    )}
                                                                    {lentNote && <p className="mt-1 text-[10px] font-semibold text-sky-700 dark:text-sky-300">{lentNote}</p>}
                                                                </TableCell>
                                                                <TableCell className="py-2">
                                                                    {part.trackingCode ? (
                                                                        <span className="font-mono text-xs bg-green-100 dark:bg-green-900/40 text-green-800 dark:text-green-300 px-2 py-0.5 rounded">
                                                                            {part.trackingCode}
                                                                        </span>
                                                                    ) : (
                                                                        <span className="text-xs text-muted-foreground italic">Sem rastreio</span>
                                                                    )}
                                                                </TableCell>
                                                            </TableRow>
                                                        );
                                                    })}
                                                </TableBody>
                                            </Table>
                                        </div>
                                    </div>
                                ) : (
                                    <p className="mt-3 text-xs text-muted-foreground italic">Nenhuma peça registrada para esta OS.</p>
                                )}

                                {r.osStatus === "Pendente" && (
                                    <div className="mt-3 rounded-md bg-red-50 dark:bg-red-950/30 border border-red-200 dark:border-red-800 overflow-hidden">
                                        <div className="px-3 py-2 bg-red-100/60 dark:bg-red-900/30 border-b border-red-200 dark:border-red-800 flex items-center gap-2">
                                            <XCircle className="h-3.5 w-3.5 text-red-600 dark:text-red-400" />
                                            <span className="text-xs font-bold text-red-700 dark:text-red-400 uppercase tracking-wide">Registro do Técnico — Pendência</span>
                                        </div>
                                        <div className="px-3 py-2 space-y-1">
                                            {r.pendingReason ? (
                                                <p className="text-sm text-red-800 dark:text-red-300">
                                                    <span className="font-bold">Motivo: </span>{r.pendingReason}
                                                </p>
                                            ) : (
                                                <p className="text-sm text-muted-foreground italic">Motivo não registrado pelo técnico.</p>
                                            )}
                                            {r.pendingObservations && (
                                                <p className="text-sm text-red-800 dark:text-red-300">
                                                    <span className="font-bold">Observações: </span>{r.pendingObservations}
                                                </p>
                                            )}
                                        </div>
                                    </div>
                                )}
                            </CardContent>
                        </Card>
                    ))}
                </div>
            )}
        </div>
    );
}

export default function PartSeparationPage() {
    const { toast } = useToast();
    const { activeUnidadeId, appUser } = useAuth();
    const [isLoading, setIsLoading] = useState(true);
    const [isSubmitting, setIsSubmitting] = useState(false);
    const [allRoutes, setAllRoutes] = useState<Route[]>([]);
    const [recentRoutes, setRecentRoutes] = useState<Route[]>([]);
    // Início dos 30 dias mostrados na tela (dia cheio: serve de chave do cache do histórico).
    const cutoff30Days = startOfDay(subDays(new Date(), 30));
    // Rotas mais antigas: a peça pode ter saído numa delas. Carregam em segundo plano, depois da tela, e ficam em
    // cache por 30 minutos - quase não mudam e são a maior parte do peso.
    const { data: olderRoutes, isLoading: loadingHistory, isError: errHistory, refetch: retryHistory } = useQuery({
        queryKey: ['routes', 'history', activeUnidadeId, appUser?.uid, cutoff30Days.toISOString()],
        queryFn: async () => (await routeService.getAll(activeUnidadeId, { includeDelivery: true, createdBefore: cutoff30Days })).map(withoutReallocated),
        enabled: !!appUser?.uid,
        staleTime: 30 * 60 * 1000,
        gcTime: 30 * 60 * 1000,
    });
    const historyRoutes = useMemo(() => [...recentRoutes, ...(olderRoutes || [])], [recentRoutes, olderRoutes]);
    // Só importam as OS das rotas mostradas (os últimos 30 dias), de qualquer data, mais as que usaram peça "de outra OS".
    const { data: serviceOrders, isLoading: isContextLoading, isUpdating: loadingOrders } =
        useRouteOrders(useMemo(() => orderNumbersOf(recentRoutes), [recentRoutes]), { borrowing: true });
    const [trackingCodes, setTrackingCodes] = useState<Record<string, Record<string, Record<string, string>>>>({}); // { routeId: { stopServiceOrder: { partCode: trackingCode } } }
    const [filterText, setFilterText] = useState("");
    const getPriorDispatches = useMemo(() => buildPriorDispatchLookup(historyRoutes, serviceOrders), [historyRoutes, serviceOrders]);
    // O que cada OS já levou em OUTRAS rotas de entrega (peças já enviadas e peças que só foram lá).
    const getOtherDelivery = useMemo(() => makeOtherDeliveryLookup(historyRoutes), [historyRoutes]);
    
    const [isScannerOpen, setIsScannerOpen] = useState(false);
    const [scanTarget, setScanTarget] = useState<{ routeId: string, stopServiceOrder: string, partCode: string } | null>(null);

    const fetchAllData = async () => {
        setIsLoading(true);
        try {
            const routesData = (await routeService.getAll(activeUnidadeId, { includeDelivery: true, createdSince: cutoff30Days })).map(withoutReallocated);
            setAllRoutes(routesData);
            setRecentRoutes(routesData);
            

            const initialTrackingCodes: typeof trackingCodes = {};
            routesData.forEach(route => {
                initialTrackingCodes[route.id] = {};
                route.stops.forEach(stop => {
                    initialTrackingCodes[route.id][stop.serviceOrder] = {};
                    if(stop.parts) {
                        stop.parts.forEach(part => {
                            initialTrackingCodes[route.id][stop.serviceOrder][part.code] = part.trackingCode || "";
                        });
                    }
                });
            });
            setTrackingCodes(initialTrackingCodes);

        } catch (error) {
            console.error("Error fetching data:", error);
            toast({ variant: "destructive", title: "Erro ao buscar dados", description: "Não foi possível carregar os dados." });
        } finally {
            setIsLoading(false);
        }
    };

    useEffect(() => {
        fetchAllData();
    }, [toast, activeUnidadeId]);

    const filteredRoutes = useMemo(() => {
        return allRoutes.filter(route => {
             if (!filterText) return true;
            const filterLower = filterText.toLowerCase();

            if (matchesRouteCode(filterText, route) || (route.name || "").toLowerCase().includes(filterLower)) return true;

            return route.stops.some(stop =>
                stop.serviceOrder.toLowerCase().includes(filterLower) ||
                stop.consumerName.toLowerCase().includes(filterLower) ||
                stop.model.toLowerCase().includes(filterLower) ||
                (stop.parts || []).some(part => part.code.toLowerCase().includes(filterLower))
            );
        });
    }, [allRoutes, filterText]);

    const activeRoutes = useMemo(() => filteredRoutes.filter(r => r.isActive), [filteredRoutes]);
    const completedRoutes = useMemo(() => filteredRoutes.filter(r => !r.isActive), [filteredRoutes]);

    // Conferência de retorno: um código de rota (RT-…/ET-…) acha também as rotas com mais de 30 dias. Só quando o texto
    // tem cara de código, para um nome de cliente não puxar rota antiga à toa.
    const searchingByCode = /^\s*((rt|et)[-\s]?[0-9a-z]{3}|[0-9a-z]{4}-[0-9a-z]{0,4}\s*$)/i.test(filterText);
    const olderCodeMatches = useMemo(() => {
        if (!searchingByCode) return [];
        const shown = new Set(filteredRoutes.map(r => r.id));
        return (olderRoutes || []).filter(route => !shown.has(route.id) && matchesRouteCode(filterText, route)).slice(0, 10);
    }, [searchingByCode, olderRoutes, filteredRoutes, filterText]);
    // As OS dessas rotas antigas não vêm com as da tela: sem elas, toda peça apareceria como "Nova".
    const olderOrders = useRouteOrders(useMemo(() => orderNumbersOf(olderCodeMatches), [olderCodeMatches]));
    const summaryRoutes = useMemo(() => [...filteredRoutes, ...olderCodeMatches], [filteredRoutes, olderCodeMatches]);
    const summaryOrders = useMemo(
        () => (olderCodeMatches.length > 0 ? mergeOrders(serviceOrders, olderOrders.data) : serviceOrders),
        [olderCodeMatches, serviceOrders, olderOrders.data]
    );

    const handleTrackingCodeChange = (routeId: string, stopServiceOrder: string, partCode: string, value: string) => {
        setTrackingCodes(prev => ({
            ...prev,
            [routeId]: {
                ...prev[routeId],
                [stopServiceOrder]: {
                    ...prev[routeId]?.[stopServiceOrder],
                    [partCode]: value,
                },
            },
        }));
    };
    
    const handleSavePartTrackingCode = async (routeId: string, stopServiceOrder: string, partToUpdate: RoutePart) => {
        setIsSubmitting(true);
        try {
            // Lê a rota na hora e grava só este código: várias pessoas podem bipar a mesma rota ao mesmo tempo.
            const { route: fresh } = await routeService.patchPartTracking(routeId, [
                { serviceOrder: stopServiceOrder, partCode: partToUpdate.code, trackingCode: partToUpdate.trackingCode || "" },
            ]);

            // Atualiza a tela com a versão que ficou (inclui o que outras pessoas biparam)
            setAllRoutes(prevRoutes => prevRoutes.map(route =>
                route.id === routeId ? { ...route, stops: activeStops(fresh.stops) } : route
            ));
            setTrackingCodes(prev => ({ ...prev, [routeId]: mergeServerCodes(prev[routeId] || {}, fresh) }));

            toast({ title: "Código de rastreio salvo!", description: `Rastreio para a peça ${partToUpdate.code} salvo.` });

        } catch (error) {
            console.error("Error saving part tracking code:", error);
            toast({ variant: "destructive", title: "Erro ao salvar", description: "Não foi possível salvar o código de rastreio da peça." });
        } finally {
            setIsSubmitting(false);
        }
    };


    // Mostra na hora o que as outras pessoas bipam nas rotas ativas (a cada 10s), sem mexer no que
    // esta pessoa está digitando: campo preenchido aqui vence, vazio recebe o valor do banco.
    useEffect(() => {
        const timer = setInterval(async () => {
            if (document.hidden || isSubmitting) return;
            try {
                const active = await routeService.getActiveRoutes(activeUnidadeId);
                const byId = new Map(active.map(r => [r.id, r]));
                setAllRoutes(prev => prev.map(r => {
                    const fresh = byId.get(r.id);
                    return fresh ? { ...r, stops: activeStops(fresh.stops) } : r;
                }));
                setTrackingCodes(prev => {
                    const next = { ...prev };
                    active.forEach(r => { if (next[r.id]) next[r.id] = mergeServerCodes(next[r.id], r); });
                    return next;
                });
            } catch { /* sem sinal: tenta no próximo ciclo */ }
        }, 10000);
        return () => clearInterval(timer);
    }, [activeUnidadeId, isSubmitting]);

    const handleSaveChanges = async (routeId: string) => {
        setIsSubmitting(true);
        try {
            const routeToUpdate = allRoutes.find(r => r.id === routeId);
            if (!routeToUpdate) {
                toast({ variant: "destructive", title: "Erro", description: "Rota não encontrada." });
                return;
            }

            // Só grava o que esta tela tem preenchido, sobre a versão atual do banco: não desfaz o que outras pessoas biparam.
            const { route: fresh, written } = await routeService.patchPartTracking(routeId, entriesFromCodes(trackingCodes[routeId] || {}));

            setAllRoutes(prev => prev.map(r => (r.id === routeId ? { ...r, stops: activeStops(fresh.stops) } : r)));
            setTrackingCodes(prev => ({ ...prev, [routeId]: mergeServerCodes(prev[routeId] || {}, fresh) }));
            toast({
                title: "Códigos de rastreio salvos!",
                description: written > 0 ? `${written} peça(s) da rota ${routeToUpdate.name} atualizada(s).` : "Nada novo para salvar.",
            });
        } catch (error) {
            console.error("Error saving tracking codes:", error);
            toast({ variant: "destructive", title: "Erro ao salvar", description: "Não foi possível salvar os códigos de rastreio." });
        } finally {
            setIsSubmitting(false);
        }
    };

    const handleGeneratePdf = async (route: Route) => {
        if (loadingHistory || loadingOrders) {
            toast({ title: "Carregando o histórico de rotas", description: "Aguarde alguns segundos e gere o PDF de novo: os avisos de peça que já saiu dependem dele." });
            return;
        }
        const jsPDF = await loadJsPdf();
        const doc = new jsPDF();
        const pageWidth = doc.internal.pageSize.getWidth();
        const pageHeight = doc.internal.pageSize.getHeight();
        const marginX = 14;

        // Paleta SmartOS
        const ink = { r: 11, g: 20, b: 32 };
        const teal = { r: 23, g: 233, b: 176 };
        const muted = { r: 120, g: 128, b: 140 };

        // ── Faixa de cabeçalho (clara, economiza tinta na impressão) ──
        doc.setFillColor(244, 246, 249); // cinza claro (paper)
        doc.rect(0, 0, pageWidth, 24, 'F');
        // Linha de destaque teal no rodapé da faixa (mantém a marca sem fundo escuro)
        doc.setFillColor(teal.r, teal.g, teal.b);
        doc.rect(0, 24, pageWidth, 0.8, 'F');
        doc.setFont('helvetica', 'bold');
        doc.setFontSize(8);
        doc.setTextColor(muted.r, muted.g, muted.b);
        doc.text('SMARTOS', marginX, 10);
        doc.setFontSize(15);
        doc.setTextColor(ink.r, ink.g, ink.b);
        doc.text('Extrato de Peças', marginX, 18);
        // Código único da rota, no canto direito do cabeçalho (para achar a rota depois pela busca).
        doc.setFont('helvetica', 'normal');
        doc.setFontSize(7);
        doc.setTextColor(muted.r, muted.g, muted.b);
        doc.text('CÓDIGO DA ROTA', pageWidth - marginX, 10, { align: 'right' });
        doc.setFont('courier', 'bold');
        doc.setFontSize(12);
        doc.setTextColor(ink.r, ink.g, ink.b);
        doc.text(routeCode(route), pageWidth - marginX, 17, { align: 'right' });

        // ── Nome da rota (com quebra, evita cortar no fim da página) ──
        doc.setTextColor(ink.r, ink.g, ink.b);
        doc.setFontSize(11);
        doc.setFont('helvetica', 'bold');
        const nameLines = doc.splitTextToSize(route.name, pageWidth - marginX * 2) as string[];
        doc.text(nameLines, marginX, 34);
        let cursorY = 34 + nameLines.length * 5.5 + 2;

        // ── Linha de metadados ──
        const createdAtDate = new Date(route.createdAt);
        const departureDate = route.departureDate ? new Date(route.departureDate) : null;
        const totalParts = route.stops.reduce(
            (sum, s) => sum + (s.parts?.reduce((a, p) => a + (p.quantity || 0), 0) || 0),
            0
        );
        const metaItems: [string, string][] = [
            ['Técnico', route.technicianName || '—'],
            ['Condutor', route.driverName || '—'],
            ['Criada em', createdAtDate.toLocaleDateString('pt-BR')],
            ['Saída', departureDate ? departureDate.toLocaleDateString('pt-BR') : '—'],
            ['Total de itens', String(totalParts)],
        ];
        const colWidth = (pageWidth - marginX * 2) / metaItems.length;
        metaItems.forEach(([label, value], i) => {
            const mx = marginX + i * colWidth;
            doc.setFontSize(7.5);
            doc.setFont('helvetica', 'normal');
            doc.setTextColor(muted.r, muted.g, muted.b);
            doc.text(label.toUpperCase(), mx, cursorY);
            doc.setFontSize(9.5);
            doc.setFont('helvetica', 'bold');
            doc.setTextColor(ink.r, ink.g, ink.b);
            const valLines = doc.splitTextToSize(value, colWidth - 4) as string[];
            doc.text(valLines[0], mx, cursorY + 5);
        });
        cursorY += 11;

        type Row = any[];
        const tableBody: Row[] = [];
        let priorCount = 0;
        let sentElsewhereCount = 0;
        let extraElsewhereCount = 0;

        route.stops.forEach(stop => {
            if (stop.parts && stop.parts.length > 0) {
                // O que esta OS já levou em OUTRAS rotas de entrega: peças já enviadas e peças que só foram lá.
                const other = getOtherDelivery(route, stop.serviceOrder);
                const extra = extraPartsOf(other);
                const noteLines: string[] = [];
                const sentLines = stop.parts
                    .map(p => ({ p, d: sentBeforeOf(other, p.code)?.before }))
                    .filter((x): x is { p: typeof x.p; d: NonNullable<typeof x.d> } => !!x.d)
                    .map(x => `${x.p.code} (${x.d.routeName}, ${x.d.routeDate.toLocaleDateString('pt-BR', { day: '2-digit', month: '2-digit' })}, rastreio ${x.d.trackingCode})`);
                if (sentLines.length > 0) noteLines.push('JÁ ENVIADA em outra rota de entrega: ' + sentLines.join('; '));
                if (extra.length > 0) noteLines.push('Também em outra rota de entrega (não está nesta): ' + extra.map(d => d.code + (d.before ? ` (${d.before.routeName}, rastreio ${d.before.trackingCode})` : '')).join('; '));
                const hasNote = noteLines.length > 0;
                sentElsewhereCount += sentLines.length;
                extraElsewhereCount += extra.length;
                const rowSpan = stop.parts.length + (hasNote ? 1 : 0);
                stop.parts.forEach((part, partIndex) => {
                    const trackingCode = trackingCodes[route.id]?.[stop.serviceOrder]?.[part.code] || part.trackingCode || "";
                    // Peça que já saiu para esta mesma OS em outra rota: avisa na própria célula da
                    // peça (vermelho = pode já estar separada; âmbar = saiu mas já foi usada).
                    const prior = describePriorDispatches(getPriorDispatches(route, stop.serviceOrder, part.code));
                    if (prior) priorCount++;
                    // Já enviada em outra rota de entrega (sem "JÁ SAIU" da mesma peça): selo vermelho com a data do envio.
                    const sentBefore = !prior ? sentBeforeOf(other, part.code)?.before : undefined;
                    // O código fica normal; a segunda linha é só espaço reservado - o selo (etiqueta
                    // colorida) é desenhado ali por didDrawCell, pra separar bem código e aviso.
                    const partCell: any = prior
                        ? {
                            content: `${part.code}\n `,
                            badge: { text: prior.short, used: prior.allUsed },
                            styles: { fillColor: prior.allUsed ? [255, 251, 235] : [254, 242, 242], textColor: [ink.r, ink.g, ink.b], fontStyle: 'bold' },
                        }
                        : sentBefore
                            ? {
                                content: `${part.code}\n `,
                                badge: { text: `JÁ ENVIADA ${sentBefore.routeDate.toLocaleDateString('pt-BR', { day: '2-digit', month: '2-digit' })}`, used: false },
                                styles: { fillColor: [254, 242, 242], textColor: [ink.r, ink.g, ink.b], fontStyle: 'bold' },
                            }
                            : part.code;
                    if (partIndex === 0) {
                        tableBody.push([
                            { content: stop.serviceOrder, rowSpan, styles: { valign: 'middle', fontStyle: 'bold' } },
                            { content: stop.model || '—', rowSpan, styles: { valign: 'middle' } },
                            partCell,
                            { content: String(part.quantity), styles: { halign: 'center' } },
                            trackingCode || '—',
                        ]);
                    } else {
                        tableBody.push([partCell, { content: String(part.quantity), styles: { halign: 'center' } }, trackingCode || '—']);
                    }
                });
                // Linha de aviso embaixo das peças da OS (ocupa as colunas Peça, Qtd e Rastreio).
                if (hasNote) {
                    tableBody.push([{ content: noteLines.join('\n'), colSpan: 3, styles: { fontSize: 7.5, textColor: [3, 105, 161], fillColor: [240, 249, 255] } }]);
                }
            }
        });

        if (tableBody.length > 0) {
            (doc as any).autoTable({
                startY: cursorY,
                head: [['OS', 'Modelo', 'Peça', 'Qtd', 'Código de Rastreio']],
                body: tableBody,
                theme: 'grid',
                styles: { fontSize: 9, cellPadding: 2.5, textColor: [ink.r, ink.g, ink.b], lineColor: [0, 0, 0], lineWidth: 0.2 },
                headStyles: { fillColor: [teal.r, teal.g, teal.b], textColor: [ink.r, ink.g, ink.b], fontStyle: 'bold', fontSize: 9, lineColor: [0, 0, 0], lineWidth: 0.2 },
                alternateRowStyles: { fillColor: [246, 248, 250] },
                columnStyles: {
                    0: { cellWidth: 28 },
                    1: { cellWidth: 38 },
                    3: { cellWidth: 14, halign: 'center' },
                    4: { cellWidth: 44 },
                },
                // Selo "JÁ SAIU dd/mm" abaixo do código + barra lateral colorida na célula.
                didDrawCell: (data: any) => {
                    const badge = data.section === 'body' ? data.cell.raw?.badge : null;
                    if (!badge) return;
                    const [r, g, b] = badge.used ? [217, 119, 6] : [185, 28, 28];
                    // barra lateral
                    doc.setFillColor(r, g, b);
                    doc.rect(data.cell.x, data.cell.y, 1.4, data.cell.height, 'F');
                    // selo
                    doc.setFont('helvetica', 'bold');
                    doc.setFontSize(7);
                    const padX = 1.8;
                    const w = doc.getTextWidth(badge.text) + padX * 2;
                    const h = 4.2;
                    const x = data.cell.x + data.cell.padding('left') + 0.6;
                    const lineH = (9 * 1.15) / doc.internal.scaleFactor * 1.0;
                    const y = data.cell.y + data.cell.padding('top') + lineH + 0.9;
                    doc.setFillColor(r, g, b);
                    doc.roundedRect(x, y, w, h, 1, 1, 'F');
                    doc.setTextColor(255, 255, 255);
                    doc.text(badge.text, x + padX, y + 3);
                    // devolve o estilo padrão das próximas células
                    doc.setFont('helvetica', 'normal');
                    doc.setFontSize(9);
                    doc.setTextColor(ink.r, ink.g, ink.b);
                },
                margin: { left: marginX, right: marginX, bottom: 18 },
            });

            // Legenda das peças que já saíram antes (só quando há alguma).
            if (priorCount > 0) {
                const finalY = ((doc as any).lastAutoTable?.finalY ?? cursorY) + 6;
                if (finalY < pageHeight - 24) {
                    doc.setFont('helvetica', 'bold');
                    doc.setFontSize(8);
                    doc.setTextColor(185, 28, 28);
                    doc.text(`${priorCount} peça(s) já saíram para a mesma OS em outra rota:`, marginX, finalY);
                    doc.setFont('helvetica', 'normal');
                    doc.setTextColor(ink.r, ink.g, ink.b);
                    doc.text('Vermelho = sem uso registrado (confira se já está separada antes de separar de novo).', marginX, finalY + 4.5);
                    doc.text('Âmbar = saiu antes, mas já foi usada na visita (verificar o status dessa peça).', marginX, finalY + 9);
                }
            }

            // Legenda das peças ligadas a OUTRAS rotas de entrega (só quando há alguma).
            if (sentElsewhereCount + extraElsewhereCount > 0) {
                const y = ((doc as any).lastAutoTable?.finalY ?? cursorY) + 6 + (priorCount > 0 ? 14 : 0);
                if (y < pageHeight - 24) {
                    doc.setFont('helvetica', 'bold');
                    doc.setFontSize(8);
                    doc.setTextColor(3, 105, 161);
                    doc.text('Histórico em outras rotas de entrega:', marginX, y);
                    doc.setFont('helvetica', 'normal');
                    doc.setTextColor(ink.r, ink.g, ink.b);
                    if (sentElsewhereCount > 0) doc.text(`${sentElsewhereCount} peça(s) com selo vermelho JÁ ENVIADA: tem rastreio em outra rota de entrega, confira antes de separar de novo.`, marginX, y + 4.5);
                    if (extraElsewhereCount > 0) doc.text(`${extraElsewhereCount} peça(s) que a OS levou só em outra rota de entrega aparecem na linha azul abaixo da OS.`, marginX, y + (sentElsewhereCount > 0 ? 9 : 4.5));
                }
            }
        } else {
            doc.setFontSize(11);
            doc.setTextColor(muted.r, muted.g, muted.b);
            doc.text("Nenhuma peça encontrada para esta rota.", marginX, cursorY + 6);
        }

        // ── Rodapé em todas as páginas ──
        const totalPages = doc.getNumberOfPages();
        const now = new Date();
        const genStr = `Gerado em ${now.toLocaleDateString('pt-BR')} às ${now.toLocaleTimeString('pt-BR', { hour: '2-digit', minute: '2-digit' })}`;
        for (let p = 1; p <= totalPages; p++) {
            doc.setPage(p);
            doc.setDrawColor(230, 232, 236);
            doc.setLineWidth(0.2);
            doc.line(marginX, pageHeight - 12, pageWidth - marginX, pageHeight - 12);
            doc.setFont('helvetica', 'normal');
            doc.setFontSize(7.5);
            doc.setTextColor(muted.r, muted.g, muted.b);
            doc.text(genStr, marginX, pageHeight - 7);
            doc.text(`Página ${p} de ${totalPages}`, pageWidth - marginX, pageHeight - 7, { align: 'right' });
        }

        doc.save(`extrato-${route.name.replace(/\s+/g, '-')}.pdf`);
    };

    const handleOpenScanner = (target: { routeId: string, stopServiceOrder: string, partCode: string }) => {
        setScanTarget(target);
        setIsScannerOpen(true);
    };

    const handleShareLink = async (routeId: string, routeName: string) => {
        const url = `${window.location.origin}/mobile-conference/${routeId}`;
        try {
            await navigator.clipboard.writeText(url);
            toast({ title: "Link copiado!", description: `Compartilhe com o técnico da rota "${routeName}" para conferir só as peças dela.` });
        } catch {
            toast({ title: "Link da conferência", description: url });
        }
    };
    
    const handleScanSuccess = (decodedText: string) => {
        if (scanTarget) {
            const { routeId, stopServiceOrder, partCode } = scanTarget;
            handleTrackingCodeChange(routeId, stopServiceOrder, partCode, decodedText);
        }
        setIsScannerOpen(false);
        setScanTarget(null);
        toast({ title: "Código lido com sucesso!", description: "O código de rastreio foi preenchido." });
    };

    return (
        <>
            <div className="flex flex-col gap-6 p-4 sm:p-6">
                <div className="flex items-center justify-between">
                    <h1 className="text-2xl font-bold">Conferência de Peças</h1>
                </div>

                <Card>
                    <CardHeader>
                        <CardTitle>Filtro Geral</CardTitle>
                    </CardHeader>
                    <CardContent>
                        <div className="space-y-2">
                            <Label htmlFor="os-filter">Pesquisar por OS, Cliente, Modelo, Peça ou código da rota (RT-…)</Label>
                            <div className="relative">
                                <Search className="absolute left-2.5 top-2.5 h-4 w-4 text-muted-foreground" />
                                <Input 
                                    id="os-filter"
                                    placeholder="Digite para filtrar (ex.: OS, peça ou RT-3F9A-2C1B)..."
                                    value={filterText}
                                    onChange={(e) => setFilterText(e.target.value)}
                                    className="pl-8"
                                />
                            </div>
                        </div>
                    </CardContent>
                </Card>

                {loadingHistory && <p className="text-xs text-muted-foreground">Carregando rotas antigas: os avisos de peça que já saiu ainda podem estar incompletos.</p>}
                {errHistory && (
                    <p className="text-sm font-semibold text-destructive">
                        Não foi possível carregar as rotas antigas: avisos de peça que já saiu estão incompletos.{" "}
                        <button type="button" className="underline" onClick={() => void retryHistory()}>Tentar de novo</button>
                    </p>
                )}

                {isLoading || isContextLoading ? (
                    <p className="text-center text-muted-foreground py-10">Carregando rotas...</p>
                ) : (
                    <Tabs defaultValue="active">
                        <TabsList className="grid w-full grid-cols-2 sm:grid-cols-3 lg:grid-cols-5 h-auto gap-2 bg-transparent p-0 mb-4 sm:mb-0 sm:bg-muted sm:p-1 hover:bg-transparent">
                            <TabsTrigger value="search">
                                <Search className="mr-2 h-4 w-4" /> Buscar OS em Rotas
                            </TabsTrigger>
                            <TabsTrigger value="active">Rastreio (Ativas)</TabsTrigger>
                            <TabsTrigger value="history">Rastreio (Concluídas)</TabsTrigger>
                            <TabsTrigger value="summary">
                                <FileBarChart2 className="mr-2 h-4 w-4" /> Conferência de Retorno
                            </TabsTrigger>
                             <TabsTrigger value="mobile">
                                <Smartphone className="mr-2 h-4 w-4" /> Conferência Mobile
                            </TabsTrigger>
                        </TabsList>
                        <TabsContent value="search" className="mt-6">
                            <OsRouteSearch />
                        </TabsContent>
                        <TabsContent value="active" className="mt-6">
                            <RouteList
                                routes={activeRoutes}
                                onSaveChanges={handleSaveChanges}
                                onSavePart={handleSavePartTrackingCode}
                                isSubmitting={isSubmitting}
                                trackingCodes={trackingCodes}
                                onTrackingCodeChange={handleTrackingCodeChange}
                                onGeneratePdf={handleGeneratePdf}
                                getPriorDispatches={getPriorDispatches}
                                getOtherDelivery={getOtherDelivery}
                                onOpenScanner={handleOpenScanner}
                                onShareLink={handleShareLink}
                                externalFilter={filterText}
                            />
                        </TabsContent>
                        <TabsContent value="history" className="mt-6">
                            <RouteList
                                routes={completedRoutes}
                                onSavePart={handleSavePartTrackingCode}
                                isSubmitting={isSubmitting}
                                trackingCodes={trackingCodes}
                                onTrackingCodeChange={handleTrackingCodeChange}
                                onGeneratePdf={handleGeneratePdf}
                                getPriorDispatches={getPriorDispatches}
                                getOtherDelivery={getOtherDelivery}
                                onOpenScanner={handleOpenScanner}
                                onShareLink={handleShareLink}
                                externalFilter={filterText}
                                isHistory={true}
                            />
                        </TabsContent>
                         <TabsContent value="summary" className="mt-6">
                           <MonthlyPartsSummary routes={allRoutes} />
                           {searchingByCode && loadingHistory && (
                               <p className="mb-3 text-xs text-muted-foreground">Procurando o código também nas rotas com mais de 30 dias…</p>
                           )}
                           {olderCodeMatches.length > 0 && olderOrders.isError ? (
                               <p className="py-10 text-center text-sm font-semibold text-destructive">Achei a rota, mas não foi possível carregar as OS dela. Recarregue a página e tente de novo.</p>
                           ) : olderCodeMatches.length > 0 && olderOrders.isUpdating ? (
                               <p className="py-10 text-center text-muted-foreground">Carregando as OS da rota…</p>
                           ) : (
                               <PartsSummary routes={summaryRoutes} serviceOrders={summaryOrders} />
                           )}
                        </TabsContent>
                        <TabsContent value="mobile" className="mt-6">
                            <Card>
                                <CardHeader>
                                    <CardTitle className="flex items-center gap-2">
                                        <Smartphone className="h-5 w-5" />
                                        Acessar Conferência Mobile
                                    </CardTitle>
                                    <CardDescription>
                                        Use o link abaixo para abrir a interface de conferência otimizada para dispositivos móveis em uma nova aba.
                                    </CardDescription>
                                </CardHeader>
                                <CardContent>
                                    <Button asChild>
                                        <Link href="/mobile-conference" target="_blank" rel="noopener noreferrer">
                                            Abrir Conferência Mobile
                                        </Link>
                                    </Button>
                                </CardContent>
                            </Card>
                        </TabsContent>
                    </Tabs>
                )}
            </div>
            
            <ScannerDialog 
                isOpen={isScannerOpen} 
                mode="tracking"
                onClose={() => setIsScannerOpen(false)}
                onScanSuccess={handleScanSuccess}
            />
        </>
    );
}


    