// Consultas de rotas: paginação e filtros do PostgREST. Sem imports, para os testes carregarem direto.

/** O servidor devolve no máximo 1000 linhas por resposta - acima disso corta em silêncio. */
export const PAGE_SIZE = 1000;

/**
 * Lê todas as linhas, página a página. `page` precisa montar uma consulta NOVA a cada chamada, com ordem estável
 * (desempate por id). Linha repetida entre páginas (alguém criou uma rota no meio da leitura) entra uma vez só.
 */
export async function fetchAllRows<T extends { id: string }>(
  page: (from: number, to: number) => PromiseLike<{ data: T[] | null; error: any }>,
  step: number = PAGE_SIZE,
): Promise<T[]> {
  const rows = new Map<string, T>();
  for (let from = 0; ; from += step) {
    const { data, error } = await page(from, from + step - 1);
    if (error) throw error;
    for (const row of data || []) rows.set(row.id, row);
    if (!data || data.length < step) break;
  }
  return Array.from(rows.values());
}

/** Rotas abertas: ativas ou em rascunho. */
export const OPEN_ROUTES_FILTER = "is_active.eq.true,is_draft.eq.true";

/** Rotas abertas (de qualquer idade) mais as criadas, planejadas ou com saída a partir de `since`. */
export function routesSinceFilter(since: Date): string {
  const iso = since.toISOString();
  return `${OPEN_ROUTES_FILTER},created_at.gte.${iso},departure_date.gte.${iso},planned_date.gte.${iso}`;
}

/** Filtro "a rota tem alguma destas OS nas paradas". JSON.stringify duas vezes = valor entre aspas, com escape. */
export function stopsWithAnyOrderFilter(serviceOrders: string[]): string {
  return serviceOrders
    .map(serviceOrder => `stops.cs.${JSON.stringify(JSON.stringify([{ serviceOrder }]))}`)
    .join(",");
}

export function chunk<T>(list: T[], size: number): T[][] {
  const out: T[][] = [];
  for (let i = 0; i < list.length; i += size) out.push(list.slice(i, i + size));
  return out;
}
