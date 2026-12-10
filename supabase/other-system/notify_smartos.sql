-- ATENÇÃO: este script é para rodar no SQL Editor do OUTRO Supabase (o do GSPN), não no do SmartOS.
-- Ele avisa o SmartOS toda vez que uma tabela asc_* é atualizada, para o SmartOS sincronizar os telefones na hora.
--
-- Antes de rodar:
--  1) Na Vercel do SmartOS, crie a variável EXTERNAL_WEBHOOK_SECRET (texto longo e aleatório) e faça novo deploy.
--  2) Troque <SEGREDO> abaixo pelo mesmo texto. (Este arquivo fica no repositório: NÃO grave o segredo real aqui;
--     cole-o só no SQL Editor na hora de rodar.)
--  3) Troque a URL se o endereço do SmartOS for outro.

create extension if not exists pg_net with schema extensions;

create or replace function public.notify_smartos() returns trigger
language plpgsql security definer as $$
begin
  -- Uma chamada por comando (não por linha): o SmartOS espera a leva terminar e sincroniza uma vez.
  perform net.http_post(
    url     := 'https://smartos-olive.vercel.app/api/external-orders/webhook',
    headers := jsonb_build_object('Content-Type', 'application/json', 'x-webhook-secret', 'aa47f8215c6f30a0dcdb2a36a9f4168e'),
    body    := jsonb_build_object('table', TG_TABLE_NAME)
  );
  return null;
end;
$$;

drop trigger if exists smartos_notify on public.asc_0003198122;
create trigger smartos_notify after insert or update on public.asc_0003198122 for each statement execute function public.notify_smartos();

drop trigger if exists smartos_notify on public.asc_0005286953;
create trigger smartos_notify after insert or update on public.asc_0005286953 for each statement execute function public.notify_smartos();

drop trigger if exists smartos_notify on public.asc_0003886546;
create trigger smartos_notify after insert or update on public.asc_0003886546 for each statement execute function public.notify_smartos();

-- Para desligar: drop trigger smartos_notify on public.asc_<codigo>;  (em cada tabela)
