import { NextRequest, NextResponse } from 'next/server';
import { createHash, timingSafeEqual } from 'crypto';
import { getSupabaseAdmin } from '@/lib/serverAuth';
import { parseIncoming } from '@/lib/visitReply';
import { applyVisitReply } from '@/lib/visitConfirmationsServer';

export const dynamic = 'force-dynamic';
export const fetchCache = 'force-no-store';
export const maxDuration = 60;

const sha256 = (v: string) => createHash('sha256').update(v).digest();

// Aviso do Chatwoot (webhook da conta, evento "Mensagem criada"). Cadastre no Chatwoot o endereço
//   https://<smartos>/api/chatwoot/webhook?token=<CHATWOOT_WEBHOOK_SECRET>
// O Chatwoot não deixa pôr cabeçalho próprio, por isso o segredo vai no endereço (aceita também x-webhook-secret).
// Resposta do cliente a uma confirmação de visita: "Confirmar"/"SIM" confirma a parada; outra resposta fica como respondida.
// Sempre responde 200 para aviso que não interessa (o Chatwoot manda todas as mensagens da conta).
export async function POST(req: NextRequest) {
  try {
    const secret = (process.env.CHATWOOT_WEBHOOK_SECRET || '').trim();
    if (!secret) return NextResponse.json({ error: 'CHATWOOT_WEBHOOK_SECRET não configurado.' }, { status: 500 });
    const provided = req.nextUrl.searchParams.get('token') || req.headers.get('x-webhook-secret') || '';
    if (!provided || !timingSafeEqual(sha256(provided), sha256(secret))) {
      return NextResponse.json({ error: 'Unauthorized' }, { status: 401 });
    }

    const reply = parseIncoming(await req.json().catch(() => null));
    if (!reply) return NextResponse.json({ ok: true, skipped: 'não é resposta de contato' });

    const outcome = await applyVisitReply(getSupabaseAdmin(), reply);
    if (outcome.matched) {
      console.info('chatwoot/webhook: resposta de confirmação', { os: outcome.serviceOrder, status: outcome.status, test: outcome.test, stopsUpdated: outcome.stopsUpdated });
    }
    return NextResponse.json({ ok: true, ...outcome });
  } catch (error) {
    console.error('chatwoot/webhook error:', error instanceof Error ? error.message : error);
    return NextResponse.json({ error: 'Falha ao processar o aviso.' }, { status: 500 });
  }
}
