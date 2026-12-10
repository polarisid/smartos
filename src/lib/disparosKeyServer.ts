// Chave da API de campanhas de cada unidade. SÓ servidor: a tabela não tem política de RLS (só a service role lê).
import type { SupabaseClient } from '@supabase/supabase-js';

const TABLE = 'unidade_disparos_keys';

export async function getUnitDisparosKey(admin: SupabaseClient, unidadeId: string): Promise<{ apiKey: string; updatedAt: string } | null> {
  const { data, error } = await admin.from(TABLE).select('api_key, updated_at').eq('unidade_id', unidadeId).maybeSingle();
  if (error) throw error;
  return data?.api_key ? { apiKey: String(data.api_key), updatedAt: String(data.updated_at) } : null;
}

export async function setUnitDisparosKey(admin: SupabaseClient, unidadeId: string, apiKey: string | null, userId: string): Promise<void> {
  if (!apiKey) {
    const { error } = await admin.from(TABLE).delete().eq('unidade_id', unidadeId);
    if (error) throw error;
    return;
  }
  const { error } = await admin.from(TABLE).upsert({ unidade_id: unidadeId, api_key: apiKey, updated_by: userId, updated_at: new Date().toISOString() });
  if (error) throw error;
}
