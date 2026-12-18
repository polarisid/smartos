

"use client";

import { Fragment, useState, useEffect, useMemo, useCallback, useRef } from "react";
import { Button } from "@/components/ui/button";
import { Card, CardHeader, CardTitle, CardDescription, CardContent, CardFooter } from "@/components/ui/card";
import { Dialog, DialogContent, DialogHeader, DialogTitle, DialogDescription, DialogTrigger, DialogFooter } from "@/components/ui/dialog";
import { Phone, MessageSquare, ChevronRight } from "lucide-react";import {
  AlertDialog,
  AlertDialogAction,
  AlertDialogCancel,
  AlertDialogContent,
  AlertDialogDescription,
  AlertDialogFooter,
  AlertDialogHeader,
  AlertDialogTitle,
} from "@/components/ui/alert-dialog";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { PlusCircle, Save, Trash2, Eye, CheckCircle, ChevronDown, Calendar as CalendarIcon, Edit, Users, Truck, Package, PackageOpen, Copy, ArrowUp, ArrowDown, ArrowUpDown, FileDown, Loader2, ArrowRightLeft, MapPin, Zap, Rocket, Columns2, Search, X, Plus, RotateCcw } from "lucide-react";
import { Textarea } from "@/components/ui/textarea";
import { Table, TableBody, TableCell, TableHead, TableHeader, TableRow } from "@/components/ui/table";
import { routeService, RouteConflictError } from "@/services/supabase/routeService";
import { useRoutePresence } from "@/hooks/useRoutePresence";
import { mergeStops, mergeRouteFields, sameValue } from "@/lib/routeMerge";
import { driverService } from "@/services/supabase/driverService";
import { useToast } from "@/hooks/use-toast";
import { useTechnicians, useActiveRoutes, useDraftRoutes, useRouteSearch } from "@/hooks/queries";
import { buildOpenRouteIndex } from "@/lib/duplicateOrders";
import { useAuth } from "@/context/AuthContext";
import { useQuery, useQueryClient } from "@tanstack/react-query";
import { type Route, type RouteStop, type ServiceOrder, type Technician, type RoutePart, type Driver, type RoutePoint } from "@/lib/data";
import { RoutePlanningPanel } from "@/components/routes/RoutePlanningPanel";
import { RouteLivePlan } from "@/components/routes/RouteLivePlan";
import { RouteHistory } from "@/components/routes/RouteHistory";
import { RouteDelayBadge } from "@/components/routes/RouteDelayBadge";
import { formatDuration as formatPlanDuration } from "@/lib/routePlanning";
import { configService } from "@/services/supabase/configService";
import { DEFAULT_PLANNING_PARAMS, isRouteInProgress, simulateRoutePlan, withWeekendWork, type PlanningParams } from "@/lib/routePlanning";
import { tagStopsWithZipMismatch } from "@/lib/geocode";
import { optimizeRouteStopsAsync } from "@/lib/routeOptimizer";
import { fetchLegDistancesAndDurations, fetchDurationMatrixMin } from "@/lib/routeLegs";
import { routeCode, matchesRouteCode, matchesRouteQuery } from "@/lib/routeCode";
import { reconstructRouteText } from "@/lib/routeText";
import { RouteCodeTag } from "@/components/routes/RouteCodeTag";
import { RoutesListView } from "@/components/routes/RoutesListView";
import { DuplicateOrdersNotice } from "@/components/routes/DuplicateOrdersNotice";
import { RouteRemindersNotice } from "@/components/routes/RouteRemindersNotice";
import { ReallocatedHint } from "@/components/routes/ReallocatedHint";
import { formatLegTempo, copyRouteEmailToClipboard } from "@/lib/emailExport";
import { Skeleton } from "@/components/ui/skeleton";
import { Switch } from "@/components/ui/switch";
import { Badge } from "@/components/ui/badge";
import { RouteReminders } from "@/components/routes/RouteReminders";
import { Collapsible, CollapsibleContent, CollapsibleTrigger } from "@/components/ui/collapsible";
import { cn } from "@/lib/utils";
import { Popover, PopoverTrigger, PopoverContent } from "@/components/ui/popover";
import { Calendar } from "@/components/ui/calendar";
import { format, isAfter, subDays, getISOWeek } from "date-fns";
import { ptBR } from "date-fns/locale";
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from "@/components/ui/select";
import { Tabs, TabsContent, TabsList, TabsTrigger } from "@/components/ui/tabs";
import React from "react";
import { Progress } from "@/components/ui/progress";
import { triggerWebhook } from "@/lib/webhook";
import { dropStaleReallocated, putStopBack, matchStopsByOrder, reallocationTargets, stopVisitDay, wasReallocatedInto } from "@/lib/routeStops";
import { SendConfirmationButton } from "@/components/routes/SendConfirmationButton";
import { BulkConfirmationButton } from "@/components/routes/BulkConfirmationButton";
import { cycleMessageStatus, markMessageSent, messageStatusOf } from "@/lib/routeConfirmation";
import { Wand2 } from "lucide-react";
import dynamic from "next/dynamic";
import { Clock, Map as MapIcon, List, History, HelpCircle, AlarmClock } from "lucide-react";
import { GripVertical } from "lucide-react";
import { deliveryOutcome, osSinceMs } from "@/lib/deliveryHistory";
import { ListSkeleton } from "@/components/ui/list-skeleton";
import { LoadingSteps, ROUTE_OPTIMIZE_STEPS } from "@/components/motion/LoadingSteps";
import { useRouteOrders } from "@/hooks/useRouteOrders";
import { mergeOrders, orderNumbersOf } from "@/lib/orderScope";
import { serviceOrderService } from "@/services/supabase/serviceOrderService";
import { useOpenedOnce } from "@/hooks/useOpenedOnce";
import { WindowLoading } from "@/components/WindowLoading";
import { useSearchHandoff } from "@/lib/searchHandoff";

// Só baixa o código desta janela quando ela for aberta.
const RouteCreationWizard = dynamic(() => import("@/components/routes/RouteCreationWizard").then(m => m.RouteCreationWizard), { ssr: false, loading: () => <WindowLoading /> });
// Só baixa o código desta janela quando ela for aberta.
const RouteSplitPlannerWizard = dynamic(() => import("@/components/routes/RouteSplitPlannerWizard").then(m => m.RouteSplitPlannerWizard), { ssr: false, loading: () => <WindowLoading /> });
const DynamicalRouteMap = dynamic(() => import('@/components/RouteMap'), { ssr: false });


function parseRouteText(text: string): RouteStop[] {
    if (!text.trim()) return [];

    const lines = text.trim().replace(/\r\n/g, '\n').split('\n');
    const headerLine = lines.shift()?.trim();
    if (!headerLine) return [];
    
    const hasTabs = headerLine.includes('\t');
    const getColumns = (line: string) => {
        if (hasTabs) {
            return line.split('\t').map(cell => cell.trim().replace(/ {2,}/g, ' '));
        } else {
            return line.replace(/[\s\t]{2,}/g, '\t').split('\t').map(cell => cell.trim());
        }
    };

    const headers = getColumns(headerLine).map(h => h.toLowerCase());
    
    const getIndex = (names: string | string[]) => {
        const nameList = Array.isArray(names) ? names : [names];
        for (const n of nameList) {
            const index = headers.indexOf(n.toLowerCase());
            if (index !== -1) return index;
        }
        for (const n of nameList) {
            const index = headers.findIndex(h => h.includes(n.toLowerCase()));
            if (index !== -1) return index;
        }
        return -1;
    };

    const headerIndices = {
        soNro: getIndex(['so nro.', 'so nro', 'ordem de servico', 'os', 'nro os', 'so']),
        ascJobNo: getIndex(['asc job no.', 'asc job no', 'asc job']),
        consumerName: getIndex(['nome consumidor', 'consumidor', 'cliente', 'nome cliente']),
        city: getIndex(['cidade', 'city']),
        neighborhood: getIndex(['bairro', 'bairro/distrito']),
        state: getIndex(['uf', 'estado', 'st']),
        zipCode: getIndex(['cep', 'codigo postal', 'zip', 'zip code', 'zipcode']),
        model: getIndex(['modelo', 'model']),
        turn: getIndex(['turno', 'turno atendimento', 'turno atend.', 'periodo', 'período', 'horario', 'horário']),
        tat: getIndex(['tat']),
        requestDate: getIndex(['data de solicitação', 'data solicitacao', 'data sol']),
        firstVisitDate: getIndex(['1st visit date', 'primeira visita', 'data visita', 'agendamento']),
        ts: getIndex(['ts']),
        warrantyType: getIndex(['ow/lp', 'garantia', 'tipo garantia']),
        productType: getIndex(['spd', 'produto', 'tipo produto']),
        statusComment: getIndex(['status comment', 'status', 'comentario']),
    };
    
    const partColumns: { codeIndex: number; qtyIndex?: number; descIndex?: number }[] = [];
    headers.forEach((header, index) => {
        const cleanHeader = header.replace(/[^a-z0-9]/g, '');
        const isCodHeader = cleanHeader.startsWith('cod') || cleanHeader.startsWith('codigo');

        if (isCodHeader) {
            const codeIndex = index;
            let qtyIndex: number | undefined = undefined;
            let descIndex: number | undefined = undefined;

            for (let offset = 1; offset <= 3; offset++) {
                const nextHeader = (headers[index + offset] || '').toLowerCase().replace(/[^a-z0-9]/g, '');
                if (!nextHeader) break;

                if (nextHeader.startsWith('desc')) {
                    descIndex = index + offset;
                } else if (nextHeader.startsWith('qtd') || nextHeader.startsWith('quant')) {
                    qtyIndex = index + offset;
                }
            }

            partColumns.push({ codeIndex, qtyIndex, descIndex });
        }
    });

    return lines.map(line => {
        const columns = getColumns(line);

        const serviceOrder = headerIndices.soNro !== -1 ? columns[headerIndices.soNro]?.trim() : columns[0]?.trim();
        if (!serviceOrder || serviceOrder.toLowerCase().includes('so nro')) {
            return null;
        }

        const parts: RoutePart[] = [];
        partColumns.forEach(pc => {
            const code = columns[pc.codeIndex]?.trim();
            if (!code) return;

            let quantity = 1;
            if (pc.qtyIndex !== undefined) {
                const quantityStr = columns[pc.qtyIndex]?.trim();
                if (quantityStr) {
                    const parsedQty = parseInt(quantityStr, 10);
                    if (!isNaN(parsedQty) && parsedQty > 0) {
                        quantity = parsedQty;
                    }
                }
            }

            const description = pc.descIndex !== undefined ? (columns[pc.descIndex]?.trim() || '') : '';

            if (!parts.some(p => p.code === code)) {
                parts.push({
                    code: code,
                    description: description,
                    quantity: quantity,
                    trackingCode: ''
                });
            }
        });
        
        return {
            serviceOrder: serviceOrder,
            ascJobNumber: headerIndices.ascJobNo !== -1 ? (columns[headerIndices.ascJobNo]?.trim() || '') : '',
            consumerName: headerIndices.consumerName !== -1 ? (columns[headerIndices.consumerName]?.trim() || '') : '',
            city: headerIndices.city !== -1 ? (columns[headerIndices.city]?.trim() || '') : '',
            neighborhood: headerIndices.neighborhood !== -1 ? (columns[headerIndices.neighborhood]?.trim() || '') : '',
            state: headerIndices.state !== -1 ? (columns[headerIndices.state]?.trim() || '') : '',
            zipCode: headerIndices.zipCode !== -1 ? (columns[headerIndices.zipCode]?.trim() || '') : '',
            model: headerIndices.model !== -1 ? (columns[headerIndices.model]?.trim() || '') : '',
            turn: headerIndices.turn !== -1 ? (columns[headerIndices.turn]?.trim() || '') : '',
            tat: headerIndices.tat !== -1 ? (columns[headerIndices.tat]?.trim() || '') : '',
            requestDate: headerIndices.requestDate !== -1 ? (columns[headerIndices.requestDate]?.trim() || '') : '',
            firstVisitDate: headerIndices.firstVisitDate !== -1 ? (columns[headerIndices.firstVisitDate]?.trim() || '') : '',
            ts: headerIndices.ts !== -1 ? (columns[headerIndices.ts]?.trim() || '') : '',
            warrantyType: headerIndices.warrantyType !== -1 ? (columns[headerIndices.warrantyType]?.trim() || '') : '',
            productType: headerIndices.productType !== -1 ? (columns[headerIndices.productType]?.trim() || '') : '',
            statusComment: headerIndices.statusComment !== -1 ? (columns[headerIndices.statusComment]?.trim() || '') : '',
            parts: parts,
            stopType: 'padrao' as const,
        } as RouteStop;
    }).filter((stop): stop is RouteStop => stop !== null);
}






// Campos simples da rota num formato comparável (usado na mescla de edição simultânea).
type RouteScalarFields = {
    name: string; departureDate: string | null; arrivalDate: string | null;
    routeType: string | null; licensePlate: string; technicianId: string | null; driverId: string;
};
const iso = (d?: Date | string | null) => (d ? new Date(d).toISOString() : null);
const scalarFieldsFromRoute = (r: Route): RouteScalarFields => ({
    name: r.name || "",
    departureDate: iso(r.departureDate),
    arrivalDate: iso(r.arrivalDate),
    routeType: r.routeType ?? null,
    licensePlate: r.licensePlate || "",
    technicianId: r.technicianId || null,
    driverId: r.driverId || "none",
});

