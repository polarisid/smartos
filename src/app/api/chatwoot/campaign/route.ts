import { NextRequest, NextResponse } from 'next/server';
import { authenticate, unidadeFor } from '@/lib/serverAuth';
import { getUnitDisparosKey } from '@/lib/disparosKeyServer';
import { CampaignError, campaignConfig, campaignStatus, describeVisitCampaign } from '@/lib/campaigns';

export const dynamic = 'force-dynamic';
export const maxDuration = 60;

// GET ?id=<campaignId>&unidadeId= -> { status, final, counters, summary }: situação do envio pela API de campanhas.
// A tela consulta no máximo a cada 30 s e para quando o status é final.
export async function GET(req: NextRequest) {
  try {
    const auth = await authenticate(req, ['admin', 'master']);
    if (!auth.ok) return NextResponse.json({ error: auth.error }, { status: auth.status });
    // A campanha é da conta da chave que enviou: consulta com a chave da mesma unidade.
    const unidadeId = unidadeFor(auth.caller, req.nextUrl.searchParams.get('unidadeId'));
    const unitKey = unidadeId ? (await getUnitDisparosKey(auth.admin, unidadeId))?.apiKey ?? null : null;
    const config = campaignConfig(process.env, unitKey);
    if (!config) return NextResponse.json({ error: 'API de campanhas não configurada.', code: 'not_configured' }, { status: 503 });
    const id = String(req.nextUrl.searchParams.get('id') ?? '').trim();
    const status = await campaignStatus(config, id);
    return NextResponse.json({ ...status, summary: describeVisitCampaign(status) });
  } catch (error) {
    if (error instanceof CampaignError) {
      console.error('chatwoot/campaign error:', error.code, error.status);
      return NextResponse.json({ error: error.message, code: error.code }, { status: error.status === 404 ? 404 : 502 });
    }
    console.error('chatwoot/campaign error:', error instanceof Error ? error.message : error);
    return NextResponse.json({ error: 'Falha ao consultar a campanha.' }, { status: 500 });
  }
}
