import { NextRequest, NextResponse } from 'next/server';
import { authenticate, unidadeFor } from '@/lib/serverAuth';
import { getPhonesCached, isExternalConfigured, phoneFields, tableForUnidade } from '@/lib/externalOrdersServer';

export const dynamic = 'force-dynamic';
export const fetchCache = 'force-no-store'; // sem isto o Next guarda as leituras do banco (ver lib/noStoreFetch)

// Telefone das OS (lido do outro sistema), para os botões de contato do app.
// POST { osNumbers: string[], unidadeId?: string }  (unidadeId só vale para master)
export async function POST(req: NextRequest) {
  try {
    if (!isExternalConfigured()) {
      return NextResponse.json({ error: 'Integração com o outro sistema não configurada.', code: 'not_configured' }, { status: 503 });
    }
    const auth = await authenticate(req, ['admin', 'master', 'technician', 'counter_technician']);
    if (!auth.ok) return NextResponse.json({ error: auth.error }, { status: auth.status });

    const body = await req.json().catch(() => ({}));
    const numbers: string[] = Array.isArray(body.osNumbers) ? body.osNumbers.map((n: unknown) => String(n).trim()).filter(Boolean) : [];
    if (numbers.length === 0) return NextResponse.json({ error: 'Informe osNumbers.' }, { status: 400 });
    if (numbers.length > 50) return NextResponse.json({ error: 'Máximo de 50 OS por consulta.' }, { status: 400 });

    const unidadeId = unidadeFor(auth.caller, body.unidadeId);
    if (!unidadeId) return NextResponse.json({ error: 'Selecione uma unidade.' }, { status: 400 });
    const table = await tableForUnidade(auth.admin, unidadeId);
    if (!table) return NextResponse.json({ error: 'Esta unidade não tem assistência vinculada ao outro sistema.', code: 'no_asc' }, { status: 404 });

    // Cópia local primeiro (rápido); o que falta vem do outro sistema e já fica guardado.
    const found = await getPhonesCached(auth.admin, unidadeId, table, numbers);
    const result: Record<string, { telefone: string | null; telefones: string[]; status?: string; manual: string | null }> = {};
    for (const n of numbers) {
      const p = found.get(n);
      result[n] = { ...phoneFields(p), status: p?.status, manual: p?.manual ?? null };
    }
    return NextResponse.json({ phones: result });
  } catch (error) {
    console.error('external-orders/phones error:', error);
    return NextResponse.json({ error: 'Falha ao consultar o outro sistema.' }, { status: 502 });
  }
}
