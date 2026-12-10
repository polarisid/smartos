-- 45: desempenho das telas que listam muitas linhas (ex.: Ordens de Serviço dando "Erro ao carregar OS" / HTTP 500).
--
--    Causas:
--    1) service_orders (e outras) só tinham a chave primária: filtrar por unidade e ordenar por data lia a tabela inteira.
--    2) A política "unidade isolation" chamava user_role() e user_unidade_id() (funções SECURITY DEFINER que consultam
--       profiles) UMA VEZ POR LINHA. Embrulhadas em (SELECT ...), o Postgres calcula uma única vez por consulta.
--
--    O efeito de segurança é idêntico; só muda como o Postgres calcula. Idempotente e seguro com o app em uso:
--    índices novos não bloqueiam leitura; as políticas são trocadas no lugar (ALTER POLICY), uma tabela por vez, e as
--    tabelas ocupadas são puladas (aviso no final: basta rodar de novo).

-- 1. Índices ----------------------------------------------------------------------------------------------------------
CREATE INDEX IF NOT EXISTS service_orders_unidade_date_idx ON public.service_orders (unidade_id, date DESC);
CREATE INDEX IF NOT EXISTS service_orders_unidade_finalized_date_idx ON public.service_orders (unidade_id, is_finalized, date DESC);
CREATE INDEX IF NOT EXISTS service_orders_number_idx ON public.service_orders (service_order_number);
CREATE INDEX IF NOT EXISTS service_orders_technician_idx ON public.service_orders (technician_id);
CREATE INDEX IF NOT EXISTS routes_unidade_idx ON public.routes (unidade_id);
CREATE INDEX IF NOT EXISTS returns_unidade_idx ON public.returns (unidade_id);
CREATE INDEX IF NOT EXISTS chargebacks_unidade_idx ON public.chargebacks (unidade_id);
CREATE INDEX IF NOT EXISTS technical_reports_unidade_idx ON public.technical_reports (unidade_id);

ANALYZE public.service_orders;

-- 2. Políticas "unidade isolation" -------------------------------------------------------------------------------------
DO $$
DECLARE
    t TEXT;
    skipped TEXT[] := '{}';
BEGIN
    SET LOCAL lock_timeout = '4s';
    FOREACH t IN ARRAY ARRAY[
        'service_orders', 'routes', 'returns', 'chargebacks', 'technical_reports', 'technicians',
        'drivers', 'checklists', 'indicators', 'indicator_reports', 'indicator_tracked_metrics', 'triages',
        'vehicles', 'vehicle_km_logs'
    ] LOOP
        BEGIN
            IF EXISTS (SELECT 1 FROM pg_policies WHERE schemaname = 'public' AND tablename = t AND policyname = 'unidade isolation') THEN
                EXECUTE format(
                    'ALTER POLICY "unidade isolation" ON public.%I
                       USING ((SELECT public.user_role()) = ''master'' OR unidade_id = (SELECT public.user_unidade_id()))',
                    t
                );
            END IF;
        EXCEPTION WHEN lock_not_available OR deadlock_detected THEN
            skipped := skipped || t;
        END;
    END LOOP;

    IF array_length(skipped, 1) > 0 THEN
        RAISE WARNING 'Tabelas ocupadas, nao atualizadas (rode de novo): %', array_to_string(skipped, ', ');
    ELSE
        RAISE NOTICE 'Politicas "unidade isolation" atualizadas.';
    END IF;
END $$;

NOTIFY pgrst, 'reload schema';
