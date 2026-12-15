\set ON_ERROR_STOP on

-- Exercita as RPCs sob service_role e os limites RLS para authenticated.
INSERT INTO auth.users(id,email)
VALUES ('dddddddd-dddd-4ddd-8ddd-dddddddddddd','tracker@test.invalid');

SET ROLE service_role;
SELECT public.global_usuario_criar_perfil_app(
  'cccccccc-cccc-4ccc-8ccc-cccccccccccc',
  'dddddddd-dddd-4ddd-8ddd-dddddddddddd',
  'Rastreador Local',
  'tracker@test.invalid',
  'rastreamento',
  NULL,
  ARRAY['gdMonitor']::text[]
);

DO $$
DECLARE v_denied boolean := false;
BEGIN
  BEGIN
    PERFORM public.global_usuario_criar_perfil_app(
      'aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa',
      'dddddddd-dddd-4ddd-8ddd-dddddddddddd',
      'Rastreador Local', 'tracker@test.invalid', 'rastreamento', NULL,
      ARRAY['gdMonitor']::text[]
    );
  EXCEPTION WHEN OTHERS THEN v_denied := true;
  END;
  IF NOT v_denied THEN RAISE EXCEPTION 'TEST_FAILED: motorista criou perfil de rastreamento'; END IF;
END $$;

SELECT public.global_usuario_atualizar_telas_app(
  'cccccccc-cccc-4ccc-8ccc-cccccccccccc',
  'dddddddd-dddd-4ddd-8ddd-dddddddddddd',
  ARRAY['monitoramento','gdMonitor']::text[]
);
SELECT public.global_usuario_atualizar_telas_app(
  'cccccccc-cccc-4ccc-8ccc-cccccccccccc',
  'dddddddd-dddd-4ddd-8ddd-dddddddddddd',
  ARRAY[]::text[]
);
RESET ROLE;

DO $$
DECLARE v_denied boolean := false;
BEGIN
  IF (SELECT perfil FROM public.global_entrega_usuarios WHERE user_id='dddddddd-dddd-4ddd-8ddd-dddddddddddd') <> 'rastreamento' OR
     (SELECT telas_acesso FROM public.global_entrega_usuarios WHERE user_id='dddddddd-dddd-4ddd-8ddd-dddddddddddd') <> ARRAY[]::text[] THEN
    RAISE EXCEPTION 'TEST_FAILED: perfil ou revogação de telas incorretos';
  END IF;
  IF (SELECT count(*) FROM public.global_usuario_acessos_auditoria WHERE usuario_id='dddddddd-dddd-4ddd-8ddd-dddddddddddd') <> 3 THEN
    RAISE EXCEPTION 'TEST_FAILED: criação, concessões e revogação não foram auditadas';
  END IF;
  IF NOT EXISTS (SELECT 1 FROM public.global_usuario_acessos_auditoria
    WHERE usuario_id='dddddddd-dddd-4ddd-8ddd-dddddddddddd' AND acao='telas_atualizadas'
      AND telas_anteriores=ARRAY['gdMonitor']::text[] AND telas_novas=ARRAY['monitoramento','gdMonitor']::text[]) OR
     NOT EXISTS (SELECT 1 FROM public.global_usuario_acessos_auditoria
    WHERE usuario_id='dddddddd-dddd-4ddd-8ddd-dddddddddddd' AND acao='telas_atualizadas'
      AND telas_anteriores=ARRAY['monitoramento','gdMonitor']::text[] AND telas_novas=ARRAY[]::text[]) THEN
    RAISE EXCEPTION 'TEST_FAILED: auditoria não preservou os estados anterior e novo';
  END IF;
  IF has_function_privilege('anon','public.global_usuario_criar_perfil_app(uuid,uuid,text,text,text,text,text[])','EXECUTE') OR
     has_function_privilege('authenticated','public.global_usuario_criar_perfil_app(uuid,uuid,text,text,text,text,text[])','EXECUTE') OR
     has_function_privilege('authenticated','public.global_usuario_atualizar_telas_app(uuid,uuid,text[])','EXECUTE') OR
     NOT has_function_privilege('service_role','public.global_usuario_criar_perfil_app(uuid,uuid,text,text,text,text,text[])','EXECUTE') THEN
    RAISE EXCEPTION 'TEST_FAILED: grants das RPCs administrativas não estão restritos a service_role';
  END IF;
  IF has_table_privilege('authenticated','public.global_usuario_acessos_auditoria','INSERT') OR
     has_table_privilege('authenticated','public.global_usuario_acessos_auditoria','UPDATE') OR
     has_table_privilege('authenticated','public.global_usuario_acessos_auditoria','DELETE') THEN
    RAISE EXCEPTION 'TEST_FAILED: usuário cliente pode alterar auditoria';
  END IF;
END $$;

BEGIN;
SET LOCAL ROLE authenticated;
SELECT set_config('request.jwt.claim.sub','cccccccc-cccc-4ccc-8ccc-cccccccccccc',true);
DO $$ BEGIN
  IF (SELECT count(*) FROM public.global_usuario_acessos_auditoria WHERE usuario_id='dddddddd-dddd-4ddd-8ddd-dddddddddddd') <> 3 THEN
    RAISE EXCEPTION 'TEST_FAILED: administrador não consegue consultar a auditoria';
  END IF;
END $$;
SELECT set_config('request.jwt.claim.sub','dddddddd-dddd-4ddd-8ddd-dddddddddddd',true);
DO $$ DECLARE v_count integer := 0; v_denied boolean := false; BEGIN
  IF (SELECT count(*) FROM public.global_usuario_acessos_auditoria) <> 0 THEN
    RAISE EXCEPTION 'TEST_FAILED: rastreador leu auditoria administrativa';
  END IF;
  BEGIN
    SELECT count(*) INTO v_count FROM public.global_entregas;
  EXCEPTION WHEN insufficient_privilege THEN v_denied := true;
  END;
  IF NOT v_denied AND v_count <> 0 THEN
    RAISE EXCEPTION 'TEST_FAILED: rastreador acessou entregas diretamente fora da Edge Function';
  END IF;
END $$;
ROLLBACK;

RESET ROLE;
SELECT 'PASS: perfil rastreamento, grant/revogação de telas, auditoria e isolamento' AS result;