function RouteForm({
    mode,
    isActive,
    onCancel,
    onRouteSaved,
    initialData,
    technicians,
    drivers,
}: {
    mode: 'add' | 'edit',
    isActive: boolean,
    onCancel: () => void,
    onRouteSaved: () => void,
    initialData?: Route | null,
    technicians: Technician[],
    drivers: Driver[],
}) {
    const { toast } = useToast();
    const { activeUnidadeId, appUser } = useAuth();
    const isMaster = appUser?.role === 'master';
    // Semana ISO atual (ex: "W27") - só entra no nome se a pessoa clicar no botão ao lado do campo.
    const currentWeekLabel = `W${String(getISOWeek(new Date())).padStart(2, "0")}`;
    // Em quais outras rotas abertas (ativas ou rascunho) cada OS da lista já está.
    const { data: openActive = [] } = useActiveRoutes();
    const { data: openDrafts = [] } = useDraftRoutes();
    const openRouteIndex = useMemo(() => buildOpenRouteIndex([...openActive, ...openDrafts]), [openActive, openDrafts]);
    const [routeName, setRouteName] = useState("");
    const [routeText, setRouteText] = useState("");
    const [isSubmitting, setIsSubmitting] = useState(false);
    const [departureDate, setDepartureDate] = useState<Date | undefined>();
    const [arrivalDate, setArrivalDate] = useState<Date | undefined>();
    const [routeType, setRouteType] = useState<'capital' | 'interior' | undefined>();
    const [licensePlate, setLicensePlate] = useState("");
    const [technicianId, setTechnicianId] = useState<string | undefined>();
    const [driverId, setDriverId] = useState<string | undefined>("none");
    const [parsedStops, setParsedStops] = useState<RouteStop[]>([]);
    // OS já lançadas para as paradas coladas/da rota em edição, de qualquer data.
    const { data: serviceOrders } = useRouteOrders(useMemo(() => orderNumbersOf([{ stops: parsedStops }, initialData]), [parsedStops, initialData]));
    const [previewViewTab, setPreviewViewTab] = useState<'list' | 'map' | 'split' | 'plan'>('list');
    // Saída/chegada próprias desta rota (opcionais; sem elas vale a base da unidade).
    // Edição simultânea: carimbo da rota como foi aberta + quem mais está com ela aberta.
    const knownUpdatedAtRef = useRef<string | null>(null);
    const autosaveChainRef = useRef<Promise<unknown>>(Promise.resolve());
    const autosavePendingRef = useRef(0);
    // Como a rota estava na última sincronização com o banco (base da mescla de 3 vias).
    const baseStopsRef = useRef<RouteStop[]>([]);
    const baseFieldsRef = useRef<RouteScalarFields | null>(null);
    const parsedStopsRef = useRef<RouteStop[]>([]);
    const mergeLatestRef = useRef<(latest: Route) => { changed: boolean; conflicts: number }>(() => ({ changed: false, conflicts: 0 }));
    const [conflict, setConflict] = useState<{ retry: () => Promise<void> } | null>(null);
    const [historyOpen, setHistoryOpen] = useState(false);
    const otherEditors = useRoutePresence(mode === 'edit' && isActive && initialData?.id && initialData.id !== 'draft' ? initialData.id : null, appUser ? { uid: appUser.uid, name: appUser.name } : null);
    const [startPoint, setStartPoint] = useState<RoutePoint | null>(null);
    const [endPoint, setEndPoint] = useState<RoutePoint | null>(null);
    const routeEndpoints = useMemo(() => ({ start: startPoint, end: endPoint }), [startPoint, endPoint]);
    const endpointsKey = `${startPoint?.lat},${startPoint?.lng}|${endPoint?.lat},${endPoint?.lng}`;

    // Selo "Novo!" da aba Planejamento: some depois que a pessoa abre a aba pela 1ª vez (neste navegador).
    const [planningSeen, setPlanningSeen] = useState(true);
    useEffect(() => {
        try { setPlanningSeen(localStorage.getItem("planningTabSeen") === "1"); } catch { setPlanningSeen(false); }
    }, []);
    const markPlanningSeen = () => {
        setPlanningSeen(true);
        try { localStorage.setItem("planningTabSeen", "1"); } catch { /* sem localStorage: o selo volta na próxima abertura */ }
    };

    // Hora de saída do 1º dia no modo planejamento ("" = início do expediente). Grava junto com a rota ao salvar.
    const [planningDepartureTime, setPlanningDepartureTime] = useState("");
    // Rota de ida e volta no mesmo dia (grava com a rota ao salvar).
    const [dailyReturn, setDailyReturn] = useState(false);

    // Tempos de atendimento por produto + expediente (modo planejamento).
    const queryClientForPlanning = useQueryClient();
    const planningQueryKey = useMemo(() => ["planning-params", appUser?.uid, activeUnidadeId], [appUser?.uid, activeUnidadeId]);
    const { data: planningParams = DEFAULT_PLANNING_PARAMS } = useQuery({
        queryKey: planningQueryKey,
        queryFn: () => configService.getPlanningParams(activeUnidadeId),
        enabled: !!appUser?.uid,
        staleTime: 5 * 60 * 1000,
    });
    const handleSavePlanningParams = async (p: PlanningParams) => {
        if (isMaster && !activeUnidadeId) {
            throw new Error("Escolha uma unidade no seletor no topo antes de salvar os tempos.");
        }
        await configService.setPlanningParams(p, activeUnidadeId);
        queryClientForPlanning.setQueryData(planningQueryKey, p);
        toast({ title: "Tempos salvos" });
    };
    const [legKm, setLegKm] = useState<number[]>([]);
    const [legDurationMin, setLegDurationMin] = useState<number[]>([]);
    const [legsLoading, setLegsLoading] = useState(false);

    // Chave estável com só a ordem/localização das paradas (ignora turno,
    // data, confirmações etc.) - evita recalcular o deslocamento (e piscar
    // "calculando...") toda vez que o usuário só muda turno/data de uma parada.
    const activeStops = useMemo(() => parsedStops.filter(s => !s.isReallocated), [parsedStops]);
    const stopsGeoKey = useMemo(
        () => activeStops.map(s => [s.serviceOrder, s.city, s.neighborhood, s.zipCode, s.addressDetails, s.avoidFerryToNext ? 'F' : ''].join('|')).join(';'),
        [activeStops]
    );

    // Tempo/distância real (OSRM) entre cada parada - usado tanto pelo selo de
    // deslocamento (aba "Lista + Mapa") quanto pelo traço de resumo por dia
    // (Lista). Só não calcula na aba "Mapa" sozinha, onde a lista nem aparece.
    // Paradas realocadas não entram no cálculo — não fazem parte do trajeto.
    useEffect(() => {
        if (previewViewTab === 'map') return;
        if (activeStops.length === 0) {
            setLegKm([]);
            setLegDurationMin([]);
            return;
        }
        let cancelled = false;
        setLegsLoading(true);
        fetchLegDistancesAndDurations(activeStops, 'Aracaju', activeUnidadeId, routeEndpoints)
            .then(r => {
                if (cancelled) return;
                setLegKm(r.km);
                setLegDurationMin(r.durationMin);
            })
            .catch(e => console.error("Falha ao calcular deslocamento entre paradas:", e))
            .finally(() => { if (!cancelled) setLegsLoading(false); });
        return () => { cancelled = true; };
        // eslint-disable-next-line react-hooks/exhaustive-deps
    }, [stopsGeoKey, previewViewTab, endpointsKey]);

    // Índice de cada parada dentro de legKm/legDurationMin, ignorando as
    // realocadas (que não fazem parte do trajeto calculado acima).
    const activeIndexByStop = useMemo(() => {
        let counter = -1;
        return parsedStops.map(s => s.isReallocated ? -1 : ++counter);
    }, [parsedStops]);

    // Traço de resumo (OS + km) exibido depois da última parada de cada dia -
    // agrupa por "Data da visita" (mesma lógica usada no assistente de Nova Rota).
    const daySummaryByServiceOrder = useMemo(() => {
        const map = new Map<string, { label: string; osCount: number; km: number; returnKm?: number; returnMin?: number }>();
        let dayStart = 0;
        activeStops.forEach((stop, i) => {
            const next = activeStops[i + 1];
            const dayEnds = !next || (next.firstVisitDate || "") !== (stop.firstVisitDate || "");
            if (dayEnds) {
                const km = legKm.slice(dayStart, i + 1).reduce((a, b) => (b !== undefined ? a + b : a), 0);
                map.set(stop.serviceOrder, {
                    label: stop.firstVisitDate?.trim() || "Sem data definida",
                    osCount: i - dayStart + 1,
                    km,
                    // Último dia: inclui o retorno até a base (ou ponto de chegada).
                    ...(!next && legKm[activeStops.length] !== undefined ? { returnKm: legKm[activeStops.length], returnMin: legDurationMin[activeStops.length] } : {}),
                });
                dayStart = i + 1;
            }
        });
        return map;
    }, [activeStops, legKm, legDurationMin]);

    const [expandedStops, setExpandedStops] = useState<Set<string>>(new Set());
    const toggleExpand = (so: string) => {
        setExpandedStops(prev => {
            const next = new Set(prev);
            next.has(so) ? next.delete(so) : next.add(so);
            return next;
        });
    };

    const [dragIndex, setDragIndex] = useState<number | null>(null);
    const [dragOverIndex, setDragOverIndex] = useState<number | null>(null);
    const handleReorder = (to: number) => {
        setParsedStops(cs => {
            if (dragIndex === null || dragIndex === to) return cs;
            const n = [...cs];
            const [moved] = n.splice(dragIndex, 1);
            n.splice(to, 0, moved);
            return n;
        });
        setDragIndex(null);
        setDragOverIndex(null);
    };

    // Paradas da pré-visualização (parsedStops, ainda sendo editadas) no
    // formato que o RouteMap espera - status fica sempre "todo" aqui, já que
    // isso é só um preview geográfico da edição atual, não o status real da OS.
    // O mapa separa o percurso por dia (simulação do planejamento), cada dia com sua cor, e dá pra ver um dia
    // por vez. Ida e volta no mesmo dia: base → paradas do dia → base; nas demais, o técnico dorme em campo.
    const DAY_COLORS = ['#2563eb', '#16a34a', '#d97706', '#9333ea', '#dc2626', '#0891b2', '#db2777', '#65a30d'];
    const [dayPlanInfo, setDayPlanInfo] = useState<{ daysBySO: Record<string, number>; days: { index: number; label: string; color: string }[] } | null>(null);
    const [mapDay, setMapDay] = useState<'all' | number>('all');
    useEffect(() => {
        if (activeStops.length === 0 || !(previewViewTab === 'map' || previewViewTab === 'split')) { setDayPlanInfo(null); return; }
        let cancelled = false;
        (async () => {
            try {
                const matrix = await fetchDurationMatrixMin(activeStops, 'Aracaju', activeUnidadeId, routeEndpoints);
                if (cancelled) return;
                const n = activeStops.length;
                const inProgress = mode === 'edit' && !!initialData && isRouteInProgress(initialData, serviceOrders);
                const simParams = inProgress ? withWeekendWork(planningParams) : planningParams;
                const legs = activeStops.map((_, i) => (i === 0 ? matrix[0][1] : matrix[i][i + 1]));
                legs.push(matrix[n][n + 1]);
                const plan = simulateRoutePlan(activeStops, legs, simParams, departureDate || new Date(), planningDepartureTime, dailyReturn ? {
                    fromBase: activeStops.map((_, i) => matrix[0][i + 1]),
                    toBase: activeStops.map((_, i) => matrix[i + 1][n + 1]),
                } : undefined);
                const daysBySO: Record<string, number> = {};
                plan.stops.forEach((p, k) => { daysBySO[activeStops[k].serviceOrder] = p.dayIndex; });
                setDayPlanInfo({
                    daysBySO,
                    days: plan.days.map(d => ({ index: d.dayIndex, label: 'Dia ' + (d.dayIndex + 1) + ' · ' + format(d.date, 'dd/MM'), color: DAY_COLORS[d.dayIndex % DAY_COLORS.length] })),
                });
            } catch (e) {
                console.error('Falha ao separar o mapa por dia:', e);
            }
        })();
        return () => { cancelled = true; };
        // eslint-disable-next-line react-hooks/exhaustive-deps
    }, [dailyReturn, stopsGeoKey, endpointsKey, previewViewTab, planningParams, departureDate, planningDepartureTime]);

    // Dia escolhido que deixou de existir (paradas mudaram): volta a mostrar todos.
    useEffect(() => {
        if (mapDay !== 'all' && dayPlanInfo && !dayPlanInfo.days.some(d => d.index === mapDay)) setMapDay('all');
    }, [dayPlanInfo, mapDay]);

    const previewMapStops = useMemo(() => {
        const previewRoute = {
            id: initialData?.id || 'draft',
            name: routeName || 'Nova Rota',
            technicianName: technicians.find(t => t.id === technicianId)?.name,
            stops: parsedStops,
            createdAt: initialData?.createdAt || new Date(),
            isActive: true,
            startPoint,
            endPoint,
        } as Route;
        if (dayPlanInfo && dayPlanInfo.days.length > 1) {
            return parsedStops
                .filter(s => !s.isReallocated && dayPlanInfo.daysBySO[s.serviceOrder] !== undefined && (mapDay === 'all' || dayPlanInfo.daysBySO[s.serviceOrder] === mapDay))
                .map(stop => {
                    const d = dayPlanInfo.daysBySO[stop.serviceOrder];
                    const info = dayPlanInfo.days.find(x => x.index === d);
                    const dayRoute = { ...previewRoute, id: previewRoute.id + '-d' + d, name: previewRoute.name + ' — ' + (info?.label || ('Dia ' + (d + 1))), mapColor: info?.color,
                        // Sem ida e volta: o dia 1 sai da base, os seguintes continuam de onde o técnico dormiu e só o último volta à base.
                        ...(dailyReturn ? {} : { mapChain: d === 0 ? 'first' : d === dayPlanInfo.days.length - 1 ? 'last' : 'middle' }) } as Route;
                    return { stop, route: dayRoute, status: 'todo' as const };
                });
        }
        return parsedStops.map(stop => ({ stop, route: previewRoute, status: 'todo' as const }));
    }, [parsedStops, routeName, technicianId, technicians, initialData, startPoint, endPoint, dailyReturn, dayPlanInfo, mapDay]);

    const [manualStopData, setManualStopData] = useState({
        serviceOrder: '',
        ascJobNumber: '',
        consumerName: '',
        city: '',
        neighborhood: '',
        model: '',
        ts: '',
        warrantyType: '',
        stopType: 'padrao' as 'padrao' | 'coleta' | 'entrega',
        collectionType: '' as 'reparo' | 'rma' | 'eco' | 'descarte' | '',
        addressDetails: '',
    });
    const [manualPartsText, setManualPartsText] = useState("");
    const [manualAddOpen, setManualAddOpen] = useState(false);
    const [appendText, setAppendText] = useState("");
    const [isOptimizing, setIsOptimizing] = useState(false);
    const [isCopyingEmail, setIsCopyingEmail] = useState(false);

    const routeDataModel = "SO Nro.\tASC Job No.\tNome Consumidor\tCidade\tBairro\tUF\tCEP\tModelo\tTURNO\tTAT\tData de Solicitação\t1st Visit Date\tTS\tOW/LP\tSPD\tStatus comment\tCOD\tDESCRICAO\tQTD\tCOD\tDESCRICAO\tQTD\tCOD\tDESCRICAO\tQTD\tCOD\tDESCRICAO\tQTD\tCOD\tDESCRICAO\tQTD\tCOD\tDESCRICAO\tQTD\tCOD\tDESCRICAO\tQTD\tCOD\tDESCRICAO\tQTD";

    const handleCopyModel = () => {
        navigator.clipboard.writeText(routeDataModel);
        toast({
            title: "Modelo copiado!",
            description: "O cabeçalho do modelo foi copiado para a área de transferência.",
        });
    };

    useEffect(() => {
        if (isActive) {
            if (mode === 'edit' && initialData) {
                setRouteName(initialData.name);
                const initialDeparture = initialData.departureDate || (initialData.isDraft ? initialData.plannedDate : undefined);
                setDepartureDate(initialDeparture ? new Date(initialDeparture) : undefined);
                setArrivalDate(initialData.arrivalDate ? new Date(initialData.arrivalDate) : undefined);
                setRouteType(initialData.routeType);
                setLicensePlate(initialData.licensePlate || "");
                setTechnicianId(initialData.technicianId || "");
                setDriverId(initialData.driverId || "none");
                knownUpdatedAtRef.current = initialData.updatedAt || null;
                // Mesma normalização que a tela aplica às paradas (senão pareceria "alteração minha").
                baseStopsRef.current = dropStaleReallocated(initialData.stops).map(s => ({ ...s, stopType: s.stopType || "padrao" }));
                baseFieldsRef.current = scalarFieldsFromRoute(initialData);
                setStartPoint(initialData.startPoint || null);
                setEndPoint(initialData.endPoint || null);
                setPlanningDepartureTime(initialData.departureTime || "");
                setDailyReturn(!!initialData.dailyReturn);
                const initialStops = dropStaleReallocated(initialData.stops).map(s => ({ ...s, stopType: s.stopType || 'padrao' }));
                setParsedStops(initialStops);
                tagStopsWithZipMismatch(initialStops).then(setParsedStops).catch(console.error);
                const initialText = reconstructRouteText(initialData.stops);
                setRouteText(initialText);
            } else {
                setRouteName("");
                setRouteText("");
                setDepartureDate(undefined);
                setArrivalDate(undefined);
                setRouteType(undefined);
                setLicensePlate("");
                setTechnicianId(undefined);
                setDriverId("none");
                setStartPoint(null);
                setEndPoint(null);
                setPlanningDepartureTime("");
                setDailyReturn(false);
                setParsedStops([]);
            }
            setExpandedStops(new Set());
        }
    }, [initialData, mode, isActive]);

    const handleRouteTextChange = async (text: string) => {
        setRouteText(text);
        const stopsFromText = parseRouteText(text);
        const currentStops = parsedStops;

        const updatedStops = stopsFromText.map(newStop => {
            const existingStop = currentStops.find(cs => cs.serviceOrder === newStop.serviceOrder);
            // Peças coladas de novo vêm sem rastreio (a planilha não tem essa coluna) -
            // casa por código com a parada já existente e mantém o rastreio já salvo.
            const mergedParts = (newStop.parts || []).map(newPart => {
                const existingPart = existingStop?.parts?.find(p => p.code === newPart.code);
                return existingPart
                    ? { ...existingPart, ...newPart, trackingCode: newPart.trackingCode ? newPart.trackingCode : (existingPart.trackingCode || '') }
                    : newPart;
            });
            return {
                ...newStop,
                stopType: existingStop?.stopType || 'padrao',
                addressDetails: existingStop?.addressDetails ?? newStop.addressDetails,
                collectionType: existingStop?.collectionType ?? newStop.collectionType,
                turn: newStop.turn || existingStop?.turn || '',
                // Preserva confirmações manuais (não vêm da planilha).
                estimatedMinutes: existingStop?.estimatedMinutes,
                etaStart: existingStop?.etaStart,
                // Escolha "evitar balsa" feita no mapa: colar a planilha de novo não pode zerar.
                avoidFerryToNext: existingStop?.avoidFerryToNext,
                confirmedByCall: existingStop?.confirmedByCall,
                confirmedByMessage: existingStop?.confirmedByMessage,
                messageStatus: existingStop?.messageStatus,
                parts: mergedParts,
            };
        });
        setParsedStops(updatedStops);
        setParsedStops(await tagStopsWithZipMismatch(updatedStops));
    };

    // Adiciona novas paradas coladas SEM tocar nas existentes (mantém confirmações).
    const handleAppendPastedStops = async () => {
        const parsed = parseRouteText(appendText);
        if (parsed.length === 0) {
            toast({ variant: "destructive", title: "Nada para adicionar", description: "Cole os dados no mesmo formato da planilha." });
            return;
        }
        const existingOs = new Set(parsedStops.filter(s => !s.isReallocated).map(s => s.serviceOrder));
        const additions = parsed
            .filter(p => p.serviceOrder && !existingOs.has(p.serviceOrder))
            .map(p => ({ ...p, stopType: p.stopType || 'padrao' as const }));
        if (additions.length === 0) {
            toast({ title: "Nenhuma parada nova", description: "Todas as OS coladas já estão na rota." });
            return;
        }
        const merged = additions.reduce((acc, a) => putStopBack(acc, a), parsedStops);
        const tagged = await tagStopsWithZipMismatch(merged);
        setParsedStops(tagged);
        setRouteText(reconstructRouteText(tagged)); // mantém o texto principal em sincronia
        setAppendText("");
        toast({ title: `${additions.length} parada(s) adicionada(s)`, description: "Revise e clique em Salvar Rota." });
    };

    // Otimiza a ordem das paradas pela distância real (OSRM), preservando os
    // objetos das paradas — portanto mantém confirmações, turnos, etc.
    const handleOptimizeRoute = async () => {
        if (parsedStops.length <= 1) return;
        setIsOptimizing(true);
        try {
            // Origem = base (Aracaju), de onde o técnico sai.
            const result = await optimizeRouteStopsAsync(parsedStops, 'Aracaju', activeUnidadeId, routeEndpoints);
            setParsedStops(result.stops);
            setRouteText(reconstructRouteText(result.stops));
            toast({ title: "Rota otimizada", description: result.summary });
        } catch (e) {
            console.error("Falha ao otimizar rota:", e);
            toast({ variant: "destructive", title: "Não foi possível otimizar", description: "Tente novamente em instantes." });
        } finally {
            setIsOptimizing(false);
        }
    };

    // Preferência de evitar balsa (ligada pelo mapa da pré-visualização) - grava
    // direto na parada de onde o trecho sai. Em rota já existente grava na hora (como as
    // confirmações); em rota nova vai junto ao salvar. Os tempos do Planejamento também a respeitam.
    const handleFerryPreferenceChange = (serviceOrder: string, avoid: boolean) => {
        applyStopChange(stops => stops.map(s => s.serviceOrder === serviceOrder ? { ...s, avoidFerryToNext: avoid } : s));
    };

    // Inverte o sentido da rota (última vira primeira).
    const handleInvertRoute = () => {
        if (parsedStops.length <= 1) return;
        const reversed = [...parsedStops].reverse();
        setParsedStops(reversed);
        setRouteText(reconstructRouteText(reversed));
    };

    // Copia a rota formatada (mesmo modelo da etapa de e-mail do assistente de
    // Nova Rota) direto daqui, sem precisar passar pelo assistente completo.
    const handleCopyEmail = async () => {
        setIsCopyingEmail(true);
        try {
            const technician = technicians.find(t => t.id === technicianId);
            const driver = drivers.find(d => d.id === driverId);
            const emailRoute: Route = {
                id: initialData?.id || '',
                name: routeName,
                technicianId: technicianId || '',
                technicianName: technician?.name,
                driverId: driverId || 'none',
                driverName: driver?.name,
                licensePlate,
                departureDate,
                arrivalDate,
                routeType,
                isActive: true,
                isDraft: false,
                isCanceled: false,
                createdAt: new Date(),
                stops: activeStops,
            } as Route;
            // Os km/tempos só eram calculados fora da aba "Mapa": no 1º clique em Copiar para e-mail eles ainda estavam
            // vazios e o e-mail saía com 0 km. Se faltam (ou estão desatualizados), calcula agora (usa o cache de rotas).
            let kms = legKm;
            let mins = legDurationMin;
            if (legsLoading || kms.length !== activeStops.length + 1 || mins.length !== activeStops.length + 1) {
                const computed = await fetchLegDistancesAndDurations(activeStops, 'Aracaju', activeUnidadeId, routeEndpoints);
                kms = computed.km;
                mins = computed.durationMin;
                setLegKm(computed.km);
                setLegDurationMin(computed.durationMin);
            }
            const totalKm = kms.reduce((a, b) => a + (b || 0), 0);
            const ok = await copyRouteEmailToClipboard({ route: emailRoute, legKm: kms, legDurationsMin: mins, totalKm });
            toast(ok
                ? { title: "E-mail copiado!", description: "Cole no seu cliente de e-mail." }
                : { variant: "destructive", title: "Não foi possível copiar", description: "Tente novamente." });
        } finally {
            setIsCopyingEmail(false);
        }
    };

    // Preview ao vivo do texto colado: separa o que é novo do que já está na rota.
    const appendPreview = useMemo(() => {
        const parsed = appendText.trim() ? parseRouteText(appendText) : [];
        const existing = new Set(parsedStops.map(s => s.serviceOrder));
        const news = parsed.filter(p => p.serviceOrder && !existing.has(p.serviceOrder));
        const dups = parsed.filter(p => p.serviceOrder && existing.has(p.serviceOrder));
        return { parsed, news, dups };
    }, [appendText, parsedStops]);

    const handleStopTypeChange = (index: number, type: 'padrao' | 'coleta' | 'entrega') => {
        setParsedStops(currentStops => {
            const newStops = [...currentStops];
            newStops[index].stopType = type;
            return newStops;
        });
    };

    const handleTurnChange = (index: number, value: string) => {
        setParsedStops(currentStops => {
            const newStops = [...currentStops];
            newStops[index].turn = value;
            return newStops;
        });
    };

    const handleDateChange = (index: number, value: string) => {
        setParsedStops(currentStops => {
            const newStops = [...currentStops];
            newStops[index].firstVisitDate = value;
            return newStops;
        });
    };

    const handleObservationsChange = (index: number, value: string) => {
        setParsedStops(currentStops => {
            const newStops = [...currentStops];
            newStops[index].observations = value;
            return newStops;
        });
    };

    const handlePartChange = (stopIndex: number, partIndex: number, field: 'code' | 'quantity', value: string) => {
        setParsedStops(currentStops => {
            const newStops = [...currentStops];
            const parts = [...(newStops[stopIndex].parts || [])];
            parts[partIndex] = {
                ...parts[partIndex],
                [field]: field === 'quantity' ? Math.max(1, parseInt(value, 10) || 1) : value,
            };
            newStops[stopIndex].parts = parts;
            return newStops;
        });
    };

    const handleAddPart = (stopIndex: number) => {
        setParsedStops(currentStops => {
            const newStops = [...currentStops];
            newStops[stopIndex].parts = [...(newStops[stopIndex].parts || []), { code: '', description: '', quantity: 1 }];
            return newStops;
        });
    };

    const handleRemovePart = (stopIndex: number, partIndex: number) => {
        setParsedStops(currentStops => {
            const newStops = [...currentStops];
            newStops[stopIndex].parts = (newStops[stopIndex].parts || []).filter((_, i) => i !== partIndex);
            return newStops;
        });
    };

    const handleManualStopInputChange = (e: React.ChangeEvent<HTMLInputElement>) => {
        const { name, value } = e.target;
        setManualStopData(prev => ({ ...prev, [name]: value }));
    };

    const handleManualStopSelectChange = (value: 'padrao' | 'coleta' | 'entrega') => {
        setManualStopData(prev => ({ ...prev, stopType: value, collectionType: value === 'coleta' ? prev.collectionType : '' }));
    };

    const handleAddManualStop = () => {
        const { serviceOrder, consumerName, city, model, stopType, collectionType } = manualStopData;

        if (!serviceOrder.trim() || !consumerName.trim() || !city.trim() || !model.trim()) {
            toast({
                variant: "destructive",
                title: "Campos Obrigatórios",
                description: "OS, Nome do Cliente, Cidade e Modelo são obrigatórios para adicionar uma parada manual."
            });
            return;
        }

        if (stopType === 'coleta' && !collectionType) {
            toast({
                variant: "destructive",
                title: "Campo Obrigatório",
                description: "Selecione o tipo de coleta."
            });
            return;
        }

        if (parsedStops.some(stop => stop.serviceOrder === serviceOrder.trim() && !stop.isReallocated)) {
            toast({
                variant: "destructive",
                title: "OS Duplicada",
                description: "Esta ordem de serviço já está na rota."
            });
            return;
        }

        const newStop: RouteStop = {
            serviceOrder: manualStopData.serviceOrder.trim(),
            ascJobNumber: manualStopData.ascJobNumber.trim(),
            consumerName: manualStopData.consumerName.trim(),
            city: manualStopData.city.trim(),
            neighborhood: manualStopData.neighborhood.trim(),
            model: manualStopData.model.trim(),
            ts: manualStopData.ts.trim(),
            warrantyType: manualStopData.warrantyType.trim(),
            stopType: manualStopData.stopType,
            state: '',
            zipCode: '',
            turn: '',
            tat: '',
            requestDate: '',
            firstVisitDate: '',
            productType: '',
            statusComment: '',
            parts: [],
            addressDetails: manualStopData.addressDetails.trim() || '',
        };

        if (manualPartsText.trim()) {
            manualPartsText.split(',').forEach(p => {
                const str = p.trim();
                if (!str) return;
                const qtyMatch = str.match(/x(\d+)$/i);
                let qty = 1;
                let code = str;
                if (qtyMatch) {
                    qty = parseInt(qtyMatch[1], 10);
                    code = str.replace(/x\d+$/i, '').trim();
                }
                newStop.parts!.push({ code, quantity: qty, description: "Peça Adicionada Manualmente" });
            });
        }

        if (manualStopData.stopType === 'coleta' && manualStopData.collectionType !== '') {
            newStop.collectionType = manualStopData.collectionType as 'reparo' | 'rma' | 'eco' | 'descarte';
        }

        setParsedStops(currentStops => putStopBack(currentStops, newStop));
        setManualStopData({
            serviceOrder: '', ascJobNumber: '', consumerName: '', city: '',
            neighborhood: '', model: '', ts: '', warrantyType: '', stopType: 'padrao',
            collectionType: '', addressDetails: ''
        });
        setManualPartsText("");
        toast({ title: "Parada adicionada!", description: `A OS ${serviceOrder} foi adicionada à pré-visualização.` });
    };

    const handleMoveStop = (index: number, direction: 'up' | 'down') => {
        setParsedStops(currentStops => {
            const newStops = [...currentStops];
            if (direction === 'up' && index > 0) {
                [newStops[index - 1], newStops[index]] = [newStops[index], newStops[index - 1]];
            } else if (direction === 'down' && index < newStops.length - 1) {
                [newStops[index + 1], newStops[index]] = [newStops[index], newStops[index + 1]];
            }
            return newStops;
        });
    };

    const handleRemoveStop = (index: number) => {
        setParsedStops(currentStops => currentStops.filter((_, i) => i !== index));
    };

    const [isReallocateOpen, setIsReallocateOpen] = useState(false);
    const [stopToReallocate, setStopToReallocate] = useState<{ stop: RouteStop; index: number } | null>(null);
    const [availableRoutes, setAvailableRoutes] = useState<Route[]>([]);
    const [targetRouteId, setTargetRouteId] = useState<string>("");
    const [isLoadingRoutes, setIsLoadingRoutes] = useState(false);
    const [isReallocating, setIsReallocating] = useState(false);

    const handleOpenReallocate = async (stop: RouteStop, index: number) => {
        setStopToReallocate({ stop, index });
        setTargetRouteId("");
        setIsReallocateOpen(true);
        setIsLoadingRoutes(true);
        try {
            // Destino: rotas ativas e também rascunhos (ainda em montagem), as ativas primeiro.
            const [active, drafts] = await Promise.all([routeService.getActiveRoutes(activeUnidadeId), routeService.getDraftRoutes(activeUnidadeId)]);
            const seen = new Set<string>();
            const routes = [...active, ...drafts].filter(r => r.kind !== 'delivery' && !r.isCanceled && !seen.has(r.id) && !!seen.add(r.id));
            setAvailableRoutes(routes.filter(r => r.id !== initialData?.id));
        } catch (e) {
            toast({ variant: "destructive", title: "Erro", description: "Não foi possível carregar as rotas disponíveis." });
        } finally {
            setIsLoadingRoutes(false);
        }
    };

    const handleConfirmReallocate = async () => {
        if (!stopToReallocate || !targetRouteId || !initialData) return;
        setIsReallocating(true);
        try {
            const targetRoute = availableRoutes.find(r => r.id === targetRouteId);
            if (!targetRoute) throw new Error("Rota destino não encontrada.");

            const stopToMove = stopToReallocate.stop;

            // Só bloqueia se a OS está ATIVA no destino; se ela tinha saído de lá (realocada), está voltando.
            if ((targetRoute.stops || []).some(s => s.serviceOrder === stopToMove.serviceOrder && !s.isReallocated)) {
                toast({ variant: "destructive", title: "OS Duplicada", description: `A OS ${stopToMove.serviceOrder} já existe na rota destino.` });
                return;
            }

            const newCurrentStops = parsedStops.map((stop, i) => {
                if (i === stopToReallocate.index) {
                    return {
                        ...stop,
                        isReallocated: true,
                        reallocatedToRouteName: targetRoute.name
                    };
                }
                return stop;
            });

            const newTargetStops = putStopBack(targetRoute.stops, stopToMove);

            const updates = [
                { id: initialData.id, data: { stops: newCurrentStops } },
                { id: targetRouteId, data: { stops: newTargetStops } }
            ];
            await routeService.updateBatch(updates);

            setParsedStops(newCurrentStops);
            setIsReallocateOpen(false);
            setStopToReallocate(null);

            toast({
                title: "Atendimento realocado!",
                description: `OS ${stopToMove.serviceOrder} movida para "${targetRoute.name}" com todas as peças e rastreios preservados.`
            });
        } catch (e: any) {
            toast({ variant: "destructive", title: "Erro ao Realocar", description: e.message || "Não foi possível realocar o atendimento." });
        } finally {
            setIsReallocating(false);
        }
    };

    // Rascunho aberto neste formulário: "Salvar Rascunho" só exige nome e paradas
    // (continua rascunho); "Publicar Rota" exige tudo e posta pros técnicos.
    const isDraftEdit = mode === 'edit' && !!initialData?.isDraft;

    // `newAsDraft`: na Postagem Rápida (mode 'add'), guarda como rascunho em vez de postar.
    const handleSave = async (publish: boolean = false, newAsDraft: boolean = false, force: boolean = false) => {
        const saveAsDraft = (isDraftEdit && !publish) || (mode === 'add' && newAsDraft);
        const missingForDraft = !routeName || parsedStops.length === 0;
        const missingForFull = missingForDraft || !departureDate || !arrivalDate || !routeType || !technicianId;
        if (saveAsDraft ? missingForDraft : missingForFull) {
            toast({
                variant: "destructive",
                title: "Dados Incompletos",
                description: saveAsDraft
                    ? "Para salvar o rascunho, informe pelo menos o nome da rota e as paradas."
                    : "Todos os campos da rota (nome, técnico, datas, tipo e dados) são obrigatórios."
            });
            return;
        }
        if (mode === 'add' && isMaster && !activeUnidadeId) {
            toast({ variant: "destructive", title: "Selecione uma unidade", description: "Escolha uma unidade no seletor no topo antes de criar a rota." });
            return;
        }
        setIsSubmitting(true);
        try {
            const technician = technicians.find(t => t.id === technicianId);
            const driver = drivers.find(d => d.id === driverId);

            const sanitizeStop = (stop: RouteStop): Record<string, unknown> => {
                const s: Record<string, unknown> = {};
                Object.entries(stop).forEach(([k, v]) => {
                    if (v !== undefined) s[k] = v;
                });
                if (Array.isArray(stop.parts)) {
                    s['parts'] = stop.parts.map(p => {
                        const clean: Record<string, unknown> = {};
                        Object.entries(p).forEach(([k, v]) => { if (v !== undefined) clean[k] = v; });
                        return clean;
                    });
                }
                return s;
            };

            let stopsToSave: RouteStop[] = parsedStops;

            if (mode === 'edit' && initialData) {
                stopsToSave = parsedStops.map(newStop => {
                    const existingStop = initialData.stops.find(s => s.serviceOrder === newStop.serviceOrder);
                    if (existingStop) {
                        const newParts = (newStop.parts || []).map(newPart => {
                            const existingPart = (existingStop.parts || []).find(p => p.code === newPart.code);
                            if (existingPart) {
                                return {
                                    ...existingPart,
                                    ...newPart,
                                    trackingCode: newPart.trackingCode ? newPart.trackingCode : (existingPart.trackingCode || ''),
                                    description: newPart.description ? newPart.description : (existingPart.description || '')
                                };
                            }
                            return newPart;
                        });
                        return {
                            ...existingStop,
                            ...newStop,
                            statusComment: newStop.statusComment ? newStop.statusComment : (existingStop.statusComment || ''),
                            parts: newParts
                        };
                    }
                    return newStop;
                });
            }

            const dataToSave = {
                name: routeName,
                stops: stopsToSave.map(sanitizeStop),
                departureDate: departureDate?.toISOString(),
                arrivalDate: arrivalDate?.toISOString(),
                routeType: routeType,
                licensePlate: licensePlate || '',
                technicianId: technicianId || undefined,
                technicianName: technician?.name || '',
                driverId: driverId || 'none',
                driverName: driver?.name || '',
                driverPhone: driver?.phone || '',
                // null limpa a saída/chegada própria (volta a valer a base).
                startPoint: startPoint ?? null,
                endPoint: endPoint ?? null,
                // Só envia quando há hora (ou quando havia e foi limpa): rota sem hora de saída
                // nunca depende da coluna departure_time (migração 19).
                ...(planningDepartureTime || initialData?.departureTime ? { departureTime: planningDepartureTime || null } : {}),
                // Só envia quando ligado (ou quando estava ligado e foi desligado): migração 23.
                ...(dailyReturn || initialData?.dailyReturn ? { dailyReturn } : {}),
            };

            if (mode === 'add' && newAsDraft) {
                await routeService.create({
                    ...dataToSave,
                    plannedDate: departureDate?.toISOString() ?? new Date().toISOString(),
                    createdAt: new Date().toISOString(),
                    isActive: false,
                    isDraft: true,
                } as unknown as Omit<Route, 'id'>, activeUnidadeId);
                toast({ title: "Rascunho salvo", description: "Continue depois pela lista de rascunhos; os técnicos só veem a rota quando for publicada." });
            } else if (mode === 'add') {
                const newRouteData = {
                    ...dataToSave,
                    createdAt: new Date().toISOString(),
                    isActive: true,
                };
                await routeService.create(newRouteData as unknown as Omit<Route, 'id'>, activeUnidadeId);
                toast({ title: "Rota salva com sucesso!" });

                await triggerWebhook({
                    event: 'new_route',
                    technicianName: technician?.name,
                    technicianPhone: technician?.phone,
                    driverName: driver?.name,
                    driverPhone: driver?.phone,
                    routeName: routeName,
                    licensePlate: licensePlate,
                    departureDate: departureDate ? format(departureDate, 'dd/MM/yyyy') : undefined,
                    arrivalDate: arrivalDate ? format(arrivalDate, 'dd/MM/yyyy') : undefined,
                    stops: stopsToSave.map(stop => ({
                        so_nro: stop.serviceOrder,
                        cidade: stop.city,
                        spd: stop.productType
                    }))
                }, activeUnidadeId);

            } else if (initialData) {
                await routeService.update(initialData.id, dataToSave as unknown as Partial<Route>, { expectedUpdatedAt: force ? null : knownUpdatedAtRef.current });
                if (isDraftEdit && publish) {
                    await routeService.publishRoute(initialData.id, departureDate);
                    await triggerWebhook({
                        event: 'new_route',
                        technicianName: technician?.name,
                        technicianPhone: technician?.phone,
                        driverName: driver?.name,
                        driverPhone: driver?.phone,
                        routeName: routeName,
                        licensePlate: licensePlate,
                        departureDate: departureDate ? format(departureDate, 'dd/MM/yyyy') : undefined,
                        arrivalDate: arrivalDate ? format(arrivalDate, 'dd/MM/yyyy') : undefined,
                        stops: stopsToSave.map(stop => ({
                            so_nro: stop.serviceOrder,
                            cidade: stop.city,
                            spd: stop.productType
                        }))
                    }, activeUnidadeId);
                    toast({ title: "✅ Rota publicada!", description: `"${routeName}" está agora ativa para os técnicos.` });
                } else if (isDraftEdit) {
                    toast({ title: "Rascunho salvo", description: "A rota continua como rascunho, sem aparecer para os técnicos." });
                } else {
                    toast({ title: "Rota atualizada com sucesso!" });
                }
            }

            // Opção nova que o banco ainda não suporta (migração pendente): a rota foi salva sem ela.
            const dropped = routeService.consumeSchemaWarnings();
            if (dropped.length > 0) {
                const names: Record<string, string> = {
                    daily_return: "ida e volta no mesmo dia",
                    departure_time: "hora de saída",
                    start_point: "ponto de saída",
                    end_point: "ponto de chegada",
                };
                toast({
                    variant: "destructive",
                    title: "Rota salva, mas faltou gravar uma opção",
                    description: `O banco ainda não tem a coluna de: ${dropped.map(d => names[d] || d).join(", ")}. Peça para aplicar as migrações pendentes (23 = ida e volta, 19 = hora de saída, 16 = saída/chegada).`,
                });
            }

            onCancel();
            onRouteSaved();
        } catch (error) {
            if (error instanceof RouteConflictError) {
                // Alguém salvou a rota depois que você abriu: traz as mudanças dela pra tela, mescladas
                // com as suas, e pede pra conferir e salvar de novo (nada é sobrescrito sem você ver).
                try {
                    const latest = initialData ? await routeService.getById(initialData.id) : null;
                    if (latest) {
                        const res = mergeLatestIntoForm(latest);
                        toast({
                            title: "Esta rota foi alterada por outra pessoa",
                            description: res.conflicts > 0
                                ? "Trouxe as mudanças dela para a tela, mescladas com as suas (em campos que vocês dois alteraram ficou o seu valor). Confira e clique em Salvar de novo."
                                : "Trouxe as mudanças dela para a tela, junto com as suas. Confira e clique em Salvar de novo.",
                        });
                        return;
                    }
                } catch (mergeError) {
                    console.error("Mescla falhou:", mergeError);
                }
                setConflict({ retry: () => handleSave(publish, newAsDraft, true) });
                return;
            }
            console.error("Error saving route: ", error);
            toast({ variant: "destructive", title: "Erro ao Salvar", description: `Não foi possível ${mode === 'add' ? 'salvar' : 'atualizar'} a rota.` });
        } finally {
            setIsSubmitting(false);
        }
    };

    // Grava as paradas já na hora (edição de rota existente). Em série, pra o carimbo de
    // updated_at de uma gravação valer na seguinte; se outra pessoa alterou a rota, pergunta.
    const persistStops = (next: RouteStop[], force: boolean): Promise<unknown> => {
        const id = initialData!.id;
        autosavePendingRef.current++;
        autosaveChainRef.current = autosaveChainRef.current.then(async () => {
            try {
                const ts = await routeService.update(id, { stops: next }, { expectedUpdatedAt: force ? null : knownUpdatedAtRef.current });
                if (ts) knownUpdatedAtRef.current = ts;
                else if (force) knownUpdatedAtRef.current = (await routeService.getById(id))?.updatedAt || null;
                baseStopsRef.current = next;
            } catch (e) {
                if (e instanceof RouteConflictError) {
                    // Outra pessoa (ou o técnico) alterou a rota: em vez de perguntar, traz as mudanças dela,
                    // mescla com a minha alteração (campo a campo) e grava o resultado.
                    try {
                        const latest = await routeService.getById(id);
                        if (latest) {
                            const { stops: merged, conflicts } = mergeStops(baseStopsRef.current, next, latest.stops || []);
                            const ts = await routeService.update(id, { stops: merged }, { expectedUpdatedAt: latest.updatedAt || null });
                            if (ts) knownUpdatedAtRef.current = ts;
                            baseStopsRef.current = merged;
                            parsedStopsRef.current = merged;
                            setParsedStops(merged);
                            toast({
                                title: "Rota atualizada com mudanças de outra pessoa",
                                description: conflicts > 0
                                    ? `Suas alterações foram salvas. ${conflicts} campo(s) foram alterados por vocês dois ao mesmo tempo e ficou o valor que você acabou de colocar.`
                                    : "Suas alterações foram salvas junto com as dela. Nada foi perdido.",
                            });
                            return;
                        }
                    } catch (e2) {
                        if (!(e2 instanceof RouteConflictError)) {
                            console.error("Mescla automática falhou:", e2);
                            toast({ variant: "destructive", title: "Não salvou", description: "Falha ao salvar a alteração. Tente de novo." });
                            return;
                        }
                    }
                    // Alguém salvou de novo no meio da mescla: aí pergunta.
                    setConflict({ retry: async () => { await persistStops(next, true); } });
                    return;
                }
                console.error("Auto-save de confirmação falhou:", e);
                toast({ variant: "destructive", title: "Não salvou", description: "Falha ao salvar a confirmação. Clique novamente." });
            } finally {
                autosavePendingRef.current--;
            }
        });
        return autosaveChainRef.current;
    };

    // Traz para a tela o que outra pessoa alterou (versão mais recente do banco), mesclando com o que
    // eu já mexi e ainda não salvei: o que ela mudou e eu não, entra; o que eu mudei, fica.
    const mergeLatestIntoForm = (latest: Route): { changed: boolean; conflicts: number } => {
        const mineFields: RouteScalarFields = {
            name: routeName,
            departureDate: iso(departureDate),
            arrivalDate: iso(arrivalDate),
            routeType: routeType ?? null,
            licensePlate,
            technicianId: technicianId || null,
            driverId: driverId || "none",
        };
        const theirsFields = scalarFieldsFromRoute(latest);
        const fieldRes = mergeRouteFields(baseFieldsRef.current || theirsFields, mineFields, theirsFields);
        const stopRes = mergeStops(baseStopsRef.current, parsedStopsRef.current, latest.stops || []);

        let changed = false;
        const f = fieldRes.fields;
        if (f.name !== mineFields.name) { setRouteName(f.name); changed = true; }
        if (f.departureDate !== mineFields.departureDate) { setDepartureDate(f.departureDate ? new Date(f.departureDate) : undefined); changed = true; }
        if (f.arrivalDate !== mineFields.arrivalDate) { setArrivalDate(f.arrivalDate ? new Date(f.arrivalDate) : undefined); changed = true; }
        if (f.routeType !== mineFields.routeType) { setRouteType((f.routeType as 'capital' | 'interior' | null) ?? undefined); changed = true; }
        if (f.licensePlate !== mineFields.licensePlate) { setLicensePlate(f.licensePlate); changed = true; }
        if (f.technicianId !== mineFields.technicianId) { setTechnicianId(f.technicianId || undefined); changed = true; }
        if (f.driverId !== mineFields.driverId) { setDriverId(f.driverId); changed = true; }
        if (!sameValue(stopRes.stops, parsedStopsRef.current)) {
            parsedStopsRef.current = stopRes.stops;
            setParsedStops(stopRes.stops);
            setRouteText(reconstructRouteText(stopRes.stops));
            changed = true;
        }

        baseStopsRef.current = latest.stops || [];
        baseFieldsRef.current = theirsFields;
        knownUpdatedAtRef.current = latest.updatedAt || null;
        return { changed, conflicts: fieldRes.conflicts + stopRes.conflicts };
    };
    mergeLatestRef.current = mergeLatestIntoForm;
    parsedStopsRef.current = parsedStops;

    // Enquanto a rota está aberta para edição, confere a cada 20s se alguém mexeu e traz as
    // mudanças pra tela (sem perder o que estou digitando) - não precisa fechar e reabrir.
    useEffect(() => {
        if (mode !== 'edit' || !isActive || !initialData?.id || initialData.id === 'draft') return;
        const id = initialData.id;
        let cancelled = false;
        const tick = async () => {
            if (cancelled || document.hidden || autosavePendingRef.current > 0) return;
            try {
                const latest = await routeService.getById(id);
                if (cancelled || !latest?.updatedAt || autosavePendingRef.current > 0) return;
                if (latest.updatedAt === knownUpdatedAtRef.current) return;
                const res = mergeLatestRef.current(latest);
                if (res.changed) {
                    toast({
                        title: "Esta rota foi atualizada por outra pessoa",
                        description: res.conflicts > 0
                            ? "As mudanças dela foram trazidas para a tela. Em alguns campos vocês dois mexeram: ficou o seu valor."
                            : "As mudanças dela foram trazidas para a tela e as suas foram mantidas.",
                    });
                }
            } catch { /* sem sinal: tenta de novo no próximo ciclo */ }
        };
        const timer = setInterval(tick, 20000);
        return () => { cancelled = true; clearInterval(timer); };
        // eslint-disable-next-line react-hooks/exhaustive-deps
    }, [mode, isActive, initialData?.id]);

    // Aplica uma alteração nas paradas e, em rota já existente (edição),
    // persiste na hora — sem precisar clicar em "Salvar Rota".
    const applyStopChange = (updater: (stops: RouteStop[]) => RouteStop[]) => {
        const next = updater(parsedStops);
        setParsedStops(next);
        if (mode === 'edit' && initialData?.id && initialData.id !== 'draft') {
            void persistStops(next, false);
        }
    };

    // Saída/chegada da rota: em rota já existente grava na hora (não depende de lembrar de clicar em
    // Salvar); em rota nova vai junto ao criar. Em série com os outros salvamentos automáticos; se
    // alguém mexeu na rota antes, traz as mudanças dela (mescla) e grava de novo.
    const handlePointChange = (kind: "start" | "end", point: RoutePoint | null) => {
        if (kind === "start") setStartPoint(point); else setEndPoint(point);
        if (!(mode === 'edit' && initialData?.id && initialData.id !== 'draft')) return;
        const id = initialData.id;
        const patch = kind === "start" ? { startPoint: point } : { endPoint: point };
        autosavePendingRef.current++;
        autosaveChainRef.current = autosaveChainRef.current.then(async () => {
            try {
                for (let attempt = 0; attempt < 3; attempt++) {
                    try {
                        const ts = await routeService.update(id, patch, { expectedUpdatedAt: knownUpdatedAtRef.current });
                        if (ts) knownUpdatedAtRef.current = ts;
                        toast({ title: kind === "start" ? "Saída salva" : "Chegada salva", description: point ? point.address : "Voltou a valer a base da unidade." });
                        return;
                    } catch (e) {
                        if (e instanceof RouteConflictError) {
                            const latest = await routeService.getById(id);
                            if (latest) { mergeLatestRef.current(latest); continue; }
                        }
                        throw e;
                    }
                }
                toast({ variant: "destructive", title: "Não salvou", description: "A rota está sendo alterada por outras pessoas. Clique em Salvar Rota." });
            } catch (e) {
                console.error("Falha ao salvar saída/chegada:", e);
                toast({ variant: "destructive", title: "Não salvou", description: "Não foi possível gravar agora. Clique em Salvar Rota." });
            } finally {
                autosavePendingRef.current--;
            }
        });
    };

    // Ordem sugerida pelo modo planejamento: paradas ativas na nova ordem; realocadas ficam no fim.
    const handleApplyPlanOrder = (order: string[]) => {
        const bySo = new Map(parsedStops.map(s => [s.serviceOrder, s] as const));
        const reordered = [
            ...order.map(so => bySo.get(so)).filter((s): s is RouteStop => !!s),
            ...parsedStops.filter(s => s.isReallocated),
        ];
        applyStopChange(() => reordered);
        setRouteText(reconstructRouteText(reordered));
    };

    return (
        <>
        <Card>
            {otherEditors.length > 0 && (
                <div className="mx-6 mt-6 -mb-2 rounded-lg border border-amber-300 bg-amber-50 dark:border-amber-800 dark:bg-amber-950/30 px-4 py-2.5 text-sm text-amber-900 dark:text-amber-200 flex items-start gap-2">
                    <Users className="h-4 w-4 mt-0.5 shrink-0" />
                    <span>
                        <strong>{otherEditors.map(e => e.name).join(", ")}</strong> {otherEditors.length === 1 ? "também está" : "também estão"} com esta rota aberta para edição.
                        Combinem antes de salvar: se alguém salvar primeiro, o sistema avisa quem salvar depois.
                    </span>
                </div>
            )}
            <CardHeader>
                {mode === 'edit' && initialData?.id && initialData.id !== 'draft' && (
                    <div className="flex justify-end -mb-6">
                        <Button type="button" variant="outline" size="sm" className="gap-1.5" onClick={() => setHistoryOpen(true)}>
                            <History className="h-3.5 w-3.5" /> Histórico
                        </Button>
                    </div>
                )}
                <CardTitle className="flex flex-wrap items-center gap-2">
                    {mode === 'add' ? 'Adicionar Nova Rota' : isDraftEdit ? 'Editar Rascunho' : 'Editar Rota'}
                    {mode === 'edit' && initialData && <RouteCodeTag route={initialData} className="px-2 py-0.5 text-xs" />}
                </CardTitle>
                <CardDescription>
                    {isDraftEdit
                        ? 'Esta rota ainda é um rascunho: os técnicos só a veem depois de clicar em "Publicar Rota".'
                        : 'Preencha o nome da rota, atribua a um técnico e cole os dados da sua planilha.'}
                </CardDescription>
            </CardHeader>

            <CardContent className="space-y-6 py-4">

                <div className="grid lg:grid-cols-2 gap-6">
                    <div className="space-y-4">
                        <div className="space-y-2">
                            <Label htmlFor="route-name">Nome da Rota</Label>
                            <div className="flex gap-2">
                                <Input
                                    id="route-name"
                                    value={routeName}
                                    onChange={(e) => setRouteName(e.target.value)}
                                    placeholder="Ex: Rota de Segunda-feira"
                                    className="flex-1"
                                />
                                <Button
                                    type="button"
                                    variant="outline"
                                    className="shrink-0 font-mono font-bold"
                                    title={`Inserir semana atual (${currentWeekLabel}) no início do nome`}
                                    onClick={() => setRouteName(prev => `${currentWeekLabel} - ${prev.replace(/^W\d+\s*-\s*/i, "")}`)}
                                >
                                    {currentWeekLabel}
                                </Button>
                            </div>
                        </div>

                        <div className="space-y-2">
                            <Label htmlFor="technicianId">Técnico Responsável</Label>
                            <Select value={technicianId} onValueChange={setTechnicianId}>
                                <SelectTrigger>
                                    <SelectValue placeholder="Selecione um técnico" />
                                </SelectTrigger>
                                <SelectContent>
                                    {technicians.map(tech => (
                                        <SelectItem key={tech.id} value={tech.id}>{tech.name}</SelectItem>
                                    ))}
                                </SelectContent>
                            </Select>
                        </div>

                        <div className="space-y-2">
                            <Label htmlFor="driverId">Condutor (Opcional)</Label>
                            <Select value={driverId} onValueChange={setDriverId}>
                                <SelectTrigger>
                                    <SelectValue placeholder="Selecione um condutor" />
                                </SelectTrigger>
                                <SelectContent>
                                    <SelectItem value="none">Nenhum</SelectItem>
                                    {drivers.map(driver => (
                                        <SelectItem key={driver.id} value={driver.id}>{driver.name}</SelectItem>
                                    ))}
                                </SelectContent>
                            </Select>
                        </div>

                        <div className="grid grid-cols-2 gap-4">
                            <div className="space-y-2">
                                <Label>Data de Saída</Label>
                                <Popover>
                                    <PopoverTrigger asChild>
                                        <Button
                                            variant={"outline"}
                                            className={cn("w-full justify-start text-left font-normal", !departureDate && "text-muted-foreground")}
                                        >
                                            <CalendarIcon className="mr-2 h-4 w-4" />
                                            {departureDate ? format(departureDate, "PPP", { locale: ptBR }) : <span>Selecione a data</span>}
                                        </Button>
                                    </PopoverTrigger>
                                    <PopoverContent className="w-auto p-0"><Calendar mode="single" selected={departureDate} onSelect={setDepartureDate} initialFocus /></PopoverContent>
                                </Popover>
                            </div>
                            <div className="space-y-2">
                                <Label>Previsão de Chegada</Label>
                                <Popover>
                                    <PopoverTrigger asChild>
                                        <Button
                                            variant={"outline"}
                                            className={cn("w-full justify-start text-left font-normal", !arrivalDate && "text-muted-foreground")}
                                        >
                                            <CalendarIcon className="mr-2 h-4 w-4" />
                                            {arrivalDate ? format(arrivalDate, "PPP", { locale: ptBR }) : <span>Selecione a data</span>}
                                        </Button>
                                    </PopoverTrigger>
                                    <PopoverContent className="w-auto p-0"><Calendar mode="single" selected={arrivalDate} onSelect={setArrivalDate} initialFocus /></PopoverContent>
                                </Popover>
                            </div>
                        </div>

                        <div className="grid grid-cols-2 gap-4">
                            <div className="space-y-2">
                                <Label>Tipo de Rota</Label>
                                <Select value={routeType} onValueChange={(v) => setRouteType(v as 'capital' | 'interior')}>
                                    <SelectTrigger>
                                        <SelectValue placeholder="Selecione o tipo" />
                                    </SelectTrigger>
                                    <SelectContent>
                                        <SelectItem value="capital">Capital</SelectItem>
                                        <SelectItem value="interior">Interior</SelectItem>
                                    </SelectContent>
                                </Select>
                            </div>
                            <div className="space-y-2">
                                <Label htmlFor="license-plate">Placa do Veículo</Label>
                                <Input
                                    id="license-plate"
                                    value={licensePlate}
                                    onChange={(e) => setLicensePlate(e.target.value)}
                                    placeholder="Ex: ABC-1234"
                                />
                            </div>
                        </div>
                    </div>

                    <div className="space-y-2">
                        <div className="flex justify-between items-center">
                            <Label htmlFor="route-text">Colar Dados da Rota</Label>
                            <Button type="button" variant="link" className="p-0 h-auto" onClick={handleCopyModel}>
                                <Copy className="mr-2 h-4 w-4" />
                                Copiar Modelo
                            </Button>
                        </div>
                        <Textarea
                            id="route-text"
                            placeholder="Cole aqui os dados da sua planilha..."
                            value={routeText}
                            onChange={(e) => handleRouteTextChange(e.target.value)}
                            rows={16}
                        />
                        <DuplicateOrdersNotice stops={parsedStops} excludeRouteId={initialData?.id} />
                        <RouteRemindersNotice stops={parsedStops} />
                        <p className="text-xs text-muted-foreground">
                            O cabeçalho da planilha deve ser incluído no texto.
                        </p>
                    </div>
                </div>

                <div className="space-y-2 pt-6 border-t">
                    {isOptimizing && <LoadingSteps steps={ROUTE_OPTIMIZE_STEPS.slice(0, 3)} />}
                    <div className="flex items-center justify-between flex-wrap gap-2">
                        <Label className="text-base">Pré-visualização da Rota</Label>
                        <div className="flex items-center gap-2 flex-wrap">
                            {parsedStops.length > 1 && (
                                <>
                                    <Button
                                        type="button"
                                        size="sm"
                                        variant="outline"
                                        onClick={handleOptimizeRoute}
                                        disabled={isOptimizing}
                                        className="h-8 gap-1.5"
                                        title="Reorganizar as paradas pela menor distância (mapa)"
                                    >
                                        {isOptimizing ? <Loader2 className="h-3.5 w-3.5 animate-spin" /> : <Rocket className="h-3.5 w-3.5" />}
                                        {isOptimizing ? "Otimizando…" : "Otimizar rota"}
                                    </Button>
                                    <Button
                                        type="button"
                                        size="sm"
                                        variant="outline"
                                        onClick={handleInvertRoute}
                                        disabled={isOptimizing}
                                        className="h-8 gap-1.5"
                                        title="Inverter o sentido da rota"
                                    >
                                        <ArrowUpDown className="h-3.5 w-3.5" /> Inverter
                                    </Button>
                                </>
                            )}
                            {parsedStops.length > 0 && (
                                <Button
                                    type="button"
                                    size="sm"
                                    variant="outline"
                                    onClick={handleCopyEmail}
                                    disabled={isCopyingEmail}
                                    className="h-8 gap-1.5"
                                    title="Copia a rota formatada (com peças) para colar num e-mail"
                                >
                                    {isCopyingEmail ? <Loader2 className="h-3.5 w-3.5 animate-spin" /> : <Copy className="h-3.5 w-3.5" />}
                                    Copiar para Email
                                </Button>
                            )}
                            <div className="flex items-center gap-1 rounded-lg border p-1">
                                <button
                                    type="button"
                                    onClick={() => setPreviewViewTab('list')}
                                    className={cn("flex items-center gap-1.5 px-2.5 py-1 rounded-md text-xs font-semibold transition-colors", previewViewTab === 'list' ? "bg-primary text-primary-foreground" : "text-muted-foreground hover:bg-muted")}
                                >
                                    <List className="h-3.5 w-3.5" /> Lista
                                </button>
                                <button
                                    type="button"
                                    onClick={() => setPreviewViewTab('map')}
                                    className={cn("flex items-center gap-1.5 px-2.5 py-1 rounded-md text-xs font-semibold transition-colors", previewViewTab === 'map' ? "bg-primary text-primary-foreground" : "text-muted-foreground hover:bg-muted")}
                                >
                                    <MapIcon className="h-3.5 w-3.5" /> Mapa
                                </button>
                                <button
                                    type="button"
                                    onClick={() => setPreviewViewTab('split')}
                                    className={cn("hidden lg:flex items-center gap-1.5 px-2.5 py-1 rounded-md text-xs font-semibold transition-colors", previewViewTab === 'split' ? "bg-primary text-primary-foreground" : "text-muted-foreground hover:bg-muted")}
                                    title="Reordenar a lista vendo o mapa ao lado"
                                >
                                    <Columns2 className="h-3.5 w-3.5" /> Lista + Mapa
                                </button>
                                <button
                                    type="button"
                                    onClick={() => { setPreviewViewTab('plan'); markPlanningSeen(); }}
                                    className={cn("flex items-center gap-1.5 px-2.5 py-1 rounded-md text-xs font-semibold transition-colors", previewViewTab === 'plan' ? "bg-primary text-primary-foreground" : "text-muted-foreground hover:bg-muted")}
                                    title="Previsão de horários, deslocamento e onde o técnico dorme"
                                >
                                    <Clock className="h-3.5 w-3.5" /> Planejamento
                                    {!planningSeen && (
                                        <span className="rounded-full bg-emerald-500 text-white text-[9px] font-bold uppercase px-1.5 py-px leading-none">Novo!</span>
                                    )}
                                </button>
                                <Popover>
                                    <PopoverTrigger asChild>
                                        <button
                                            type="button"
                                            className="flex items-center justify-center h-6 w-6 rounded-full text-muted-foreground hover:bg-muted hover:text-foreground transition-colors"
                                            aria-label="Como funciona o Planejamento"
                                            title="Como funciona o Planejamento"
                                        >
                                            <HelpCircle className="h-4 w-4" />
                                        </button>
                                    </PopoverTrigger>
                                    <PopoverContent align="end" className="w-[min(92vw,380px)] text-sm space-y-2.5">
                                        <p className="font-semibold flex items-center gap-1.5"><Clock className="h-4 w-4" /> Modo Planejamento</p>
                                        <p className="text-xs text-muted-foreground">Simula a rota dia a dia: horário previsto de cada OS, deslocamento e onde o técnico dorme.</p>
                                        <ol className="text-xs space-y-1.5 list-decimal pl-4">
                                            <li><strong>Saída e chegada:</strong> por padrão saem e voltam da base. Digite um CEP/endereço para mudar de onde a rota começa ou termina.</li>
                                            <li><strong>Hora de saída:</strong> informe a hora em que o técnico sai da base no 1º dia. Vazio = início do expediente.</li>
                                            <li><strong>Tempos de atendimento:</strong> em "Tempos de atendimento" defina os minutos por tipo de produto (Service Product Description), o expediente, o almoço e até que horas ele pode dirigir.</li>
                                            <li><strong>Tempo de uma OS:</strong> digite os minutos no campo da própria OS para ignorar o tempo do produto só nela.</li>
                                            <li><strong>Previsão:</strong> cada OS mostra início–fim e turno estimado (Manhã/Tarde). Quando não cabe no dia, a rota segue para o dia seguinte e aparece "Dorme em CIDADE".</li>
                                            <li><strong>Agendamento:</strong> use "Usar previsão" na OS, ou "Aplicar previsão em todas", para gravar a data e o turno previstos.</li>
                                        </ol>
                                        <p className="text-[11px] text-muted-foreground">A ordem das paradas vem da aba Lista (arraste ou use Otimizar). Os horários são estimativas.</p>
                                    </PopoverContent>
                                </Popover>
                            </div>
                            <div className="flex items-center gap-2">
                                <BulkConfirmationButton
                                    stops={parsedStops}
                                    onSent={(so) => applyStopChange(cs => cs.map(s => s.serviceOrder === so ? markMessageSent(s) : s))}
                                />
                                <span className="text-xs text-muted-foreground">{parsedStops.length} parada(s)</span>
                            </div>
                        </div>
                    </div>

                    {previewViewTab === 'plan' && (
                        <RoutePlanningPanel
                            stops={activeStops}
                            legKm={legKm}
                            legDurationMin={legDurationMin}
                            legsLoading={legsLoading}
                            startDate={departureDate}
                            startPoint={startPoint}
                            endPoint={endPoint}
                            onStartPointChange={(p) => handlePointChange("start", p)}
                            onEndPointChange={(p) => handlePointChange("end", p)}
                            params={planningParams}
                            weekendWork={mode === 'edit' && !!initialData && isRouteInProgress(initialData, serviceOrders)}
                            onSaveParams={handleSavePlanningParams}
                            onStopsScheduleChange={(updates) =>
                                applyStopChange(stops => stops.map(s => {
                                    const u = updates.find(x => x.serviceOrder === s.serviceOrder);
                                    if (!u) return s;
                                    return {
                                        ...s,
                                        ...(u.firstVisitDate !== undefined ? { firstVisitDate: u.firstVisitDate } : {}),
                                        ...(u.turn !== undefined ? { turn: u.turn } : {}),
                                        ...(u.etaStart !== undefined ? { etaStart: u.etaStart } : {}),
                                    };
                                }))
                            }
                            fetchMatrix={() => fetchDurationMatrixMin(activeStops, 'Aracaju', activeUnidadeId, routeEndpoints)}
                            onApplyOrder={handleApplyPlanOrder}
                            arrivalDate={arrivalDate}
                            onArrivalDateChange={setArrivalDate}
                            dailyReturn={dailyReturn}
                            onDailyReturnChange={setDailyReturn}
                            departureTime={planningDepartureTime}
                            onDepartureTimeChange={setPlanningDepartureTime}
                            onStopMinutesChange={(so, minutes) =>
                                applyStopChange(stops => stops.map(s => (s.serviceOrder === so ? { ...s, estimatedMinutes: minutes } : s)))
                            }
                        />
                    )}

                    <div className={cn(previewViewTab === 'split' && "grid grid-cols-1 lg:grid-cols-2 gap-3 items-start")}>
                    {(previewViewTab === 'list' || previewViewTab === 'split') && (
                    <div className="border rounded-lg p-1.5 space-y-1.5">
                        {parsedStops.length > 0 ? parsedStops.map((stop, index) => {
                            const matchingOs = serviceOrders
                                .filter(os => os.serviceOrderNumber === stop.serviceOrder && !os.ignoreInRoute)
                                .sort((a, b) => a.date.getTime() - b.date.getTime());
                            const lastVisitOs = matchingOs.length > 0 ? matchingOs[matchingOs.length - 1] : null;
                            const isAlreadyVisited = lastVisitOs != null;
                            // Já coletada/atendida = a OS MAIS RECENTE desta parada está finalizada.
                            // Checa só a última (não "alguma já foi") - senão uma OS antiga finalizada
                            // por engano continuava bloqueando a exclusão mesmo depois de reaberta como
                            // pendência (a mais recente é sempre a que vale, mesma regra usada no resto
                            // desta tela pra status de parada).
                            const alreadyCollected = lastVisitOs != null && lastVisitOs.isFinalized !== false;
                            // Atendimento DESTA rota: OS lançada depois da criação dela (mesmo critério do progresso).
                            const routeCreatedMs = mode === 'edit' && initialData?.createdAt ? new Date(initialData.createdAt).getTime() : null;
                            const doneInThisRoute = routeCreatedMs !== null
                                ? matchingOs.filter(os => os.date.getTime() >= routeCreatedMs).pop() ?? null
                                : null;
                            const isExpanded = expandedStops.has(stop.serviceOrder);
                            const partsCount = stop.parts?.length || 0;
                            const location = [stop.city, stop.neighborhood].filter(Boolean).join(' · ');
                            const inOtherRoutes = (openRouteIndex.get((stop.serviceOrder || '').trim().toUpperCase()) || []).filter(l => l.routeId !== initialData?.id);

                            if (stop.isReallocated) {
                                return (
                                    <div
                                        key={stop.serviceOrder}
                                        className="bg-muted/30 border border-l-[3px] border-l-slate-300 dark:border-l-slate-700 rounded-r-lg rounded-l-none px-2.5 py-2 flex items-center gap-2.5 opacity-60"
                                    >
                                        <GripVertical className="h-4 w-4 text-transparent shrink-0" />
                                        <div className="flex flex-col min-w-[150px]">
                                            <span className="font-mono text-[13px] font-medium text-muted-foreground line-through">{stop.serviceOrder}</span>
                                            <span className="text-[11px] text-muted-foreground truncate max-w-[160px]">{location}</span>
                                        </div>
                                        <Badge variant="outline" className="text-amber-700 border-amber-200 bg-amber-50 dark:bg-amber-950 dark:text-amber-400 text-[10px] px-1.5 py-0 whitespace-nowrap">
                                            Realocado
                                        </Badge>
                                        <div className="flex-1" />
                                        <span className="text-[11px] text-muted-foreground italic whitespace-nowrap">
                                            movida p/ {stop.reallocatedToRouteName}
                                        </span>
                                    </div>
                                );
                            }

                            const borderClass = stop.stopType === 'coleta'
                                ? "border-l-amber-500"
                                : stop.stopType === 'entrega'
                                    ? "border-l-emerald-500"
                                    : "border-l-blue-500";

                            const messageConfirmed = (stop.messageStatus ?? (stop.confirmedByMessage ? 'confirmed' : 'none')) === 'confirmed';
                            const activeIdx = activeIndexByStop[index];

                            return (
                                <React.Fragment key={stop.serviceOrder}>
                                {previewViewTab === 'split' && activeIdx !== -1 && (
                                    <div className="flex items-center gap-1 pl-3 py-0.5">
                                        <span className="text-[9px] text-muted-foreground/50">↓</span>
                                        {legsLoading ? (
                                            <span className="text-[9px] text-muted-foreground animate-pulse">calculando deslocamento…</span>
                                        ) : legKm[activeIdx] !== undefined ? (
                                            <span className="text-[9px] font-semibold text-emerald-700 dark:text-emerald-400 bg-emerald-50 dark:bg-emerald-950/40 px-1.5 py-0.5 rounded-full border border-emerald-200 dark:border-emerald-800">
                                                {formatLegTempo(legKm[activeIdx], legDurationMin[activeIdx]) || `${legKm[activeIdx].toFixed(1)} km`}
                                            </span>
                                        ) : null}
                                    </div>
                                )}
                                <div
                                    onDragOver={(e) => { e.preventDefault(); if (dragOverIndex !== index) setDragOverIndex(index); }}
                                    onDrop={(e) => { e.preventDefault(); handleReorder(index); }}
                                    className={cn(
                                        "border border-l-[3px] rounded-r-lg rounded-l-none transition-shadow",
                                        messageConfirmed ? "bg-emerald-50/70 dark:bg-emerald-950/20 border-emerald-200 dark:border-emerald-900" : "bg-card",
                                        borderClass,
                                        dragIndex === index && "opacity-40",
                                        dragOverIndex === index && dragIndex !== index && "ring-2 ring-blue-400 ring-offset-1"
                                    )}
                                >
                                    <div className={cn("px-2 py-2 flex items-center gap-2.5 flex-wrap", previewViewTab !== 'split' && "lg:flex-nowrap")}>
                                        <div
                                            draggable
                                            onDragStart={() => setDragIndex(index)}
                                            onDragEnd={() => { setDragIndex(null); setDragOverIndex(null); }}
                                            className="shrink-0 cursor-grab active:cursor-grabbing text-muted-foreground/50 hover:text-muted-foreground"
                                            title="Arraste para reordenar"
                                        >
                                            <GripVertical className="h-4 w-4" />
                                        </div>

                                        <button
                                            type="button"
                                            onClick={() => toggleExpand(stop.serviceOrder)}
                                            className="shrink-0 text-muted-foreground hover:text-foreground transition-colors"
                                            aria-label={isExpanded ? "Recolher" : "Expandir"}
                                        >
                                            {isExpanded ? <ChevronDown className="h-4 w-4" /> : <ChevronRight className="h-4 w-4" />}
                                        </button>

                                        {activeIdx !== -1 && (
                                            <span className="shrink-0 text-[11px] font-bold text-muted-foreground/60 w-5 text-right" title="Posição na sequência (mesmo número do mapa)">
                                                {activeIdx + 1}.
                                            </span>
                                        )}

                                        <div className="flex flex-col min-w-[140px]">
                                            <span className="flex items-center gap-1.5">
                                                <span className="font-mono text-[13px] font-medium">{stop.serviceOrder}</span>
                                                {stop.warrantyType && (
                                                    <span className={`text-[9px] font-bold px-1 rounded shrink-0 ${stop.warrantyType === 'LP' ? 'bg-amber-100 text-amber-800 dark:bg-amber-950 dark:text-amber-300' : 'bg-slate-200 text-slate-700 dark:bg-slate-800 dark:text-slate-300'}`}>
                                                        {stop.warrantyType}
                                                    </span>
                                                )}
                                            </span>
                                            <span className="text-[11px] text-muted-foreground truncate max-w-[180px]" title={location}>
                                                {location || 'Sem localização'}
                                            </span>
                                        </div>

                                        {inOtherRoutes.length > 0 && (
                                            <span
                                                className="shrink-0 inline-flex max-w-[210px] flex-col rounded-md border border-red-300 bg-red-50 px-2 py-0.5 leading-tight text-red-700 dark:border-red-900 dark:bg-red-950/40 dark:text-red-300"
                                                title={"Esta OS também está em:\n" + inOtherRoutes.map(l => "• " + l.routeName + " (" + (l.status === 'ativa' ? 'ativa' : 'rascunho') + (l.date ? " · " + format(l.date, "dd/MM") : "") + (l.technicianName ? " · " + l.technicianName : "") + ")").join("\n")}
                                            >
                                                <span className="text-[10px] font-bold uppercase tracking-wide">Também em outra rota</span>
                                                <span className="truncate text-[10px]">
                                                    {inOtherRoutes[0].routeName} ({inOtherRoutes[0].status === 'ativa' ? 'ativa' : 'rascunho'}){inOtherRoutes.length > 1 ? " +" + (inOtherRoutes.length - 1) : ""}
                                                </span>
                                            </span>
                                        )}

                                        {doneInThisRoute && (
                                            <span
                                                className={cn(
                                                    "shrink-0 inline-flex flex-col rounded-md border px-2 py-0.5 leading-tight",
                                                    doneInThisRoute.isFinalized === false
                                                        ? "border-red-300 bg-red-50 text-red-700 dark:border-red-900 dark:bg-red-950/40 dark:text-red-300"
                                                        : "border-emerald-300 bg-emerald-50 text-emerald-700 dark:border-emerald-900 dark:bg-emerald-950/40 dark:text-emerald-300"
                                                )}
                                                title={`OS lançada em ${format(doneInThisRoute.date, "dd/MM/yyyy 'às' HH:mm")}`}
                                            >
                                                <span className="text-[10px] font-bold uppercase tracking-wide">
                                                    {doneInThisRoute.isFinalized === false ? "Pendência" : "✓ Finalizada"}
                                                </span>
                                                <span className="text-[11px] font-semibold tabular-nums">{format(doneInThisRoute.date, "dd/MM HH:mm")}</span>
                                            </span>
                                        )}

                                        {isAlreadyVisited && lastVisitOs && (
                                            <Popover>
                                                <PopoverTrigger asChild>
                                                    <button
                                                        type="button"
                                                        title="Ver observações da última visita"
                                                        className="shrink-0 rounded-full focus:outline-none focus-visible:ring-2 focus-visible:ring-violet-400"
                                                    >
                                                        <Badge variant="secondary" className="cursor-pointer bg-violet-100 text-violet-700 dark:bg-violet-900/30 dark:text-violet-300 hover:bg-violet-200 dark:hover:bg-violet-900/50 text-[10px] px-1.5 py-0 flex items-center gap-0.5 whitespace-nowrap transition-colors">
                                                            <History className="w-3 h-3" /> {previewViewTab !== 'split' && "Visitada"}
                                                        </Badge>
                                                    </button>
                                                </PopoverTrigger>
                                                <PopoverContent align="start" className="w-80 p-0 overflow-hidden">
                                                    <div className="bg-violet-50 dark:bg-violet-950/40 px-4 py-2.5 border-b flex items-center justify-between gap-2">
                                                        <div className="flex items-center gap-1.5 text-violet-700 dark:text-violet-300 font-semibold text-sm">
                                                            <History className="w-4 h-4" /> Última visita
                                                        </div>
                                                        <span className="text-[11px] font-medium text-muted-foreground">{format(lastVisitOs.date, "dd/MM/yyyy")}</span>
                                                    </div>
                                                    <div className="p-4 space-y-2.5 text-sm">
                                                        <div className="flex justify-between gap-2">
                                                            <span className="text-muted-foreground">Técnico</span>
                                                            <span className="font-medium text-right">{technicians.find(t => t.id === lastVisitOs.technicianId)?.name || "—"}</span>
                                                        </div>
                                                        {!lastVisitOs.isFinalized && lastVisitOs.pendingReason && (
                                                            <div className="rounded-md border border-amber-200 bg-amber-50 dark:border-amber-900 dark:bg-amber-950/30 px-2.5 py-1.5">
                                                                <p className="text-[10px] font-bold uppercase tracking-wide text-amber-700 dark:text-amber-400">⚠️ Atendimento não finalizado</p>
                                                                <p className="text-xs text-amber-800 dark:text-amber-300 mt-0.5">{lastVisitOs.pendingReason}</p>
                                                            </div>
                                                        )}
                                                        {lastVisitOs.defectFound && (
                                                            <div>
                                                                <p className="text-[10px] font-bold uppercase tracking-wide text-muted-foreground">Defeito constatado</p>
                                                                <p className="text-xs whitespace-pre-wrap">{lastVisitOs.defectFound}</p>
                                                            </div>
                                                        )}
                                                        {lastVisitOs.replacedPart && (
                                                            <div>
                                                                <p className="text-[10px] font-bold uppercase tracking-wide text-muted-foreground">Peça trocada</p>
                                                                <p className="text-xs font-mono whitespace-pre-wrap">{lastVisitOs.replacedPart}</p>
                                                            </div>
                                                        )}
                                                        {lastVisitOs.observations ? (
                                                            <div>
                                                                <p className="text-[10px] font-bold uppercase tracking-wide text-muted-foreground">Observações</p>
                                                                <p className="text-xs whitespace-pre-wrap">{lastVisitOs.observations}</p>
                                                            </div>
                                                        ) : (
                                                            (!lastVisitOs.defectFound && !lastVisitOs.replacedPart && !(lastVisitOs.pendingReason && !lastVisitOs.isFinalized)) && (
                                                                <p className="text-xs text-muted-foreground italic">Sem observações registradas nesta visita.</p>
                                                            )
                                                        )}
                                                        {matchingOs.length > 1 && (
                                                            <p className="text-[10px] text-muted-foreground pt-1 border-t">{matchingOs.length} atendimentos nesta OS — exibindo o mais recente.</p>
                                                        )}
                                                    </div>
                                                </PopoverContent>
                                            </Popover>
                                        )}
                                        {stop.zipMismatch && (
                                            <span className="text-red-500 shrink-0" title={`CEP (${stop.zipCode}) de ${stop.suggestedCityState} — Em ${stop.city}`}>⚠️</span>
                                        )}
                                        {stop.addressDetails && (
                                            <MapPin className="w-3.5 h-3.5 text-emerald-500 shrink-0" aria-label="Endereço detalhado preenchido" />
                                        )}

                                        {partsCount > 0 ? (
                                            <div className="flex-1 min-w-0 flex items-center gap-1.5 text-muted-foreground overflow-hidden">
                                                <Package className="w-3.5 h-3.5 shrink-0" />
                                                <span
                                                    className="text-[11px] font-mono truncate"
                                                    title={stop.parts!.map(p => `${p.code} (x${p.quantity})`).join(', ')}
                                                >
                                                    {stop.parts!.map(p => p.quantity > 1 ? `${p.code} (x${p.quantity})` : p.code).join(', ')}
                                                </span>
                                            </div>
                                        ) : (
                                            <div className="flex-1" />
                                        )}

                                        <Select value={stop.stopType || 'padrao'} onValueChange={(v) => handleStopTypeChange(index, v as any)}>
                                            <SelectTrigger className="text-xs h-[30px] w-[92px] shrink-0 px-2">
                                                <SelectValue />
                                            </SelectTrigger>
                                            <SelectContent>
                                                <SelectItem value="padrao">Padrão</SelectItem>
                                                <SelectItem value="coleta">Coleta</SelectItem>
                                                <SelectItem value="entrega">Entrega</SelectItem>
                                            </SelectContent>
                                        </Select>

                                        <Input
                                            className="h-[30px] text-xs w-[104px] text-center px-2 shrink-0"
                                            value={stop.firstVisitDate || stop.requestDate || ''}
                                            onChange={(e) => handleDateChange(index, e.target.value)}
                                            placeholder="dd/mm/aaaa"
                                            title="Agendamento"
                                        />

                                        <div className="flex gap-0.5 shrink-0">
                                            {['M', 'T', 'C'].map(turnPill => (
                                                <button
                                                    key={turnPill}
                                                    type="button"
                                                    onClick={() => handleTurnChange(index, turnPill)}
                                                    className={cn(
                                                        "w-[22px] h-6 rounded text-[10px] font-bold border transition-all",
                                                        stop.turn === turnPill
                                                            ? "bg-violet-600 text-white border-violet-600"
                                                            : "bg-muted/40 hover:bg-muted text-muted-foreground border-border/40"
                                                    )}
                                                    title={`Turno ${turnPill}`}
                                                >
                                                    {turnPill}
                                                </button>
                                            ))}
                                        </div>

                                        <Button
                                            type="button"
                                            variant="ghost"
                                            size="icon"
                                            onClick={() => applyStopChange(cs => cs.map((s, i) => i === index ? { ...s, confirmedByCall: !s.confirmedByCall } : s))}                                            className={cn(
                                                "h-7 w-7 shrink-0 border transition-all",
                                                stop.confirmedByCall
                                                    ? "bg-emerald-600 text-white border-emerald-600 hover:bg-emerald-700 hover:text-white"
                                                    : "text-muted-foreground border-border/40 hover:bg-muted"
                                            )}
                                            title="Confirmação por Ligação"
                                        >
                                            <Phone className="h-3.5 w-3.5" />
                                        </Button>
                                        {(() => {
                                            // Estado efetivo (compatível com dados antigos só com confirmedByMessage)
                                            const msgStatus = messageStatusOf(stop);
                                            const cycleMessage = () => applyStopChange(cs => cs.map((s, i) => i === index ? cycleMessageStatus(s) : s));
                                            return (
                                                <Button
                                                    type="button"
                                                    variant="ghost"
                                                    size="icon"
                                                    onClick={cycleMessage}
                                                    className={cn(
                                                        "h-7 w-7 shrink-0 border transition-all",
                                                        msgStatus === 'confirmed'
                                                            ? "bg-emerald-600 text-white border-emerald-600 hover:bg-emerald-700 hover:text-white"
                                                            : msgStatus === 'sent'
                                                                ? "bg-yellow-400 text-yellow-950 border-yellow-400 hover:bg-yellow-500 hover:text-yellow-950"
                                                                : "text-muted-foreground border-border/40 hover:bg-muted"
                                                    )}
                                                    title={
                                                        msgStatus === 'confirmed' ? "Mensagem confirmada (clique para limpar)"
                                                        : msgStatus === 'sent' ? "Mensagem enviada (clique para confirmar)"
                                                        : "Confirmação por Mensagem / WhatsApp (clique para marcar como enviada)"
                                                    }
                                                >
                                                    <MessageSquare className="h-3.5 w-3.5" />
                                                </Button>
                                            );
                                        })()}

                                        <SendConfirmationButton
                                            stop={stop}
                                            onSent={() => applyStopChange(cs => cs.map(s => s.serviceOrder === stop.serviceOrder ? markMessageSent(s) : s))}
                                        />

                                        <span className="w-px h-5 bg-border shrink-0 hidden lg:block" />

                                        <div className="flex gap-0.5 shrink-0">
                                            <Button type="button" variant="ghost" size="icon" className="h-7 w-7" onClick={() => handleMoveStop(index, 'up')} disabled={index === 0} title="Subir">
                                                <ArrowUp className="h-4 w-4" />
                                            </Button>
                                            <Button type="button" variant="ghost" size="icon" className="h-7 w-7" onClick={() => handleMoveStop(index, 'down')} disabled={index === parsedStops.length - 1} title="Descer">
                                                <ArrowDown className="h-4 w-4" />
                                            </Button>
                                            {mode === 'edit' && (
                                                <Button type="button" variant="ghost" size="icon" className="h-7 w-7" title="Realocar para outra rota" onClick={() => handleOpenReallocate(stop, index)}>
                                                    <ArrowRightLeft className="h-4 w-4 text-blue-500" />
                                                </Button>
                                            )}
                                            <Button
                                                type="button"
                                                variant="ghost"
                                                size="icon"
                                                className="h-7 w-7"
                                                onClick={() => {
                                                    if (alreadyCollected) {
                                                        toast({
                                                            variant: "destructive",
                                                            title: "Não é possível remover",
                                                            description: "Esta parada já foi coletada/atendida e não pode ser excluída da rota.",
                                                        });
                                                        return;
                                                    }
                                                    handleRemoveStop(index);
                                                }}
                                                title={alreadyCollected ? "Já coletada — não pode ser removida" : "Remover"}
                                            >
                                                <Trash2 className={cn("h-4 w-4", alreadyCollected ? "text-muted-foreground/40" : "text-destructive")} />
                                            </Button>
                                        </div>
                                    </div>

                                    {isExpanded && (
                                        <div className="px-3 pb-3 pl-11 pt-2.5 border-t space-y-3">
                                            {stop.zipMismatch && (
                                                <div className="text-[11px] text-red-700 dark:text-red-300 bg-red-50 dark:bg-red-950/30 border border-red-200 dark:border-red-900 rounded px-2 py-1.5">
                                                    ⚠️ CEP ({stop.zipCode}) pertence a {stop.suggestedCityState}, mas a parada está em {stop.city}.
                                                </div>
                                            )}

                                            <div className="grid grid-cols-2 md:grid-cols-4 gap-x-4 gap-y-2 text-xs">
                                                <div className="col-span-2 md:col-span-1">
                                                    <span className="text-[10px] text-muted-foreground block">Cliente</span>
                                                    <span className="font-medium">{stop.consumerName || '—'}</span>
                                                </div>
                                                <div className="col-span-2 md:col-span-1">
                                                    <span className="text-[10px] text-muted-foreground block">Modelo</span>
                                                    <span className="font-mono break-words">{stop.model || '—'}</span>
                                                </div>
                                            </div>

                                            <div className="h-px bg-border" />

                                            <div>
                                                <span className="text-[10px] text-muted-foreground block mb-1">Peças</span>
                                                <div className="flex flex-wrap items-center gap-1.5">
                                                    {(stop.parts || []).map((part, pIndex) => (
                                                        <div key={pIndex} className="flex items-center gap-1 bg-muted border rounded pl-1.5 pr-1 py-0.5">
                                                            <Input
                                                                value={part.code}
                                                                onChange={(e) => handlePartChange(index, pIndex, 'code', e.target.value)}
                                                                placeholder="Código"
                                                                className="h-6 w-24 text-[11px] font-mono border-0 bg-transparent px-1 shadow-none focus-visible:ring-1"
                                                            />
                                                            <span className="text-[11px] text-muted-foreground">×</span>
                                                            <Input
                                                                type="number"
                                                                min={1}
                                                                value={part.quantity}
                                                                onChange={(e) => handlePartChange(index, pIndex, 'quantity', e.target.value)}
                                                                className="h-6 w-10 text-[11px] font-mono border-0 bg-transparent px-1 shadow-none focus-visible:ring-1"
                                                            />
                                                            <button
                                                                type="button"
                                                                onClick={() => handleRemovePart(index, pIndex)}
                                                                className="text-muted-foreground/50 hover:text-destructive shrink-0"
                                                            >
                                                                <X className="h-3 w-3" />
                                                            </button>
                                                        </div>
                                                    ))}
                                                    <Button
                                                        type="button"
                                                        variant="outline"
                                                        size="sm"
                                                        className="h-6 text-[11px] px-2 gap-1"
                                                        onClick={() => handleAddPart(index)}
                                                    >
                                                        <Plus className="h-3 w-3" /> Peça
                                                    </Button>
                                                </div>
                                            </div>

                                            <div className="flex flex-wrap gap-x-6 gap-y-3">
                                                <div>
                                                    <span className="text-[10px] text-muted-foreground block mb-1">Turno personalizado</span>
                                                    <Input
                                                        className="h-7 text-xs w-[90px]"
                                                        value={stop.turn && !['M', 'T', 'C'].includes(stop.turn) ? stop.turn : ''}
                                                        onChange={(e) => handleTurnChange(index, e.target.value)}
                                                        placeholder="Outro"
                                                    />
                                                </div>

                                                <div className="flex-1 min-w-[220px]">
                                                    <span className="text-[10px] text-muted-foreground block mb-1">Endereço detalhado</span>
                                                    <Input
                                                        placeholder="Rua, Nº, Bloco, Apto, referência..."
                                                        value={stop.addressDetails || ''}
                                                        onChange={(e) => {
                                                            setParsedStops(cs => { const n = [...cs]; n[index].addressDetails = e.target.value; return n; });
                                                        }}
                                                        className="h-8 text-xs"
                                                    />
                                                </div>
                                            </div>

                                            <div>
                                                <span className="text-[10px] text-muted-foreground block mb-1">Observações</span>
                                                <Textarea
                                                    placeholder="Observações sobre essa parada..."
                                                    value={stop.observations || ''}
                                                    onChange={(e) => handleObservationsChange(index, e.target.value)}
                                                    className="text-xs min-h-[60px] resize-y"
                                                    rows={2}
                                                />
                                            </div>
                                        </div>
                                    )}
                                </div>
                                {(() => {
                                    const daySummary = daySummaryByServiceOrder.get(stop.serviceOrder);
                                    if (!daySummary) return null;
                                    return (
                                        <div className="flex items-center gap-2 my-2">
                                            <div className="flex-1 h-px bg-border" />
                                            <span className="text-[10px] font-bold text-muted-foreground uppercase tracking-wide bg-muted px-2.5 py-1 rounded-full whitespace-nowrap">
                                                {legsLoading
                                                    ? "calculando…"
                                                    : `${daySummary.label} · ${daySummary.osCount} OS · ${daySummary.km.toFixed(1)} km${daySummary.returnKm !== undefined ? ` · retorno ${endPoint ? "ao ponto de chegada" : "à base"}: ${daySummary.returnKm.toFixed(1)} km · ${formatPlanDuration(daySummary.returnMin ?? 0)}` : ""}`}
                                            </span>
                                            <div className="flex-1 h-px bg-border" />
                                        </div>
                                    );
                                })()}
                                </React.Fragment>
                            );
                        }) : (
                            <div className="h-24 flex items-center justify-center text-center text-sm text-muted-foreground">
                                A pré-visualização aparecerá aqui.
                            </div>
                        )}

                        {/* Resumo final: km total da rota e retorno à base (último trecho do circuito) */}
                        {activeStops.length > 0 && (() => {
                            const totalKm = legKm.reduce((a, b) => a + (b ?? 0), 0);
                            const totalMin = legDurationMin.reduce((a, b) => a + (b ?? 0), 0);
                            const returnIdx = activeStops.length; // legs: saída→1ª, ..., última→chegada
                            const returnKm = legKm[returnIdx];
                            const returnMin = legDurationMin[returnIdx];
                            return (
                                <div className="mt-2 rounded-lg border bg-muted/40 px-3 py-2.5 flex flex-wrap items-center justify-between gap-x-6 gap-y-1.5">
                                    {legsLoading || legKm.length === 0 ? (
                                        <span className="text-xs text-muted-foreground animate-pulse">calculando resumo da rota…</span>
                                    ) : (
                                        <>
                                            <div className="flex flex-col">
                                                <span className="text-[10px] font-bold uppercase tracking-wide text-muted-foreground">Total da rota (ida e volta)</span>
                                                <span className="text-sm font-semibold">
                                                    {totalKm.toFixed(1).replace(".", ",")} km · {formatPlanDuration(totalMin)} de viagem
                                                </span>
                                            </div>
                                            {returnKm !== undefined && (
                                                <div className="flex flex-col sm:text-right">
                                                    <span className="text-[10px] font-bold uppercase tracking-wide text-muted-foreground">
                                                        Retorno {endPoint ? "ao ponto de chegada" : "à base"}
                                                    </span>
                                                    <span className="text-sm font-semibold">
                                                        {returnKm.toFixed(1).replace(".", ",")} km · {formatPlanDuration(returnMin ?? 0)}
                                                    </span>
                                                </div>
                                            )}
                                        </>
                                    )}
                                </div>
                            );
                        })()}
                    </div>
                    )}
                    {(previewViewTab === 'map' || previewViewTab === 'split') && dayPlanInfo && dayPlanInfo.days.length > 1 && (
                        <div className="flex flex-wrap items-center gap-1.5 lg:col-span-2 -mb-1">
                            <span className="text-[11px] text-muted-foreground font-medium">Ver no mapa:</span>
                            <button type="button" onClick={() => setMapDay('all')} className={cn("px-2.5 py-0.5 rounded-full text-[11px] font-semibold border transition-colors", mapDay === 'all' ? "bg-foreground text-background border-foreground" : "text-muted-foreground hover:bg-muted")}>
                                Todos os dias
                            </button>
                            {dayPlanInfo.days.map(d => (
                                <button
                                    key={d.index}
                                    type="button"
                                    onClick={() => setMapDay(d.index)}
                                    className="px-2.5 py-0.5 rounded-full text-[11px] font-semibold border transition-colors"
                                    style={{ background: mapDay === d.index ? d.color : 'transparent', borderColor: d.color, color: mapDay === d.index ? 'white' : d.color }}
                                >
                                    {d.label}
                                </button>
                            ))}
                        </div>
                    )}
                    {(previewViewTab === 'map' || previewViewTab === 'split') && (
                        <div className={cn("rounded-lg border overflow-hidden h-[500px]", previewViewTab === 'split' && "lg:sticky lg:top-4")}>
                            {parsedStops.length > 0 ? (
                                <DynamicalRouteMap
                                    routes={[]}
                                    activeStops={previewMapStops}
                                    onFerryPreferenceChange={handleFerryPreferenceChange}
                                />
                            ) : (
                                <div className="h-full flex items-center justify-center text-center text-sm text-muted-foreground">
                                    A pré-visualização aparecerá aqui.
                                </div>
                            )}
                        </div>
                    )}
                    </div>
                </div>

                <div className="space-y-4 border-t pt-6">
                    <button
                        type="button"
                        onClick={() => setManualAddOpen(o => !o)}
                        className="flex items-center gap-2 font-semibold text-base hover:opacity-80 transition-opacity"
                        aria-expanded={manualAddOpen}
                    >
                        {manualAddOpen ? <ChevronDown className="h-4 w-4" /> : <ChevronRight className="h-4 w-4" />}
                        Adicionar Parada Manualmente
                    </button>
                    {manualAddOpen && (<div className="space-y-4">
                    <div className="grid grid-cols-2 md:grid-cols-3 xl:grid-cols-4 gap-4">
                        <div className="space-y-1">
                            <Label htmlFor="manual-serviceOrder" className="text-xs">Nº da OS *</Label>
                            <Input id="manual-serviceOrder" name="serviceOrder" value={manualStopData.serviceOrder} onChange={handleManualStopInputChange} placeholder="Obrigatório" />
                        </div>
                        <div className="space-y-1">
                            <Label htmlFor="manual-ascJobNumber" className="text-xs">ASC Job No.</Label>
                            <Input id="manual-ascJobNumber" name="ascJobNumber" value={manualStopData.ascJobNumber} onChange={handleManualStopInputChange} />
                        </div>
                        <div className="space-y-1 col-span-2">
                            <Label htmlFor="manual-consumerName" className="text-xs">Nome Cliente *</Label>
                            <Input id="manual-consumerName" name="consumerName" value={manualStopData.consumerName} onChange={handleManualStopInputChange} placeholder="Obrigatório" />
                        </div>
                        <div className="space-y-1">
                            <Label htmlFor="manual-city" className="text-xs">Cidade *</Label>
                            <Input id="manual-city" name="city" value={manualStopData.city} onChange={handleManualStopInputChange} placeholder="Obrigatório" />
                        </div>
                        <div className="space-y-1">
                            <Label htmlFor="manual-neighborhood" className="text-xs">Bairro</Label>
                            <Input id="manual-neighborhood" name="neighborhood" value={manualStopData.neighborhood} onChange={handleManualStopInputChange} />
                        </div>
                        <div className="space-y-1">
                            <Label htmlFor="manual-model" className="text-xs">Modelo *</Label>
                            <Input id="manual-model" name="model" value={manualStopData.model} onChange={handleManualStopInputChange} placeholder="Obrigatório" />
                        </div>
                        <div className="space-y-1">
                            <Label htmlFor="manual-ts" className="text-xs">TS</Label>
                            <Input id="manual-ts" name="ts" value={manualStopData.ts} onChange={handleManualStopInputChange} />
                        </div>
                        <div className="space-y-1">
                            <Label htmlFor="manual-warrantyType" className="text-xs">OW/LP</Label>
                            <Input id="manual-warrantyType" name="warrantyType" value={manualStopData.warrantyType} onChange={handleManualStopInputChange} />
                        </div>
                        <div className="space-y-1">
                            <Label htmlFor="manual-stopType" className="text-xs">Tipo *</Label>
                            <Select value={manualStopData.stopType} onValueChange={handleManualStopSelectChange}>
                                <SelectTrigger><SelectValue /></SelectTrigger>
                                <SelectContent>
                                    <SelectItem value="padrao">Padrão</SelectItem>
                                    <SelectItem value="coleta">Coleta</SelectItem>
                                    <SelectItem value="entrega">Entrega</SelectItem>
                                </SelectContent>
                            </Select>
                        </div>
                        {manualStopData.stopType === 'coleta' && (
                            <div className="space-y-1">
                                <Label htmlFor="manual-collectionType" className="text-xs">Tipo de Coleta *</Label>
                                <Select
                                    value={manualStopData.collectionType}
                                    onValueChange={(v) => setManualStopData(prev => ({ ...prev, collectionType: v as any }))}
                                >
                                    <SelectTrigger><SelectValue placeholder="Selecione..." /></SelectTrigger>
                                    <SelectContent>
                                        <SelectItem value="reparo">Reparo</SelectItem>
                                        <SelectItem value="rma">RMA</SelectItem>
                                        <SelectItem value="eco">Eco</SelectItem>
                                        <SelectItem value="descarte">Descarte</SelectItem>
                                    </SelectContent>
                                </Select>
                            </div>
                        )}
                        <div className="space-y-1 col-span-2 md:col-span-3 xl:col-span-4">
                            <Label htmlFor="manual-addressDetails" className="text-xs">Endereço Detalhado (Opcional)</Label>
                            <Input id="manual-addressDetails" name="addressDetails" value={manualStopData.addressDetails} onChange={handleManualStopInputChange} placeholder="Rua, Nº, Apto, Condomínio, Referência..." />
                        </div>
                    </div>
                    <Button type="button" onClick={handleAddManualStop} className="w-full sm:w-auto">Adicionar Parada à Rota</Button>
                    </div>)}
                </div>

                <div className="space-y-3 border-t pt-6">
                    <Label className="font-semibold text-base">Colar mais paradas (mesmo formato da planilha)</Label>
                    <p className="text-xs text-muted-foreground">
                        Cole aqui apenas as novas linhas da planilha. As paradas já existentes e suas confirmações (📞 / 💬) são mantidas — nada é sobrescrito.
                    </p>
                    <Textarea
                        value={appendText}
                        onChange={(e) => setAppendText(e.target.value)}
                        placeholder="Cole aqui as linhas da planilha das novas paradas..."
                        className="min-h-[90px] font-mono text-xs"
                    />
                    <DuplicateOrdersNotice stops={appendPreview.parsed} excludeRouteId={initialData?.id} />

                    {appendText.trim() && (
                        <div className="rounded-md border bg-muted/30 p-2.5 space-y-2">
                            {appendPreview.parsed.length === 0 ? (
                                <p className="text-xs text-muted-foreground">Nenhuma parada reconhecida no texto colado. Confira se está no mesmo formato da planilha.</p>
                            ) : (
                                <>
                                    <p className="text-xs font-medium">
                                        <span className="text-emerald-600 dark:text-emerald-400">{appendPreview.news.length} nova(s)</span>
                                        {appendPreview.dups.length > 0 && (
                                            <span className="text-muted-foreground"> · {appendPreview.dups.length} já na rota (ignorada(s))</span>
                                        )}
                                    </p>
                                    <div className="space-y-1 max-h-44 overflow-y-auto">
                                        {appendPreview.news.map((s, i) => (
                                            <div key={`n-${i}`} className="flex items-center gap-2 text-xs">
                                                <span className="font-mono font-medium shrink-0">{s.serviceOrder}</span>
                                                {s.warrantyType && (
                                                    <span className={cn(
                                                        "text-[9px] font-bold px-1 rounded shrink-0",
                                                        s.warrantyType === 'LP' ? "bg-amber-100 text-amber-800 dark:bg-amber-950 dark:text-amber-300" : "bg-slate-200 text-slate-700 dark:bg-slate-800 dark:text-slate-300"
                                                    )}>{s.warrantyType}</span>
                                                )}
                                                <span className="text-muted-foreground truncate">{[s.consumerName, s.city].filter(Boolean).join(' · ') || '—'}</span>
                                                {s.model && <span className="font-mono text-[10px] text-muted-foreground truncate hidden sm:inline">{s.model}</span>}
                                                {s.parts && s.parts.length > 0 && <span className="text-[10px] text-muted-foreground shrink-0 ml-auto">{s.parts.length} peça(s)</span>}
                                            </div>
                                        ))}
                                        {appendPreview.dups.map((s, i) => (
                                            <div key={`d-${i}`} className="flex items-center gap-2 text-xs opacity-50">
                                                <span className="font-mono line-through shrink-0">{s.serviceOrder}</span>
                                                <span className="text-[10px] text-muted-foreground">já na rota</span>
                                            </div>
                                        ))}
                                    </div>
                                </>
                            )}
                        </div>
                    )}

                    <Button
                        type="button"
                        variant="outline"
                        onClick={handleAppendPastedStops}
                        disabled={appendPreview.news.length === 0}
                        className="w-full sm:w-auto"
                    >
                        {appendPreview.news.length > 0
                            ? `Adicionar ${appendPreview.news.length} parada(s)`
                            : "Adicionar paradas coladas"}
                    </Button>
                </div>

            </CardContent>

            <CardFooter className="flex justify-end gap-2">
                <Button variant="outline" onClick={onCancel}>Cancelar</Button>
                {isDraftEdit ? (
                    <>
                        <Button variant="outline" onClick={() => handleSave(false)} disabled={isSubmitting}>
                            <Save className="mr-2 h-4 w-4" /> {isSubmitting ? "Salvando..." : "Salvar Rascunho"}
                        </Button>
                        <Button onClick={() => handleSave(true)} disabled={isSubmitting} className="bg-emerald-600 hover:bg-emerald-700">
                            <Rocket className="mr-2 h-4 w-4" /> Publicar Rota
                        </Button>
                    </>
                ) : (
                    <>
                        {mode === 'add' && (
                            <Button variant="outline" onClick={() => handleSave(false, true)} disabled={isSubmitting}>
                                <Save className="mr-2 h-4 w-4" /> Salvar como Rascunho
                            </Button>
                        )}
                        <Button onClick={() => handleSave()} disabled={isSubmitting}>
                            <Save className="mr-2 h-4 w-4" /> {isSubmitting ? "Salvando..." : mode === 'add' ? "Postar Rota" : "Salvar Rota"}
                        </Button>
                    </>
                )}
            </CardFooter>
        </Card>

        <Dialog open={historyOpen} onOpenChange={setHistoryOpen}>
            <DialogContent className="max-w-2xl max-h-[85vh] overflow-y-auto">
                <DialogHeader>
                    <DialogTitle>Histórico de alterações — {routeName || "rota"}</DialogTitle>
                    <DialogDescription>Quem mudou o quê e quando (inclui o que o técnico faz pelo celular).</DialogDescription>
                </DialogHeader>
                {historyOpen && initialData?.id && <RouteHistory routeId={initialData.id} />}
            </DialogContent>
        </Dialog>

        <AlertDialog open={!!conflict} onOpenChange={(o) => { if (!o) setConflict(null); }}>
            <AlertDialogContent>
                <AlertDialogHeader>
                    <AlertDialogTitle>Esta rota foi alterada por outra pessoa</AlertDialogTitle>
                    <AlertDialogDescription>
                        Desde que você abriu, alguém (outro admin ou o técnico, pelo celular) mexeu nesta rota. Se salvar agora, a sua versão
                        substitui a dele e o que ele fez pode ser perdido. O mais seguro é fechar, reabrir a rota e refazer a sua alteração.
                    </AlertDialogDescription>
                </AlertDialogHeader>
                <AlertDialogFooter>
                    <AlertDialogCancel onClick={() => setConflict(null)}>Voltar sem salvar</AlertDialogCancel>
                    <AlertDialogAction
                        className="bg-destructive hover:bg-destructive/90"
                        onClick={async () => {
                            const retry = conflict?.retry;
                            setConflict(null);
                            if (retry) await retry();
                        }}
                    >
                        Salvar mesmo assim
                    </AlertDialogAction>
                </AlertDialogFooter>
            </AlertDialogContent>
        </AlertDialog>

        <Dialog open={isReallocateOpen} onOpenChange={(open) => { if (!isReallocating) setIsReallocateOpen(open); }}>
            <DialogContent className="max-w-md">
                <DialogHeader>
                    <DialogTitle className="flex items-center gap-2">
                        <ArrowRightLeft className="h-5 w-5 text-blue-500" />
                        Realocar Atendimento
                    </DialogTitle>
                    <DialogDescription>
                        Mova a OS <span className="font-mono font-bold">{stopToReallocate?.stop.serviceOrder}</span> para outra rota (ativa ou rascunho).
                        Todas as peças e rastreios serão preservados.
                    </DialogDescription>
                </DialogHeader>
                <div className="space-y-4 py-2">
                    {stopToReallocate && (
                        <div className="rounded-lg bg-muted p-3 text-sm space-y-1">
                            <p><span className="text-muted-foreground">Cliente:</span> <span className="font-medium">{stopToReallocate?.stop.consumerName}</span></p>
                            <p><span className="text-muted-foreground">Cidade:</span> <span className="font-medium">{stopToReallocate?.stop.city}</span></p>
                            <p><span className="text-muted-foreground">Modelo:</span> <span className="font-medium">{stopToReallocate?.stop.model}</span></p>
                            {(stopToReallocate?.stop.parts?.length ?? 0) > 0 && (
                                <p><span className="text-muted-foreground">Peças:</span> <span className="font-mono text-xs">{stopToReallocate?.stop.parts?.map(p => `${p.code} x${p.quantity}`).join(', ')}</span></p>
                            )}
                        </div>
                    )}
                    <div className="space-y-2">
                        <Label>Rota de Destino</Label>
                        {isLoadingRoutes ? (
                            <ListSkeleton rows={3} label="Carregando rotas" />
                        ) : availableRoutes.length === 0 ? (
                            <p className="text-sm text-muted-foreground">Nenhuma outra rota ativa ou rascunho disponível.</p>
                        ) : (
                            <Select value={targetRouteId} onValueChange={setTargetRouteId}>
                                <SelectTrigger>
                                    <SelectValue placeholder="Selecione a rota destino" />
                                </SelectTrigger>
                                <SelectContent>
                                    {availableRoutes.map(r => (
                                        <SelectItem key={r.id} value={r.id}>
                                            <div className="flex flex-col">
                                                <span className="font-medium">{r.name}{r.isDraft && !r.isActive ? <span className="ml-1.5 rounded border border-amber-300 bg-amber-50 px-1 text-[10px] font-semibold text-amber-800 dark:border-amber-800 dark:bg-amber-950/40 dark:text-amber-300">Rascunho</span> : null}</span>
                                                <span className="text-xs text-muted-foreground">
                                                    {r.technicianName || 'Técnico não definido'} · {(r.stops || []).filter(st => !st.isReallocated).length} paradas
                                                    {r.departureDate instanceof Date
                                                        ? ` · ${format(r.departureDate, "dd/MM", { locale: ptBR })}`
                                                        : r.plannedDate ? ` · ${format(new Date(r.plannedDate), "dd/MM", { locale: ptBR })}` : ''}
                                                </span>
                                            </div>
                                        </SelectItem>
                                    ))}
                                </SelectContent>
                            </Select>
                        )}
                    </div>
                </div>
                <DialogFooter>
                    <Button variant="outline" onClick={() => setIsReallocateOpen(false)} disabled={isReallocating}>
                        Cancelar
                    </Button>
                    <Button
                        onClick={handleConfirmReallocate}
                        disabled={!targetRouteId || isReallocating || isLoadingRoutes}
                        className="gap-2"
                    >
                        {isReallocating
                            ? <><Loader2 className="h-4 w-4 animate-spin" /> Realocando...</>
                            : <><ArrowRightLeft className="h-4 w-4" /> Confirmar Realocação</>}
                    </Button>
                </DialogFooter>
            </DialogContent>
        </Dialog>
        </>
    );
}

