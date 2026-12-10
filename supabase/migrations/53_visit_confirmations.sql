-- Confirmação de visita pelo WhatsApp: cada envio do modelo de agendamento (pela API de campanhas ou pelo Chatwoot direto)
-- vira uma linha aqui. Quando o cliente responde, o Chatwoot avisa /api/chatwoot/webhook, que acha a linha pelo celular
-- e pela caixa: "Confirmar"/"SIM" = confirmada (e a parada da rota fica confirmada); outra resposta = respondida.
--  * Quem grava é só o servidor (service role). Leitura: master e admin da própria unidade.
--  * test = envio do modo de teste (foi para os celulares de teste): mostra a resposta, mas não mexe na parada.
--  * Dado pessoal (LGPD): linhas com mais de 180 dias podem ser apagadas com delete_old_visit_confirmations().

CREATE TABLE IF NOT EXISTS public.visit_confirmations (
    id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
    unidade_id UUID NOT NULL REFERENCES public.unidades(id) ON DELETE CASCADE,
    service_order TEXT NOT NULL,
    phone TEXT NOT NULL,                 -- celular que recebeu (DDD + número, só dígitos)
    inbox_id INTEGER NOT NULL,           -- caixa do Chatwoot por onde saiu
    visit_date TEXT,                     -- {{2}} enviado
    period TEXT,                         -- {{3}} enviado
    campaign_id TEXT,                    -- API de campanhas (null no envio direto)
    test BOOLEAN NOT NULL DEFAULT false,
    status TEXT NOT NULL DEFAULT 'sent' CHECK (status IN ('sent', 'confirmed', 'replied')),
    reply_text TEXT,
    replied_at TIMESTAMP WITH TIME ZONE,
    conversation_id INTEGER,
    sent_by UUID,
    sent_at TIMESTAMP WITH TIME ZONE NOT NULL DEFAULT now()
);

CREATE INDEX IF NOT EXISTS visit_confirmations_match_idx ON public.visit_confirmations (inbox_id, phone, sent_at DESC);
CREATE INDEX IF NOT EXISTS visit_confirmations_os_idx ON public.visit_confirmations (unidade_id, service_order, sent_at DESC);

ALTER TABLE public.visit_confirmations ENABLE ROW LEVEL SECURITY;
REVOKE INSERT, UPDATE, DELETE ON public.visit_confirmations FROM anon, authenticated;

DROP POLICY IF EXISTS "visit_confirmations: leitura" ON public.visit_confirmations;
CREATE POLICY "visit_confirmations: leitura" ON public.visit_confirmations FOR SELECT USING (
    public.user_role() = 'master'
    OR (unidade_id = public.user_unidade_id() AND public.user_role() = 'admin')
);

CREATE OR REPLACE FUNCTION public.delete_old_visit_confirmations() RETURNS INTEGER
LANGUAGE plpgsql SECURITY DEFINER AS $$
DECLARE
    n INTEGER;
BEGIN
    DELETE FROM public.visit_confirmations WHERE sent_at < now() - interval '180 days';
    GET DIAGNOSTICS n = ROW_COUNT;
    RETURN n;
END;
$$;
REVOKE ALL ON FUNCTION public.delete_old_visit_confirmations() FROM PUBLIC, anon, authenticated;
