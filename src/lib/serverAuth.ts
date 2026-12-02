// Quem está chamando uma rota /api (login do SmartOS). SÓ para código de servidor.
// As rotas que usam a service role ignoram a RLS: por isso conferem aqui o token e a função de quem chama.

import { createClient, type SupabaseClient } from "@supabase/supabase-js";
import type { NextRequest } from "next/server";
import { noStoreFetch } from "./noStoreFetch";

export type Caller = { userId: string; role: string; unidadeId: string | null };
export type AuthResult = { ok: true; caller: Caller; admin: SupabaseClient } | { ok: false; status: number; error: string };

export function getSupabaseAdmin(): SupabaseClient {
    return createClient(process.env.NEXT_PUBLIC_SUPABASE_URL || "", process.env.SUPABASE_SERVICE_ROLE_KEY || "", {
        auth: { autoRefreshToken: false, persistSession: false },
        global: { fetch: noStoreFetch },
    });
}

/** Confere o token (Authorization: Bearer ...) e devolve a função e a unidade de quem chama, se tiver uma das funções permitidas. */
export async function authenticate(req: NextRequest, allowedRoles: string[]): Promise<AuthResult> {
    if (!process.env.SUPABASE_SERVICE_ROLE_KEY) return { ok: false, status: 500, error: "Servidor sem SUPABASE_SERVICE_ROLE_KEY." };
    const token = (req.headers.get("authorization") || "").replace(/^Bearer\s+/i, "");
    if (!token) return { ok: false, status: 401, error: "Não autenticado." };

    const admin = getSupabaseAdmin();
    const { data, error } = await admin.auth.getUser(token);
    if (error || !data.user) return { ok: false, status: 401, error: "Sessão inválida." };

    const { data: profile } = await admin.from("profiles").select("role, unidade_id").eq("id", data.user.id).single();
    if (!profile || !allowedRoles.includes(profile.role)) return { ok: false, status: 403, error: "Sem permissão." };
    return { ok: true, caller: { userId: data.user.id, role: profile.role, unidadeId: profile.unidade_id ?? null }, admin };
}

/** Unidade em que a consulta vale: a do próprio usuário; o master escolhe (unidadeId do pedido). */
export function unidadeFor(caller: Caller, requested?: string | null): string | null {
    return caller.role === "master" ? requested || null : caller.unidadeId;
}
