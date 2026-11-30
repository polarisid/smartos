// Rotas na tela do motorista: quais são "dele" e como ordenar. Só lógica pura, para ser testada à parte.

/** Minúsculas, sem acento, só letras/números e espaços simples. */
export function normalizeName(s?: string): string {
    return (s || "")
        .normalize("NFD")
        .replace(/[̀-ͯ]/g, "")
        .toLowerCase()
        .replace(/[^a-z0-9]+/g, " ")
        .trim();
}

/**
 * A rota guarda o motorista pelo nome (cadastro de motoristas), não pelo login. Então a rota é "do" motorista logado
 * quando os nomes batem: iguais, ou todas as palavras do mais curto (com pelo menos 2) estão no mais longo
 * ("José Gomes" = "JOSE GOMES DA SILVA"). Nome de uma palavra só só vale se for igual.
 */
export function isMyRoute(route: { driverName?: string }, userName?: string): boolean {
    const a = normalizeName(route.driverName);
    const b = normalizeName(userName);
    if (!a || !b) return false;
    if (a === b) return true;
    const ta = a.split(" ");
    const tb = b.split(" ");
    const [short, long] = ta.length <= tb.length ? [ta, tb] : [tb, ta];
    return short.length >= 2 && short.every(t => long.includes(t));
}

type RouteLike = { id: string; plannedDate?: Date; departureDate?: Date; createdAt: Date; isDraft?: boolean; isCanceled?: boolean };

const dayOf = (r: RouteLike): number => (r.plannedDate ?? r.departureDate ?? r.createdAt).getTime();

/** Rotas que o motorista deve ver (sem rascunho nem cancelada), as mais recentes primeiro. */
export function visibleRoutes<T extends RouteLike>(routes: T[]): T[] {
    return routes.filter(r => !r.isDraft && !r.isCanceled).sort((a, b) => dayOf(b) - dayOf(a));
}

/**
 * Separa as rotas do motorista das demais, mantendo a ordem. Com vínculo (ids do cadastro de Motoristas ligados ao
 * login), vale só o vínculo; sem vínculo, cai no casamento por nome.
 */
export function splitMyRoutes<T extends RouteLike & { driverName?: string; driverId?: string }>(
    routes: T[],
    userName?: string,
    linkedDriverIds: string[] = [],
): { mine: T[]; others: T[]; byLink: boolean } {
    const list = visibleRoutes(routes);
    const byLink = linkedDriverIds.length > 0;
    const isMine = (r: T) => (byLink ? !!r.driverId && linkedDriverIds.includes(r.driverId) : isMyRoute(r, userName));
    return { mine: list.filter(isMine), others: list.filter(r => !isMine(r)), byLink };
}
