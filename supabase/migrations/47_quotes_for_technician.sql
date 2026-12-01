-- Orçamentos do SmartOS visíveis ao técnico (somente leitura, só os da OS consultada).
-- A tabela quotes continua restrita a admin/master pelo RLS; o técnico consulta por esta função,
-- que devolve apenas o necessário (situação, total, itens e desconto) e só da unidade dele.
-- Não expõe CPF, telefone, pagamentos nem o histórico de edições.
CREATE OR REPLACE FUNCTION public.os_quotes(p_os_number TEXT)
RETURNS TABLE (
    id UUID,
    created_at TIMESTAMP WITH TIME ZONE,
    client_name TEXT,
    total_amount NUMERIC,
    status TEXT,
    reject_reason TEXT,
    items JSONB,
    discount NUMERIC
)
LANGUAGE sql
STABLE
SECURITY DEFINER
SET search_path = public
AS $$
    SELECT
        q.id,
        q.created_at,
        q.client_name,
        q.total_amount,
        q.status,
        q.reject_reason,
        COALESCE(q.data -> 'items', '[]'::jsonb),
        COALESCE(NULLIF(q.data ->> 'discount', '')::numeric, 0)
    FROM public.quotes q
    WHERE btrim(coalesce(p_os_number, '')) <> ''
      AND q.os_number = btrim(p_os_number)
      AND COALESCE((q.data ->> 'quick')::boolean, false) = false
      AND (public.user_role() = 'master' OR q.unidade_id = public.user_unidade_id())
    ORDER BY q.created_at DESC;
$$;

REVOKE ALL ON FUNCTION public.os_quotes(TEXT) FROM PUBLIC;
GRANT EXECUTE ON FUNCTION public.os_quotes(TEXT) TO authenticated;
