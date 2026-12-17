-- Histórico de preço das peças a partir dos orçamentos gerados.
-- Os valores já ficam guardados em quotes.data -> 'items' (código, descrição, valor unitário, tipo).
-- Esta função agrega por código de peça (maiúsculo, sem espaços) para sugerir o valor ao montar um novo orçamento:
-- média, mínimo, máximo, quantas vezes apareceu e o último valor/descrição usados.
-- Só da unidade de quem consulta (o master vê todas, ou a unidade passada em p_unidade_id).
CREATE OR REPLACE FUNCTION public.quote_part_prices(p_unidade_id UUID DEFAULT NULL)
RETURNS TABLE (
    code TEXT,
    avg_value NUMERIC,
    min_value NUMERIC,
    max_value NUMERIC,
    uses INTEGER,
    last_value NUMERIC,
    last_description TEXT,
    last_at TIMESTAMP WITH TIME ZONE
)
LANGUAGE sql
STABLE
SECURITY DEFINER
SET search_path = public
AS $$
    WITH items AS (
        SELECT
            upper(regexp_replace(btrim(i ->> 'code'), '\s+', '', 'g')) AS code,
            NULLIF(i ->> 'value', '')::numeric AS value,
            NULLIF(btrim(i ->> 'description'), '') AS description,
            q.created_at
        FROM public.quotes q
        CROSS JOIN LATERAL jsonb_array_elements(COALESCE(q.data -> 'items', '[]'::jsonb)) AS i
        WHERE COALESCE(i ->> 'kind', 'peca') = 'peca'
          AND btrim(COALESCE(i ->> 'code', '')) <> ''
          AND (
              (public.user_role() = 'master' AND (p_unidade_id IS NULL OR q.unidade_id = p_unidade_id))
              OR (public.user_role() <> 'master' AND q.unidade_id = public.user_unidade_id())
          )
    ),
    valid AS (
        SELECT * FROM items WHERE value > 0
    )
    SELECT
        v.code,
        round(avg(v.value), 2),
        min(v.value),
        max(v.value),
        count(*)::int,
        (array_agg(v.value ORDER BY v.created_at DESC))[1],
        (array_agg(v.description ORDER BY v.created_at DESC) FILTER (WHERE v.description IS NOT NULL))[1],
        max(v.created_at)
    FROM valid v
    GROUP BY v.code;
$$;

REVOKE ALL ON FUNCTION public.quote_part_prices(UUID) FROM PUBLIC;
GRANT EXECUTE ON FUNCTION public.quote_part_prices(UUID) TO authenticated;
