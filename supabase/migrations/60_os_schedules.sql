-- OS programadas: na agenda de Atendimentos, alguém separa uma OS (do GSPN) para um dia, com turno e observação.
-- Quem for montar a rota daquele dia vê a anotação na criação da rota e pode puxar a OS do GSPN.
--  * Só admin e master leem e escrevem, como as tratativas (migration 58).
--  * A observação pode ter dado pessoal (LGPD): programações com mais de 365 dias são apagadas pela limpeza dos telefones.

CREATE TABLE IF NOT EXISTS public.os_schedules (
    id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
    unidade_id UUID REFERENCES public.unidades(id) ON DELETE CASCADE,
    os_number TEXT NOT NULL,
    scheduled_day DATE NOT NULL,
    turn TEXT,
    client_name TEXT,
    city TEXT,
    neighborhood TEXT,
    note TEXT,
    created_at TIMESTAMP WITH TIME ZONE NOT NULL DEFAULT now(),
    created_by UUID DEFAULT auth.uid(),
    created_by_name TEXT
);

CREATE INDEX IF NOT EXISTS os_schedules_unidade_day_idx ON public.os_schedules (unidade_id, scheduled_day);
CREATE INDEX IF NOT EXISTS os_schedules_os_idx ON public.os_schedules (os_number);

ALTER TABLE public.os_schedules ENABLE ROW LEVEL SECURITY;
DROP POLICY IF EXISTS "unidade isolation (admin)" ON public.os_schedules;
CREATE POLICY "unidade isolation (admin)" ON public.os_schedules FOR ALL USING (
    public.user_role() = 'master'
    OR (public.user_role() = 'admin' AND unidade_id = public.user_unidade_id())
) WITH CHECK (
    public.user_role() = 'master'
    OR (public.user_role() = 'admin' AND unidade_id = public.user_unidade_id())
);

DROP TRIGGER IF EXISTS set_unidade_id ON public.os_schedules;
CREATE TRIGGER set_unidade_id BEFORE INSERT ON public.os_schedules
    FOR EACH ROW EXECUTE FUNCTION public.set_unidade_id_on_insert();

-- Mesma função da migration 58, agora limpando também as programações antigas.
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
    DELETE FROM public.os_treatments WHERE created_at < now() - interval '365 days';
    DELETE FROM public.os_schedules WHERE scheduled_day < (now() - interval '365 days')::date;
    RETURN n;
END;
$$;
REVOKE ALL ON FUNCTION public.delete_old_os_contacts() FROM PUBLIC, anon, authenticated;
