-- 44: desempenho das políticas "driver: sem acesso".
--    A migration 40 criou, em todas as tabelas, uma política RESTRICTIVE com NOT public.is_driver(). Chamada assim, a
--    função (que consulta profiles) roda UMA VEZ POR LINHA avaliada: em consultas que contam/ordenam milhares de linhas
--    (ex.: service_orders com count exact) isso estoura o tempo e o PostgREST devolve erro 500.
--    Embrulhado em (SELECT ...), o Postgres calcula o valor uma única vez por consulta (InitPlan). O efeito é o mesmo.
--
--    Troca no lugar com ALTER POLICY (bloqueio leve, sem janela sem política e sem DROP, que pede bloqueio total da
--    tabela e dava deadlock com o app em uso). Cada tabela é tentada separada: se uma estiver ocupada, é pulada
--    (aviso no final) e basta rodar de novo. Idempotente.

DO $$
DECLARE
    r RECORD;
    skipped TEXT[] := '{}';
BEGIN
    SET LOCAL lock_timeout = '4s';
    FOR r IN
        SELECT schemaname, tablename FROM pg_policies
         WHERE policyname = 'driver: sem acesso' AND schemaname = 'public'
         ORDER BY tablename
    LOOP
        BEGIN
            EXECUTE format(
                'ALTER POLICY "driver: sem acesso" ON %I.%I USING (NOT (SELECT public.is_driver())) WITH CHECK (NOT (SELECT public.is_driver()))',
                r.schemaname, r.tablename
            );
        EXCEPTION WHEN lock_not_available OR deadlock_detected THEN
            skipped := skipped || r.tablename::text;
        END;
    END LOOP;

    BEGIN
        ALTER POLICY "driver: sem acesso a arquivos" ON storage.objects
            USING (NOT (SELECT public.is_driver())) WITH CHECK (NOT (SELECT public.is_driver()));
    EXCEPTION WHEN lock_not_available OR deadlock_detected THEN
        skipped := skipped || 'storage.objects'::text;
    END;

    IF array_length(skipped, 1) > 0 THEN
        RAISE WARNING 'Tabelas ocupadas, nao atualizadas (rode de novo): %', array_to_string(skipped, ', ');
    ELSE
        RAISE NOTICE 'Todas as politicas "driver: sem acesso" foram atualizadas.';
    END IF;
END $$;
