import { NextRequest, NextResponse } from 'next/server';
import { authenticate, unidadeFor } from '@/lib/serverAuth';
import { CampaignError, campaignConfig, keyHint, listInboxes } from '@/lib/campaigns';
import { getUnitDisparosKey, setUnitDisparosKey } from '@/lib/disparosKeyServer';
import { CHATWOOT_INBOX_CONFIG_ID, parseInboxId } from '@/lib/routeConfirmation';

export const dynamic = 'force-dynamic';
export const maxDuration = 60;

const ROLES = ['admin', 'master'];

// GET ?unidadeId= -> { configured, hint, updatedAt, serverKey }. A chave em si nunca sai do servidor.
export async function GET(req: NextRequest) {
  try {
    const auth = await authenticate(req, ROLES);
    if (!auth.ok) return NextResponse.json({ error: auth.error }, { status: auth.status });
    const unidadeId = unidadeFor(auth.caller, req.nextUrl.searchParams.get('unidadeId'));
    if (!unidadeId) return NextResponse.json({ error: 'Selecione uma unidade.' }, { status: 400 });
    const saved = await getUnitDisparosKey(auth.admin, unidadeId);
    return NextResponse.json({
      configured: !!saved,
      hint: saved ? keyHint(saved.apiKey) : null,
      updatedAt: saved?.updatedAt ?? null,
      // Há chave geral no servidor? (vale para as unidades sem chave própria)
      serverKey: !!(process.env.DISPAROS_API_KEY || '').trim(),
    });
  } catch (error) {
    console.error('chatwoot/key GET error:', error instanceof Error ? error.message : error);
    return NextResponse.json({ error: 'Falha ao ler a chave da unidade.' }, { status: 500 });
  }
}

// PUT { apiKey, unidadeId? } -> confere a chave na API (lista as caixas) e salva. apiKey vazio = remove a chave da unidade.
export async function PUT(req: NextRequest) {
  try {
    const auth = await authenticate(req, ROLES);
    if (!auth.ok) return NextResponse.json({ error: auth.error }, { status: auth.status });
    const body = await req.json().catch(() => ({}));
    const unidadeId = unidadeFor(auth.caller, body.unidadeId);
    if (!unidadeId) return NextResponse.json({ error: 'Selecione uma unidade.' }, { status: 400 });
    const apiKey = String(body.apiKey ?? '').trim();

    if (!apiKey) {
      await setUnitDisparosKey(auth.admin, unidadeId, null, auth.caller.userId);
      return NextResponse.json({ configured: false, hint: null });
    }
    if (apiKey.length < 8 || apiKey.length > 500 || /\s/.test(apiKey)) {
      return NextResponse.json({ error: 'Essa não parece uma chave válida.' }, { status: 400 });
    }

    const config = campaignConfig(process.env, apiKey);
    if (!config) return NextResponse.json({ error: 'Configuração da API de campanhas inválida no servidor.' }, { status: 500 });
    const inboxes = await listInboxes(config);

    // Avisa (sem impedir) se a caixa da unidade não é uma das que o dono da chave enxerga.
    const { data } = await auth.admin.from('configs').select('value').eq('id', CHATWOOT_INBOX_CONFIG_ID).eq('unidade_id', unidadeId).maybeSingle();
    const inboxId = parseInboxId(data?.value?.inboxId);
    const inboxVisible = inboxId ? inboxes.some(i => Number(i.id) === inboxId) : null;

    await setUnitDisparosKey(auth.admin, unidadeId, apiKey, auth.caller.userId);
    return NextResponse.json({
      configured: true,
      hint: keyHint(apiKey),
      inboxId,
      inboxVisible,
      inboxes: inboxes.map(i => ({ id: i.id, name: i.name, simulated: !!i.simulated })),
    });
  } catch (error) {
    if (error instanceof CampaignError) {
      console.error('chatwoot/key PUT error:', error.code, error.status);
      const status = error.status === 401 ? 400 : 502;
      return NextResponse.json({ error: error.message, code: error.code }, { status });
    }
    console.error('chatwoot/key PUT error:', error instanceof Error ? error.message : error);
    return NextResponse.json({ error: 'Falha ao salvar a chave da unidade.' }, { status: 500 });
  }
}
