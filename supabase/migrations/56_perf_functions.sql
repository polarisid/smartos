-- 56: duas consultas que passam a ser feitas no banco, em vez de o app baixar tabelas inteiras.
--     1) Contagem de uso dos códigos de sintoma/reparo (tela de lançar OS).
--     2) Busca de rotas pelo número da OS / ASC Job (Planejamento).
--     SECURITY INVOKER: as políticas de unidade continuam valendo para quem chama.
--     Idempotente. Enquanto não for rodada, o app continua funcionando do jeito antigo.

CREATE OR REPLACE FUNCTION public.service_order_code_usage()
RETURNS jsonb
LANGUAGE sql
STABLE
SECURITY INVOKER
SET search_path = public
AS $$
  SELECT COALESCE(jsonb_agg(jsonb_build_array(equipment_type, kind, code, uses)), '[]'::jsonb)
  FROM (
    SELECT o.equipment_type::text AS equipment_type, c.kind, c.code, count(*) AS uses
    FROM public.service_orders o
    CROSS JOIN LATERAL (VALUES ('symptom', o.symptom_code::text), ('repair', o.repair_code::text)) AS c(kind, code)
    WHERE COALESCE(o.equipment_type::text, '') <> '' AND COALESCE(c.code, '') <> ''
    GROUP BY 1, 2, 3
  ) t;
$$;

-- Trecho do número (4 caracteres ou mais), sem diferenciar maiúsculas. As 200 rotas mais recentes que casam.
CREATE OR REPLACE FUNCTION public.search_routes_by_order(term text)
RETURNS SETOF public.routes
LANGUAGE sql
STABLE
SECURITY INVOKER
SET search_path = public
AS $$
  SELECT r.*
  FROM public.routes r
  WHERE length(trim(term)) >= 4
    AND EXISTS (
      SELECT 1
      FROM jsonb_array_elements(CASE WHEN jsonb_typeof(r.stops) = 'array' THEN r.stops ELSE '[]'::jsonb END) AS s
      WHERE position(lower(trim(term)) IN lower(COALESCE(s ->> 'serviceOrder', ''))) > 0
         OR position(lower(trim(term)) IN lower(COALESCE(s ->> 'ascJobNumber', ''))) > 0
    )
  ORDER BY r.created_at DESC
  LIMIT 200;
$$;

REVOKE ALL ON FUNCTION public.service_order_code_usage() FROM PUBLIC, anon;
REVOKE ALL ON FUNCTION public.search_routes_by_order(text) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.service_order_code_usage() TO authenticated, service_role;
GRANT EXECUTE ON FUNCTION public.search_routes_by_order(text) TO authenticated, service_role;

-- Faz a API enxergar as funções novas na hora.
NOTIFY pgrst, 'reload schema';
