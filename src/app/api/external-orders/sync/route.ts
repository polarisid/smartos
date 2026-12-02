import { NextRequest, NextResponse } from 'next/server';
import { createHash, timingSafeEqual } from 'crypto';
import { authenticate, getSupabaseAdmin, unidadeFor } from '@/lib/serverAuth';
import { isExternalConfigured, syncUnidade } from '@/lib/externalOrdersServer';

export const dynamic = 'force-dynamic';
export const fetchCache = 'force-no-store'; // sem isto o Next guarda as leituras do banco (ver lib/noStoreFetch)
export const maxDuration = 60;

const sha256 = (v: string) => createHash('sha256').update(v).digest();

// Sincroniza a cópia local dos telefones com o outro sistema.
//  * GET  (agendador da Vercel, uma vez por dia): todas as unidades com assistência vinculada. Exige
//    "Authorization: Bearer <CRON_SECRET>" (a Vercel envia sozinha quando a variável CRON_SECRET existe).
//  * POST (botão do admin): só a unidade de quem chama (master escolhe com { unidadeId }).
export async function GET(req: NextRequest) {
  try {
    const secret = process.env.CRON_SECRET;
    if (!secret) return NextResponse.json({ error: 'CRON_SECRET não configurado.' }, { status: 500 });
    const provided = (req.headers.get('authorization') || '').replace(/^Bearer\s+/i, '');
    if (!provided || !timingSafeEqual(sha256(provided), sha256(secret))) {
      return NextResponse.json({ error: 'Unauthorized' }, { status: 401 });
    }
    if (!isExternalConfigured()) return NextResponse.json({ error: 'Integração não configurada.', code: 'not_configured' }, { status: 503 });

    const admin = getSupabaseAdmin();
    const { data: unidades, error } = await admin.from('unidades').select('id, nome').not('asc_code', 'is', null);
    if (error) throw error;
    const results: Record<string, unknown> = {};
    for (const u of unidades || []) {
      // Uma unidade com problema não impede as outras.
      try { results[u.nome] = await syncUnidade(admin, u.id); } catch (e: any) { console.error('sync falhou para', u.nome, e); results[u.nome] = { error: String(e?.message || e) }; }
    }
    return NextResponse.json({ ok: true, results });
  } catch (error) {
    console.error('external-orders/sync (cron) error:', error);
    return NextResponse.json({ error: 'Falha na sincronização.' }, { status: 502 });
  }
}

export async function POST(req: NextRequest) {
  try {
    if (!isExternalConfigured()) return NextResponse.json({ error: 'Integração não configurada.', code: 'not_configured' }, { status: 503 });
    const auth = await authenticate(req, ['admin', 'master']);
    if (!auth.ok) return NextResponse.json({ error: auth.error }, { status: auth.status });
    const body = await req.json().catch(() => ({}));
    const unidadeId = unidadeFor(auth.caller, body.unidadeId);
    if (!unidadeId) return NextResponse.json({ error: 'Selecione uma unidade.' }, { status: 400 });
    const result = await syncUnidade(auth.admin, unidadeId);
    if (!result) return NextResponse.json({ error: 'Esta unidade não tem assistência vinculada ao outro sistema.', code: 'no_asc' }, { status: 404 });
    return NextResponse.json({ ok: true, ...result });
  } catch (error) {
    console.error('external-orders/sync error:', error);
    return NextResponse.json({ error: 'Falha na sincronização.' }, { status: 502 });
  }
}
