// Confirmação de visita: grava cada envio e aplica a resposta do cliente. SÓ servidor (service role).
import type { SupabaseClient } from '@supabase/supabase-js';
import { stopsWithAnyOrderFilter } from './routeQueries';
import { classifyReply, confirmStopInList, nextStatus, pickConfirmation, type ConfirmationRow, type IncomingReply } from './visitReply';

const TABLE = 'visit_confirmations';
/** Resposta só vale para envio dos últimos 14 dias. */
const MATCH_DAYS = 14;

export async function recordVisitSend(admin: SupabaseClient, rows: Array<{
  unidadeId: string; serviceOrder: string; phone: string; inboxId: number; date: string; period: string;
  campaignId?: string | null; conversationId?: number | null; test: boolean; sentBy: string;
}>): Promise<void> {
  const { error } = await admin.from(TABLE).insert(rows.map(r => ({
    unidade_id: r.unidadeId, service_order: r.serviceOrder, phone: r.phone, inbox_id: r.inboxId,
    visit_date: r.date, period: r.period, campaign_id: r.campaignId ?? null, conversation_id: r.conversationId ?? null,
    test: r.test, sent_by: r.sentBy,
  })));
  if (error) throw error;
}

/** Marca a parada da OS como confirmada nas rotas abertas da unidade (com a trava de edição simultânea). */
async function confirmStops(admin: SupabaseClient, unidadeId: string, serviceOrder: string): Promise<number> {
  const { data: routes, error } = await admin.from('routes').select('id, stops, updated_at, is_active, is_draft')
    .eq('unidade_id', unidadeId).or(stopsWithAnyOrderFilter([serviceOrder]));
  if (error) throw error;
  let updated = 0;
  // Só rotas abertas (ativas ou rascunho): rota finalizada fica como estava.
  for (const route of (routes || []).filter(r => r.is_active || r.is_draft)) {
    let current: { id: string; stops: any; updated_at: string } = route;
    for (let attempt = 0; attempt < 5; attempt++) {
      const stops = confirmStopInList(current.stops || [], serviceOrder);
      if (!stops) break;
      const { data: rows, error: upErr } = await admin.from('routes').update({ stops }).eq('id', current.id).eq('updated_at', current.updated_at).select('id');
      if (upErr) throw upErr;
      if (rows && rows.length) { updated++; break; }
      // Alguém salvou a rota no meio: lê de novo e refaz.
      const { data: fresh, error: rErr } = await admin.from('routes').select('id, stops, updated_at').eq('id', current.id).maybeSingle();
      if (rErr) throw rErr;
      if (!fresh) break;
      current = fresh;
    }
  }
  return updated;
}

export type ReplyOutcome = { matched: false } | { matched: true; status: 'confirmed' | 'replied'; test: boolean; serviceOrder: string; stopsUpdated: number };

/** Aplica a resposta: acha o envio pelo celular e pela caixa, grava a resposta e, se confirmou (fora do teste), marca a parada. */
export async function applyVisitReply(admin: SupabaseClient, reply: IncomingReply): Promise<ReplyOutcome> {
  const kind = classifyReply(reply.text);
  if (!kind) return { matched: false };
  const digits = reply.phone.replace(/\D/g, '');
  const since = new Date(Date.now() - MATCH_DAYS * 86400000).toISOString();
  // Filtra pelos 8 últimos dígitos (com ou sem 55 / nono dígito); samePhone confere de verdade.
  const { data, error } = await admin.from(TABLE).select('id, phone, status, test, service_order, unidade_id, sent_at')
    .eq('inbox_id', reply.inboxId).gte('sent_at', since).like('phone', `%${digits.slice(-8)}`)
    .order('sent_at', { ascending: false }).limit(20);
  if (error) throw error;
  const row = pickConfirmation((data || []) as ConfirmationRow[], digits);
  if (!row) return { matched: false };

  const status = nextStatus(row.status, kind);
  const { error: upErr } = await admin.from(TABLE).update({
    status, reply_text: reply.text.slice(0, 500), replied_at: new Date().toISOString(),
    ...(reply.conversationId ? { conversation_id: reply.conversationId } : {}),
  }).eq('id', row.id);
  if (upErr) throw upErr;

  // No teste a mensagem foi para os celulares de teste: mostra a resposta, mas a parada do cliente não muda.
  const stopsUpdated = status === 'confirmed' && !row.test ? await confirmStops(admin, row.unidade_id, row.service_order) : 0;
  return { matched: true, status, test: row.test, serviceOrder: row.service_order, stopsUpdated };
}
