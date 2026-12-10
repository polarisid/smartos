-- Chave da API de campanhas (disparos de WhatsApp) de cada unidade: cada unidade envia em nome da sua própria conta/usuário.
--  * Segredo: ninguém lê nem grava pelo app. RLS ligado e sem política nenhuma = só o servidor (service role) acessa.
--    A tela de Presets fala com /api/chatwoot/key, que só devolve se há chave e os 4 últimos caracteres.
--  * Unidade sem chave usa a DISPAROS_API_KEY do servidor (se houver); sem nenhuma das duas, o envio vai direto ao Chatwoot.

CREATE TABLE IF NOT EXISTS public.unidade_disparos_keys (
    unidade_id UUID PRIMARY KEY REFERENCES public.unidades(id) ON DELETE CASCADE,
    api_key TEXT NOT NULL CHECK (length(api_key) BETWEEN 8 AND 500),
    updated_by UUID,
    updated_at TIMESTAMP WITH TIME ZONE NOT NULL DEFAULT now()
);

ALTER TABLE public.unidade_disparos_keys ENABLE ROW LEVEL SECURITY;
REVOKE ALL ON public.unidade_disparos_keys FROM PUBLIC, anon, authenticated;
