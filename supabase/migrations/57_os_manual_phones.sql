-- Celular adicionado à mão para uma OS que veio do outro sistema sem número (ou só com fixo).
-- Fica separado de os_contacts, que é cópia do outro sistema e é regravada a cada sincronização.
--  * Quem grava e lê é só o servidor (service role): admin/master adicionam pela janela de confirmação de visita.
--    Por isso há RLS sem política nenhuma.
--  * Dado pessoal (LGPD): apagado depois de 180 dias pela mesma limpeza dos telefones copiados.

CREATE TABLE IF NOT EXISTS public.os_manual_phones (
    unidade_id UUID NOT NULL REFERENCES public.unidades(id) ON DELETE CASCADE,
    os_number TEXT NOT NULL,
    phone TEXT NOT NULL CHECK (phone ~ '^[0-9]{11}$'),   -- DDD + 9 + 8 dígitos
    added_by UUID,
    added_at TIMESTAMP WITH TIME ZONE NOT NULL DEFAULT now(),
    PRIMARY KEY (unidade_id, os_number)
);

ALTER TABLE public.os_manual_phones ENABLE ROW LEVEL SECURITY;

-- Mesma função da migration 49, agora limpando também os números adicionados à mão.
CREATE OR REPLACE FUNCTION public.delete_old_os_contacts() RETURNS INTEGER
LANGUAGE plpgsql SECURITY DEFINER AS $$
DECLARE
    n INTEGER;
BEGIN
    DELETE FROM public.os_contacts
     WHERE (closed_at IS NOT NULL AND closed_at < now() - interval '90 days')
        OR synced_at < now() - interval '180 days';
    GET DIAGNOSTICS n = ROW_COUNT;
    DELETE FROM public.os_manual_phones WHERE added_at < now() - interval '180 days';
    RETURN n;
END;
$$;
REVOKE ALL ON FUNCTION public.delete_old_os_contacts() FROM PUBLIC, anon, authenticated;
