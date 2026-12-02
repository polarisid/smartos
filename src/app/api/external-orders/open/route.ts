import { NextRequest, NextResponse } from 'next/server';
import { authenticate, unidadeFor } from '@/lib/serverAuth';
import { fetchOpenOrders, fetchOpenStops, isExternalConfigured, persistOpenOrders, tableForUnidade } from '@/lib/externalOrdersServer';

export const dynamic = 'force-dynamic';
export const fetchCache = 'force-no-store'; // sem isto o Next guarda as leituras do banco (ver lib/noStoreFetch)

// OS abertas no outro sistema (da assistência da unidade), para a conferência do admin.
// GET ?unidadeId=...  (unidadeId só vale para master). Com ?stops=1 vem também, por número de OS, a parada pronta para montar rota.
export async function GET(req: NextRequest) {
  try {
    if (!isExternalConfigured()) {
      return NextResponse.json({ error: 'Integração com o outro sistema não configurada.', code: 'not_configured' }, { status: 503 });
    }
    const auth = await authenticate(req, ['admin', 'master']);
    if (!auth.ok) return NextResponse.json({ error: auth.error }, { status: auth.status });

    const unidadeId = unidadeFor(auth.caller, req.nextUrl.searchParams.get('unidadeId'));
    if (!unidadeId) return NextResponse.json({ error: 'Selecione uma unidade.' }, { status: 400 });
    const table = await tableForUnidade(auth.admin, unidadeId);
    if (!table) return NextResponse.json({ error: 'Esta unidade não tem assistência vinculada ao outro sistema.', code: 'no_asc' }, { status: 404 });

    const orders = await fetchOpenOrders(table);
    // Aproveita a leitura para atualizar a cópia local dos telefones (se falhar, a conferência segue normal).
    const cache = await persistOpenOrders(auth.admin, unidadeId, orders).catch(e => { console.error('Falha ao atualizar a cópia dos telefones:', e); return null; });
    const stops = req.nextUrl.searchParams.get('stops') === '1' ? await fetchOpenStops(table) : undefined;
    return NextResponse.json({ orders, ...(stops ? { stops } : {}), cache, fetchedAt: new Date().toISOString() });
  } catch (error) {
    console.error('external-orders/open error:', error);
    return NextResponse.json({ error: 'Falha ao consultar o outro sistema.' }, { status: 502 });
  }
}
