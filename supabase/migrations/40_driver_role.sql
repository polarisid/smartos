-- Motorista: login próprio que só pega e devolve veículo e registra ocorrências.
--  * profiles.role ganha 'driver'.
--  * vehicle_km_logs (a posse do veículo): quem pegou (created_by), quando pegou/devolveu e observação da devolução.
--  * vehicle_occurrences: ocorrências registradas enquanto o veículo está com o motorista (avaria, acidente, multa...).
--  * O motorista só enxerga/escreve o que é dele: as demais tabelas do sistema ficam fechadas pra ele (política
--    RESTRICTIVE, que vale em cima de qualquer política permissiva - inclusive as futuras das tabelas já existentes).

-- 1. Perfil 'driver' -----------------------------------------------------------------------------------------------
ALTER TABLE public.profiles DROP CONSTRAINT IF EXISTS profiles_role_check;
ALTER TABLE public.profiles
    ADD CONSTRAINT profiles_role_check
    CHECK (role IN ('admin', 'technician', 'counter_technician', 'master', 'driver'));

-- Null-safe: quem não tem perfil (ou não está logado) não é motorista. Assim as políticas RESTRICTIVE abaixo nunca
-- bloqueiam por engano o acesso anônimo (ex.: relatório público) nem o dos outros perfis.
CREATE OR REPLACE FUNCTION public.is_driver() RETURNS BOOLEAN
LANGUAGE sql SECURITY DEFINER STABLE AS
$$ SELECT COALESCE((SELECT role = 'driver' FROM public.profiles WHERE id = auth.uid()), false) $$;

-- 2. Posse do veículo -------------------------------------------------------------------------------------------------
ALTER TABLE public.vehicle_km_logs ADD COLUMN IF NOT EXISTS created_by TEXT DEFAULT auth.uid()::text;
ALTER TABLE public.vehicle_km_logs ADD COLUMN IF NOT EXISTS taken_at TIMESTAMP WITH TIME ZONE NOT NULL DEFAULT now();
ALTER TABLE public.vehicle_km_logs ADD COLUMN IF NOT EXISTS returned_at TIMESTAMP WITH TIME ZONE;
ALTER TABLE public.vehicle_km_logs ADD COLUMN IF NOT EXISTS return_notes TEXT;

-- Registros antigos: a retirada vale desde o dia do uso.
UPDATE public.vehicle_km_logs SET taken_at = created_at WHERE taken_at IS NOT NULL AND created_at IS NOT NULL AND taken_at > created_at + interval '1 minute';

-- Um veículo só sai com um motorista por vez, e o motorista só fica com um veículo por vez. Vale só para motorista:
-- técnico/admin seguem lançando km como antes (a fila offline antiga não pode ser recusada por isso).
-- (id <> NEW.id: reenvio do mesmo registro pela fila offline não conta como "outro" uso.)
CREATE OR REPLACE FUNCTION public.driver_km_log_before_insert()
RETURNS TRIGGER
LANGUAGE plpgsql
SECURITY DEFINER
AS $$
BEGIN
    IF NOT public.is_driver() THEN
        RETURN NEW;
    END IF;
    IF NEW.odometer_end IS NOT NULL THEN
        RAISE EXCEPTION 'MOTORISTA_RETIRADA_FECHADA: informe o km final só ao devolver o veículo';
    END IF;
    IF NOT EXISTS (SELECT 1 FROM public.vehicles v WHERE v.id = NEW.vehicle_id AND v.is_active) THEN
        RAISE EXCEPTION 'VEICULO_INATIVO: veículo indisponível';
    END IF;
    IF EXISTS (SELECT 1 FROM public.vehicle_km_logs l WHERE l.vehicle_id = NEW.vehicle_id AND l.odometer_end IS NULL AND l.id <> NEW.id) THEN
        RAISE EXCEPTION 'VEICULO_EM_USO: este veículo já está com outro motorista';
    END IF;
    IF EXISTS (SELECT 1 FROM public.vehicle_km_logs l WHERE l.created_by = auth.uid()::text AND l.odometer_end IS NULL AND l.id <> NEW.id) THEN
        RAISE EXCEPTION 'MOTORISTA_COM_VEICULO: devolva o veículo que está com você antes de pegar outro';
    END IF;
    RETURN NEW;
END;
$$;

DROP TRIGGER IF EXISTS driver_km_log_before_insert ON public.vehicle_km_logs;
CREATE TRIGGER driver_km_log_before_insert
    BEFORE INSERT ON public.vehicle_km_logs
    FOR EACH ROW EXECUTE FUNCTION public.driver_km_log_before_insert();

