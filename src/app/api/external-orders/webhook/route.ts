import { NextRequest, NextResponse } from 'next/server';
import { createHash, timingSafeEqual } from 'crypto';
import { getSupabaseAdmin } from '@/lib/serverAuth';
import { isExternalConfigured, syncUnidade } from '@/lib/externalOrdersServer';

export const dynamic = 'force-dynamic';
export const fetchCache = 'force-no-store'; // sem isto o Next guarda as leituras do banco (ver lib/noStoreFetch)
export const maxDuration = 60;

const sha256 = (v: string) => createHash('sha256').update(v).digest();
const sleep = (ms: number) => new Promise(r => setTimeout(r, ms));

// Aviso do outro sistema: "a tabela asc_XXXX mudou". O outro banco chama esta rota (ver supabase/other-system/notify_smartos.sql)
// e o SmartOS sincroniza a cópia local dos telefones daquela unidade na hora.
// Exige o cabeçalho x-webhook-secret igual à variável EXTERNAL_WEBHOOK_SECRET.
// O outro sistema reescreve a tabela em várias etapas: espera alguns segundos para a leva terminar e ignora avisos repetidos
// logo depois de uma sincronização.
const SETTLE_MS = 8000;
const THROTTLE_MS = 20000;

export async function POST(req: NextRequest) {
  try {
    const secret = process.env.EXTERNAL_WEBHOOK_SECRET;
    if (!secret) return NextResponse.json({ error: 'EXTERNAL_WEBHOOK_SECRET não configurado.' }, { status: 500 });
    const provided = req.headers.get('x-webhook-secret') || '';
    if (!provided || !timingSafeEqual(sha256(provided), sha256(secret))) {
      return NextResponse.json({ error: 'Unauthorized' }, { status: 401 });
    }
    if (!isExternalConfigured()) return NextResponse.json({ error: 'Integração não configurada.', code: 'not_configured' }, { status: 503 });

    const body = await req.json().catch(() => ({}));
    const table = String(body.table || '');
    const m = /^asc_(\d{4,15})$/.exec(table);
    if (!m) return NextResponse.json({ error: 'Tabela inválida.' }, { status: 400 });

    const admin = getSupabaseAdmin();
    const { data: unidade, error } = await admin.from('unidades').select('id, nome').eq('asc_code', m[1]).maybeSingle();
    if (error) throw error;
    if (!unidade) return NextResponse.json({ ok: true, skipped: 'unidade sem esta assistência' });

    const { data: last } = await admin.from('os_contacts').select('synced_at').eq('unidade_id', unidade.id).order('synced_at', { ascending: false }).limit(1).maybeSingle();
    if (last && Date.now() - new Date(last.synced_at).getTime() < THROTTLE_MS) return NextResponse.json({ ok: true, skipped: 'sincronizada há pouco' });

    await sleep(SETTLE_MS);
    const result = await syncUnidade(admin, unidade.id);
    return NextResponse.json({ ok: true, unidade: unidade.nome, ...result });
  } catch (e) {
    console.error('external-orders/webhook error:', e);
    return NextResponse.json({ error: 'Falha na sincronização.' }, { status: 502 });
  }
}
