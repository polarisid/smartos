-- 42: insumo pode dar baixa por "peça lançada na rota".
--    Em vez de contar reparos (equipamento + código de reparo), o painel de consumo soma as peças com este código
--    lançadas nas OS das rotas do técnico desde a última entrega. Idempotente.

ALTER TABLE public.stock_items ADD COLUMN IF NOT EXISTS use_part_code TEXT;

NOTIFY pgrst, 'reload schema';