-- Na devolução (km final preenchido pela 1ª vez) guarda o horário; o motorista só mexe em km final e observação.
CREATE OR REPLACE FUNCTION public.km_log_before_update()
RETURNS TRIGGER
LANGUAGE plpgsql
SECURITY DEFINER
AS $$
BEGIN
    IF public.is_driver() THEN
        IF NEW.vehicle_id IS DISTINCT FROM OLD.vehicle_id
           OR NEW.odometer_start IS DISTINCT FROM OLD.odometer_start
           OR NEW.created_by IS DISTINCT FROM OLD.created_by
           OR NEW.taken_at IS DISTINCT FROM OLD.taken_at
           OR NEW.log_date IS DISTINCT FROM OLD.log_date
           OR NEW.route_id IS DISTINCT FROM OLD.route_id
           OR NEW.driver_id IS DISTINCT FROM OLD.driver_id
           OR NEW.unidade_id IS DISTINCT FROM OLD.unidade_id THEN
            RAISE EXCEPTION 'MOTORISTA_SO_DEVOLVE: o motorista só pode informar o km final e a observação da devolução';
        END IF;
    END IF;
    IF OLD.odometer_end IS NULL AND NEW.odometer_end IS NOT NULL AND NEW.returned_at IS NULL THEN
        NEW.returned_at := now();
    END IF;
    RETURN NEW;
END;
$$;

DROP TRIGGER IF EXISTS km_log_before_update ON public.vehicle_km_logs;
CREATE TRIGGER km_log_before_update
    BEFORE UPDATE ON public.vehicle_km_logs
    FOR EACH ROW EXECUTE FUNCTION public.km_log_before_update();

-- 3. Ocorrências do veículo -------------------------------------------------------------------------------------------
CREATE TABLE IF NOT EXISTS public.vehicle_occurrences (
    id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
    unidade_id UUID REFERENCES public.unidades(id),
    vehicle_id UUID NOT NULL REFERENCES public.vehicles(id) ON DELETE CASCADE,
    km_log_id UUID REFERENCES public.vehicle_km_logs(id) ON DELETE SET NULL,   -- a posse em que aconteceu
    category TEXT NOT NULL CHECK (category IN ('avaria', 'acidente', 'mecanico', 'pneu', 'multa', 'limpeza', 'outro')),
    severity TEXT NOT NULL DEFAULT 'baixa' CHECK (severity IN ('baixa', 'media', 'alta')),
    description TEXT NOT NULL,
    odometer_km INTEGER CHECK (odometer_km IS NULL OR odometer_km >= 0),
    occurred_at TIMESTAMP WITH TIME ZONE NOT NULL DEFAULT now(),
    status TEXT NOT NULL DEFAULT 'aberta' CHECK (status IN ('aberta', 'em_analise', 'resolvida')),
    resolution_note TEXT,
    resolved_at TIMESTAMP WITH TIME ZONE,
    resolved_by_name TEXT,
    created_by TEXT DEFAULT auth.uid()::text,
    created_by_name TEXT,
    created_at TIMESTAMP WITH TIME ZONE NOT NULL DEFAULT timezone('utc'::text, now())
);

CREATE INDEX IF NOT EXISTS vehicle_occurrences_vehicle_idx ON public.vehicle_occurrences (vehicle_id, occurred_at DESC);
CREATE INDEX IF NOT EXISTS vehicle_occurrences_status_idx ON public.vehicle_occurrences (status);
CREATE INDEX IF NOT EXISTS vehicle_occurrences_log_idx ON public.vehicle_occurrences (km_log_id);

ALTER TABLE public.vehicle_occurrences ENABLE ROW LEVEL SECURITY;

-- Leitura: admin/técnico da unidade veem todas; o motorista só as que ele registrou.
DROP POLICY IF EXISTS "occurrences: leitura" ON public.vehicle_occurrences;
CREATE POLICY "occurrences: leitura" ON public.vehicle_occurrences FOR SELECT USING (
    public.user_role() = 'master'
    OR (unidade_id = public.user_unidade_id() AND (NOT public.is_driver() OR created_by = auth.uid()::text))
);
-- Registro: qualquer um da unidade, sempre em nome de si mesmo (admin/master podem lançar por outra pessoa).
DROP POLICY IF EXISTS "occurrences: registro" ON public.vehicle_occurrences;
CREATE POLICY "occurrences: registro" ON public.vehicle_occurrences FOR INSERT WITH CHECK (
    public.user_role() = 'master'
    OR (unidade_id = public.user_unidade_id() AND (created_by = auth.uid()::text OR public.user_role() = 'admin'))
);
-- Tratar (status, solução) e apagar: só admin/master.
DROP POLICY IF EXISTS "occurrences: tratar (admin)" ON public.vehicle_occurrences;
CREATE POLICY "occurrences: tratar (admin)" ON public.vehicle_occurrences FOR UPDATE USING (
    public.user_role() = 'master' OR (public.user_role() = 'admin' AND unidade_id = public.user_unidade_id())
) WITH CHECK (
    public.user_role() = 'master' OR (public.user_role() = 'admin' AND unidade_id = public.user_unidade_id())
);
DROP POLICY IF EXISTS "occurrences: apagar (admin)" ON public.vehicle_occurrences;
CREATE POLICY "occurrences: apagar (admin)" ON public.vehicle_occurrences FOR DELETE USING (
    public.user_role() = 'master' OR (public.user_role() = 'admin' AND unidade_id = public.user_unidade_id())
);

