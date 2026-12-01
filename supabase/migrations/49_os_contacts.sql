-- Cópia local do telefone das OS que vêm do outro sistema (outro Supabase), para o SmartOS não depender de uma consulta
-- lenta/externa a cada vez (botão "Ver telefone", API de OS, conferência) e o app do técnico poder abrir sem internet.
--  * Quem grava é só o servidor (service role): sincronização diária, ao abrir a Conferência de OS, ao montar rota
--    e quando falta na cópia. Ninguém grava pelo app, por isso não há política de escrita.
--  * Leitura: admin/master e técnicos da própria unidade. Motorista fica de fora.
--  * Dado pessoal (LGPD): OS fechada no outro sistema tem o telefone apagado depois de 90 dias (a rotina de sincronização
--    faz a limpeza; delete_old_os_contacts() também pode ser rodada à mão).

CREATE TABLE IF NOT EXISTS public.os_contacts (
    unidade_id UUID NOT NULL REFERENCES public.unidades(id) ON DELETE CASCADE,
    os_number TEXT NOT NULL,
    phones TEXT[] NOT NULL DEFAULT '{}',      -- telefones só com dígitos (DDD + número)
    phone_raw TEXT,                           -- texto original do outro sistema (caso não dê para entender)
    ext_status TEXT,                          -- situação da OS no outro sistema
    closed_at TIMESTAMP WITH TIME ZONE,       -- quando a OS deixou de estar aberta lá
    synced_at TIMESTAMP WITH TIME ZONE NOT NULL DEFAULT now(),
    PRIMARY KEY (unidade_id, os_number)
);

CREATE INDEX IF NOT EXISTS os_contacts_synced_idx ON public.os_contacts (unidade_id, synced_at);
CREATE INDEX IF NOT EXISTS os_contacts_closed_idx ON public.os_contacts (closed_at) WHERE closed_at IS NOT NULL;

ALTER TABLE public.os_contacts ENABLE ROW LEVEL SECURITY;

DROP POLICY IF EXISTS "os_contacts: leitura" ON public.os_contacts;
CREATE POLICY "os_contacts: leitura" ON public.os_contacts FOR SELECT USING (
    public.user_role() = 'master'
    OR (unidade_id = public.user_unidade_id() AND public.user_role() IN ('admin', 'technician', 'counter_technician'))
);

-- Apaga o telefone de OS que fechou lá há mais de 90 dias (ou que não é atualizada há mais de 180).
CREATE OR REPLACE FUNCTION public.delete_old_os_contacts() RETURNS INTEGER
LANGUAGE plpgsql SECURITY DEFINER AS $$
DECLARE
    n INTEGER;
BEGIN
    DELETE FROM public.os_contacts
     WHERE (closed_at IS NOT NULL AND closed_at < now() - interval '90 days')
        OR synced_at < now() - interval '180 days';
    GET DIAGNOSTICS n = ROW_COUNT;
    RETURN n;
END;
$$;
REVOKE ALL ON FUNCTION public.delete_old_os_contacts() FROM PUBLIC, anon, authenticated;
