// Leitura do outro Supabase (onde ficam as OS abertas com telefone). SÓ para código de servidor (rotas /api):
// usa a chave de serviço do outro projeto (OTHER_SUPABASE_URL / OTHER_SUPABASE_SERVICE_KEY), que nunca pode ir pro navegador.
// O código só faz SELECT, em colunas fixas, na tabela da assistência da unidade (unidades.asc_code).

import { createClient, type SupabaseClient } from "@supabase/supabase-js";
import { formatPhone, parsePhones, type OpenOrder } from "./externalOrders";

export function isExternalConfigured(): boolean {
    return !!process.env.OTHER_SUPABASE_URL && !!process.env.OTHER_SUPABASE_SERVICE_KEY;
}

let cached: SupabaseClient | null = null;
function other(): SupabaseClient {
    if (!cached) {
        cached = createClient(process.env.OTHER_SUPABASE_URL || "", process.env.OTHER_SUPABASE_SERVICE_KEY || "", {
            auth: { autoRefreshToken: false, persistSession: false },
        });
    }
    return cached;
}

/** Código da assistência -> nome da tabela no outro banco. Só dígitos: o nome da tabela nunca vem de texto livre. */
export function tableForAsc(ascCode?: string | null): string | null {
    const code = String(ascCode ?? "").trim();
    return /^\d{4,15}$/.test(code) ? `asc_${code}` : null;
}

/** Tabela da unidade no outro banco (lê unidades.asc_code no SmartOS). Null = unidade sem assistência vinculada. */
export async function tableForUnidade(smartos: SupabaseClient, unidadeId: string | null | undefined): Promise<string | null> {
    if (!unidadeId) return null;
    const { data, error } = await smartos.from("unidades").select("asc_code").eq("id", unidadeId).maybeSingle();
    if (error) throw error;
    return tableForAsc(data?.asc_code);
}

export type ExternalPhone = { phones: string[]; raw: string | null; status?: string };

/** Telefone (e situação) de cada número de OS informado. Números que não existem lá ficam fora do resultado. */
export async function fetchPhonesByOs(table: string, osNumbers: string[]): Promise<Map<string, ExternalPhone>> {
    const unique = Array.from(new Set(osNumbers.map(s => String(s).trim()).filter(Boolean)));
    const out = new Map<string, ExternalPhone>();
    const batch = 100; // o .in() vai na URL: lista grande estoura o tamanho dela
    for (let i = 0; i < unique.length; i += batch) {
        const { data, error } = await other()
            .from(table)
            .select("id, service_order_no, telefone, status, removido_em")
            .in("service_order_no", unique.slice(i, i + batch));
        if (error) throw error;
        // A mesma OS pode aparecer mais de uma vez (histórico): vale a que ainda está aberta, senão a mais recente.
        const rows = [...(data || [])].sort((a: any, b: any) => Number(!!a.removido_em) - Number(!!b.removido_em) || Number(b.id) - Number(a.id));
        for (const r of rows as any[]) {
            const key = String(r.service_order_no);
            if (out.has(key)) continue;
            const phones = parsePhones(r.telefone);
            out.set(key, { phones, raw: r.telefone ? String(r.telefone) : null, status: r.status ?? undefined });
        }
    }
    return out;
}

/** Como o telefone sai nas respostas: lista formatada e o primeiro (ou o texto original, se não deu para entender). */
export function phoneFields(p?: ExternalPhone): { telefone: string | null; telefones: string[] } {
    if (!p) return { telefone: null, telefones: [] };
    const telefones = p.phones.map(formatPhone);
    return { telefone: telefones[0] ?? p.raw, telefones };
}

const OPEN_COLUMNS = "id, service_order_no, status, reason, nome_cliente, cidade, bairro, model, pending_aging_days, engineer_name, service_type, request_date, telefone";

/** Todas as OS abertas (sem removido_em) da tabela, para a tela de conferência. Pagina até acabar (limite de segurança de 10 mil). */
export async function fetchOpenOrders(table: string): Promise<OpenOrder[]> {
    const rows: any[] = [];
    const step = 1000;
    for (let from = 0; from < 10000; from += step) {
        const { data, error } = await other()
            .from(table)
            .select(OPEN_COLUMNS)
            .is("removido_em", null)
            .order("id", { ascending: true })
            .range(from, from + step - 1);
        if (error) throw error;
        rows.push(...(data || []));
        if (!data || data.length < step) break;
    }
    return rows.map((r): OpenOrder => {
        const aging = Number(r.pending_aging_days);
        return {
            os: String(r.service_order_no),
            status: r.status ?? undefined,
            reason: r.reason ?? undefined,
            customer: r.nome_cliente ?? undefined,
            city: r.cidade ?? undefined,
            neighborhood: r.bairro ?? undefined,
            model: r.model ?? undefined,
            agingDays: Number.isFinite(aging) && r.pending_aging_days !== "" && r.pending_aging_days != null ? aging : undefined,
            engineer: r.engineer_name ?? undefined,
            serviceType: r.service_type ?? undefined,
            requestDate: r.request_date ?? undefined,
            phone: r.telefone ?? undefined,
        };
    });
}
