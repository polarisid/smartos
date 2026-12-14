import { NextRequest, NextResponse } from 'next/server';
import { authenticate, unidadeFor } from '@/lib/serverAuth';
import { parseMobile } from '@/lib/externalOrders';
import { saveManualPhone } from '@/lib/externalOrdersServer';

export const dynamic = 'force-dynamic';
export const fetchCache = 'force-no-store';

// Celular adicionado à mão para uma OS sem número na base.
// POST { serviceOrder: string, phone: string | null, unidadeId?: string }  (phone vazio remove; unidadeId só vale para master)
export async function POST(req: NextRequest) {
  try {
    const auth = await authenticate(req, ['admin', 'master']);
    if (!auth.ok) return NextResponse.json({ error: auth.error }, { status: auth.status });

    const body = await req.json().catch(() => ({}));
    const os = String(body.serviceOrder ?? '').trim().slice(0, 40);
    if (!os) return NextResponse.json({ error: 'Informe a OS.' }, { status: 400 });
    const unidadeId = unidadeFor(auth.caller, body.unidadeId);
    if (!unidadeId) return NextResponse.json({ error: 'Selecione uma unidade.' }, { status: 400 });

    const raw = String(body.phone ?? '').trim();
    const phone = raw ? parseMobile(raw) : null;
    if (raw && !phone) return NextResponse.json({ error: 'Informe um celular com DDD, por exemplo (79) 99999-0000.' }, { status: 400 });

    await saveManualPhone(auth.admin, unidadeId, os, phone, auth.caller.userId);
    return NextResponse.json({ phone });
  } catch (error: any) {
    console.error('external-orders/phones/manual error:', error?.message || error);
    // Tabela ainda não criada no banco.
    if (error?.code === '42P01' || error?.code === 'PGRST205') {
      return NextResponse.json({ error: 'Falta rodar a migration 57_os_manual_phones.sql no Supabase.', code: 'no_table' }, { status: 503 });
    }
    return NextResponse.json({ error: 'Não foi possível salvar o número.' }, { status: 500 });
  }
}
