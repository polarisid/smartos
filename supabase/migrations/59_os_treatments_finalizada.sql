-- Tratativa "Ordem baixada / finalizada" na Conferência de OS: libera o novo tipo na tabela da migration 58.
ALTER TABLE public.os_treatments DROP CONSTRAINT IF EXISTS os_treatments_kind_check;
ALTER TABLE public.os_treatments ADD CONSTRAINT os_treatments_kind_check
    CHECK (kind IN ('contato', 'sem_resposta', 'reagendado', 'aguardando_peca', 'aguardando_cliente', 'finalizada', 'outro'));
