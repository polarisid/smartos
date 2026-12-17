// Leitura do outro Supabase (onde ficam as OS abertas com telefone). SÓ para código de servidor (rotas /api):
// usa a chave de serviço do outro projeto (OTHER_SUPABASE_URL / OTHER_SUPABASE_SERVICE_KEY), que nunca pode ir pro navegador.
// O código só faz SELECT, em colunas fixas, na tabela da assistência da unidade (unidades.asc_code).

import { createClient, type SupabaseClient } from "@supabase/supabase-js";
import { formatPhone, gspnParts, gspnRowToStop, isContactFresh, osToClose, parsePhones, serviceTypeFilter, withManualPhone, type OpenOrder } from "./externalOrders";
import type { RouteStop } from "./data";
import { noStoreFetch } from "./noStoreFetch";

export function isExternalConfigured(): boolean {
    return !!process.env.OTHER_SUPABASE_URL && !!process.env.OTHER_SUPABASE_SERVICE_KEY;
}

let cached: SupabaseClient | null = null;
function other(): SupabaseClient {
    if (!cached) {
        cached = createClient(process.env.OTHER_SUPABASE_URL || "", process.env.OTHER_SUPABASE_SERVICE_KEY || "", {
            auth: { autoRefreshToken: false, persistSession: false },
            global: { fetch: noStoreFetch },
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

export type ExternalPhone = { phones: string[]; raw: string | null; status?: string; closed?: boolean; /** Celular adicionado à mão (já está em phones). */ manual?: string };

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
            out.set(key, { phones, raw: r.telefone ? String(r.telefone) : null, status: r.status ?? undefined, closed: !!r.removido_em });
        }
    }
    return out;
}

/** "Defect Detail Description" da OS (coluna defect_description). Null = a OS não está lá ou o campo está vazio. */
export async function fetchDefectByOs(table: string, osNumber: string): Promise<string | null> {
    const { data, error } = await other().from(table).select("id, defect_description, removido_em").eq("service_order_no", osNumber);
    if (error) throw error;
    // Mesma regra do telefone: a linha ainda aberta vale mais que o histórico.
    const rows = [...(data || [])].sort((a: any, b: any) => Number(!!a.removido_em) - Number(!!b.removido_em) || Number(b.id) - Number(a.id));
    for (const r of rows as any[]) {
        const text = String(r.defect_description ?? "").trim();
        if (text) return text;
    }
    return null;
}

/** Como o telefone sai nas respostas: lista formatada e o primeiro (ou o texto original, se não deu para entender). */
export function phoneFields(p?: ExternalPhone): { telefone: string | null; telefones: string[] } {
    if (!p) return { telefone: null, telefones: [] };
    const telefones = p.phones.map(formatPhone);
    return { telefone: telefones[0] ?? p.raw, telefones };
}

const PART_COLUMNS = Array.from({ length: 10 }, (_, i) => { const n = String(i + 1).padStart(2, "0"); return `parts_no${n}, quantity${n}, parts_description_${n}`; }).join(", ");
const OPEN_COLUMNS = `id, service_order_no, status, reason, nome_cliente, cidade, bairro, model, pending_aging_days, engineer_name, service_type, in_out_warranty_flag, request_date, asc_last_appointment_date, col_1st_visit_date, telefone, ${PART_COLUMNS}`;

/** Todas as OS abertas (sem removido_em) da tabela, para a tela de conferência. Pagina até acabar (limite de segurança de 10 mil). */
export async function fetchOpenOrders(table: string): Promise<OpenOrder[]> {
    const rows: any[] = [];
    const step = 1000;
    for (let from = 0; from < 10000; from += step) {
        const { data, error } = await other()
            .from(table)
            .select(OPEN_COLUMNS)
            .is("removido_em", null)
            .or(serviceTypeFilter())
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
            warranty: String(r.in_out_warranty_flag ?? "").trim() || undefined,
            requestDate: r.request_date ?? undefined,
            appointmentDate: r.asc_last_appointment_date ?? undefined,
            firstVisitDate: r.col_1st_visit_date ?? undefined,
            parts: gspnParts(r),
            phone: r.telefone ?? undefined,
        };
    });
}

