// Quais OS uma tela precisa. Sem imports com "@/" (só tipos), para os testes carregarem direto.
import type { ServiceOrder } from "./data";

type WithStops = { stops?: { serviceOrder?: string; parts?: unknown[] }[] } | null | undefined;

/** Números de OS das paradas das rotas informadas, sem repetir. */
export function orderNumbersOf(routes: WithStops[], keep?: (stop: { serviceOrder?: string; parts?: unknown[] }) => boolean): string[] {
  const out = new Set<string>();
  for (const route of routes) {
    for (const stop of route?.stops || []) {
      if (stop.serviceOrder && (!keep || keep(stop))) out.add(stop.serviceOrder);
    }
  }
  return Array.from(out);
}

/** Junta listas de OS sem repetir, da mais recente para a mais antiga (várias telas contam com essa ordem). */
export function mergeOrders(...lists: (ServiceOrder[] | undefined)[]): ServiceOrder[] {
  const byId = new Map<string, ServiceOrder>();
  for (const list of lists) for (const order of list || []) byId.set(order.id, order);
  return Array.from(byId.values()).sort((a, b) => b.date.getTime() - a.date.getTime());
}
