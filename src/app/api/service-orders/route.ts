import { NextRequest, NextResponse } from 'next/server';
import { createClient } from '@supabase/supabase-js';
import { createHash, timingSafeEqual } from 'crypto';
import { subMonths } from 'date-fns';
import { routeService } from '@/services/supabase/routeService';
import { serviceOrderService } from '@/services/supabase/serviceOrderService';
import { getPhonesCached, isExternalConfigured, phoneFields, tableForUnidade } from '@/lib/externalOrdersServer';

// Este endpoint não tem usuário logado (é consumido por outro sistema), então a
// RLS do banco bloquearia tudo com a chave anônima. Ele lê com a service role
// no servidor e, por isso mesmo, só responde com uma chave de API válida
// (SERVICE_ORDERS_API_KEY) - sem ela qualquer pessoa leria os dados de todas
// as unidades.

export const dynamic = 'force-dynamic';
export const fetchCache = 'force-no-store';

const CORS_HEADERS = {
  'Access-Control-Allow-Origin': '*',
  'Access-Control-Allow-Methods': 'GET, OPTIONS',
  'Access-Control-Allow-Headers': 'Content-Type, Authorization, x-api-key',
};

function getSupabaseAdmin() {
  return createClient(
    process.env.NEXT_PUBLIC_SUPABASE_URL || '',
    process.env.SUPABASE_SERVICE_ROLE_KEY || '',
    { auth: { autoRefreshToken: false, persistSession: false } }
  );
}

function sha256(value: string) {
  return createHash('sha256').update(value).digest();
}

function isAuthorized(req: NextRequest, expectedKey: string): boolean {
  const bearer = req.headers.get('authorization')?.replace(/^Bearer\s+/i, '');
  const provided = req.headers.get('x-api-key') || bearer || '';
  if (!provided) return false;
  return timingSafeEqual(sha256(provided), sha256(expectedKey));
}

// PostgREST devolve no máximo 1000 linhas por requisição - pagina até acabar.
async function fetchAll(build: (from: number, to: number) => PromiseLike<{ data: any[] | null; error: any }>) {
  const rows: any[] = [];
  const step = 1000;
  for (let from = 0; ; from += step) {
    const { data, error } = await build(from, from + step - 1);
    if (error) throw error;
    rows.push(...(data || []));
    if (!data || data.length < step) break;
  }
  return rows;
}

// Telefone do cliente, lido do outro sistema (tabela da assistência da unidade da OS). Soma "telefone" (o primeiro, formatado
// ou o texto original) e "telefones" (todos, formatados) em cada alvo (OS lançada ou parada de rota). Sem a integração
// configurada os campos não existem; se o outro sistema falhar, a API responde normal, só sem telefone (telefone: null).
type PhoneTarget = { unidadeId?: string; number?: string; target: any };

async function addPhones(admin: ReturnType<typeof getSupabaseAdmin>, items: PhoneTarget[]) {
  if (!isExternalConfigured() || items.length === 0) return;
  for (const i of items) { i.target.telefone = null; i.target.telefones = []; }
  try {
    const byUnidade = new Map<string, PhoneTarget[]>();
    for (const i of items) {
      if (!i.unidadeId || !i.number) continue;
      byUnidade.set(i.unidadeId, [...(byUnidade.get(i.unidadeId) || []), i]);
    }
    for (const [unidadeId, list] of Array.from(byUnidade)) {
      const table = await tableForUnidade(admin, unidadeId);
      if (!table) continue;
      const found = await getPhonesCached(admin, unidadeId, table, list.map(i => String(i.number)));
      for (const i of list) Object.assign(i.target, phoneFields(found.get(String(i.number))));
    }
  } catch (error) {
    console.error('Error fetching phones from the other system:', error);
  }
}

