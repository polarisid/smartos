import { externalOrderService, type OsPhone } from "@/services/externalOrderService";

const CHUNK = 50; // limite da rota /api/external-orders/phones

/**
 * Pede o telefone das OS em lotes (a rota do servidor lê a cópia local e só vai ao outro sistema no que falta, guardando).
 * Nunca lança erro: sem internet, sem integração ou sem permissão devolve só o que conseguiu.
 */
export async function warmPhones(osNumbers: string[], unidadeId?: string | null): Promise<Record<string, OsPhone>> {
  const out: Record<string, OsPhone> = {};
  const unique = Array.from(new Set(osNumbers.map(s => String(s ?? "").trim()).filter(Boolean)));
  for (let i = 0; i < unique.length; i += CHUNK) {
    try {
      Object.assign(out, await externalOrderService.getPhones(unique.slice(i, i + CHUNK), unidadeId));
    } catch {
      break; // integração desligada / sem sinal / sem permissão: não adianta insistir nos próximos lotes
    }
  }
  return out;
}
