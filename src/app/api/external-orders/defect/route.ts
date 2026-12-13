import { NextRequest, NextResponse } from 'next/server';
import { authenticate, unidadeFor } from '@/lib/serverAuth';
import { fetchDefectByOs, isExternalConfigured, tableForUnidade } from '@/lib/externalOrdersServer';

export const dynamic = 'force-dynamic';
export const fetchCache = 'force-no-store';

// Descrição do defeito da OS ("Defect Detail Description" do GSPN), lida do outro sistema.
// POST { osNumber: string, unidadeId?: string }  (unidadeId só vale para master)
export async function POST(req: NextRequest) {
  try {
    if (!isExternalConfigured()) {
      return NextResponse.json({ error: 'Integração com o outro sistema não configurada.', code: 'not_configured' }, { status: 503 });
    }
    const auth = await authenticate(req, ['admin', 'master', 'technician', 'counter_technician']);
    if (!auth.ok) return NextResponse.json({ error: auth.error }, { status: auth.status });

    const body = await req.json().catch(() => ({}));
    const osNumber = String(body.osNumber ?? '').trim();
    if (!osNumber) return NextResponse.json({ error: 'Informe osNumber.' }, { status: 400 });

    const unidadeId = unidadeFor(auth.caller, body.unidadeId);
    if (!unidadeId) return NextResponse.json({ error: 'Selecione uma unidade.' }, { status: 400 });
    const table = await tableForUnidade(auth.admin, unidadeId);
    if (!table) return NextResponse.json({ error: 'Esta unidade não tem assistência vinculada ao outro sistema.', code: 'no_asc' }, { status: 404 });

    return NextResponse.json({ defect: await fetchDefectByOs(table, osNumber) });
  } catch (error) {
    console.error('external-orders/defect error:', error);
    return NextResponse.json({ error: 'Falha ao consultar o outro sistema.' }, { status: 502 });
  }
}
