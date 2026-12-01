import { NextRequest, NextResponse } from 'next/server';
import { authenticate, unidadeFor } from '@/lib/serverAuth';
import { fetchOpenOrders, isExternalConfigured, tableForUnidade } from '@/lib/externalOrdersServer';

export const dynamic = 'force-dynamic';

// OS abertas no outro sistema (da assistência da unidade), para a conferência do admin.
// GET ?unidadeId=...  (unidadeId só vale para master)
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

    return NextResponse.json({ orders: await fetchOpenOrders(table), fetchedAt: new Date().toISOString() });
  } catch (error) {
    console.error('external-orders/open error:', error);
    return NextResponse.json({ error: 'Falha ao consultar o outro sistema.' }, { status: 502 });
  }
}