export async function GET(req: NextRequest) {
  const expectedKey = process.env.SERVICE_ORDERS_API_KEY;
  if (!expectedKey || !process.env.SUPABASE_SERVICE_ROLE_KEY) {
    return NextResponse.json(
      { error: 'Server misconfiguration: SERVICE_ORDERS_API_KEY / SUPABASE_SERVICE_ROLE_KEY not set.' },
      { status: 500, headers: CORS_HEADERS }
    );
  }
  if (!isAuthorized(req, expectedKey)) {
    return NextResponse.json({ error: 'Unauthorized' }, { status: 401, headers: CORS_HEADERS });
  }

  try {
    const admin = getSupabaseAdmin();

    // ?os=<número>[,<número>...] busca OS específicas (até 20), de qualquer data, estejam ou não numa rota.
    // Resposta própria: lista de OS, cada uma com as rotas ativas em que aparece. Aceita ?unidade= como filtro.
    const osParam = req.nextUrl.searchParams.get('os');
    if (osParam !== null) {
      const numbers = Array.from(new Set(osParam.split(',').map(s => s.trim()).filter(Boolean)));
      if (numbers.length === 0) {
        return NextResponse.json({ error: 'Informe o número da OS em ?os=' }, { status: 400, headers: CORS_HEADERS });
      }
      if (numbers.length > 20) {
        return NextResponse.json({ error: 'Máximo de 20 OS por consulta.' }, { status: 400, headers: CORS_HEADERS });
      }

      const unidades = await fetchAll((from, to) => admin.from('unidades').select('id, nome').range(from, to));
      const unidadeParam = (req.nextUrl.searchParams.get('asc') || req.nextUrl.searchParams.get('unidade'))?.trim().toLowerCase();
      const unidadeFiltroId = unidadeParam
        ? unidades.find((u: any) => u.id.toLowerCase() === unidadeParam || String(u.nome).toLowerCase() === unidadeParam)?.id
        : undefined;
      if (unidadeParam && !unidadeFiltroId) {
        return NextResponse.json({ error: `Unidade "${unidadeParam}" não encontrada.` }, { status: 404, headers: CORS_HEADERS });
      }
      const unidadeNomeById = new Map<string, string>(unidades.map((u: any) => [u.id, u.nome]));

      let orderQuery = admin.from('service_orders').select('*').in('service_order_number', numbers).order('date', { ascending: false }).limit(200);
      if (unidadeFiltroId) orderQuery = orderQuery.eq('unidade_id', unidadeFiltroId);
      const { data: orderRows, error: orderError } = await orderQuery;
      if (orderError) throw orderError;

      const techIds = Array.from(new Set((orderRows || []).map((r: any) => r.technician_id).filter(Boolean)));
      const { data: techRows, error: techError } = techIds.length
        ? await admin.from('technicians').select('id, name').in('id', techIds)
        : { data: [] as any[], error: null };
      if (techError) throw techError;
      const techniciansMap = new Map<string, string>((techRows || []).map((t: any) => [t.id, t.name]));

      // Rotas ativas que contêm cada número (stops é JSONB: contém {serviceOrder: n}).
      const routesByNumber = new Map<string, any[]>();
      await Promise.all(numbers.map(async n => {
        let q = admin.from('routes').select('*').eq('is_active', true).filter('stops', 'cs', JSON.stringify([{ serviceOrder: n }]));
        if (unidadeFiltroId) q = q.eq('unidade_id', unidadeFiltroId);
        const { data, error } = await q;
        if (error) throw error;
        routesByNumber.set(n, data || []);
      }));

      const results = (orderRows || []).map((row: any) => {
        const order = serviceOrderService.mapFromDb(row);
        let status = 'Vai ser feita';
        if (order.isFinalized) status = 'Finalizada';
        else if (order.pendingReason && order.pendingReason.trim() !== '') status = 'Pendente';
        const unidadeNome = unidadeNomeById.get(row.unidade_id);
        return {
          ...order,
          date: (order.date instanceof Date ? order.date : new Date()).toISOString(),
          technicianName: techniciansMap.get(order.technicianId) || 'N/A',
          asc: unidadeNome,
          unidadeId: row.unidade_id,
          unidadeNome,
          status,
          routes: (routesByNumber.get(String(row.service_order_number)) || [])
            .filter((r: any) => r.unidade_id === row.unidade_id)
            .map((r: any) => {
              const route = routeService.mapFromDb(r);
              return {
                id: route.id,
                name: route.name,
                technicianName: route.technicianName,
                plannedDate: route.plannedDate instanceof Date ? route.plannedDate.toISOString() : undefined,
                departureDate: route.departureDate instanceof Date ? route.departureDate.toISOString() : undefined,
                arrivalDate: route.arrivalDate instanceof Date ? route.arrivalDate.toISOString() : undefined,
              };
            }),
        };
      });

      await addPhones(admin, results.map(o => ({ unidadeId: o.unidadeId, number: o.serviceOrderNumber, target: o })));
      return NextResponse.json(results, { headers: CORS_HEADERS });
    }

    const sixMonthsAgo = subMonths(new Date(), 6);

    const [unidades, techRows, routeRows, orderRows] = await Promise.all([
      fetchAll((from, to) => admin.from('unidades').select('id, nome').range(from, to)),
      fetchAll((from, to) => admin.from('technicians').select('id, name').range(from, to)),
      fetchAll((from, to) => admin.from('routes').select('*').eq('is_active', true).order('created_at', { ascending: false }).range(from, to)),
      fetchAll((from, to) => admin.from('service_orders').select('*').gte('date', sixMonthsAgo.toISOString()).order('date', { ascending: false }).range(from, to)),
    ]);

    // ?unidade=<id ou nome> filtra uma unidade só; sem o parâmetro vem todas,
    // cada rota marcada com unidadeId/unidadeNome pro outro sistema separar.
    const unidadeParam = (req.nextUrl.searchParams.get('asc') || req.nextUrl.searchParams.get('unidade'))?.trim().toLowerCase();
    const unidadeNomeById = new Map<string, string>(unidades.map((u: any) => [u.id, u.nome]));
    const unidadeFiltroId = unidadeParam
      ? unidades.find((u: any) => u.id.toLowerCase() === unidadeParam || String(u.nome).toLowerCase() === unidadeParam)?.id
      : undefined;
    if (unidadeParam && !unidadeFiltroId) {
      return NextResponse.json({ error: `Unidade "${unidadeParam}" não encontrada.` }, { status: 404, headers: CORS_HEADERS });
    }

    const techniciansMap = new Map<string, string>(techRows.map((t: any) => [t.id, t.name]));

    // Mesma OS pode existir em unidades diferentes - o casamento é por unidade +
    // número. Pedidos vêm do mais novo pro mais antigo: fica o primeiro (o mais recente).
    const serviceOrdersMap = new Map<string, any>();
    for (const row of orderRows) {
      const key = `${row.unidade_id}:${row.service_order_number}`;
      if (!serviceOrdersMap.has(key)) serviceOrdersMap.set(key, serviceOrderService.mapFromDb(row));
    }

    const enrichedRoutes = routeRows
      .filter((row: any) => !unidadeFiltroId || row.unidade_id === unidadeFiltroId)
      .map((row: any) => {
        const route = routeService.mapFromDb(row);
        const serviceOrdersInRoute = (route.stops || [])
          .map(stop => {
            const serviceOrder = serviceOrdersMap.get(`${row.unidade_id}:${stop.serviceOrder}`);
            if (!serviceOrder) return null;

            let status = 'Vai ser feita';
            if (serviceOrder.isFinalized) {
              status = 'Finalizada';
            } else if (serviceOrder.pendingReason && serviceOrder.pendingReason.trim() !== '') {
              status = 'Pendente';
            }

            return {
              ...serviceOrder,
              date: (serviceOrder.date instanceof Date ? serviceOrder.date : new Date()).toISOString(),
              technicianName: techniciansMap.get(serviceOrder.technicianId) || 'N/A',
              asc: unidadeNomeById.get(row.unidade_id),
              unidadeId: row.unidade_id,
              unidadeNome: unidadeNomeById.get(row.unidade_id),
              status,
            };
          })
          .filter((os): os is NonNullable<typeof os> => os !== null);

        return {
          ...route,
          asc: unidadeNomeById.get(row.unidade_id),
          unidadeId: row.unidade_id,
          unidadeNome: unidadeNomeById.get(row.unidade_id),
          createdAt: route.createdAt instanceof Date ? route.createdAt.toISOString() : undefined,
          departureDate: route.departureDate instanceof Date ? route.departureDate.toISOString() : undefined,
          arrivalDate: route.arrivalDate instanceof Date ? route.arrivalDate.toISOString() : undefined,
          serviceOrders: serviceOrdersInRoute,
          finalizadas: serviceOrdersInRoute.filter(os => os.status === 'Finalizada'),
          pendentes: serviceOrdersInRoute.filter(os => os.status === 'Pendente'),
          a_fazer: serviceOrdersInRoute.filter(os => os.status === 'Vai ser feita'),
        };
      });

    // As listas finalizadas/pendentes/a_fazer reaproveitam os mesmos objetos de serviceOrders: preencher uma vez vale para todas.
    // Também nas paradas (stops): a OS pode estar na rota sem atendimento lançado ainda.
    await addPhones(admin, enrichedRoutes.flatMap(r => [
      ...r.serviceOrders.map(o => ({ unidadeId: r.unidadeId, number: o.serviceOrderNumber, target: o })),
      ...(r.stops || []).map(st => ({ unidadeId: r.unidadeId, number: st.serviceOrder, target: st })),
    ]));
    return NextResponse.json(enrichedRoutes, { headers: CORS_HEADERS });
  } catch (error) {
    console.error('Error fetching service orders for API:', error);
    return NextResponse.json({ error: 'Failed to fetch service orders.' }, { status: 500, headers: CORS_HEADERS });
  }
}

export async function OPTIONS() {
  return new NextResponse(null, { status: 204, headers: CORS_HEADERS });
}
