import { NextRequest, NextResponse } from 'next/server';
import { authenticate, unidadeFor } from '@/lib/serverAuth';
import { ChatwootError, chatwootConfig, conversationMessages, findVisitConversation, withVisitSend } from '@/lib/chatwoot';

export const dynamic = 'force-dynamic';
export const maxDuration = 30;

// GET ?os=<OS>&unidadeId= -> { conversationId, phone, test, link, messages }: o mini chat da janela de confirmação.
// Só lê conversas de quem recebeu a confirmação desta OS por esta unidade (o número e a caixa vêm do nosso registro
// do envio, nunca da tela), e só pela caixa da unidade. Notas internas do Chatwoot não aparecem.
export async function GET(req: NextRequest) {
  try {
    const auth = await authenticate(req, ['admin', 'master']);
    if (!auth.ok) return NextResponse.json({ error: auth.error }, { status: auth.status });
    const unidadeId = unidadeFor(auth.caller, req.nextUrl.searchParams.get('unidadeId'));
    // Master com "Todas as unidades" vê as de todas; os demais, só a da própria unidade.
    if (!unidadeId && auth.caller.role !== 'master') return NextResponse.json({ error: 'Selecione uma unidade.', code: 'no_unit' }, { status: 400 });
    const os = String(req.nextUrl.searchParams.get('os') ?? '').trim();
    if (!/^[\w-]{1,40}$/.test(os)) return NextResponse.json({ error: 'OS inválida.' }, { status: 400 });

    const server = chatwootConfig(process.env);
    if (!server) return NextResponse.json({ error: 'A leitura de conversas do Chatwoot não está configurada no servidor.', code: 'not_configured' }, { status: 503 });

    let query = auth.admin.from('visit_confirmations')
      .select('phone, inbox_id, conversation_id, test, sent_at, visit_date, period')
      .eq('service_order', os);
    if (unidadeId) query = query.eq('unidade_id', unidadeId);
    const { data: rows, error } = await query.order('sent_at', { ascending: false }).limit(10);
    if (error) throw error;
    // Quem respondeu por último manda; sem resposta, o envio mais recente.
    const row = (rows || []).find(r => r.conversation_id) ?? (rows || [])[0];
    if (!row) return NextResponse.json({ conversationId: null, messages: [], code: 'not_sent' });

    const config = { ...server, inboxId: Number(row.inbox_id) };
    const conversationId = await findVisitConversation(config, row.phone, row.conversation_id ? Number(row.conversation_id) : null);
    // A confirmação mais recente desta OS (o mini chat mostra mesmo antes de ela chegar ao Chatwoot).
    const last = (rows || [])[0];
    const send = last ? { os, date: last.visit_date ?? null, period: last.period ?? null, sentAt: last.sent_at } : null;
    if (!conversationId) return NextResponse.json({ conversationId: null, phone: row.phone, test: !!row.test, messages: withVisitSend([], send), code: 'no_conversation' });
    const messages = withVisitSend(await conversationMessages(config, conversationId), send);
    return NextResponse.json({
      conversationId, phone: row.phone, test: !!row.test, messages: messages.slice(-50),
      link: `${server.url}/app/accounts/${server.accountId}/conversations/${conversationId}`,
    });
  } catch (error) {
    if (error instanceof ChatwootError) {
      console.error('chatwoot/conversation error:', error.message);
      return NextResponse.json({ error: error.message }, { status: 502 });
    }
    console.error('chatwoot/conversation error:', error instanceof Error ? error.message : error);
    return NextResponse.json({ error: 'Falha ao ler a conversa.' }, { status: 500 });
  }
}
