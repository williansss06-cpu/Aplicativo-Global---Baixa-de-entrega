\set ON_ERROR_STOP on
\ir local-supabase-harness.sql

CREATE OR REPLACE FUNCTION public.global_manifesto_admin_ativo()
RETURNS boolean LANGUAGE sql STABLE SECURITY DEFINER SET search_path=pg_catalog,public,auth AS $$
  SELECT EXISTS(SELECT 1 FROM public.global_entrega_usuarios u WHERE u.user_id=auth.uid() AND u.perfil='admin' AND u.ativo)
$$;
CREATE TABLE public.global_manifestos(id uuid PRIMARY KEY, motorista_id uuid NOT NULL, status text NOT NULL DEFAULT 'released');
ALTER TABLE public.global_manifestos ENABLE ROW LEVEL SECURITY;
GRANT SELECT ON public.global_manifestos TO authenticated;
CREATE POLICY local_manifest_select ON public.global_manifestos FOR SELECT TO authenticated
  USING (motorista_id=auth.uid() OR public.global_manifesto_admin_ativo());
\ir ../supabase/migrations/202611300002_global_driver_operational_settings.sql
\ir ../supabase/migrations/20261204015327_global_driver_control_tower_messages.sql
\ir ../supabase/migrations/20261215114423_global_tracking_user_access.sql

INSERT INTO auth.users(id,email) VALUES
 ('aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa','driver-a@test.invalid'),
 ('bbbbbbbb-bbbb-4bbb-8bbb-bbbbbbbbbbbb','driver-b@test.invalid'),
 ('cccccccc-cccc-4ccc-8ccc-cccccccccccc','admin@test.invalid');
INSERT INTO public.global_entrega_usuarios(user_id,nome,email,perfil,ativo) VALUES
 ('aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa','Motorista A','driver-a@test.invalid','motorista',true),
 ('bbbbbbbb-bbbb-4bbb-8bbb-bbbbbbbbbbbb','Motorista B','driver-b@test.invalid','motorista',true),
 ('cccccccc-cccc-4ccc-8ccc-cccccccccccc','Admin','admin@test.invalid','admin',true);
INSERT INTO public.global_manifestos(id,motorista_id) VALUES
 ('11111111-1111-4111-8111-111111111111','aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa'),
 ('22222222-2222-4222-8222-222222222222','bbbbbbbb-bbbb-4bbb-8bbb-bbbbbbbbbbbb');
INSERT INTO public.global_manifesto_mensagens(manifesto_id,sender_user_id,recipient_user_id,body) VALUES
 ('11111111-1111-4111-8111-111111111111','cccccccc-cccc-4ccc-8ccc-cccccccccccc','aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa','mensagem A'),
 ('22222222-2222-4222-8222-222222222222','cccccccc-cccc-4ccc-8ccc-cccccccccccc','bbbbbbbb-bbbb-4bbb-8bbb-bbbbbbbbbbbb','mensagem B');

SET ROLE authenticated;
SELECT set_config('request.jwt.claim.sub','aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa',false);
DO $$ DECLARE n integer; BEGIN
  SELECT count(*) INTO n FROM public.global_manifesto_mensagens;
  IF n<>1 OR NOT EXISTS(SELECT 1 FROM public.global_manifesto_mensagens WHERE body='mensagem A') THEN RAISE EXCEPTION 'Isolamento motorista A falhou: recebeu % mensagens',n; END IF;
  IF has_table_privilege(current_user,'public.global_manifesto_mensagens','INSERT') THEN RAISE EXCEPTION 'Cliente recebeu privilégio direto de INSERT'; END IF;
END $$;
RESET ROLE;
SET ROLE authenticated;
SELECT set_config('request.jwt.claim.sub','bbbbbbbb-bbbb-4bbb-8bbb-bbbbbbbbbbbb',false);
DO $$ DECLARE n integer; BEGIN
  SELECT count(*) INTO n FROM public.global_manifesto_mensagens;
  IF n<>1 OR NOT EXISTS(SELECT 1 FROM public.global_manifesto_mensagens WHERE body='mensagem B') THEN RAISE EXCEPTION 'Isolamento motorista B falhou: recebeu % mensagens',n; END IF;
END $$;
RESET ROLE;
SELECT 'PASS: migration e isolamento RLS de mensagens por motorista' AS result;
\ir global-tracking-user-access.integration.sql
