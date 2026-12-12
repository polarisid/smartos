-- Abastecimento: foto do painel DEPOIS de abastecer (o marcador tem que subir) e a hora em que cada foto foi tirada.
-- As fotos saem do celular com data e hora gravadas na imagem; photo_times guarda as mesmas horas para conferência
-- ({"painel": ISO, "painel_depois": ISO, "cupom": ISO}).
-- Pode ser rodada mais de uma vez. RODE ANTES de publicar a versão do app que usa estas colunas.

ALTER TABLE public.vehicle_fuel_logs ADD COLUMN IF NOT EXISTS panel_after_path TEXT;
-- Só o servidor (leitura da IA) e o admin escrevem: serve para pegar foto repetida.
ALTER TABLE public.vehicle_fuel_logs ADD COLUMN IF NOT EXISTS panel_after_hash TEXT;
ALTER TABLE public.vehicle_fuel_logs ADD COLUMN IF NOT EXISTS photo_times JSONB;

-- Mesmo gatilho da migration 50, agora também limpando o hash da foto de depois.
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
    NEW.panel_after_hash := NULL;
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

NOTIFY pgrst, 'reload schema';