function RouteDetailsRow({ stop, index, serviceOrders, routeCreatedAt }: { stop: RouteStop, index: number, serviceOrders: ServiceOrder[], routeCreatedAt: string | Date }) {
    const createdAtDate = new Date(routeCreatedAt);
    const relatedOsList = serviceOrders.filter(os =>
        os.serviceOrderNumber === stop.serviceOrder && !os.ignoreInRoute &&
        isAfter(os.date, createdAtDate)
    );
    // serviceOrders vem ordenado por data DESCENDENTE (mais recente primeiro) - por isso
    // ordenamos explicitamente aqui em vez de confiar na ordem do array pra achar a OS mais
    // recente (pegar o "último" item de um array descendente pegava a mais ANTIGA).
    const relatedOs = relatedOsList.length > 0
        ? [...relatedOsList].sort((a, b) => b.date.getTime() - a.date.getTime())[0]
        : null;

    const isPending = relatedOs && (relatedOs.isFinalized === false);
    const isCompleted = relatedOs && (relatedOs.isFinalized !== false);

    const getRowClass = () => {
        if (stop.isReallocated) return "bg-slate-100 dark:bg-slate-900/50 line-through text-slate-400 dark:text-slate-500 opacity-60";
        if (isPending) return "bg-red-100 dark:bg-red-900/50 text-red-900 dark:text-red-100";
        if (isCompleted) return "bg-green-100 dark:bg-green-900/50 line-through text-slate-500 opacity-60";
        switch (stop.stopType) {
            case 'coleta': return 'bg-yellow-100 dark:bg-yellow-900/50';
            case 'entrega': return 'bg-blue-100 dark:bg-blue-900/50';
            default: return '';
        }
    };

    const stopTypeLabels = {
        padrao: 'Padrão',
        coleta: 'Coleta',
        entrega: 'Entrega'
    };

    const collectionTypeLabels = {
        reparo: 'Reparo',
        rma: 'RMA',
        eco: 'Eco',
        descarte: 'Descarte'
    } as const;

    const getStopTypeDisplay = () => {
        const base = stopTypeLabels[stop.stopType || 'padrao'];
        if (stop.stopType === 'coleta' && stop.collectionType) {
            const collectionLabel = collectionTypeLabels[stop.collectionType];
            return `${base} (${collectionLabel})`;
        }
        return base;
    };


    return (
        <React.Fragment>
            <CollapsibleTrigger asChild>
                <TableRow className={cn("cursor-pointer", getRowClass())}>
                    <TableCell className="font-mono">
                        <span className="flex items-center gap-1.5">
                            {stop.serviceOrder}
                            {stop.isReallocated && (
                                <Badge variant="outline" className="text-amber-700 border-amber-200 bg-amber-50 dark:bg-amber-950 dark:text-amber-400 text-[9px] px-1.5 py-0 flex items-center">
                                    Realocado
                                </Badge>
                            )}
                        </span>
                        {isCompleted && relatedOs && (
                            <span className="block text-[10px] font-sans font-bold text-emerald-700 dark:text-emerald-400 no-underline mt-0.5 whitespace-nowrap">
                                ✓ Concluído {format(relatedOs.date, "dd/MM 'às' HH:mm")}
                            </span>
                        )}
                    </TableCell>
                    <TableCell className="font-mono">{stop.ascJobNumber}</TableCell>
                    <TableCell>{getStopTypeDisplay()}</TableCell>
                    <TableCell>{stop.city}</TableCell>
                    <TableCell>{stop.neighborhood}</TableCell>
                    <TableCell>{stop.model}</TableCell>
                    <TableCell>{stop.ts}</TableCell>
                    <TableCell>{stop.warrantyType}</TableCell>
                    <TableCell>
                            {(stop.parts || []).length > 0 ? (
                            <div>
                                {stop.parts.map((part, pIndex) => (
                                    <div key={pIndex} className="font-mono text-xs">
                                        {part.code} (x{part.quantity})
                                    </div>
                                ))}
                            </div>
                        ) : (
                            <span className="text-xs text-muted-foreground">N/A</span>
                        )}
                    </TableCell>
                    <TableCell className="text-right">
                        <ChevronDown className="h-4 w-4 transition-transform [&[data-state=open]]:rotate-180" />
                    </TableCell>
                </TableRow>
            </CollapsibleTrigger>
            <CollapsibleContent asChild>
                <tr className="bg-muted/50">
                    <TableCell colSpan={10} className="p-2">
                            <div className="p-2 bg-background/50 rounded space-y-2">
                            {stop.isReallocated && (
                                <div className="rounded-md bg-amber-50 dark:bg-amber-950/20 border border-amber-200 dark:border-amber-900 p-2">
                                    <p className="text-xs font-semibold text-amber-800 dark:text-amber-400">
                                        ⚠️ Este atendimento foi realocado para a rota: <span className="font-bold">{stop.reallocatedToRouteName}</span>
                                    </p>
                                </div>
                            )}
                            <div>
                                <p className="font-semibold text-xs mb-1">Nome Consumidor:</p>
                                <p className="text-sm text-foreground">{stop.consumerName || "N/A"}</p>
                            </div>
                            {isPending && (
                                <div className="rounded-md bg-red-50 dark:bg-red-900/20 border border-red-200 dark:border-red-800 p-2 space-y-1">
                                    <p className="font-semibold text-xs text-red-700 dark:text-red-400 mb-1">Registro do Técnico (Pendência):</p>
                                    {relatedOs?.pendingReason && (
                                        <p className="text-sm text-red-800 dark:text-red-300">
                                            <span className="font-bold">Motivo: </span>{relatedOs.pendingReason}
                                        </p>
                                    )}
                                    {relatedOs?.observations && (
                                        <p className="text-sm text-red-800 dark:text-red-300">
                                            <span className="font-bold">Observações: </span>{relatedOs.observations}
                                        </p>
                                    )}
                                    {!relatedOs?.pendingReason && !relatedOs?.observations && (
                                        <p className="text-sm text-muted-foreground">Nenhuma observação registrada.</p>
                                    )}
                                </div>
                            )}
                            {stop.statusComment && (
                                <div>
                                    <p className="font-semibold text-xs mb-1">Status ASC:</p>
                                    <p className="text-sm text-foreground">{stop.statusComment}</p>
                                </div>
                            )}
                            {(() => {
                                const addressQuery = stop.addressDetails
                                    ? encodeURIComponent(`${stop.addressDetails}, ${stop.neighborhood}, ${stop.city}`)
                                    : encodeURIComponent(`${stop.neighborhood ? stop.neighborhood + ', ' : ''}${stop.city}`);

                                return (
                                    <div className="pt-2">
                                        <Button 
                                            size="sm" 
                                            variant="outline" 
                                            className="text-blue-600 border-blue-200 bg-blue-50 dark:bg-blue-900/30 hover:bg-blue-100 hover:text-blue-700"
                                            onClick={(e) => {
                                                e.stopPropagation();
                                                window.open(`https://www.google.com/maps/search/?api=1&query=${addressQuery}`, '_blank');
                                            }}
                                        >
                                            <MapPin className="mr-2 h-4 w-4" />
                                            Visualizar no Mapa
                                        </Button>
                                    </div>
                                );
                            })()}
                        </div>
                    </TableCell>
                </tr>
            </CollapsibleContent>
        </React.Fragment>
    )
}