DROP TRIGGER IF EXISTS set_unidade_id ON public.vehicle_occurrences;
CREATE TRIGGER set_unidade_id BEFORE INSERT ON public.vehicle_occurrences
    FOR EACH ROW EXECUTE FUNCTION public.set_unidade_id_on_insert();

-- Ocorrência de motorista só vale para o veículo que está em posse dele (km_log_id é a posse aberta ou recém-fechada dele).
CREATE OR REPLACE FUNCTION public.driver_occurrence_before_insert()
RETURNS TRIGGER
LANGUAGE plpgsql
SECURITY DEFINER
AS $$
BEGIN
    IF public.is_driver() THEN
        IF NEW.km_log_id IS NULL OR NOT EXISTS (
            SELECT 1 FROM public.vehicle_km_logs l
             WHERE l.id = NEW.km_log_id AND l.vehicle_id = NEW.vehicle_id AND l.created_by = auth.uid()::text
        ) THEN
            RAISE EXCEPTION 'OCORRENCIA_SEM_POSSE: registre a ocorrência com o veículo que está com você';
        END IF;
        NEW.status := 'aberta';
        NEW.resolution_note := NULL;
        NEW.resolved_at := NULL;
        NEW.resolved_by_name := NULL;
    END IF;
    RETURN NEW;
END;
$$;

DROP TRIGGER IF EXISTS driver_occurrence_before_insert ON public.vehicle_occurrences;
CREATE TRIGGER driver_occurrence_before_insert
    BEFORE INSERT ON public.vehicle_occurrences
    FOR EACH ROW EXECUTE FUNCTION public.driver_occurrence_before_insert();

-- 4. Motorista só vê o que é dele --------------------------------------------------------------------------------------
-- veículos: só leitura.
DROP POLICY IF EXISTS "driver: veiculos sem escrita (insert)" ON public.vehicles;
CREATE POLICY "driver: veiculos sem escrita (insert)" ON public.vehicles AS RESTRICTIVE FOR INSERT TO authenticated WITH CHECK (NOT public.is_driver());
DROP POLICY IF EXISTS "driver: veiculos sem escrita (update)" ON public.vehicles;
CREATE POLICY "driver: veiculos sem escrita (update)" ON public.vehicles AS RESTRICTIVE FOR UPDATE TO authenticated USING (NOT public.is_driver()) WITH CHECK (NOT public.is_driver());
DROP POLICY IF EXISTS "driver: veiculos sem escrita (delete)" ON public.vehicles;
CREATE POLICY "driver: veiculos sem escrita (delete)" ON public.vehicles AS RESTRICTIVE FOR DELETE TO authenticated USING (NOT public.is_driver());

-- posse (km): vê todas da unidade (precisa saber se o veículo já está em uso), cria só em nome dele,
-- fecha só a dele que ainda está aberta, nunca apaga.
DROP POLICY IF EXISTS "driver: km (insert)" ON public.vehicle_km_logs;
CREATE POLICY "driver: km (insert)" ON public.vehicle_km_logs AS RESTRICTIVE FOR INSERT TO authenticated
    WITH CHECK (NOT public.is_driver() OR created_by = auth.uid()::text);
DROP POLICY IF EXISTS "driver: km (update)" ON public.vehicle_km_logs;
CREATE POLICY "driver: km (update)" ON public.vehicle_km_logs AS RESTRICTIVE FOR UPDATE TO authenticated
    USING (NOT public.is_driver() OR (created_by = auth.uid()::text AND odometer_end IS NULL))
    WITH CHECK (NOT public.is_driver() OR created_by = auth.uid()::text);
DROP POLICY IF EXISTS "driver: km (delete)" ON public.vehicle_km_logs;
CREATE POLICY "driver: km (delete)" ON public.vehicle_km_logs AS RESTRICTIVE FOR DELETE TO authenticated USING (NOT public.is_driver());

