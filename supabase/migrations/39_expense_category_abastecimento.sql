-- Gastos de rota: nova categoria "Abastecimento".
-- Quem nunca editou as categorias já passa a ver a lista padrão nova (Alimentação, Hospedagem, Abastecimento, Outros)
-- pelo código. Aqui entra nas listas que cada unidade já salvou: "Abastecimento" vem antes de "Outros"
-- (que continua por último) e só é incluída se ainda não existir. Pode ser rodada mais de uma vez.

UPDATE public.configs c
SET value = jsonb_set(
        c.value,
        '{categories}',
        COALESCE((SELECT jsonb_agg(x.v ORDER BY x.ord)
                    FROM jsonb_array_elements(c.value->'categories') WITH ORDINALITY AS x(v, ord)
                   WHERE lower(x.v #>> '{}') <> 'outros'), '[]'::jsonb)
        || '["Abastecimento"]'::jsonb
        || COALESCE((SELECT jsonb_agg(x.v ORDER BY x.ord)
                       FROM jsonb_array_elements(c.value->'categories') WITH ORDINALITY AS x(v, ord)
                      WHERE lower(x.v #>> '{}') = 'outros'), '[]'::jsonb)
    ),
    updated_at = timezone('utc'::text, now())
WHERE c.id = 'route_expense_categories'
  AND jsonb_typeof(c.value->'categories') = 'array'
  AND jsonb_array_length(c.value->'categories') < 20
  AND NOT EXISTS (
        SELECT 1 FROM jsonb_array_elements_text(c.value->'categories') AS e(name)
         WHERE lower(e.name) = 'abastecimento'
  );
