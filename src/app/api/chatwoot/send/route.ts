import { NextRequest, NextResponse } from 'next/server';
import { authenticate, unidadeFor } from '@/lib/serverAuth';
import { ChatwootError, chatwootConfig, sendVisitTemplate } from '@/lib/chatwoot';
import { CampaignError, campaignConfig, sendVisitCampaign } from '@/lib/campaigns';
import { getUnitDisparosKey } from '@/lib/disparosKeyServer';
import { recordVisitSend } from '@/lib/visitConfirmationsServer';
import { isMobile } from '@/lib/externalOrders';
import { CHATWOOT_INBOX_CONFIG_ID, packPeriod, parseInboxId, type VisitKind } from '@/lib/routeConfirmation';
import type { SupabaseClient } from '@supabase/supabase-js';
import { getPhonesCached, isExternalConfigured, tableForUnidade } from '@/lib/externalOrdersServer';

export const dynamic = 'force-dynamic';
export const maxDuration = 60;

const ROLES = ['admin', 'master'];

/** Uma linha curta (o WhatsApp não aceita quebra de linha em variável de modelo). */
const text = (v: unknown) => String(v ?? '').replace(/\s+/g, ' ').trim().slice(0, 100);

/** Caixa de WhatsApp configurada na unidade. Sem ela não envia: nunca usa o número de outra unidade. */
async function inboxFor(admin: SupabaseClient, unidadeId: string): Promise<number | null> {
  const { data, error } = await admin.from('configs').select('value').eq('id', CHATWOOT_INBOX_CONFIG_ID).eq('unidade_id', unidadeId).maybeSingle();
  if (error) throw error;
  return parseInboxId(data?.value?.inboxId);
}

/**
 * Com a chave da unidade (Presets) ou a DISPAROS_API_KEY geral, o envio vai pela API de campanhas, em nome da conta
 * da chave; sem nenhuma, pelo Chatwoot direto.
 */
async function senders(admin: SupabaseClient, unidadeId: string | null) {
  const unitKey = unidadeId ? (await getUnitDisparosKey(admin, unidadeId))?.apiKey ?? null : null;
  const campaign = campaignConfig(process.env, unitKey);
  return { campaign, chatwoot: campaign ? null : chatwootConfig(process.env), keySource: unitKey ? 'unit' : campaign ? 'server' : null };
}

// GET ?unidadeId= -> { configured, reason, testPhone, via }: a tela só oferece o envio direto quando dá para enviar.
export async function GET(req: NextRequest) {
  try {
    const auth = await authenticate(req, ROLES);
    if (!auth.ok) return NextResponse.json({ error: auth.error }, { status: auth.status });
    const unidadeId = unidadeFor(auth.caller, req.nextUrl.searchParams.get('unidadeId'));
    const { campaign, chatwoot, keySource } = await senders(auth.admin, unidadeId);
    const server = campaign ?? chatwoot;
    const reason = !server || !isExternalConfigured() ? 'server' : !unidadeId ? 'no_unit' : !(await inboxFor(auth.admin, unidadeId)) ? 'no_inbox' : null;
    return NextResponse.json({ configured: !reason, reason, testPhone: server?.testPhone ?? null, testPhones: server?.testPhones ?? [], via: campaign ? 'campaign' : 'chatwoot', keySource });
  } catch (error) {
    console.error('chatwoot/send status error:', error instanceof Error ? error.message : error);
    return NextResponse.json({ error: 'Falha ao verificar o Chatwoot.' }, { status: 500 });
  }
}

