"use client";

import { useMemo, useState } from "react";
import { format } from "date-fns";
import { CalendarDays, ChevronDown, ChevronUp, Loader2, MapPin, Truck, User } from "lucide-react";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import { Card, CardContent } from "@/components/ui/card";
import { useAuth } from "@/context/AuthContext";
import { useActiveRoutes } from "@/hooks/queries";
import { isMyRoute, splitMyRoutes } from "@/lib/driverRoutes";
import type { Route } from "@/lib/data";

const dayLabel = (r: Route) => {
  const d = r.plannedDate ?? r.departureDate;
  return d ? format(d, "dd/MM/yyyy") : null;
};

function RouteCard({ route, mine }: { route: Route; mine: boolean }) {
  const [open, setOpen] = useState(false);
  const day = dayLabel(route);
  return (
    <Card className={mine ? "border-primary/40" : undefined}>
      <CardContent className="grid gap-2 p-4">
        <div className="flex flex-wrap items-center gap-2">
          <span className="font-semibold">{route.name}</span>
          {mine && <Badge>sua</Badge>}
          {route.routeType && <Badge variant="outline">{route.routeType === "capital" ? "Capital" : "Interior"}</Badge>}
        </div>
        <div className="flex flex-wrap gap-x-4 gap-y-1 text-sm text-muted-foreground">
          {day && <span className="inline-flex items-center gap-1"><CalendarDays className="h-3.5 w-3.5" /> {day}</span>}
          {route.licensePlate && <span className="inline-flex items-center gap-1 font-mono uppercase"><Truck className="h-3.5 w-3.5" /> {route.licensePlate}</span>}
          {route.driverName && <span className="inline-flex items-center gap-1"><User className="h-3.5 w-3.5" /> Motorista: {route.driverName}</span>}
          {route.technicianName && <span className="inline-flex items-center gap-1"><User className="h-3.5 w-3.5" /> Técnico: {route.technicianName}</span>}
        </div>
        <Button variant="ghost" size="sm" className="h-8 justify-start px-0 text-sm" onClick={() => setOpen(o => !o)}>
          {open ? <ChevronUp className="mr-1 h-4 w-4" /> : <ChevronDown className="mr-1 h-4 w-4" />}
          {route.stops.length} parada(s)
        </Button>
        {open && (
          <ol className="grid gap-1.5 text-sm">
            {route.stops.map((s, i) => (
              <li key={`${s.serviceOrder}-${i}`} className="flex gap-2 rounded-md border px-3 py-2">
                <span className="w-5 shrink-0 text-muted-foreground">{i + 1}.</span>
                <span className="min-w-0">
                  <span className="block truncate font-medium">{s.consumerName || "—"}</span>
                  <span className="flex items-center gap-1 text-xs text-muted-foreground">
                    <MapPin className="h-3 w-3 shrink-0" />
                    {[s.addressDetails, s.neighborhood, s.city].filter(Boolean).join(" · ") || "Sem endereço"}
                  </span>
                </span>
              </li>
            ))}
          </ol>
        )}
      </CardContent>
    </Card>
  );
}

// Rotas da unidade, só para consulta. As do motorista (pelo nome cadastrado na rota) vêm primeiro.
export function DriverRoutes() {
  const { appUser } = useAuth();
  const { data: routes = [], isLoading, error } = useActiveRoutes();
  const { mine, others } = useMemo(() => splitMyRoutes(routes, appUser?.name), [routes, appUser?.name]);

  if (isLoading && routes.length === 0) {
    return <div className="flex items-center justify-center gap-2 py-12 text-muted-foreground"><Loader2 className="h-5 w-5 animate-spin" /> Carregando...</div>;
  }

  return (
    <div className="mx-auto flex max-w-xl flex-col gap-4">
      {error && routes.length === 0 && (
        <p className="rounded-md border border-amber-500/40 bg-amber-500/10 p-3 text-sm">Não foi possível carregar as rotas agora. Confira a conexão e tente de novo.</p>
      )}
      <section className="space-y-2">
        <p className="text-sm font-medium text-muted-foreground">Suas rotas ({mine.length})</p>
        {mine.length === 0 ? (
          <p className="rounded-md border border-dashed p-3 text-sm text-muted-foreground">
            Nenhuma rota em seu nome no momento. As rotas são ligadas a você pelo nome do motorista cadastrado nelas.
          </p>
        ) : mine.map(r => <RouteCard key={r.id} route={r} mine />)}
      </section>
      <section className="space-y-2">
        <p className="text-sm font-medium text-muted-foreground">Todas as rotas ({others.length})</p>
        {others.length === 0
          ? <p className="rounded-md border border-dashed p-3 text-sm text-muted-foreground">Nenhuma outra rota ativa.</p>
          : others.map(r => <RouteCard key={r.id} route={r} mine={isMyRoute(r, appUser?.name)} />)}
      </section>
    </div>
  );
}
