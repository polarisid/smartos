-- Libera o abastecimento para o login de condutor (perfil 'driver'), que a migration 40 deixava fechado.
-- O condutor passa a lançar e a ler os abastecimentos da própria unidade (a conferência de consumo precisa do
-- histórico do veículo), como o técnico. Alterar e apagar continua só admin/master (migration 50), e o autor é
-- preenchido pelo banco (gatilho fuel_log_before_insert).
-- Pode ser rodada mais de uma vez. RODE ANTES de publicar a versão do app com o botão "Abastecer" do condutor.
-- Se a migration 40 for rodada de novo, rode esta outra vez em seguida.

DROP POLICY IF EXISTS "driver: sem acesso" ON public.vehicle_fuel_logs;

-- Fotos: o condutor envia as do checklist (51) e, agora, as do abastecimento.
-- ALTER POLICY (e não DROP) pelo mesmo motivo da migration 44: não pede bloqueio total de storage.objects.
DO $$
BEGIN
    SET LOCAL lock_timeout = '4s';
    ALTER POLICY "driver: sem acesso a arquivos" ON storage.objects
        USING (NOT (SELECT public.is_driver()) OR bucket_id IN ('vehicle-checklist-photos', 'vehicle-fuel-proofs'))
        WITH CHECK (NOT (SELECT public.is_driver()) OR bucket_id IN ('vehicle-checklist-photos', 'vehicle-fuel-proofs'));
    RAISE NOTICE 'Condutor liberado para enviar as fotos do abastecimento.';
EXCEPTION
    WHEN lock_not_available OR deadlock_detected THEN
        RAISE WARNING 'storage.objects ocupada: o condutor ainda NAO pode enviar as fotos. Rode esta migration de novo.';
    WHEN undefined_object THEN
        RAISE NOTICE 'Politica "driver: sem acesso a arquivos" nao existe (migration 40 nao rodou): nada a liberar.';
END $$;