// POST { serviceOrder, phone, date, period, kind?, customerName?, unidadeId? }  (kind: 'visita' ou 'coleta'; unidadeId só vale para master)
// Envia o modelo de agendamento. O celular precisa estar cadastrado na OS (do outro sistema ou adicionado à mão por
// admin/master): não manda para número avulso vindo da tela.
export async function POST(req: NextRequest) {
  try {
    const auth = await authenticate(req, ROLES);
    if (!auth.ok) return NextResponse.json({ error: auth.error }, { status: auth.status });

    const body = await req.json().catch(() => ({}));
    const os = text(body.serviceOrder);
    const phone = String(body.phone ?? '').replace(/\D/g, '');
    const date = text(body.date);
    const period = text(body.period);
    const kind: VisitKind = body.kind === 'coleta' ? 'coleta' : 'visita';
    if (!os || !date || !period) return NextResponse.json({ error: 'Informe a OS, a data e o período.' }, { status: 400 });

    const unidadeId = unidadeFor(auth.caller, body.unidadeId);
    if (!unidadeId) return NextResponse.json({ error: 'Selecione uma unidade.' }, { status: 400 });
    const { campaign, chatwoot } = await senders(auth.admin, unidadeId);
    if (!(campaign || chatwoot) || !isExternalConfigured()) {
      return NextResponse.json({ error: 'Envio pelo Chatwoot não configurado.', code: 'not_configured' }, { status: 503 });
    }
    const inboxId = await inboxFor(auth.admin, unidadeId);
    if (!inboxId) return NextResponse.json({ error: 'Esta unidade não tem caixa do Chatwoot informada em Presets.', code: 'no_inbox' }, { status: 404 });
    const table = await tableForUnidade(auth.admin, unidadeId);
    if (!table) return NextResponse.json({ error: 'Esta unidade não tem assistência vinculada ao outro sistema.', code: 'no_asc' }, { status: 404 });
    const known = (await getPhonesCached(auth.admin, unidadeId, table, [os])).get(os)?.phones ?? [];
    if (!known.includes(phone) || !isMobile(phone)) {
      return NextResponse.json({ error: 'Este número não é um celular cadastrado nesta OS.' }, { status: 400 });
    }

    const name = text(body.customerName);
    // Guarda o envio para a resposta do cliente achar a OS. Falha aqui não desfaz o envio (que já saiu).
    const record = async (phones: string[], extra: { campaignId?: string; conversationId?: number }, test: boolean) => {
      try {
        await recordVisitSend(auth.admin, phones.map(p => ({ unidadeId, serviceOrder: os, phone: p, inboxId, date, period: packPeriod(kind, period), test, sentBy: auth.caller.userId, ...extra })));
      } catch (e) {
        console.error('chatwoot/send: envio não registrado:', e instanceof Error ? e.message : e);
      }
    };
    if (campaign) {
      const result = await sendVisitCampaign(campaign, { inboxId, unidadeId, phone, name, kind, variables: [os, date, period] });
      const test = !!campaign.testPhone;
      if (!result.duplicated) await record(test ? campaign.testPhones : [phone], { campaignId: result.campaignId }, test);
      return NextResponse.json({ ...result, test });
    }
    const result = await sendVisitTemplate({ ...chatwoot!, inboxId }, { phone, name, kind, variables: [os, date, period] });
    const test = !!chatwoot!.testPhone;
    await record([test ? chatwoot!.testPhone! : phone], { conversationId: result.conversationId }, test);
    return NextResponse.json({ ...result, test });
  } catch (error) {
    if (error instanceof CampaignError) {
      console.error('chatwoot/send campanha error:', error.code, error.status);
      const status = error.status === 422 || error.status === 403 ? 422 : 502;
      return NextResponse.json({ error: error.message, code: error.maybeSent ? 'maybe_sent' : error.code }, { status });
    }
    console.error('chatwoot/send error:', error instanceof Error ? error.message : error);
    if (error instanceof ChatwootError) {
      return NextResponse.json({ error: error.message, code: error.maybeSent ? 'maybe_sent' : 'chatwoot' }, { status: 502 });
    }
    return NextResponse.json({ error: 'Falha ao enviar pelo Chatwoot.' }, { status: 500 });
  }
}
