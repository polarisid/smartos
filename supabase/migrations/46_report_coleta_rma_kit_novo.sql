-- Relatório de Coleta e Troca RMA: modelo e série do kit novo (quando houver).
-- O modelo/série do produto antigo continuam em product_model / serial_number.
-- report_type passa a aceitar também 'coleta' (a coluna é TEXT, sem CHECK).
ALTER TABLE public.technical_reports
    ADD COLUMN IF NOT EXISTS new_product_model TEXT,
    ADD COLUMN IF NOT EXISTS new_serial_number TEXT;