const STOP_COLUMNS = `service_order_no, service_type, asc_job_no, nome_cliente, cidade, bairro, estado, cep, model, pending_aging_days, request_date, asc_last_appointment_date, col_1st_visit_date, in_out_warranty_flag, service_product_code, service_product_description, status_comment, ${PART_COLUMNS}`;

/** As OS abertas já no formato de parada de rota (peças, data da visita...), para montar rota a partir do GSPN. Chave = número da OS. */
export async function fetchOpenStops(table: string): Promise<Record<string, RouteStop>> {
    const out: Record<string, RouteStop> = {};
    for (let from = 0; from < 10000; from += 1000) {
        const { data, error } = await other().from(table).select(STOP_COLUMNS).is("removido_em", null).or(serviceTypeFilter()).order("id", { ascending: true }).range(from, from + 999);
        if (error) throw error;
        for (const r of (data || []) as any[]) {
            const stop = gspnRowToStop(r);
            if (stop.serviceOrder) out[stop.serviceOrder] = stop;
        }
        if (!data || data.length < 1000) break;
    }
    return out;
}

// ---------------------------------------------------------------------------------------------------------------------
// Cópia local (tabela os_contacts, migration 49): o SmartOS lê daqui primeiro e só vai ao outro sistema quando falta.
// Só o servidor grava (service role).

const chunk = <T,>(list: T[], size: number): T[][] => {
    const out: T[][] = [];
    for (let i = 0; i < list.length; i += size) out.push(list.slice(i, i + size));
    return out;
};

type CachedPhone = ExternalPhone & { syncedAt: number };

async function readCache(smartos: SupabaseClient, unidadeId: string, osNumbers: string[]): Promise<Map<string, CachedPhone>> {
    const out = new Map<string, CachedPhone>();
    for (const part of chunk(osNumbers, 100)) {
        const { data, error } = await smartos.from("os_contacts").select("os_number, phones, phone_raw, ext_status, closed_at, synced_at").eq("unidade_id", unidadeId).in("os_number", part);
        if (error) throw error;
        for (const r of (data || []) as any[]) {
            out.set(String(r.os_number), { phones: r.phones || [], raw: r.phone_raw ?? null, status: r.ext_status ?? undefined, closed: !!r.closed_at, syncedAt: new Date(r.synced_at).getTime() });
        }
    }
    return out;
}

async function writeCache(smartos: SupabaseClient, unidadeId: string, rows: { os: string; phone: ExternalPhone; open: boolean }[]): Promise<void> {
    const now = new Date().toISOString();
    for (const part of chunk(rows, 500)) {
        const { error } = await smartos.from("os_contacts").upsert(
            part.map(r => ({
                unidade_id: unidadeId, os_number: r.os, phones: r.phone.phones, phone_raw: r.phone.raw, ext_status: r.phone.status ?? null,
                closed_at: r.open ? null : now, synced_at: now,
            })),
            { onConflict: "unidade_id,os_number" },
        );
        if (error) throw error;
    }
}

/**
 * Telefone das OS pela cópia local; o que falta (ou está velho) vem do outro sistema e já fica guardado.
 * Se a cópia não responder (ex.: migration 49 ainda não rodou), cai direto na consulta ao vivo.
 */
