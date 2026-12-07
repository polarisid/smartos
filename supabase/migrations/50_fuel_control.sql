-- Controle de abastecimento "amarrado": comprovação por foto (painel e cupom), leitura das fotos por IA,
-- conferência pelo admin e travas no banco (o técnico lança, mas não altera nem apaga).
-- Pode ser rodada mais de uma vez. RODE ANTES de publicar a versão do app que usa estas colunas.

-- 1. Configuração por veículo ------------------------------------------------------------------------------------
-- avg_kml (26) continua sendo o consumo de referência (gasolina/diesel/GNV).
ALTER TABLE public.vehicles ADD COLUMN IF NOT EXISTS avg_kml_ethanol NUMERIC CHECK (avg_kml_ethanol IS NULL OR avg_kml_ethanol > 0);
ALTER TABLE public.vehicles ADD COLUMN IF NOT EXISTS tank_liters NUMERIC CHECK (tank_liters IS NULL OR tank_liters > 0);
-- Quanto o consumo pode ficar abaixo da referência antes de virar ressalva (%). Vazio = 20.
ALTER TABLE public.vehicles ADD COLUMN IF NOT EXISTS kml_tolerance_pct NUMERIC CHECK (kml_tolerance_pct IS NULL OR (kml_tolerance_pct > 0 AND kml_tolerance_pct < 100));

-- 2. Abastecimento: fotos, justificativa, leitura da IA e conferência ----------------------------------------------
ALTER TABLE public.vehicle_fuel_logs ADD COLUMN IF NOT EXISTS panel_path TEXT;
ALTER TABLE public.vehicle_fuel_logs ADD COLUMN IF NOT EXISTS receipt_path TEXT;
ALTER TABLE public.vehicle_fuel_logs ADD COLUMN IF NOT EXISTS justification TEXT;
-- Leitura da IA (só o servidor e o admin escrevem). ai_reading: o que foi lido; hashes: para pegar foto repetida.
ALTER TABLE public.vehicle_fuel_logs ADD COLUMN IF NOT EXISTS ai_reading JSONB;
ALTER TABLE public.vehicle_fuel_logs ADD COLUMN IF NOT EXISTS ai_checked_at TIMESTAMP WITH TIME ZONE;
ALTER TABLE public.vehicle_fuel_logs ADD COLUMN IF NOT EXISTS panel_hash TEXT;
ALTER TABLE public.vehicle_fuel_logs ADD COLUMN IF NOT EXISTS receipt_hash TEXT;
-- Conferência do admin.
ALTER TABLE public.vehicle_fuel_logs ADD COLUMN IF NOT EXISTS review_status TEXT CHECK (review_status IS NULL OR review_status IN ('aprovado', 'reprovado'));
ALTER TABLE public.vehicle_fuel_logs ADD COLUMN IF NOT EXISTS review_note TEXT;
ALTER TABLE public.vehicle_fuel_logs ADD COLUMN IF NOT EXISTS reviewed_at TIMESTAMP WITH TIME ZONE;
ALTER TABLE public.vehicle_fuel_logs ADD COLUMN IF NOT EXISTS reviewed_by_name TEXT;
-- Registros antigos não exigem foto (ficam false); os novos de técnico exigem (ver gatilho abaixo).
ALTER TABLE public.vehicle_fuel_logs ADD COLUMN IF NOT EXISTS proof_required BOOLEAN NOT NULL DEFAULT false;
ALTER TABLE public.vehicle_fuel_logs ALTER COLUMN proof_required SET DEFAULT true;

-- Quem não é admin não escolhe o autor, não dispensa a foto e não grava leitura da IA nem conferência.
-- O registro sem foto NÃO é recusado (um item antigo da fila offline se perderia): ele entra com ressalva.
CREATE OR REPLACE FUNCTION public.fuel_log_before_insert()
RETURNS TRIGGER
LANGUAGE plpgsql
SECURITY DEFINER
AS $$
BEGIN
    IF auth.uid() IS NULL THEN
        RETURN NEW; -- servidor (service role)
    END IF;
    IF COALESCE(public.user_role(), '') IN ('admin', 'master') THEN
        NEW.proof_required := false;
        RETURN NEW;
    END IF;
    NEW.created_by := auth.uid()::text;
    NEW.created_by_name := COALESCE((SELECT p.name FROM public.profiles p WHERE p.id = auth.uid()), NEW.created_by_name);
    NEW.driver_id := NULL;
    NEW.proof_required := true;
    NEW.ai_reading := NULL;
    NEW.ai_checked_at := NULL;
    NEW.panel_hash := NULL;
    NEW.receipt_hash := NULL;
    NEW.review_status := NULL;
    NEW.review_note := NULL;
    NEW.reviewed_at := NULL;
    NEW.reviewed_by_name := NULL;
    RETURN NEW;
END;
$$;

DROP TRIGGER IF EXISTS fuel_log_before_insert ON public.vehicle_fuel_logs;
CREATE TRIGGER fuel_log_before_insert
    BEFORE INSERT ON public.vehicle_fuel_logs
    FOR EACH ROW EXECUTE FUNCTION public.fuel_log_before_insert();