export default function RoutesPage() {
    const queryClient = useQueryClient();
    const { toast } = useToast();
    const { activeUnidadeId, appUser } = useAuth();
    const isMaster = appUser?.role === 'master';
    // Barra a entrada nos 3 fluxos de criar rota nova (não editar/continuar
    // rascunho existente) logo no clique do botão - sem isso, master só
    // descobria que faltava escolher a unidade depois de preencher tudo e
    // tentar salvar, lá no fundo do formulário/assistente.
    const requireUnidadeToCreate = (): boolean => {
        if (isMaster && !activeUnidadeId) {
            toast({ variant: "destructive", title: "Selecione uma unidade", description: "Escolha uma unidade no seletor no topo antes de criar uma rota nova." });
            return false;
        }
        return true;
    };
    const { data: technicians = [] } = useTechnicians();
    const refreshDynamicData = () => queryClient.invalidateQueries();

    // --- Draft routes (always fully loaded, should be small) ---
    const [draftRoutes, setDraftRoutes] = useState<Route[]>([]);
    // --- Active routes (always fully loaded) ---
    const [activeRoutes, setActiveRoutes] = useState<Route[]>([]);
    // --- Inactive routes (paginated) ---
    const [inactiveRoutes, setInactiveRoutes] = useState<Route[]>([]);
    const [lastInactiveDoc, setLastInactiveDoc] = useState<number | null>(null);
    const [hasMoreInactive, setHasMoreInactive] = useState(false);
    const [isLoadingMoreInactive, setIsLoadingMoreInactive] = useState(false);

    const [drivers, setDrivers] = useState<Driver[]>([]);
    const [isLoading, setIsLoading] = useState(true);
    const [selectedRoute, setSelectedRoute] = useState<Route | null>(null);
    const orderNumbers = useMemo(() => orderNumbersOf([...draftRoutes, ...activeRoutes, ...inactiveRoutes, selectedRoute]), [draftRoutes, activeRoutes, inactiveRoutes, selectedRoute]);
    const { data: serviceOrders, isLoading: loadingSo } = useRouteOrders(orderNumbers);
    const [isViewDialogOpen, setIsViewDialogOpen] = useState(false);
    const [isCancelDialogOpen, setIsCancelDialogOpen] = useState(false);
    const [isDeleteDraftDialogOpen, setIsDeleteDraftDialogOpen] = useState(false);
    const [routeToDelete, setRouteToDelete] = useState<Route | null>(null);
    const [showOnlyActive, setShowOnlyActive] = useState(true);

    const [activeTab, setActiveTab] = useState('list');
    const [formMode, setFormMode] = useState<'add' | 'edit'>('add');
    const [selectedRouteForEdit, setSelectedRouteForEdit] = useState<Route | null>(null);
    const [isWizardOpen, setIsWizardOpen] = useState(false);
    const [wizardInitialRoute, setWizardInitialRoute] = useState<Route | null>(null);
    const [isSplitPlannerOpen, setIsSplitPlannerOpen] = useState(false);
    const wizardUsed = useOpenedOnce(isWizardOpen);
    const splitPlannerUsed = useOpenedOnce(isSplitPlannerOpen);
    const [isRouteSearchOpen, setIsRouteSearchOpen] = useState(false);
    const [routeSearchTerm, setRouteSearchTerm] = useState("");
    // Termo vindo da busca do topo: abre a janela "achar OS nas rotas" já preenchida.
    useSearchHandoff("/admin/routes", term => { setRouteSearchTerm(term); setIsRouteSearchOpen(true); });

    // Atrasos reportados por cada selo de rota (RouteDelayBadge) - alimentam o alerta geral no topo.
    const [routeDelays, setRouteDelays] = useState<Record<string, number>>({});
    const reportDelay = useCallback((routeId: string, delayMin: number | null) => {
        setRouteDelays(prev => {
            if (delayMin === null) {
                if (!(routeId in prev)) return prev;
                const { [routeId]: _removed, ...rest } = prev;
                return rest;
            }
            return prev[routeId] === delayMin ? prev : { ...prev, [routeId]: delayMin };
        });
    }, []);

    const activeStopsForMap = useMemo(() => {
        if (!selectedRoute) return [];
        const routeCreatedAt = selectedRoute.createdAt instanceof Date 
            ? selectedRoute.createdAt 
            : (selectedRoute.createdAt as any)?.toDate?.() ?? new Date();

        return (selectedRoute.stops || []).map(stop => {
            const relatedOsList = serviceOrders.filter(os =>
                os.serviceOrderNumber === stop.serviceOrder && !os.ignoreInRoute &&
                isAfter(os.date, routeCreatedAt)
            );
            // Idem: pega a OS mais recente por data, não o "último" do array (que vem
            // ordenado por data descendente - o último item é o mais antigo).
            const lastOs = relatedOsList.length > 0
                ? [...relatedOsList].sort((a, b) => b.date.getTime() - a.date.getTime())[0]
                : null;

            let status: 'completed' | 'pending' | 'todo' = 'todo';
            if (lastOs) {
                if (lastOs.isFinalized === false) {
                    status = 'pending';
                } else {
                    status = 'completed';
                }
            }
            return {
                stop,
                route: selectedRoute,
                status
            };
        });
    }, [selectedRoute, serviceOrders]);

    const estimatedRouteTime = useMemo(() => {
        if (!selectedRoute) return "0 min";
        const stopsCount = (selectedRoute.stops || []).filter(st => !st.isReallocated).length;
        if (stopsCount === 0) return "0 min";
        
        const isInterior = selectedRoute.routeType?.toLowerCase() === 'interior';
        const travelTime = isInterior ? 50 : 25;
        const serviceTime = 40;
        
        const totalMinutes = stopsCount * (travelTime + serviceTime);
        const hours = Math.floor(totalMinutes / 60);
        const minutes = totalMinutes % 60;
        
        if (hours === 0) return `${minutes} min`;
        return minutes > 0 ? `${hours}h ${minutes}min` : `${hours}h`;
    }, [selectedRoute]);

    const INACTIVE_PAGE_SIZE = 10;
    /** Máximo de resultados de rotas antigas na busca (termo curto casa com o histórico inteiro). */
    const OLD_RESULTS_LIMIT = 30;

    const toRoute = (d: any, data: any): Route => ({
        ...data,
        id: d.id,
        departureDate: data.departureDate ? new Date(data.departureDate) : undefined,
        arrivalDate: data.arrivalDate ? new Date(data.arrivalDate) : undefined,
        createdAt: data.createdAt ? new Date(data.createdAt) : undefined,
    } as Route);

    const fetchRoutes = async () => {
        setIsLoading(true);
        try {
            const cutoff15Days = subDays(new Date(), 15);

            const [draftRoutesList, activeRoutesList, inactiveData, driversSnap] = await Promise.all([
                // Draft routes (should be small)
                routeService.getDraftRoutes(activeUnidadeId),
                // All active routes (no limit – should be small)
                routeService.getActiveRoutes(activeUnidadeId),
                // Inactive: only last 15 days
                routeService.getInactiveRoutesPaginated(INACTIVE_PAGE_SIZE, cutoff15Days, undefined, activeUnidadeId),
                driverService.getAll(activeUnidadeId)
            ]);

            setDraftRoutes(draftRoutesList);
            setActiveRoutes(activeRoutesList);

            setInactiveRoutes(inactiveData.routes);
            // If we got a full page, there might be more older ones
            setLastInactiveDoc(inactiveData.lastVisible);
            setHasMoreInactive(inactiveData.routes.length === INACTIVE_PAGE_SIZE);

            setDrivers(driversSnap);
        } catch (error) {
            console.error("Error fetching routes: ", error);
            toast({ variant: "destructive", title: "Erro", description: "Não foi possível carregar as rotas." });
        } finally {
            setIsLoading(false);
        }
    };

    const handleLoadMoreInactive = async () => {
        if (!lastInactiveDoc || isLoadingMoreInactive) return;
        setIsLoadingMoreInactive(true);
        try {
            const data = await routeService.getInactiveRoutesPaginated(INACTIVE_PAGE_SIZE, undefined, lastInactiveDoc, activeUnidadeId);
            setInactiveRoutes(prev => [...prev, ...data.routes]);
            setLastInactiveDoc(data.lastVisible);
            setHasMoreInactive(data.routes.length === INACTIVE_PAGE_SIZE);
        } catch (error) {
            toast({ variant: "destructive", title: "Erro", description: "Não foi possível carregar mais rotas." });
        } finally {
            setIsLoadingMoreInactive(false);
        }
    };

    useEffect(() => {
        fetchRoutes();
    }, [toast, activeUnidadeId]);

    // Derived display list — rascunhos sempre aparecem primeiro, independente do filtro
    // de ativas/inativas (não são "inativas", são um estado à parte, ainda não postado).
    const listedRoutes = showOnlyActive
        ? [...draftRoutes, ...activeRoutes]
        : [...draftRoutes, ...activeRoutes, ...inactiveRoutes];
    // Busca rápida da lista por código da rota (RT-XXXX-XXXX) ou nome.
    const [routeQuery, setRouteQuery] = useState("");
    const filteredRoutes = routeQuery.trim() ? listedRoutes.filter(r => matchesRouteQuery(routeQuery, r)) : listedRoutes;
    // Paradas concluídas de cada rota da lista (OS lançada depois da criação da rota; parada realocada não conta).
    const progressById = useMemo(() => {
        const launchedAfter = new Map<string, number[]>();
        serviceOrders.forEach(os => {
            if (os.ignoreInRoute) return;
            const list = launchedAfter.get(os.serviceOrderNumber);
            if (list) list.push(os.date.getTime()); else launchedAfter.set(os.serviceOrderNumber, [os.date.getTime()]);
        });
        const out = new Map<string, { done: number; total: number }>();
        listedRoutes.forEach(route => {
            const stops = (route.stops || []).filter(st => !st.isReallocated);
            const createdMs = route.createdAt ? new Date(route.createdAt as Date).getTime() : 0;
            const done = stops.filter(stop => createdMs > 0 && (launchedAfter.get(stop.serviceOrder) || []).some(t => t > createdMs)).length;
            out.set(route.id, { done, total: stops.length });
        });
        return out;
    // eslint-disable-next-line react-hooks/exhaustive-deps
    }, [serviceOrders, draftRoutes, activeRoutes, inactiveRoutes, showOnlyActive]);
    const progressOfRoute = (route: Route) => progressById.get(route.id) || { done: 0, total: 0 };

    // Busca uma OS dentro das rotas listadas (respeita o filtro "só ativas") - útil pra achar
    // rapidamente em qual rota uma OS específica está sem abrir uma por uma.
    // Dia em que a OS está planejada para ATENDIMENTO (não é a saída da rota: uma rota de vários dias atende cada OS
    // num dia). Rota de entrega = dia programado; as demais = mesma regra do Planejamento (stopVisitDay). A hora é o
    // horário previsto gravado pelo modo planejamento, quando houver.
    const brDay = (d: Date | string) => format(new Date(d), "dd/MM/yyyy");
    const attendanceLabel = (iso: string, stop: RouteStop) => {
        const eta = (stop.etaStart || "").trim();
        if (!iso) return "Atendimento: sem dia definido" + (eta ? ` (previsto às ${eta})` : "");
        return `Atendimento: ${brDay(iso + "T12:00:00")}${eta ? " às " + eta : ""}`;
    };
    const routeDepartureLabel = (route: Route) => {
        const d = route.departureDate || route.plannedDate;
        return d ? "Saída da rota: " + brDay(d) : "Rota sem data de saída";
    };

    // Rotas antigas e inativas (fora das listas da tela): o banco procura no histórico inteiro, a partir de 4 caracteres.
    const historyTerm = isRouteSearchOpen ? routeSearchTerm.trim() : "";
    const history = useRouteSearch(historyTerm);
    const searchingHistory = historyTerm.length >= 4 && !history.data && !history.isError;

    const stopMatches = useMemo(
        () => matchStopsByOrder(listedRoutes, history.data || [], routeSearchTerm),
        [routeSearchTerm, listedRoutes, history.data]
    );
    // As OS lançadas das paradas antigas não estão entre as que a tela já carregou.
    const oldNumbers = useMemo(() => orderNumbersOf([{ stops: stopMatches.old.slice(0, OLD_RESULTS_LIMIT).map(m => m.stop) }]), [stopMatches]);
    const oldOrders = useRouteOrders(oldNumbers);

    const routeSearchResults = useMemo(() => {
        if (stopMatches.open.length + stopMatches.old.length === 0) return [];
        const orders = mergeOrders(serviceOrders, oldOrders.data);
        const withStatus = ({ route, stop }: { route: Route; stop: RouteStop }, old: boolean) => {
            const relatedOsList = route.createdAt
                ? orders.filter(os => os.serviceOrderNumber === stop.serviceOrder && !os.ignoreInRoute && isAfter(os.date, route.createdAt as Date))
                : [];
            // Enquanto as OS antigas carregam, não mostra status (apareceria "A fazer" numa OS já concluída).
            const status: 'completed' | 'pending' | 'todo' | null = old && (oldOrders.isUpdating || oldOrders.isError)
                ? null
                : relatedOsList.length > 0
                    ? (relatedOsList[0].isFinalized === false ? 'pending' : 'completed') // a lista vem da mais recente
                    : 'todo';
            return { route, stop, status, old };
        };
        return [
            ...stopMatches.open.map(m => withStatus(m, false)),
            ...stopMatches.old.slice(0, OLD_RESULTS_LIMIT).map(m => withStatus(m, true)),
        ];
    }, [stopMatches, serviceOrders, oldOrders.data, oldOrders.isUpdating, oldOrders.isError]);

    // Rota antiga achada pelo código ou nome: a lista leve (sem paradas) acha, e a rota é buscada ao abrir.
    const { data: routeNames = [] } = useQuery({
        queryKey: ["route-names-search", appUser?.uid, activeUnidadeId],
        queryFn: () => routeService.getNames(activeUnidadeId),
        enabled: isRouteSearchOpen && routeSearchTerm.trim().length >= 3 && !!appUser?.uid,
        staleTime: 60 * 1000,
    });
    const oldRouteNameMatches = useMemo(() => {
        const term = routeSearchTerm.trim();
        if (term.length < 3) return [];
        const listed = new Set(listedRoutes.map(r => r.id));
        return routeNames.filter(r => !listed.has(r.id) && (matchesRouteCode(term, r) || (r.name || "").toLowerCase().includes(term.toLowerCase())));
    }, [routeSearchTerm, listedRoutes, routeNames]);
    const handleViewOldRoute = async (id: string) => {
        try {
            const route = await routeService.getById(id);
            if (!route) { toast({ variant: "destructive", title: "Rota não encontrada" }); return; }
            setIsRouteSearchOpen(false);
            handleOpenViewDialog(route);
        } catch {
            toast({ variant: "destructive", title: "Erro", description: "Não foi possível abrir a rota." });
        }
    };

    // Digitou o código (ou parte do nome) de uma rota no "Buscar": mostra a própria rota além das OS encontradas.
    const routeSearchRoutes = useMemo(() => {
        const term = routeSearchTerm.trim();
        if (term.length < 3) return [];
        return listedRoutes.filter(r => matchesRouteCode(term, r) || (r.name || "").toLowerCase().includes(term.toLowerCase()));
    }, [routeSearchTerm, listedRoutes]);

    // OS que também constam em Rota de Entrega (lista de controle): aparece na busca de OS, mesmo sem rota comum.
    const { data: deliveryRoutesForSearch = [] } = useQuery({
        queryKey: ["delivery-routes-search", appUser?.uid, activeUnidadeId],
        queryFn: () => routeService.getDeliveryRoutes(activeUnidadeId),
        enabled: isRouteSearchOpen && !!appUser?.uid,
        staleTime: 60 * 1000,
    });
    const deliveryByOrder = useMemo(() => {
        const map = new Map<string, Array<{ route: Route; stop: RouteStop }>>();
        // Inclui as OS realocadas (movidas para uma rota filha): a rota de entrega segue ativa e a OS continua constando nela.
        deliveryRoutesForSearch.forEach(dr => (dr.stops || []).forEach(st => {
            const list = map.get(st.serviceOrder) || [];
            list.push({ route: dr, stop: st });
            map.set(st.serviceOrder, list);
        }));
        return map;
    }, [deliveryRoutesForSearch]);
    // OS que chegou numa rota por realocação vale pelos dias da rota atual (as datas antigas vêm junto com ela).
    const reallocatedInto = useMemo(
        () => reallocationTargets([...listedRoutes, ...(history.data || []), ...deliveryRoutesForSearch]),
        [listedRoutes, history.data, deliveryRoutesForSearch]
    );
    const deliverySearchMatches = useMemo(() => {
        const term = routeSearchTerm.trim();
        if (!term) return [];
        return Array.from(deliveryByOrder.entries()).filter(([so]) => so.includes(term)).flatMap(([, list]) => list);
    }, [routeSearchTerm, deliveryByOrder]);

    const handleOpenDeleteDraftDialog = (route: Route) => {
        setRouteToDelete(route);
        setIsDeleteDraftDialogOpen(true);
    };

    const handleDeleteDraft = async () => {
        if (!routeToDelete) return;
        try {
            await routeService.remove(routeToDelete.id);
            queryClient.invalidateQueries({ queryKey: ["delivery-route"] });
            queryClient.invalidateQueries({ queryKey: ["delivery-children"] });
            toast({ title: "Rascunho excluído permanentemente." });
            setIsDeleteDraftDialogOpen(false);
            setRouteToDelete(null);
            fetchRoutes();
        } catch (error: any) {
            console.error("Error deleting draft: ", error);
            toast({ variant: "destructive", title: "Erro ao excluir", description: error?.message || "Não foi possível excluir o rascunho." });
        }
    };

    const handleCancelRoute = async () => {
        if (!selectedRoute) return;
        try {
            await routeService.update(selectedRoute.id, { isActive: false, isCanceled: true });
            // Rota filha cancelada: as OS dela voltam a ficar sem dia na rota de entrega (como na exclusão).
            if (selectedRoute.parentRouteId) {
                try { await routeService.releaseChildDays(selectedRoute); } catch (e) { console.warn("Não foi possível liberar os dias da rota de entrega", e); }
            }
            toast({ title: "Rota cancelada com sucesso!" });
            setIsCancelDialogOpen(false);
            setSelectedRoute(null);
            fetchRoutes();
            refreshDynamicData();
        } catch (error) {
            console.error("Error canceling route: ", error);
            toast({ variant: "destructive", title: "Erro", description: "Não foi possível cancelar a rota." });
        }
    };
    
    const handleFinalizeRoute = async (routeId: string) => {
        try {
            await routeService.finishRoute(routeId, new Date());
            toast({ title: "Rota finalizada com sucesso!" });
            fetchRoutes(); // refetch to update the list
            refreshDynamicData();
        } catch (error) {
            console.error("Error finalizing route: ", error);
            toast({ variant: "destructive", title: "Erro", description: "Não foi possível finalizar a rota." });
        }
    };

    const handleReopenRoute = async (route: Route) => {
        try {
            await routeService.reopenRoute(route.id);
            toast({ title: "Rota reativada", description: route.name + " voltou para as rotas ativas." });
            fetchRoutes();
            refreshDynamicData();
        } catch (error: any) {
            console.error("Error reopening route: ", error);
            toast({ variant: "destructive", title: "Erro", description: error?.message || "Não foi possível reativar a rota." });
        }
    };

    // Escapa texto pra dentro do XML SpreadsheetML (mesmo helper usado no export do Planejamento).
    const escapeXmlForExport = (str: string | number | undefined | null) => {
        if (str === undefined || str === null) return "";
        return String(str)
            .replace(/[\x00-\x08\x0B\x0C\x0E-\x1F]/g, '')
            .replace(/&/g, '&amp;')
            .replace(/</g, '&lt;')
            .replace(/>/g, '&gt;')
            .replace(/"/g, '&quot;')
            .replace(/'/g, '&apos;');
    };

    const handleExportActiveRoutes = async () => {
        const activeRoutesToExport = activeRoutes.filter((route: Route) => route.isActive);
        // Rascunhos (ainda não publicados) também saem na planilha, marcados como "Rascunho" e com a linha em amarelo.
        // Rota de entrega fica de fora: as OS dela entram mais abaixo.
        const draftRoutesToExport = draftRoutes.filter((route: Route) => route.isDraft && !route.isActive && !route.isCanceled && route.kind !== 'delivery');
        // OS que constam em alguma Rota de Entrega saem como tipo "Entrega" mesmo que a rota do técnico tenha sido criada
        // por fora (colada da planilha) ou sem o vínculo com a rota de entrega. As OS da própria Rota de Entrega que ainda
        // não estão em rota ativa (a programar, com dia, em rascunho) entram na planilha no fim.
        const deliveryOrders = new Set<string>();
        let deliveryRoutes: Route[] = [];
        try {
            deliveryRoutes = await routeService.getDeliveryRoutes(activeUnidadeId);
            deliveryRoutes.forEach(dr => (dr.stops || []).forEach(st => { if (!st.isReallocated) deliveryOrders.add(st.serviceOrder); }));
        } catch (e) { console.warn("Não foi possível consultar as rotas de entrega para a planilha", e); }

        let exportOrders: ServiceOrder[];
        try {
            exportOrders = await serviceOrderService.getByNumbers(orderNumbersOf([...activeRoutesToExport, ...draftRoutesToExport, ...deliveryRoutes]));
        } catch (e) {
            console.error("Erro ao consultar as OS para a planilha", e);
            toast({ variant: "destructive", title: "Erro", description: "Não foi possível consultar as OS para montar a planilha. Tente de novo." });
            return;
        }

        if (activeRoutesToExport.length === 0 && draftRoutesToExport.length === 0 && deliveryRoutes.length === 0) {
            toast({ title: "Atenção", description: "Nenhuma rota ativa ou rascunho encontrado para exportar." });
            return;
        }

        const HEADERS = [
            "OS Nro.", "Nome da Rota", "Código da Rota", "Data de Saída", "Técnico", "Condutor", "ASC Job No.",
            "Nome Consumidor", "Cidade", "Bairro", "Modelo", "Tipo de Parada",
            "Data Planejada", "Status da OS", "Motivo Pendência", "Situação da Rota",
        ];

        type ReportRow = { values: (string | number)[]; status: 'A Fazer' | 'Pendente' | 'Finalizada'; draft?: boolean };
        const rows: ReportRow[] = [];

        [...activeRoutesToExport, ...draftRoutesToExport].forEach((route: Route) => {
            const isDraftRoute = !route.isActive;
            const routeName = route.name;
            const technician = route.technicianName || (isDraftRoute ? 'A definir' : 'N/A');
            const driver = route.driverName || (isDraftRoute ? 'A definir' : 'N/A');
            const departureValue = route.departureDate || (isDraftRoute ? route.plannedDate : undefined);
            const departure = departureValue instanceof Date ? departureValue.toLocaleDateString('pt-BR') : '';
            const routeCreatedAt = route.createdAt instanceof Date ? route.createdAt : (route.createdAt as any)?.toDate?.() ?? new Date(0);

            (route.stops || []).forEach((stop: RouteStop) => {
                // Determine OS status the same way the UI does
                const relatedOsList = exportOrders.filter(os =>
                    os.serviceOrderNumber === stop.serviceOrder && !os.ignoreInRoute &&
                    isAfter(os.date, routeCreatedAt)
                );
                // Idem: pega a OS mais recente por data, não o "último" do array (que vem
                // ordenado por data descendente - o último item é o mais antigo, de rotas
                // antigas). Isso causava o relatório mostrar pendências/status de visitas
                // passadas em vez do atendimento mais recente daquele número de OS.
                const lastOs = relatedOsList.length > 0
                    ? [...relatedOsList].sort((a, b) => b.date.getTime() - a.date.getTime())[0]
                    : null;

                let osStatus: ReportRow['status'];
                if (!lastOs) {
                    osStatus = 'A Fazer';
                } else if (lastOs.isFinalized === false) {
                    osStatus = 'Pendente';
                } else {
                    osStatus = 'Finalizada';
                }

                const numericOS = /^\d+$/.test(stop.serviceOrder) ? Number(stop.serviceOrder) : stop.serviceOrder;

                rows.push({
                    status: osStatus,
                    draft: isDraftRoute,
                    values: [
                        numericOS,
                        routeName,
                        routeCode(route),
                        departure,
                        technician,
                        driver,
                        stop.ascJobNumber || '',
                        stop.consumerName || '',
                        stop.city || '',
                        stop.neighborhood || '',
                        stop.model || '',
                        stop.stopType === 'coleta' ? `Coleta (${stop.collectionType || ''})` : (stop.stopType === 'entrega' || route.parentRouteId || route.kind === 'delivery' || deliveryOrders.has(stop.serviceOrder)) ? 'Entrega' : 'Padrão',
                        stop.firstVisitDate || '',
                        osStatus,
                        osStatus === 'Pendente'
                            ? [lastOs?.pendingReason, lastOs?.observations].filter(Boolean).join(' - ') || (stop.statusComment || '')
                            : '',
                        isDraftRoute ? 'Rascunho' : 'Ativa',
                    ],
                });
            });
        });

        // OS das Rotas de Entrega que não estão em nenhuma rota ativa. Situação = mesmo critério da tela da rota de entrega:
        // OS lançada depois da data da solicitação (ou da criação da rota, sem solicitação).
        const alreadyListed = new Set(rows.map(row => String(row.values[0])));
        const brDateMs = (text?: string) => {
            const m = /(\d{1,2})\/(\d{1,2})\/(\d{2,4})/.exec(text || "");
            if (!m) return 0;
            return new Date(Number(m[3]) < 100 ? 2000 + Number(m[3]) : Number(m[3]), Number(m[2]) - 1, Number(m[1])).getTime();
        };
        deliveryRoutes.forEach(dr => {
            const createdMs = new Date(dr.createdAt as any).getTime();
            (dr.stops || []).filter(st => !st.isReallocated).forEach(stop => {
                if (alreadyListed.has(String(stop.serviceOrder))) return;
                const sinceMs = osSinceMs(brDateMs(stop.requestDate) || createdMs, stop);
                const related = exportOrders.filter(os => os.serviceOrderNumber === stop.serviceOrder && !os.ignoreInRoute && os.date.getTime() >= sinceMs);
                const lastOs = related.length > 0 ? [...related].sort((a, b) => b.date.getTime() - a.date.getTime())[0] : null;
                const outcome = deliveryOutcome(stop, lastOs);
                const osStatus: ReportRow['status'] = outcome.finalizedAt ? 'Finalizada' : outcome.pendingAt ? 'Pendente' : 'A Fazer';
                const planned = stop.plannedDay ? new Date(stop.plannedDay + 'T12:00:00').toLocaleDateString('pt-BR') : (stop.firstVisitDate || '');
                alreadyListed.add(String(stop.serviceOrder));
                rows.push({
                    status: osStatus,
                    values: [
                        /^\d+$/.test(stop.serviceOrder) ? Number(stop.serviceOrder) : stop.serviceOrder,
                        dr.name,
                        routeCode(dr),
                        '',
                        'A definir',
                        'A definir',
                        stop.ascJobNumber || '',
                        stop.consumerName || '',
                        stop.city || '',
                        stop.neighborhood || '',
                        stop.model || '',
                        stop.stopType === 'coleta' ? `Coleta (${stop.collectionType || ''})` : 'Entrega',
                        planned,
                        osStatus,
                        osStatus === 'Pendente'
                            ? [lastOs?.pendingReason, lastOs?.observations].filter(Boolean).join(' - ') || (stop.statusComment || '')
                            : '',
                        'Sem rota',
                    ],
                });
            });
        });

        if (rows.length === 0) {
            toast({ title: "Atenção", description: "As rotas ativas e os rascunhos não possuem ordens de serviço." });
            return;
        }

        // Formato SpreadsheetML (mesmo usado no export do Planejamento) - o pacote `xlsx`
        // (build community) não escreve cor de célula, então geramos o XML na mão pra poder
        // colorir a linha inteira por status (verde = finalizada, vermelho = pendente).
        const styleIdByStatus: Record<ReportRow['status'], string> = {
            'Finalizada': 'RowFinalizada',
            'Pendente': 'RowPendente',
            'A Fazer': 'DataCell',
        };

        let rowsXml = `   <Row ss:Height="22">\n`;
        HEADERS.forEach(h => {
            rowsXml += `    <Cell ss:StyleID="Header"><Data ss:Type="String">${escapeXmlForExport(h)}</Data></Cell>\n`;
        });
        rowsXml += `   </Row>\n`;

        rows.forEach(row => {
            const styleId = row.draft ? 'RowRascunho' : styleIdByStatus[row.status];
            rowsXml += `   <Row ss:Height="19">\n`;
            row.values.forEach(val => {
                const isNumeric = typeof val === 'number';
                rowsXml += `    <Cell ss:StyleID="${styleId}"><Data ss:Type="${isNumeric ? 'Number' : 'String'}">${escapeXmlForExport(val)}</Data></Cell>\n`;
            });
            rowsXml += `   </Row>\n`;
        });

        const xml = `<?xml version="1.0" encoding="UTF-8"?>
<?mso-application progid="Excel.Sheet"?>
<Workbook xmlns="urn:schemas-microsoft-com:office:spreadsheet"
 xmlns:o="urn:schemas-microsoft-com:office:office"
 xmlns:x="urn:schemas-microsoft-com:office:excel"
 xmlns:ss="urn:schemas-microsoft-com:office:spreadsheet">
 <Styles>
  <Style ss:ID="Default" ss:Name="Normal">
   <Alignment ss:Vertical="Center"/>
   <Font ss:FontName="Calibri" ss:Size="10" ss:Color="#000000"/>
  </Style>
  <Style ss:ID="Header">
   <Alignment ss:Vertical="Center" ss:Horizontal="Left"/>
   <Borders>
    <Border ss:Position="Bottom" ss:LineStyle="Continuous" ss:Weight="1" ss:Color="#000000"/>
    <Border ss:Position="Left" ss:LineStyle="Continuous" ss:Weight="1" ss:Color="#000000"/>
    <Border ss:Position="Right" ss:LineStyle="Continuous" ss:Weight="1" ss:Color="#000000"/>
    <Border ss:Position="Top" ss:LineStyle="Continuous" ss:Weight="1" ss:Color="#000000"/>
   </Borders>
   <Font ss:FontName="Calibri" ss:Size="10" ss:Color="#FFFFFF" ss:Bold="1"/>
   <Interior ss:Color="#000000" ss:Pattern="Solid"/>
  </Style>
  <Style ss:ID="DataCell">
   <Alignment ss:Vertical="Center" ss:Horizontal="Left"/>
   <Borders>
    <Border ss:Position="Bottom" ss:LineStyle="Continuous" ss:Weight="1" ss:Color="#CCCCCC"/>
    <Border ss:Position="Left" ss:LineStyle="Continuous" ss:Weight="1" ss:Color="#CCCCCC"/>
    <Border ss:Position="Right" ss:LineStyle="Continuous" ss:Weight="1" ss:Color="#CCCCCC"/>
    <Border ss:Position="Top" ss:LineStyle="Continuous" ss:Weight="1" ss:Color="#CCCCCC"/>
   </Borders>
   <Font ss:FontName="Calibri" ss:Size="10" ss:Color="#000000"/>
  </Style>
  <Style ss:ID="RowFinalizada">
   <Alignment ss:Vertical="Center" ss:Horizontal="Left"/>
   <Borders>
    <Border ss:Position="Bottom" ss:LineStyle="Continuous" ss:Weight="1" ss:Color="#CCCCCC"/>
    <Border ss:Position="Left" ss:LineStyle="Continuous" ss:Weight="1" ss:Color="#CCCCCC"/>
    <Border ss:Position="Right" ss:LineStyle="Continuous" ss:Weight="1" ss:Color="#CCCCCC"/>
    <Border ss:Position="Top" ss:LineStyle="Continuous" ss:Weight="1" ss:Color="#CCCCCC"/>
   </Borders>
   <Font ss:FontName="Calibri" ss:Size="10" ss:Color="#006100"/>
   <Interior ss:Color="#C6EFCE" ss:Pattern="Solid"/>
  </Style>
  <Style ss:ID="RowPendente">
   <Alignment ss:Vertical="Center" ss:Horizontal="Left"/>
   <Borders>
    <Border ss:Position="Bottom" ss:LineStyle="Continuous" ss:Weight="1" ss:Color="#CCCCCC"/>
    <Border ss:Position="Left" ss:LineStyle="Continuous" ss:Weight="1" ss:Color="#CCCCCC"/>
    <Border ss:Position="Right" ss:LineStyle="Continuous" ss:Weight="1" ss:Color="#CCCCCC"/>
    <Border ss:Position="Top" ss:LineStyle="Continuous" ss:Weight="1" ss:Color="#CCCCCC"/>
   </Borders>
   <Font ss:FontName="Calibri" ss:Size="10" ss:Color="#9C0006"/>
   <Interior ss:Color="#FFC7CE" ss:Pattern="Solid"/>
  </Style>
  <Style ss:ID="RowRascunho">
   <Alignment ss:Vertical="Center" ss:Horizontal="Left"/>
   <Borders>
    <Border ss:Position="Bottom" ss:LineStyle="Continuous" ss:Weight="1" ss:Color="#CCCCCC"/>
    <Border ss:Position="Left" ss:LineStyle="Continuous" ss:Weight="1" ss:Color="#CCCCCC"/>
    <Border ss:Position="Right" ss:LineStyle="Continuous" ss:Weight="1" ss:Color="#CCCCCC"/>
    <Border ss:Position="Top" ss:LineStyle="Continuous" ss:Weight="1" ss:Color="#CCCCCC"/>
   </Borders>
   <Font ss:FontName="Calibri" ss:Size="10" ss:Color="#7F6000"/>
   <Interior ss:Color="#FFEB9C" ss:Pattern="Solid"/>
  </Style>
 </Styles>
 <Worksheet ss:Name="Rotas Ativas e Rascunhos">
  <Table>
${rowsXml}  </Table>
 </Worksheet>
</Workbook>`;

        const blob = new Blob([xml], { type: 'application/vnd.ms-excel' });
        const url = URL.createObjectURL(blob);
        const a = document.createElement('a');
        a.href = url;
        a.download = `relatorio-rotas-ativas-${format(new Date(), 'dd-MM-yyyy')}.xls`;
        document.body.appendChild(a);
        a.click();
        document.body.removeChild(a);
        URL.revokeObjectURL(url);
    };


    const handleOpenViewDialog = (route: Route) => {
        setSelectedRoute(route);
        setIsViewDialogOpen(true);
    };

    const handleOpenCancelDialog = (route: Route) => {
        setSelectedRoute(route);
        setIsCancelDialogOpen(true);
    };

    const handleOpenForm = (mode: 'add' | 'edit', route?: Route) => {
        if (mode === 'add' && !requireUnidadeToCreate()) return;
        setFormMode(mode);
        setSelectedRouteForEdit(route || null);
        setActiveTab('form');
    };

    const renderRouteActions = (route: Route) => {
        if (route.isDraft) {
            return (
                <div className="flex items-center gap-1.5 justify-end">
                    <Button size="sm" className="gap-1.5" onClick={() => handleOpenForm('edit', route)}>
                        <Rocket className="h-3.5 w-3.5" /> Continuar Rascunho
                    </Button>
                    <Button
                        variant="ghost"
                        size="icon"
                        className="h-8 w-8 text-muted-foreground hover:text-destructive hover:bg-destructive/10"
                        onClick={() => handleOpenDeleteDraftDialog(route)}
                        title="Excluir permanentemente — só rascunhos podem, rotas já postadas só podem ser canceladas"
                    >
                        <Trash2 className="h-4 w-4" />
                    </Button>
                </div>
            );
        }
        return (
            <div className="flex items-center gap-1 justify-end">
                <Button variant="ghost" size="icon" className="h-8 w-8 text-muted-foreground hover:text-foreground" onClick={() => handleOpenViewDialog(route)} title="Visualizar">
                    <Eye className="h-4 w-4" />
                </Button>
                <Button variant="ghost" size="icon" className="h-8 w-8 text-muted-foreground hover:text-foreground" onClick={() => handleOpenForm('edit', route)} title="Editar">
                    <Edit className="h-4 w-4" />
                </Button>
                {route.isActive && (
                    <Button size="sm" className="gap-1.5" onClick={() => handleFinalizeRoute(route.id)}>
                        <CheckCircle className="h-3.5 w-3.5" /> Finalizar
                    </Button>
                )}
                {!route.isActive && !route.isCanceled && (
                    <Button size="sm" variant="outline" className="gap-1.5" onClick={() => handleReopenRoute(route)} title="Finalizou sem querer? Volta a rota para as ativas">
                        <RotateCcw className="h-3.5 w-3.5" /> Reativar
                    </Button>
                )}
                <Button
                    variant="ghost"
                    size="icon"
                    className="h-8 w-8 text-muted-foreground hover:text-destructive hover:bg-destructive/10"
                    onClick={() => handleOpenCancelDialog(route)}
                    title="Cancelar Rota"
                >
                    <Trash2 className="h-4 w-4" />
                </Button>
            </div>
        );
    };

    return (
        <>
            <div className="flex flex-col gap-6 p-4 sm:p-6">
                <div className="flex flex-wrap items-center justify-between gap-4">
                    <h1 className="text-2xl font-bold">Gerenciar Rotas</h1>
                    <div className="flex flex-wrap gap-2">
                        <Button variant="outline" onClick={() => setIsRouteSearchOpen(true)}>
                            <Search className="mr-2 h-4 w-4" /> Buscar OS em Rota
                        </Button>
                        <Button variant="outline" onClick={handleExportActiveRoutes}>
                            <FileDown className="mr-2 h-4 w-4" /> Exportar Relatório (Ativas e Rascunhos)
                        </Button>
                        {activeTab === 'list' && (
                            <>
                                <Button variant="outline" onClick={() => handleOpenForm('add')} title="Cria a rota já ativa direto, sem passar pelo assistente de rascunho/otimização/e-mail">
                                    <Zap className="mr-2 h-4 w-4" /> Postagem Rápida
                                </Button>
                                <Button onClick={() => { if (!requireUnidadeToCreate()) return; setWizardInitialRoute(null); setIsWizardOpen(true); }}>
                                    <PlusCircle className="mr-2 h-4 w-4" /> Adicionar Rota
                                </Button>
                                <Button variant="outline" className="gap-1.5" onClick={() => { if (!requireUnidadeToCreate()) return; setIsSplitPlannerOpen(true); }} title="Cola as OSs uma vez e divide em várias rotas por proximidade">
                                    <Wand2 className="h-4 w-4" /> Planejador Livre
                                </Button>
                            </>
                        )}
                        {activeTab === 'form' && (
                            <Button variant="outline" onClick={() => setActiveTab('list')}>
                                <Eye className="mr-2 h-4 w-4" /> Voltar para Lista
                            </Button>
                        )}
                    </div>
                </div>

                {activeTab === 'list' && Object.keys(routeDelays).length > 0 && (
                    <div className="rounded-lg border border-red-200 bg-red-50 dark:border-red-900 dark:bg-red-950/30 px-4 py-3 space-y-1.5">
                        <p className="text-sm font-semibold text-red-800 dark:text-red-300 flex items-center gap-2">
                            <AlarmClock className="h-4 w-4" />
                            {Object.keys(routeDelays).length === 1 ? "1 rota atrasada" : `${Object.keys(routeDelays).length} rotas atrasadas`} em relação à previsão
                        </p>
                        <ul className="text-xs text-red-800/90 dark:text-red-300/90 space-y-0.5">
                            {activeRoutes.filter(r => routeDelays[r.id] !== undefined).sort((a, b) => routeDelays[b.id] - routeDelays[a.id]).map(r => (
                                <li key={r.id} className="flex flex-wrap items-center gap-x-2">
                                    <button type="button" className="font-semibold underline-offset-2 hover:underline" onClick={() => handleOpenViewDialog(r)}>{r.name}</button>
                                    <span>— {r.technicianName || "sem técnico"}: +{formatPlanDuration(routeDelays[r.id])}</span>
                                </li>
                            ))}
                        </ul>
                    </div>
                )}

                {activeTab === 'list' && <RouteReminders routes={[...draftRoutes, ...activeRoutes]} serviceOrders={serviceOrders} />}

                <Tabs value={activeTab} onValueChange={setActiveTab} className="w-full space-y-6">
                    <TabsContent value="list" className="mt-0 focus-visible:outline-none focus-visible:ring-0">
                        <Card>
                    <CardHeader>
                        <CardTitle>Rotas Cadastradas</CardTitle>
                        <CardDescription>
                            Visualize e gerencie as rotas importadas para os técnicos.
                        </CardDescription>
                    </CardHeader>
                    <CardContent>
                       <div className="relative mb-3 max-w-sm">
                            <Search className="absolute left-2.5 top-2.5 h-4 w-4 text-muted-foreground" />
                            <Input value={routeQuery} onChange={e => setRouteQuery(e.target.value)} placeholder="Buscar rota por código (RT-…) ou nome" className="pl-8" />
                       </div>
                       <div className="flex items-center space-x-2 mb-4">
                            <Switch
                                id="active-routes-filter"
                                checked={showOnlyActive}
                                onCheckedChange={setShowOnlyActive}
                            />
                            <Label htmlFor="active-routes-filter">Mostrar apenas rotas ativas</Label>
                        </div>
                       {isLoading || loadingSo ? (
                           <div className="space-y-2 py-2">
                               {[...Array(4)].map((_, i) => <Skeleton key={i} className="h-14 w-full rounded-lg" />)}
                           </div>
                       ) : filteredRoutes.length === 0 ? (
                           <div className="text-center text-muted-foreground py-10">
                                <p>Nenhuma rota encontrada.</p>
                                <p className="text-sm">Clique em "Adicionar Rota" para importar uma nova ou altere o filtro.</p>
                            </div>
                       ) : (
                        <>
                           <RoutesListView
                                routes={filteredRoutes}
                                progressOf={progressOfRoute}
                                delays={routeDelays}
                                renderActions={renderRouteActions}
                                renderDelay={route => route.isActive && !route.isDraft && progressOfRoute(route).done < progressOfRoute(route).total
                                    ? <RouteDelayBadge route={route} serviceOrders={serviceOrders} onReport={reportDelay} />
                                    : null}
                           />

                            {/* Load More Inactive Button */}
                            {!showOnlyActive && hasMoreInactive && (
                                <div className="flex justify-center mt-4">
                                    <Button
                                        variant="outline"
                                        onClick={handleLoadMoreInactive}
                                        disabled={isLoadingMoreInactive}
                                        className="gap-2"
                                    >
                                        {isLoadingMoreInactive
                                            ? <Loader2 className="h-4 w-4 animate-spin" />
                                            : <ChevronDown className="h-4 w-4" />}
                                        {isLoadingMoreInactive ? 'Carregando...' : 'Ver mais rotas finalizadas'}
                                    </Button>
                                </div>
                            )}

                        </>
                       )}
                    </CardContent>
                </Card>
                    </TabsContent>

                    <TabsContent value="form" className="mt-0 focus-visible:outline-none focus-visible:ring-0">
                        <RouteForm 
                            mode={formMode}
                            isActive={activeTab === 'form'}
                            onCancel={() => setActiveTab('list')}
                            onRouteSaved={() => {
                                fetchRoutes();
                                refreshDynamicData();
                                setActiveTab('list');
                            }}
                            initialData={selectedRouteForEdit}
                            technicians={technicians}
                            drivers={drivers}
                        />
                    </TabsContent>
                </Tabs>
            </div>

            <Dialog open={isRouteSearchOpen} onOpenChange={(open) => { setIsRouteSearchOpen(open); if (!open) setRouteSearchTerm(""); }}>
                <DialogContent className="max-w-lg">
                    <DialogHeader>
                        <DialogTitle className="flex items-center gap-2"><Search className="h-4 w-4" /> Buscar OS em Rota</DialogTitle>
                        <DialogDescription>
                            Digite o número (ou parte dele) de uma OS para achar em qual rota ela está, ou o código da rota (RT-…). Inclui as rotas antigas e inativas.
                        </DialogDescription>
                    </DialogHeader>
                    <Input
                        autoFocus
                        placeholder="Número da OS..."
                        value={routeSearchTerm}
                        onChange={(e) => setRouteSearchTerm(e.target.value)}
                    />
                    <div className="max-h-[50vh] overflow-y-auto space-y-1.5">
                        {routeSearchRoutes.map(route => (
                            <div key={"route-" + route.id} className="flex items-center justify-between gap-3 rounded-lg border border-primary/30 bg-primary/5 p-2.5">
                                <div className="min-w-0">
                                    <p className="truncate text-sm font-semibold">{route.name}</p>
                                    <div className="mt-0.5 flex items-center gap-1.5"><RouteCodeTag route={route} />{route.isDraft && <span className="rounded border border-amber-300 bg-amber-50 px-1 text-[9px] font-bold uppercase text-amber-800">Rascunho</span>}</div>
                                </div>
                                <div className="flex shrink-0 flex-col gap-1.5">
                                    <Button size="sm" variant="outline" onClick={() => { setIsRouteSearchOpen(false); handleOpenViewDialog(route); }}>
                                        <Eye className="mr-1.5 h-3.5 w-3.5" /> Ver rota
                                    </Button>
                                    <Button size="sm" variant="outline" onClick={() => { setIsRouteSearchOpen(false); handleOpenForm('edit', route); }} title={route.isDraft ? "Continuar o rascunho desta rota" : "Editar esta rota"}>
                                        <Edit className="mr-1.5 h-3.5 w-3.5" /> {route.isDraft ? "Continuar" : "Editar"}
                                    </Button>
                                </div>
                            </div>
                        ))}
                        {deliverySearchMatches.length > 0 && (
                            <div className="space-y-1.5">
                                <p className="pt-1 text-[10px] font-bold uppercase tracking-wider text-muted-foreground">Em rota de entrega</p>
                                {deliverySearchMatches.map(({ route, stop }, i) => (
                                    <div key={"del-" + route.id + "-" + stop.serviceOrder + i} className="flex items-center justify-between gap-3 rounded-lg border border-sky-300/60 bg-sky-50/60 p-2.5 dark:border-sky-900 dark:bg-sky-950/20">
                                        <div className="min-w-0">
                                            <p className="flex items-center gap-1.5 font-mono text-sm font-bold">
                                                {stop.serviceOrder}
                                                <Badge variant="outline" className="border-sky-300 bg-sky-100 px-1.5 py-0 text-[9px] text-sky-800 dark:bg-sky-950 dark:text-sky-300">Rota de entrega</Badge>
                                            </p>
                                            <p className="truncate text-xs text-muted-foreground">
                                                {route.name} · {stop.city}
                                            </p>
                                            {stop.isReallocated && <p className="text-xs font-medium text-amber-700 dark:text-amber-400">Realocada{stop.reallocatedToRouteName ? " para " + stop.reallocatedToRouteName : " para outra rota"}</p>}
                                            {!stop.isReallocated && <p className="text-xs font-semibold text-sky-800 dark:text-sky-300">{attendanceLabel(stop.plannedDay || "", stop)}</p>}
                                            <div className="mt-0.5"><RouteCodeTag route={route} /></div>
                                        </div>
                                        <Button size="sm" variant="outline" className="shrink-0" asChild>
                                            <a href="/admin/delivery-routes"><Eye className="mr-1.5 h-3.5 w-3.5" /> Abrir</a>
                                        </Button>
                                    </div>
                                ))}
                            </div>
                        )}
                        {routeSearchTerm.trim() === "" ? (
                            <p className="text-sm text-muted-foreground text-center py-6">Digite um número de OS para buscar.</p>
                        ) : routeSearchResults.length === 0 && routeSearchRoutes.length === 0 && deliverySearchMatches.length === 0 && oldRouteNameMatches.length === 0 ? (
                            searchingHistory ? null : (
                                <p className="text-sm text-muted-foreground text-center py-6">
                                    {history.isError ? "Nada nas rotas abertas, e não foi possível consultar as antigas."
                                        : routeSearchTerm.trim().length < 4 ? "Nada nas rotas abertas. Digite ao menos 4 caracteres para procurar nas antigas."
                                        : "Nenhuma OS ou rota encontrada, nem nas rotas antigas e inativas."}
                                </p>
                            )
                        ) : (
                            routeSearchResults.map(({ route, stop, status, old }, i) => (
                                <Fragment key={`${route.id}-${stop.serviceOrder}-${i}`}>
                                {old && !routeSearchResults[i - 1]?.old && (
                                    <p className="pt-1 text-[10px] font-bold uppercase tracking-wider text-muted-foreground">Rotas antigas e inativas</p>
                                )}
                                <div className={cn("flex items-center justify-between gap-3 rounded-lg border p-2.5", old && "border-dashed")}>
                                    <div className="min-w-0">
                                        <p className="font-mono font-bold text-sm flex items-center gap-1.5">
                                            {stop.serviceOrder}
                                            {old && (
                                                <Badge variant="outline" className="px-1.5 py-0 text-[9px] text-muted-foreground">{route.isCanceled ? "Rota cancelada" : "Rota inativa"}</Badge>
                                            )}
                                            {status && <Badge
                                                variant="outline"
                                                className={cn(
                                                    "text-[9px] px-1.5 py-0",
                                                    status === 'completed' && "text-emerald-700 border-emerald-200 bg-emerald-50 dark:bg-emerald-950 dark:text-emerald-400",
                                                    status === 'pending' && "text-red-700 border-red-200 bg-red-50 dark:bg-red-950 dark:text-red-400",
                                                    status === 'todo' && "text-slate-600 border-slate-200 bg-slate-50 dark:bg-slate-900 dark:text-slate-400",
                                                )}
                                            >
                                                {status === 'completed' ? "Concluída" : status === 'pending' ? "Pendência" : "A fazer"}
                                            </Badge>}
                                            {stop.isReallocated && (
                                                <Badge variant="outline" className="border-amber-300 bg-amber-50 px-1.5 py-0 text-[9px] text-amber-800 dark:border-amber-900 dark:bg-amber-950 dark:text-amber-400">Realocada</Badge>
                                            )}
                                        </p>
                                        {stop.isReallocated && (
                                            <p className="text-xs font-medium text-amber-700 dark:text-amber-400">
                                                Realocada{stop.reallocatedToRouteName ? " para " + stop.reallocatedToRouteName : " para outra rota"}: não será atendida nesta rota.
                                            </p>
                                        )}
                                        {(deliveryByOrder.get(stop.serviceOrder) || []).length > 0 && (
                                            <p className="mb-0.5 text-[10px] font-semibold text-sky-700 dark:text-sky-400">
                                                Também na rota de entrega: {(deliveryByOrder.get(stop.serviceOrder) || []).map(d => d.route.name + (d.stop.isReallocated ? ` (realocada${d.stop.reallocatedToRouteName ? " para " + d.stop.reallocatedToRouteName : ""})` : "")).join(", ")}
                                            </p>
                                        )}
                                        <p className="text-xs text-muted-foreground truncate">{route.isDraft && <span className="mr-1 rounded border border-amber-300 bg-amber-50 px-1 text-[9px] font-bold uppercase text-amber-800">Rascunho</span>}{route.name} · {stop.city}</p>
                                        {!stop.isReallocated && (
                                            <p className="text-xs font-semibold text-foreground">
                                                {attendanceLabel(stopVisitDay(route, stop, route.departureDate || route.plannedDate ? new Date((route.departureDate || route.plannedDate)!) : null, wasReallocatedInto(reallocatedInto, route.name, stop.serviceOrder)), stop)}
                                            </p>
                                        )}
                                        <p className="text-xs text-muted-foreground">{routeDepartureLabel(route)}</p>
                                    </div>
                                    <div className="flex shrink-0 flex-col gap-1.5">
                                        <Button
                                            size="sm"
                                            variant="outline"
                                            onClick={() => { setIsRouteSearchOpen(false); handleOpenViewDialog(route); }}
                                        >
                                            <Eye className="mr-1.5 h-3.5 w-3.5" /> Ver rota
                                        </Button>
                                        <Button
                                            size="sm"
                                            variant="outline"
                                            onClick={() => { setIsRouteSearchOpen(false); handleOpenForm('edit', route); }}
                                            title={route.isDraft ? "Continuar o rascunho desta rota" : "Editar esta rota"}
                                        >
                                            <Edit className="mr-1.5 h-3.5 w-3.5" /> {route.isDraft ? "Continuar" : "Editar"}
                                        </Button>
                                    </div>
                                </div>
                                </Fragment>
                            ))
                        )}
                        {stopMatches.old.length > OLD_RESULTS_LIMIT && (
                            <p className="text-center text-xs text-muted-foreground">Mais {stopMatches.old.length - OLD_RESULTS_LIMIT} em rotas antigas. Digite mais números para afinar.</p>
                        )}
                        {oldRouteNameMatches.length > 0 && (
                            <div className="space-y-1.5">
                                <p className="pt-1 text-[10px] font-bold uppercase tracking-wider text-muted-foreground">Rotas antigas com esse nome ou código</p>
                                {oldRouteNameMatches.slice(0, 10).map(r => (
                                    <div key={"old-" + r.id} className="flex items-center justify-between gap-3 rounded-lg border border-dashed p-2.5">
                                        <div className="min-w-0">
                                            <p className="truncate text-sm font-semibold">{r.name}</p>
                                            <p className="text-xs text-muted-foreground">Inativa · criada em {brDay(r.createdAt as Date)}</p>
                                            <div className="mt-0.5"><RouteCodeTag route={r} /></div>
                                        </div>
                                        <Button size="sm" variant="outline" className="shrink-0" onClick={() => handleViewOldRoute(r.id)}>
                                            <Eye className="mr-1.5 h-3.5 w-3.5" /> Ver rota
                                        </Button>
                                    </div>
                                ))}
                                {oldRouteNameMatches.length > 10 && <p className="text-center text-xs text-muted-foreground">Mais {oldRouteNameMatches.length - 10}. Digite mais para afinar.</p>}
                            </div>
                        )}
                        {searchingHistory && (
                            <p className="flex items-center justify-center gap-2 py-3 text-xs text-muted-foreground"><Loader2 className="h-3.5 w-3.5 animate-spin" /> Procurando nas rotas antigas...</p>
                        )}
                    </div>
                </DialogContent>
            </Dialog>

            <Dialog open={isViewDialogOpen} onOpenChange={setIsViewDialogOpen}>
                <DialogContent className="max-w-6xl w-[90vw]">
                    <DialogHeader>
                        <DialogTitle>Detalhes da Rota: {selectedRoute?.name}</DialogTitle>
                        {selectedRoute && <div><RouteCodeTag route={selectedRoute} /></div>}
                         <DialogDescription>
                            Use a legenda de cores para identificar os tipos de parada.
                        </DialogDescription>
                        <div className="flex flex-wrap items-center gap-x-4 gap-y-2 text-xs pt-2">
                            <div className="flex items-center gap-2"><div className="w-3 h-3 rounded-full bg-yellow-100 border border-yellow-300"></div><span>Coleta</span></div>
                            <div className="flex items-center gap-2"><div className="w-3 h-3 rounded-full bg-blue-100 border border-blue-300"></div><span>Entrega</span></div>
                            <div className="flex items-center gap-2"><div className="w-3 h-3 rounded-full bg-green-100 border border-green-300"></div><span>Finalizada</span></div>
                            <div className="flex items-center gap-2"><div className="w-3 h-3 rounded-full bg-red-100 border border-red-300"></div><span>Pendência</span></div>
                        </div>
                    </DialogHeader>

                    {/* Summary Info Banner */}
                    <div className="flex flex-wrap items-center gap-4 py-3 px-4 bg-muted/40 rounded-xl border border-border/50">
                        <div className="flex items-center gap-2 text-sm text-foreground">
                            <Clock className="w-4 h-4 text-primary" />
                            <span className="font-medium text-muted-foreground">Tempo Estimado:</span>
                            <span className="font-bold text-foreground">{estimatedRouteTime}</span>
                        </div>
                        <div className="w-1.5 h-1.5 rounded-full bg-border"></div>
                        <div className="flex items-center gap-2 text-sm text-foreground">
                            <MapPin className="w-4 h-4 text-primary" />
                            <span className="font-medium text-muted-foreground">Paradas Totais:</span>
                            <span className="font-bold text-foreground">{(selectedRoute?.stops || []).filter(st => !st.isReallocated).length}</span>
                        </div>
                        <div className="w-1.5 h-1.5 rounded-full bg-border"></div>
                        <div className="flex items-center gap-2 text-sm text-foreground">
                            <Truck className="w-4 h-4 text-primary" />
                            <span className="font-medium text-muted-foreground">Tipo de Rota:</span>
                            <span className="font-bold text-foreground capitalize">{selectedRoute?.routeType || 'Padrão'}</span>
                        </div>
                    </div>

                    {/* Tab Navigation between List and Map */}
                    <Tabs defaultValue="list" className="w-full">
                        <TabsList className="flex sm:grid w-full max-w-[760px] sm:grid-cols-4 justify-start">
                            <TabsTrigger value="list" className="flex items-center gap-2">
                                <List className="w-4 h-4" /> Lista de Paradas
                            </TabsTrigger>
                            <TabsTrigger value="map" className="flex items-center gap-2">
                                <MapIcon className="w-4 h-4" /> Mapa da Rota
                            </TabsTrigger>
                            <TabsTrigger value="plan" className="flex items-center gap-2">
                                <Clock className="w-4 h-4" /> Planejamento
                                <span className="rounded-full bg-emerald-500 text-white text-[9px] font-bold uppercase px-1.5 py-px leading-none">Novo!</span>
                            </TabsTrigger>
                            <TabsTrigger value="history" className="flex items-center gap-2">
                                <History className="w-4 h-4" /> Histórico
                            </TabsTrigger>
                        </TabsList>
                        
                        <TabsContent value="list" className="max-h-[50vh] overflow-y-auto overflow-x-auto rounded-xl border mt-2 w-full">
                            <ReallocatedHint stops={selectedRoute?.stops} className="m-2" />
                            <Table className="min-w-[900px]">
                                <TableHeader>
                                    <TableRow>
                                        <TableHead>OS</TableHead>
                                        <TableHead>ASC Job No.</TableHead>
                                        <TableHead>Tipo</TableHead>
                                        <TableHead>Cidade</TableHead>
                                        <TableHead>Bairro</TableHead>
                                        <TableHead>Modelo</TableHead>
                                        <TableHead>TS</TableHead>
                                        <TableHead>OW/LP</TableHead>
                                        <TableHead>Peças</TableHead>
                                        <TableHead className="w-[50px]"></TableHead>
                                    </TableRow>
                                </TableHeader>
                                <TableBody>
                                    {selectedRoute && selectedRoute.stops.filter(st => !st.isReallocated).map((stop, index) => (
                                         <Collapsible asChild key={index}>
                                            <RouteDetailsRow stop={stop} index={index} serviceOrders={serviceOrders} routeCreatedAt={selectedRoute.createdAt!} />
                                         </Collapsible>
                                    ))}
                                </TableBody>
                            </Table>
                        </TabsContent>
                        
                        <TabsContent value="map" className="h-[50vh] min-h-[400px] overflow-hidden rounded-xl border relative mt-2">
                            {selectedRoute && (
                                <DynamicalRouteMap
                                    routes={[selectedRoute]}
                                    activeStops={activeStopsForMap}
                                />
                            )}
                        </TabsContent>

                        <TabsContent value="history" className="max-h-[55vh] overflow-y-auto rounded-xl border mt-2 p-2">
                            {selectedRoute && isViewDialogOpen && <RouteHistory routeId={selectedRoute.id} />}
                        </TabsContent>

                        <TabsContent value="plan" className="max-h-[55vh] overflow-y-auto rounded-xl border mt-2 p-2">
                            {selectedRoute && isViewDialogOpen && (
                                <RouteLivePlan route={selectedRoute} serviceOrders={serviceOrders} />
                            )}
                        </TabsContent>
                    </Tabs>
                </DialogContent>
            </Dialog>

            <AlertDialog open={isCancelDialogOpen} onOpenChange={setIsCancelDialogOpen}>
                <AlertDialogContent>
                    <AlertDialogHeader>
                        <AlertDialogTitle>Você tem certeza?</AlertDialogTitle>
                        <AlertDialogDescription>
                            Esta ação não pode ser desfeita. Isso cancelará a rota
                            <span className="font-bold mx-1">{selectedRoute?.name}</span>.
                        </AlertDialogDescription>
                    </AlertDialogHeader>
                    <AlertDialogFooter>
                        <AlertDialogCancel>Voltar</AlertDialogCancel>
                        <AlertDialogAction onClick={handleCancelRoute} className="bg-destructive hover:bg-destructive/90">
                           Sim, cancelar
                        </AlertDialogAction>
                    </AlertDialogFooter>
                </AlertDialogContent>
            </AlertDialog>

            <AlertDialog open={isDeleteDraftDialogOpen} onOpenChange={setIsDeleteDraftDialogOpen}>
                <AlertDialogContent>
                    <AlertDialogHeader>
                        <AlertDialogTitle>Excluir rascunho permanentemente?</AlertDialogTitle>
                        <AlertDialogDescription>
                            Esta ação não pode ser desfeita. O rascunho
                            <span className="font-bold mx-1">{routeToDelete?.name}</span>
                            será apagado por completo — diferente de uma rota já postada, que só pode ser cancelada.
                        </AlertDialogDescription>
                    </AlertDialogHeader>
                    <AlertDialogFooter>
                        <AlertDialogCancel onClick={() => setRouteToDelete(null)}>Voltar</AlertDialogCancel>
                        <AlertDialogAction onClick={handleDeleteDraft} className="bg-destructive hover:bg-destructive/90">
                           Sim, excluir permanentemente
                        </AlertDialogAction>
                    </AlertDialogFooter>
                </AlertDialogContent>
            </AlertDialog>

            {wizardUsed && <RouteCreationWizard
                open={isWizardOpen}
                onOpenChange={(o) => { setIsWizardOpen(o); if (!o) setWizardInitialRoute(null); }}
                initialRoute={wizardInitialRoute}
                onCompleted={() => { fetchRoutes(); refreshDynamicData(); setWizardInitialRoute(null); }}
            />}

            {splitPlannerUsed && <RouteSplitPlannerWizard
                open={isSplitPlannerOpen}
                onOpenChange={setIsSplitPlannerOpen}
                onCompleted={() => { fetchRoutes(); refreshDynamicData(); }}
            />}
        </>
    );
}






