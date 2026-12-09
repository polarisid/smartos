-- Checklist de fotos do veículo na retirada e na devolução (km, frente, laterais, traseira e cabine + fotos extras).
-- Quem retira/devolve (condutor ou técnico) envia as fotos; só admin/master altera ou apaga. A foto enviada não é trocada.
-- Pode ser rodada mais de uma vez. RODE ANTES de publicar a versão do app que usa esta tabela.

-- 1. Tabela: um checklist por retirada e um por devolução de cada uso (posse) do veículo --------------------------------
CREATE TABLE IF NOT EXISTS public.vehicle_checklists (
    id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
    unidade_id UUID REFERENCES public.unidades(id),
    vehicle_id UUID NOT NULL REFERENCES public.vehicles(id) ON DELETE CASCADE,
    km_log_id UUID NOT NULL REFERENCES public.vehicle_km_logs(id) ON DELETE CASCADE,   -- a posse a que pertence
    phase TEXT NOT NULL CHECK (phase IN ('retirada', 'devolucao')),
    odometer_km INTEGER CHECK (odometer_km IS NULL OR odometer_km >= 0),               -- km digitado na hora
    photos JSONB NOT NULL DEFAULT '{}'::jsonb,   -- { km, frente, lateral_esq, lateral_dir, traseira, cabine } -> caminho no bucket
    extras JSONB NOT NULL DEFAULT '[]'::jsonb,   -- [{ path, label }] fotos opcionais
    notes TEXT,
    captured_at TIMESTAMP WITH TIME ZONE NOT NULL DEFAULT now(),   -- hora do aparelho (vale mesmo se enviou depois, sem internet)
    created_by TEXT DEFAULT auth.uid()::text,
    created_by_name TEXT,
    created_at TIMESTAMP WITH TIME ZONE NOT NULL DEFAULT timezone('utc'::text, now()),
    UNIQUE (km_log_id, phase)
);

CREATE INDEX IF NOT EXISTS vehicle_checklists_vehicle_idx ON public.vehicle_checklists (vehicle_id, captured_at DESC);
CREATE INDEX IF NOT EXISTS vehicle_checklists_unidade_idx ON public.vehicle_checklists (unidade_id, captured_at DESC);

ALTER TABLE public.vehicle_checklists ENABLE ROW LEVEL SECURITY;

-- Leitura: admin vê todos da unidade; quem não é admin só vê os que ele mesmo enviou.
DROP POLICY IF EXISTS "checklists: leitura" ON public.vehicle_checklists;
CREATE POLICY "checklists: leitura" ON public.vehicle_checklists FOR SELECT USING (
    public.user_role() = 'master'
    OR (unidade_id = public.user_unidade_id() AND (public.user_role() = 'admin' OR created_by = auth.uid()::text))
);
-- Envio: sempre em nome de si mesmo (admin/master podem lançar por outra pessoa).
DROP POLICY IF EXISTS "checklists: envio" ON public.vehicle_checklists;
CREATE POLICY "checklists: envio" ON public.vehicle_checklists FOR INSERT WITH CHECK (
    public.user_role() = 'master'
    OR (unidade_id = public.user_unidade_id() AND (created_by = auth.uid()::text OR public.user_role() = 'admin'))
);
-- Alterar e apagar: só admin/master.
DROP POLICY IF EXISTS "checklists: alterar (admin)" ON public.vehicle_checklists;
CREATE POLICY "checklists: alterar (admin)" ON public.vehicle_checklists FOR UPDATE USING (
    public.user_role() = 'master' OR (public.user_role() = 'admin' AND unidade_id = public.user_unidade_id())
) WITH CHECK (
    public.user_role() = 'master' OR (public.user_role() = 'admin' AND unidade_id = public.user_unidade_id())
);
DROP POLICY IF EXISTS "checklists: apagar (admin)" ON public.vehicle_checklists;
CREATE POLICY "checklists: apagar (admin)" ON public.vehicle_checklists FOR DELETE USING (
    public.user_role() = 'master' OR (public.user_role() = 'admin' AND unidade_id = public.user_unidade_id())
);

DROP TRIGGER IF EXISTS set_unidade_id ON public.vehicle_checklists;
CREATE TRIGGER set_unidade_id BEFORE INSERT ON public.vehicle_checklists
    FOR EACH ROW EXECUTE FUNCTION public.set_unidade_id_on_insert();

-- Quem não é admin: o autor é sempre ele, o checklist é do uso dele e precisa das 6 fotos obrigatórias.
CREATE OR REPLACE FUNCTION public.vehicle_checklist_before_insert()
RETURNS TRIGGER
LANGUAGE plpgsql
SECURITY DEFINER
AS $$
DECLARE
    k TEXT;
