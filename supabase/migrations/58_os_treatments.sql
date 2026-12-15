    -- Tratativas das OS na Conferência de OS: cada contato ou providência registrado por quem fez e quando
    -- (liguei e não atendeu, cliente pediu outra data, aguardando peça...), com a data do próximo contato.
    -- A tela mostra a última tratativa de cada OS e destaca as que estão sem contato há dias.
    --  * Só admin e master leem e escrevem, como os lembretes de rota (migration 36).
    --  * A nota pode ter dado pessoal (LGPD): tratativas com mais de 365 dias são apagadas pela limpeza dos telefones.
    
    CREATE TABLE IF NOT EXISTS public.os_treatments (
        id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
        unidade_id UUID REFERENCES public.unidades(id) ON DELETE CASCADE,
        os_number TEXT NOT NULL,
        kind TEXT NOT NULL CHECK (kind IN ('contato', 'sem_resposta', 'reagendado', 'aguardando_peca', 'aguardando_cliente', 'outro')),
        note TEXT,
        next_contact_date DATE,
        created_at TIMESTAMP WITH TIME ZONE NOT NULL DEFAULT now(),
        created_by UUID DEFAULT auth.uid(),
        created_by_name TEXT
    );
    
    CREATE INDEX IF NOT EXISTS os_treatments_unidade_created_idx ON public.os_treatments (unidade_id, created_at DESC);
    CREATE INDEX IF NOT EXISTS os_treatments_os_idx ON public.os_treatments (os_number);
    
    ALTER TABLE public.os_treatments ENABLE ROW LEVEL SECURITY;
    DROP POLICY IF EXISTS "unidade isolation (admin)" ON public.os_treatments;
    CREATE POLICY "unidade isolation (admin)" ON public.os_treatments FOR ALL USING (
        public.user_role() = 'master'
        OR (public.user_role() = 'admin' AND unidade_id = public.user_unidade_id())
    ) WITH CHECK (
        public.user_role() = 'master'
        OR (public.user_role() = 'admin' AND unidade_id = public.user_unidade_id())
    );
    
    DROP TRIGGER IF EXISTS set_unidade_id ON public.os_treatments;
    CREATE TRIGGER set_unidade_id BEFORE INSERT ON public.os_treatments
        FOR EACH ROW EXECUTE FUNCTION public.set_unidade_id_on_insert();
    
    -- Mesma função da migration 57, agora limpando também as tratativas antigas.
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
        RETURN n;
    END;
    $$;
    REVOKE ALL ON FUNCTION public.delete_old_os_contacts() FROM PUBLIC, anon, authenticated;
