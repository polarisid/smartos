-- Liga cada unidade do SmartOS à sua assistência (ASC) no outro sistema, onde ficam as OS abertas com telefone.
-- O outro sistema tem uma tabela por assistência, chamada asc_<código> (ex.: asc_0003198122).
-- O código só pode ter dígitos: é ele que forma o nome da tabela consultada pelo servidor.

ALTER TABLE public.unidades ADD COLUMN IF NOT EXISTS asc_code TEXT;
ALTER TABLE public.unidades DROP CONSTRAINT IF EXISTS unidades_asc_code_digits;
ALTER TABLE public.unidades ADD CONSTRAINT unidades_asc_code_digits CHECK (asc_code IS NULL OR asc_code ~ '^[0-9]{4,15}$');

-- Preenche pelo nome da unidade, só onde ainda está vazio (confira depois com: select nome, asc_code from unidades;).
UPDATE public.unidades SET asc_code = '0003198122' WHERE asc_code IS NULL AND nome ILIKE '%aracaju%';
UPDATE public.unidades SET asc_code = '0005286953' WHERE asc_code IS NULL AND (nome ILIKE '%s_o lu_s%' OR nome ILIKE '%slz%');
UPDATE public.unidades SET asc_code = '0003886546' WHERE asc_code IS NULL AND nome ILIKE '%teresina%';
