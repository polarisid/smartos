-- Chave de acesso da NFC-e/NF-e lida no QR Code do cupom, no próprio celular, ao tirar a foto.
-- Abastecimento: {"key": "<44 dígitos>", "url": "<link da consulta na SEFAZ, do QR Code>"} (url é opcional).
-- Gastos de rota: lista com um item desses por comprovante em que o QR foi lido ([] ou null = nenhum).
-- A chave serve para pegar nota usada duas vezes, nota de outro mês e para abrir a consulta da nota na SEFAZ.
-- Pode ser rodada mais de uma vez. RODE ANTES de publicar a versão do app que usa estas colunas.

ALTER TABLE public.vehicle_fuel_logs ADD COLUMN IF NOT EXISTS receipt_nfce JSONB;
ALTER TABLE public.route_expenses ADD COLUMN IF NOT EXISTS receipt_nfce JSONB;