-- Admin corrigiu para baixo um hodômetro digitado errado: se o veículo tinha avançado por causa dele, volta para o
-- maior hodômetro que ainda existe nos registros.
CREATE OR REPLACE FUNCTION public.fix_vehicle_odometer_after_fuel_correction()
RETURNS TRIGGER
LANGUAGE plpgsql
SECURITY DEFINER
AS $$
BEGIN
    IF NEW.odometer_km < OLD.odometer_km THEN
        UPDATE public.vehicles v
           SET current_odometer_km = GREATEST(
                   NEW.odometer_km,
                   COALESCE((SELECT max(f.odometer_km) FROM public.vehicle_fuel_logs f WHERE f.vehicle_id = v.id), 0),
                   COALESCE((SELECT max(COALESCE(k.odometer_end, k.odometer_start)) FROM public.vehicle_km_logs k WHERE k.vehicle_id = v.id), 0)
               )
         WHERE v.id = NEW.vehicle_id AND v.current_odometer_km = OLD.odometer_km;
    END IF;
    RETURN NEW;
END;
$$;

DROP TRIGGER IF EXISTS fix_vehicle_odometer_after_fuel_correction ON public.vehicle_fuel_logs;
CREATE TRIGGER fix_vehicle_odometer_after_fuel_correction
    AFTER UPDATE OF odometer_km ON public.vehicle_fuel_logs
    FOR EACH ROW EXECUTE FUNCTION public.fix_vehicle_odometer_after_fuel_correction();

-- 3. Travas ---------------------------------------------------------------------------------------------------
-- Alterar/apagar abastecimento e mexer no cadastro do veículo (onde fica a referência de consumo): só admin/master.
-- O hodômetro do veículo continua avançando pelos gatilhos (SECURITY DEFINER).
DROP POLICY IF EXISTS "fuel: alterar so admin" ON public.vehicle_fuel_logs;
CREATE POLICY "fuel: alterar so admin" ON public.vehicle_fuel_logs AS RESTRICTIVE FOR UPDATE TO authenticated
    USING (public.user_role() IN ('admin', 'master')) WITH CHECK (public.user_role() IN ('admin', 'master'));
DROP POLICY IF EXISTS "fuel: apagar so admin" ON public.vehicle_fuel_logs;
CREATE POLICY "fuel: apagar so admin" ON public.vehicle_fuel_logs AS RESTRICTIVE FOR DELETE TO authenticated
    USING (public.user_role() IN ('admin', 'master'));

DROP POLICY IF EXISTS "vehicles: criar so admin" ON public.vehicles;
CREATE POLICY "vehicles: criar so admin" ON public.vehicles AS RESTRICTIVE FOR INSERT TO authenticated
    WITH CHECK (public.user_role() IN ('admin', 'master'));
DROP POLICY IF EXISTS "vehicles: alterar so admin" ON public.vehicles;
CREATE POLICY "vehicles: alterar so admin" ON public.vehicles AS RESTRICTIVE FOR UPDATE TO authenticated
    USING (public.user_role() IN ('admin', 'master')) WITH CHECK (public.user_role() IN ('admin', 'master'));
DROP POLICY IF EXISTS "vehicles: apagar so admin" ON public.vehicles;
CREATE POLICY "vehicles: apagar so admin" ON public.vehicles AS RESTRICTIVE FOR DELETE TO authenticated
    USING (public.user_role() IN ('admin', 'master'));

-- 4. Fotos: bucket PRIVADO, arquivos em "<unidade>/<veiculo>/<abastecimento>-painel|cupom.jpg" ------------------------
-- Sem política de UPDATE: a foto enviada não pode ser trocada. Apagar: só admin/master.
INSERT INTO storage.buckets (id, name, public)
VALUES ('vehicle-fuel-proofs', 'vehicle-fuel-proofs', false)
ON CONFLICT (id) DO NOTHING;

DROP POLICY IF EXISTS "vehicle-fuel-proofs: leitura" ON storage.objects;
CREATE POLICY "vehicle-fuel-proofs: leitura" ON storage.objects FOR SELECT TO authenticated
    USING (bucket_id = 'vehicle-fuel-proofs' AND (public.user_role() = 'master' OR (storage.foldername(name))[1] = public.user_unidade_id()::text));
DROP POLICY IF EXISTS "vehicle-fuel-proofs: envio" ON storage.objects;
CREATE POLICY "vehicle-fuel-proofs: envio" ON storage.objects FOR INSERT TO authenticated
    WITH CHECK (bucket_id = 'vehicle-fuel-proofs' AND (public.user_role() = 'master' OR (storage.foldername(name))[1] = public.user_unidade_id()::text));
DROP POLICY IF EXISTS "vehicle-fuel-proofs: apagar" ON storage.objects;
CREATE POLICY "vehicle-fuel-proofs: apagar" ON storage.objects FOR DELETE TO authenticated
    USING (bucket_id = 'vehicle-fuel-proofs' AND (public.user_role() = 'master' OR (public.user_role() = 'admin' AND (storage.foldername(name))[1] = public.user_unidade_id()::text)));