export async function getPhonesCached(smartos: SupabaseClient, unidadeId: string, table: string, osNumbers: string[]): Promise<Map<string, ExternalPhone>> {
    const wanted = Array.from(new Set(osNumbers.map(s => String(s).trim()).filter(Boolean)));
    const result = new Map<string, ExternalPhone>();
    let cache = new Map<string, CachedPhone>();
    let cacheOk = true;
    try { cache = await readCache(smartos, unidadeId, wanted); } catch (e) { cacheOk = false; console.error("os_contacts indisponível, consultando ao vivo:", e); }

    const missing: string[] = [];
    for (const os of wanted) {
        const hit = cache.get(os);
        if (hit && isContactFresh(hit)) result.set(os, hit);
        else missing.push(os);
    }
    if (missing.length > 0) {
        const live = await fetchPhonesByOs(table, missing);
        const toSave: { os: string; phone: ExternalPhone; open: boolean }[] = [];
        live.forEach((phone, os) => { result.set(os, phone); toSave.push({ os, phone, open: !phone.closed }); });
        if (cacheOk && toSave.length > 0) await writeCache(smartos, unidadeId, toSave).catch(e => console.error("Falha ao guardar telefones:", e));
    }
    await addManualPhones(smartos, unidadeId, wanted, result);
    return result;
}

/** Acrescenta os celulares adicionados à mão (os_manual_phones). Falha aqui não esconde os do outro sistema. */
async function addManualPhones(smartos: SupabaseClient, unidadeId: string, osNumbers: string[], result: Map<string, ExternalPhone>): Promise<void> {
    for (const part of chunk(osNumbers, 100)) {
        const { data, error } = await smartos.from("os_manual_phones").select("os_number, phone").eq("unidade_id", unidadeId).in("os_number", part);
        if (error) {
            console.error("os_manual_phones indisponível (migration 57):", error.message);
            return;
        }
        for (const r of (data || []) as any[]) {
            const os = String(r.os_number);
            result.set(os, withManualPhone(result.get(os), String(r.phone)));
        }
    }
}

/** Grava (ou remove, com phone null) o celular adicionado à mão numa OS. */
export async function saveManualPhone(smartos: SupabaseClient, unidadeId: string, os: string, phone: string | null, userId: string): Promise<void> {
    const table = smartos.from("os_manual_phones");
    const { error } = phone
        ? await table.upsert({ unidade_id: unidadeId, os_number: os, phone, added_by: userId, added_at: new Date().toISOString() }, { onConflict: "unidade_id,os_number" })
        : await table.delete().eq("unidade_id", unidadeId).eq("os_number", os);
    if (error) throw error;
}

/** Guarda as OS abertas lidas do outro sistema e marca como fechadas as que estavam abertas na cópia e sumiram de lá. */
export async function persistOpenOrders(smartos: SupabaseClient, unidadeId: string, orders: OpenOrder[]): Promise<{ saved: number; closed: number }> {
    await writeCache(smartos, unidadeId, orders.map(o => ({ os: o.os, phone: { phones: parsePhones(o.phone), raw: o.phone ?? null, status: o.status }, open: true })));

    const cachedOpen: string[] = [];
    for (let from = 0; ; from += 1000) {
        const { data, error } = await smartos.from("os_contacts").select("os_number").eq("unidade_id", unidadeId).is("closed_at", null).range(from, from + 999);
        if (error) throw error;
        cachedOpen.push(...(data || []).map((r: any) => String(r.os_number)));
        if (!data || data.length < 1000) break;
    }
    const toClose = osToClose(cachedOpen, orders.map(o => o.os));
    const closedAt = new Date().toISOString();
    for (const part of chunk(toClose, 100)) {
        const { error } = await smartos.from("os_contacts").update({ closed_at: closedAt }).eq("unidade_id", unidadeId).in("os_number", part);
        if (error) throw error;
    }
    return { saved: orders.length, closed: toClose.length };
}

/** Sincroniza uma unidade: lê as OS abertas lá, atualiza a cópia e apaga o que passou do prazo. Null = unidade sem assistência vinculada. */
export async function syncUnidade(smartos: SupabaseClient, unidadeId: string): Promise<{ open: number; saved: number; closed: number; purged: number } | null> {
    const table = await tableForUnidade(smartos, unidadeId);
    if (!table) return null;
    const orders = await fetchOpenOrders(table);
    const { saved, closed } = await persistOpenOrders(smartos, unidadeId, orders);
    const { data: purged } = await smartos.rpc("delete_old_os_contacts");
    return { open: orders.length, saved, closed, purged: typeof purged === "number" ? purged : 0 };
}