BEGIN
    IF auth.uid() IS NULL THEN
        RETURN NEW; -- servidor (service role)
    END IF;
    IF COALESCE(public.user_role(), '') IN ('admin', 'master') THEN
        RETURN NEW;
    END IF;
    NEW.created_by := auth.uid()::text;
    NEW.created_by_name := COALESCE((SELECT p.name FROM public.profiles p WHERE p.id = auth.uid()), NEW.created_by_name);
    IF NOT EXISTS (
        SELECT 1 FROM public.vehicle_km_logs l
         WHERE l.id = NEW.km_log_id AND l.vehicle_id = NEW.vehicle_id AND l.created_by = auth.uid()::text
    ) THEN
        RAISE EXCEPTION 'CHECKLIST_SEM_POSSE: o checklist precisa ser do uso do veículo que está com você';
    END IF;
    FOREACH k IN ARRAY ARRAY['km', 'frente', 'lateral_esq', 'lateral_dir', 'traseira', 'cabine'] LOOP
        IF COALESCE(NEW.photos ->> k, '') = '' THEN
            RAISE EXCEPTION 'CHECKLIST_INCOMPLETO: falta a foto obrigatória (%)', k;
        END IF;
    END LOOP;
    RETURN NEW;
END;
$$;

DROP TRIGGER IF EXISTS vehicle_checklist_before_insert ON public.vehicle_checklists;
CREATE TRIGGER vehicle_checklist_before_insert
    BEFORE INSERT ON public.vehicle_checklists
    FOR EACH ROW EXECUTE FUNCTION public.vehicle_checklist_before_insert();

-- 2. Fotos: bucket PRIVADO, arquivos em "<unidade>/<veiculo>/<uso>/<fase>-<foto>.jpg" -----------------------------------
INSERT INTO storage.buckets (id, name, public)
VALUES ('vehicle-checklist-photos', 'vehicle-checklist-photos', false)
ON CONFLICT (id) DO NOTHING;

DROP POLICY IF EXISTS "vehicle-checklist-photos: leitura" ON storage.objects;
CREATE POLICY "vehicle-checklist-photos: leitura" ON storage.objects FOR SELECT TO authenticated
    USING (bucket_id = 'vehicle-checklist-photos' AND (public.user_role() = 'master' OR (storage.foldername(name))[1] = public.user_unidade_id()::text));
DROP POLICY IF EXISTS "vehicle-checklist-photos: envio" ON storage.objects;
CREATE POLICY "vehicle-checklist-photos: envio" ON storage.objects FOR INSERT TO authenticated
    WITH CHECK (bucket_id = 'vehicle-checklist-photos' AND (public.user_role() = 'master' OR (storage.foldername(name))[1] = public.user_unidade_id()::text));
-- Sem política de UPDATE: a foto enviada não pode ser trocada. Apagar: só admin/master.
DROP POLICY IF EXISTS "vehicle-checklist-photos: apagar" ON storage.objects;
CREATE POLICY "vehicle-checklist-photos: apagar" ON storage.objects FOR DELETE TO authenticated
    USING (bucket_id = 'vehicle-checklist-photos' AND (public.user_role() = 'master' OR (public.user_role() = 'admin' AND (storage.foldername(name))[1] = public.user_unidade_id()::text)));

-- 3. O condutor (perfil 'driver') não mexe em arquivos (migration 40). Abre só este bucket, para enviar o checklist. -------
-- ALTER POLICY (e não DROP) pelo mesmo motivo da migration 44: não pede bloqueio total de storage.objects.
DO $$
BEGIN
    SET LOCAL lock_timeout = '4s';
    ALTER POLICY "driver: sem acesso a arquivos" ON storage.objects
        USING (NOT (SELECT public.is_driver()) OR bucket_id = 'vehicle-checklist-photos')
        WITH CHECK (NOT (SELECT public.is_driver()) OR bucket_id = 'vehicle-checklist-photos');
    RAISE NOTICE 'Condutor liberado para enviar as fotos do checklist.';
EXCEPTION
    WHEN lock_not_available OR deadlock_detected THEN
        RAISE WARNING 'storage.objects ocupada: o condutor ainda NAO pode enviar as fotos. Rode esta migration de novo.';
    WHEN undefined_object THEN
        RAISE NOTICE 'Politica "driver: sem acesso a arquivos" nao existe (migration 40 nao rodou): nada a liberar.';
END $$;