-- Todas as outras tabelas do sistema ficam fechadas para o motorista (OS, rotas, relatórios, orçamentos, gastos...).
-- Fora da lista: o perfil (já só enxerga o próprio), as unidades, os veículos/posse e as ocorrências (acima) as rotas e o cadastro de motoristas (só leitura, abaixo).
DO $$
DECLARE
    t TEXT;
BEGIN
    FOR t IN
        SELECT c.relname
          FROM pg_class c
          JOIN pg_namespace n ON n.oid = c.relnamespace
         WHERE n.nspname = 'public' AND c.relkind = 'r' AND c.relrowsecurity
           AND c.relname NOT IN ('profiles', 'unidades', 'vehicles', 'vehicle_km_logs', 'vehicle_occurrences', 'routes', 'drivers')
    LOOP
        EXECUTE format('DROP POLICY IF EXISTS "driver: sem acesso" ON public.%I', t);
        EXECUTE format('CREATE POLICY "driver: sem acesso" ON public.%I AS RESTRICTIVE FOR ALL TO authenticated USING (NOT public.is_driver()) WITH CHECK (NOT public.is_driver())', t);
    END LOOP;
END $$;

-- Arquivos (fotos de relatório, comprovantes de gasto): o motorista não lê nem envia.
DROP POLICY IF EXISTS "driver: sem acesso a arquivos" ON storage.objects;
CREATE POLICY "driver: sem acesso a arquivos" ON storage.objects AS RESTRICTIVE FOR ALL TO authenticated
    USING (NOT public.is_driver()) WITH CHECK (NOT public.is_driver());

-- Rotas: o motorista vê todas as da unidade (só leitura). Quem rodou esta migration antes de existir esta parte
-- tinha a tabela fechada para ele: a linha abaixo reabre a leitura.
DROP POLICY IF EXISTS "driver: sem acesso" ON public.routes;
DROP POLICY IF EXISTS "driver: rotas sem escrita (insert)" ON public.routes;
CREATE POLICY "driver: rotas sem escrita (insert)" ON public.routes AS RESTRICTIVE FOR INSERT TO authenticated WITH CHECK (NOT public.is_driver());
DROP POLICY IF EXISTS "driver: rotas sem escrita (update)" ON public.routes;
CREATE POLICY "driver: rotas sem escrita (update)" ON public.routes AS RESTRICTIVE FOR UPDATE TO authenticated USING (NOT public.is_driver()) WITH CHECK (NOT public.is_driver());
DROP POLICY IF EXISTS "driver: rotas sem escrita (delete)" ON public.routes;
CREATE POLICY "driver: rotas sem escrita (delete)" ON public.routes AS RESTRICTIVE FOR DELETE TO authenticated USING (NOT public.is_driver());

-- Vínculo motorista (cadastro de Motoristas, usado nas rotas) <-> login. O admin escolhe o login na tela de Motoristas;
-- assim as rotas "dele" valem pelo vínculo, não pelo nome. O motorista só enxerga o próprio cadastro e não edita nada.
ALTER TABLE public.drivers ADD COLUMN IF NOT EXISTS user_id TEXT;
CREATE UNIQUE INDEX IF NOT EXISTS drivers_user_id_uniq ON public.drivers (user_id) WHERE user_id IS NOT NULL;

DROP POLICY IF EXISTS "driver: sem acesso" ON public.drivers;
DROP POLICY IF EXISTS "driver: cadastro (select)" ON public.drivers;
CREATE POLICY "driver: cadastro (select)" ON public.drivers AS RESTRICTIVE FOR SELECT TO authenticated
    USING (NOT public.is_driver() OR user_id = auth.uid()::text);
DROP POLICY IF EXISTS "driver: cadastro (insert)" ON public.drivers;
CREATE POLICY "driver: cadastro (insert)" ON public.drivers AS RESTRICTIVE FOR INSERT TO authenticated WITH CHECK (NOT public.is_driver());
DROP POLICY IF EXISTS "driver: cadastro (update)" ON public.drivers;
CREATE POLICY "driver: cadastro (update)" ON public.drivers AS RESTRICTIVE FOR UPDATE TO authenticated USING (NOT public.is_driver()) WITH CHECK (NOT public.is_driver());
DROP POLICY IF EXISTS "driver: cadastro (delete)" ON public.drivers;
CREATE POLICY "driver: cadastro (delete)" ON public.drivers AS RESTRICTIVE FOR DELETE TO authenticated USING (NOT public.is_driver());
