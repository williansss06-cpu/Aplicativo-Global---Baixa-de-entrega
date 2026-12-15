-- Global Driver only. Prepared locally for review; DO NOT apply until explicitly approved.
-- Target confirmed in the task: gdlgceoliupjinkgunxe. This migration references only
-- Global Driver public tables and the global-entregas Storage bucket.
BEGIN;

-- This matrix also adds gates to the already-deployed native GPS schema. Fail early,
-- atomically and with a useful message if that separate schema/RPC bundle is absent.
DO $$
DECLARE
  v_name text;
BEGIN
  FOREACH v_name IN ARRAY ARRAY[
    'global_driver_location_latest', 'global_driver_location_samples',
    'global_driver_location_sessions', 'global_driver_logout_audit',
    'global_driver_native_pilot_access_audit', 'global_driver_push_tokens'
  ] LOOP
    IF to_regclass(format('public.%I', v_name)) IS NULL THEN
      RAISE EXCEPTION 'Global Driver permission migration requires pre-existing native GPS relation public.%', v_name;
    END IF;
  END LOOP;
  IF NOT EXISTS (
    SELECT 1 FROM pg_proc p JOIN pg_namespace n ON n.oid = p.pronamespace
    WHERE n.nspname = 'public' AND p.proname IN ('global_driver_set_native_pilot_driver', 'global_driver_update_location_latest')
    GROUP BY n.nspname HAVING count(DISTINCT p.proname) = 2
  ) THEN
    RAISE EXCEPTION 'Global Driver permission migration requires the existing native GPS RPCs for pilot access and latest-location updates';
  END IF;
END;
$$;

CREATE TABLE public.global_driver_permission_catalog (
  permission_code text PRIMARY KEY,
  screen_code text NOT NULL,
  screen_label text NOT NULL,
  action_code text NOT NULL,
  action_label text NOT NULL,
  sort_order integer NOT NULL DEFAULT 0,
  enabled boolean NOT NULL DEFAULT true,
  CONSTRAINT global_driver_permission_code_matches_screen_action
    CHECK (permission_code = screen_code || '.' || action_code),
  CONSTRAINT global_driver_permission_screen_action_unique
    UNIQUE (screen_code, action_code)
);

INSERT INTO public.global_driver_permission_catalog
  (permission_code, screen_code, screen_label, action_code, action_label, sort_order)
VALUES
  ('dashboard.view','dashboard','Dashboard','view','Visualizar',10),
  ('motoristas.view','motoristas','Usuários e Acessos','view','Visualizar (lista limitada)',10),
  ('motoristas.create','motoristas','Usuários e Acessos','create','Cadastrar contas',20),
  ('motoristas.manage_permissions','motoristas','Usuários e Acessos','manage_permissions','Gerenciar permissões',50),
  ('motoristas.view_audit','motoristas','Usuários e Acessos','view_audit','Consultar auditoria de acessos',60),
  ('nova.view','nova','Nova Entrega','view','Visualizar',10),
  ('nova.create','nova','Nova Entrega','create','Cadastrar entrega',20),
  ('nova.geocode','nova','Nova Entrega','geocode','Geocodificar endereço',50),
  ('nova.import_pdf','nova','Nova Entrega','import_pdf','Importar PDF',60),
  ('entregas.view','entregas','Entregas','view','Visualizar entregas no escopo atual',10),
  ('entregas.delete','entregas','Entregas','delete','Limpar baixa e evidências',40),
  ('entregas.complete','entregas','Entregas','complete','Concluir baixa',50),
  ('entregas.upload_proof','entregas','Entregas','upload_proof','Enviar fotos de evidência',60),
  ('entregas.view_proof','entregas','Entregas','view_proof','Visualizar comprovantes',70),
  ('entregas.export','entregas','Entregas','export','Exportar',80),
  ('manifestos.view','manifestos','Manifestos e Rotas','view','Visualizar manifestos no escopo atual',10),
  ('manifestos.create','manifestos','Manifestos e Rotas','create','Criar rascunho',20),
  ('manifestos.edit','manifestos','Manifestos e Rotas','edit','Editar programação',30),
  ('manifestos.delete_draft','manifestos','Manifestos e Rotas','delete_draft','Excluir rascunho',40),
  ('manifestos.approve','manifestos','Manifestos e Rotas','approve','Aprovar alteração de rota',50),
  ('manifestos.import_pdf','manifestos','Manifestos e Rotas','import_pdf','Importar PDF',60),
  ('manifestos.release','manifestos','Manifestos e Rotas','release','Liberar para motorista',70),
  ('manifestos.view_audit','manifestos','Manifestos e Rotas','view_audit','Consultar auditoria',90),
  ('gdMonitor.view','gdMonitor','Torre de Controle','view','Visualizar',10),
  ('gdMonitor.view_gps','gdMonitor','Torre de Controle','view_gps','Consultar última localização',20),
  ('gdMonitor.view_history','gdMonitor','Torre de Controle','view_history','Consultar histórico',30),
  ('gdMonitor.send_message','gdMonitor','Torre de Controle','send_message','Enviar mensagem à operação',40),
  ('gdMonitor.read_messages','gdMonitor','Torre de Controle','read_messages','Ler mensagens',50),
  ('monitoramento.view','monitoramento','Monitoramento de Rotas','view','Visualizar',10),
  ('monitoramento.view_gps','monitoramento','Monitoramento de Rotas','view_gps','Consultar localização',20),
  ('monitoramento.view_history','monitoramento','Monitoramento de Rotas','view_history','Consultar histórico',30),
  ('config.view','config','Configurações','view','Visualizar',10),
  ('config.edit','config','Configurações','edit','Alterar configurações',20),
  ('config.test_integrations','config','Configurações','test_integrations','Testar integrações',30),
  ('config.manage_pilot','config','Configurações','manage_pilot','Gerenciar autorização de piloto nativo',40),
  ('rotaIntegrada.view','rotaIntegrada','Navegação do Motorista','view','Visualizar rota e viagem',10),
  ('rotaIntegrada.start','rotaIntegrada','Navegação do Motorista','start','Iniciar viagem',20),
  ('rotaIntegrada.pause','rotaIntegrada','Navegação do Motorista','pause','Pausar ou retomar viagem',30),
  ('rotaIntegrada.complete','rotaIntegrada','Navegação do Motorista','complete','Concluir viagem',40),
  ('rotaIntegrada.reorder','rotaIntegrada','Navegação do Motorista','reorder','Solicitar alteração de sequência',50),
  ('rotaIntegrada.navigate','rotaIntegrada','Navegação do Motorista','navigate','Abrir navegação externa',60),
  ('rotaIntegrada.delivery_attempt','rotaIntegrada','Navegação do Motorista','delivery_attempt','Registrar tentativa sem entrega',70),
  ('rotaIntegrada.send_message','rotaIntegrada','Navegação do Motorista','send_message','Responder à central',80),
  ('rotaIntegrada.read_messages','rotaIntegrada','Navegação do Motorista','read_messages','Ler mensagens da central',90),
  ('rotaIntegrada.track','rotaIntegrada','Navegação do Motorista','track','Transmitir GPS operacional',100),
  ('rotaIntegrada.receive_notifications','rotaIntegrada','Navegação do Motorista','receive_notifications','Receber notificações nativas',110)
ON CONFLICT (permission_code) DO UPDATE SET
  screen_label = EXCLUDED.screen_label,
  action_label = EXCLUDED.action_label,
  sort_order = EXCLUDED.sort_order,
  enabled = true;

CREATE TABLE public.global_driver_user_permissions (
  user_id uuid NOT NULL,
  permission_code text NOT NULL REFERENCES public.global_driver_permission_catalog(permission_code) ON DELETE RESTRICT,
  granted_by uuid,
  granted_at timestamptz NOT NULL DEFAULT now(),
  PRIMARY KEY (user_id, permission_code)
);
CREATE INDEX global_driver_user_permissions_code_user_idx
  ON public.global_driver_user_permissions (permission_code, user_id);

CREATE TABLE public.global_driver_permission_audit (
  id bigint GENERATED ALWAYS AS IDENTITY PRIMARY KEY,
  actor_user_id uuid NOT NULL,
  target_user_id uuid NOT NULL,
  event text NOT NULL CHECK (event IN ('user_created', 'permissions_updated')),
  before_permissions text[] NOT NULL DEFAULT '{}',
  after_permissions text[] NOT NULL DEFAULT '{}',
  registered_at timestamptz NOT NULL DEFAULT now()
);
CREATE INDEX global_driver_permission_audit_target_time_idx
  ON public.global_driver_permission_audit (target_user_id, registered_at DESC, id DESC);

CREATE OR REPLACE FUNCTION public.global_driver_permission_audit_immutable()
RETURNS trigger
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = pg_catalog, public, pg_temp
AS $$
BEGIN
  RAISE EXCEPTION 'A auditoria de permissões é imutável' USING ERRCODE = '42501';
END;
$$;
REVOKE ALL ON FUNCTION public.global_driver_permission_audit_immutable() FROM PUBLIC, anon, authenticated, service_role;
CREATE TRIGGER global_driver_permission_audit_no_row_mutation
  BEFORE UPDATE OR DELETE ON public.global_driver_permission_audit
  FOR EACH ROW EXECUTE FUNCTION public.global_driver_permission_audit_immutable();
CREATE TRIGGER global_driver_permission_audit_no_truncate
  BEFORE TRUNCATE ON public.global_driver_permission_audit
  FOR EACH STATEMENT EXECUTE FUNCTION public.global_driver_permission_audit_immutable();

ALTER TABLE public.global_driver_permission_catalog ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.global_driver_user_permissions ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.global_driver_permission_audit ENABLE ROW LEVEL SECURITY;

REVOKE ALL ON public.global_driver_permission_catalog FROM PUBLIC, anon, authenticated;
GRANT SELECT ON public.global_driver_permission_catalog TO authenticated;
GRANT SELECT ON public.global_driver_permission_catalog TO service_role;

REVOKE ALL ON public.global_driver_user_permissions FROM PUBLIC, anon, authenticated;
GRANT SELECT ON public.global_driver_user_permissions TO authenticated;
GRANT SELECT ON public.global_driver_user_permissions TO service_role;

REVOKE ALL ON public.global_driver_permission_audit FROM PUBLIC, anon, authenticated;
GRANT SELECT ON public.global_driver_permission_audit TO authenticated;
GRANT SELECT, INSERT ON public.global_driver_permission_audit TO service_role;
REVOKE UPDATE, DELETE, TRUNCATE ON public.global_driver_permission_audit FROM PUBLIC, anon, authenticated, service_role;
GRANT USAGE, SELECT ON SEQUENCE public.global_driver_permission_audit_id_seq TO service_role;

CREATE OR REPLACE FUNCTION public.global_driver_has_permission(p_permission_code text)
RETURNS boolean
LANGUAGE sql
STABLE
SECURITY DEFINER
SET search_path = pg_catalog, public, auth, pg_temp
AS $$
  SELECT auth.uid() IS NOT NULL AND EXISTS (
    SELECT 1
    FROM public.global_entrega_usuarios u
    JOIN public.global_driver_user_permissions p ON p.user_id = u.user_id
    JOIN public.global_driver_permission_catalog c ON c.permission_code = p.permission_code AND c.enabled
    WHERE u.user_id = auth.uid() AND u.ativo = true AND p.permission_code = p_permission_code
  );
$$;
REVOKE ALL ON FUNCTION public.global_driver_has_permission(text) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.global_driver_has_permission(text) TO authenticated, service_role;

CREATE POLICY global_driver_permission_catalog_read
  ON public.global_driver_permission_catalog FOR SELECT TO authenticated USING (enabled = true);
CREATE POLICY global_driver_user_permissions_self_or_manager_read
  ON public.global_driver_user_permissions FOR SELECT TO authenticated
  USING (user_id = auth.uid() OR (
    public.global_manifesto_admin_ativo() AND public.global_driver_has_permission('motoristas.manage_permissions')
  ));
CREATE POLICY global_driver_permission_audit_manager_read
  ON public.global_driver_permission_audit FOR SELECT TO authenticated
  USING (public.global_manifesto_admin_ativo() AND public.global_driver_has_permission('motoristas.view_audit'));

CREATE OR REPLACE FUNCTION public.global_driver_user_has_permission(p_user_id uuid, p_permission_code text)
RETURNS boolean
LANGUAGE sql
STABLE
SECURITY DEFINER
SET search_path = pg_catalog, public, auth, pg_temp
AS $$
  SELECT p_user_id IS NOT NULL AND EXISTS (
    SELECT 1
    FROM public.global_entrega_usuarios u
    JOIN public.global_driver_user_permissions p ON p.user_id = u.user_id
    JOIN public.global_driver_permission_catalog c ON c.permission_code = p.permission_code AND c.enabled
    WHERE u.user_id = p_user_id AND u.ativo = true AND p.permission_code = p_permission_code
  );
$$;
REVOKE ALL ON FUNCTION public.global_driver_user_has_permission(uuid, text) FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION public.global_driver_user_has_permission(uuid, text) TO service_role;

CREATE OR REPLACE FUNCTION public.global_driver_list_users_limited(p_limit integer DEFAULT 100, p_offset integer DEFAULT 0)
RETURNS TABLE(user_id uuid, nome text, perfil text, ativo boolean)
LANGUAGE plpgsql
STABLE
SECURITY DEFINER
SET search_path = pg_catalog, public, auth, pg_temp
AS $$
BEGIN
  IF NOT public.global_driver_has_permission('motoristas.view') THEN
    RAISE EXCEPTION 'Acesso à lista limitada de usuários não autorizado' USING ERRCODE = '42501';
  END IF;
  IF p_limit IS NULL OR p_limit < 1 OR p_limit > 200 OR p_offset IS NULL OR p_offset < 0 THEN
    RAISE EXCEPTION 'Parâmetros de paginação inválidos' USING ERRCODE = '22023';
  END IF;
  RETURN QUERY
    SELECT u.user_id, u.nome, u.perfil, u.ativo
    FROM public.global_entrega_usuarios u
    ORDER BY u.nome NULLS LAST, u.user_id
    LIMIT p_limit OFFSET p_offset;
END;
$$;
REVOKE ALL ON FUNCTION public.global_driver_list_users_limited(integer, integer) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.global_driver_list_users_limited(integer, integer) TO authenticated, service_role;

CREATE OR REPLACE FUNCTION public.global_driver_validate_permission_codes(p_codes text[])
RETURNS text[]
LANGUAGE plpgsql
STABLE
SECURITY DEFINER
SET search_path = pg_catalog, public, auth, pg_temp
AS $$
DECLARE
  v_codes text[] := COALESCE(p_codes, '{}'::text[]);
  v_distinct text[];
BEGIN
  IF cardinality(v_codes) > 200 OR array_position(v_codes, NULL) IS NOT NULL THEN
    RAISE EXCEPTION 'Lista de permissões inválida' USING ERRCODE = '22023';
  END IF;
  SELECT COALESCE(array_agg(x ORDER BY x), '{}'::text[]) INTO v_distinct
  FROM (SELECT DISTINCT unnest(v_codes) AS x) q;
  IF EXISTS (
    SELECT 1 FROM unnest(v_distinct) requested(code)
    LEFT JOIN public.global_driver_permission_catalog c ON c.permission_code = requested.code AND c.enabled
    WHERE c.permission_code IS NULL
  ) THEN
    RAISE EXCEPTION 'A lista contém permissões inexistentes ou desativadas' USING ERRCODE = '22023';
  END IF;
  RETURN v_distinct;
END;
$$;
REVOKE ALL ON FUNCTION public.global_driver_validate_permission_codes(text[]) FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION public.global_driver_validate_permission_codes(text[]) TO service_role;

CREATE OR REPLACE FUNCTION public.global_driver_create_profile_with_permissions(
  p_actor uuid,
  p_user uuid,
  p_name text,
  p_email text,
  p_profile text,
  p_plate text,
  p_permission_codes text[]
) RETURNS void
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = pg_catalog, public, auth, pg_temp
AS $$
DECLARE
  v_codes text[];
  v_legacy_screens text[];
BEGIN
  IF NOT public.global_driver_user_has_permission(p_actor, 'motoristas.create')
     OR NOT public.global_driver_user_has_permission(p_actor, 'motoristas.manage_permissions')
     OR NOT public.global_driver_user_has_permission(p_actor, 'motoristas.view')
     OR NOT EXISTS (SELECT 1 FROM public.global_entrega_usuarios u WHERE u.user_id = p_actor AND u.perfil = 'admin') THEN
    RAISE EXCEPTION 'Administrador autorizado com visualização, cadastro e gestão de permissões é obrigatório' USING ERRCODE = '42501';
  END IF;
  IF p_user IS NULL OR p_profile NOT IN ('motorista', 'rastreamento') OR btrim(COALESCE(p_name, '')) = '' OR position('@' in lower(COALESCE(p_email, ''))) < 2 THEN
    RAISE EXCEPTION 'Dados do perfil inválidos' USING ERRCODE = '22023';
  END IF;
  v_codes := public.global_driver_validate_permission_codes(p_permission_codes);
  SELECT COALESCE(array_agg(screen_code ORDER BY screen_code), '{}'::text[]) INTO v_legacy_screens
  FROM public.global_driver_permission_catalog
  WHERE permission_code = ANY(v_codes)
    AND action_code = 'view'
    AND screen_code IN ('monitoramento', 'gdMonitor');

  INSERT INTO public.global_entrega_usuarios
    (user_id, nome, email, perfil, placa, ativo, telas_acesso)
  VALUES
    (p_user, btrim(p_name), lower(btrim(p_email)), p_profile,
     CASE WHEN p_profile = 'motorista' THEN NULLIF(upper(btrim(COALESCE(p_plate, ''))), '') ELSE NULL END,
     true, CASE WHEN p_profile = 'rastreamento' THEN v_legacy_screens ELSE '{}'::text[] END);

  INSERT INTO public.global_driver_user_permissions (user_id, permission_code, granted_by)
  SELECT p_user, code, p_actor FROM unnest(v_codes) code;

  INSERT INTO public.global_usuario_acessos_auditoria
    (usuario_id, ator_id, acao, telas_anteriores, telas_novas)
  VALUES (p_user, p_actor, 'usuario_criado', '{}'::text[],
          CASE WHEN p_profile = 'rastreamento' THEN v_legacy_screens ELSE '{}'::text[] END);
  INSERT INTO public.global_driver_permission_audit
    (actor_user_id, target_user_id, event, before_permissions, after_permissions)
  VALUES (p_actor, p_user, 'user_created', '{}'::text[], v_codes);
END;
$$;
REVOKE ALL ON FUNCTION public.global_driver_create_profile_with_permissions(uuid, uuid, text, text, text, text, text[]) FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION public.global_driver_create_profile_with_permissions(uuid, uuid, text, text, text, text, text[]) TO service_role;

CREATE OR REPLACE FUNCTION public.global_driver_replace_user_permissions(
  p_actor uuid,
  p_target uuid,
  p_permission_codes text[]
) RETURNS void
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = pg_catalog, public, auth, pg_temp
AS $$
DECLARE
  v_codes text[];
  v_before text[];
  v_legacy_screens_before text[];
  v_legacy_screens text[];
  v_target_profile text;
BEGIN
  IF NOT public.global_driver_user_has_permission(p_actor, 'motoristas.manage_permissions')
     OR NOT public.global_driver_user_has_permission(p_actor, 'motoristas.view')
     OR NOT EXISTS (SELECT 1 FROM public.global_entrega_usuarios u WHERE u.user_id = p_actor AND u.perfil = 'admin') THEN
    RAISE EXCEPTION 'Somente administrador ativo com visualização e permissão explícita pode gerenciar acessos' USING ERRCODE = '42501';
  END IF;
  v_codes := public.global_driver_validate_permission_codes(p_permission_codes);
  SELECT u.perfil, COALESCE(u.telas_acesso, '{}'::text[])
    INTO v_target_profile, v_legacy_screens_before
    FROM public.global_entrega_usuarios u WHERE u.user_id = p_target FOR UPDATE;
  IF NOT FOUND THEN RAISE EXCEPTION 'Usuário de destino não encontrado' USING ERRCODE = 'P0002'; END IF;
  IF v_target_profile = 'admin' AND (
    NOT ('motoristas.manage_permissions' = ANY(v_codes)) OR NOT ('motoristas.view' = ANY(v_codes))
  ) THEN
    RAISE EXCEPTION 'Um administrador deve manter visualização e gestão de acessos' USING ERRCODE = '42501';
  END IF;
  SELECT COALESCE(array_agg(p.permission_code ORDER BY p.permission_code), '{}'::text[]) INTO v_before
  FROM public.global_driver_user_permissions p WHERE p.user_id = p_target;
  SELECT COALESCE(array_agg(screen_code ORDER BY screen_code), '{}'::text[]) INTO v_legacy_screens
  FROM public.global_driver_permission_catalog
  WHERE permission_code = ANY(v_codes) AND action_code = 'view' AND screen_code IN ('monitoramento', 'gdMonitor');

  DELETE FROM public.global_driver_user_permissions WHERE user_id = p_target;
  INSERT INTO public.global_driver_user_permissions (user_id, permission_code, granted_by)
  SELECT p_target, code, p_actor FROM unnest(v_codes) code;
  UPDATE public.global_entrega_usuarios
    SET telas_acesso = CASE WHEN perfil = 'rastreamento' THEN v_legacy_screens ELSE telas_acesso END
    WHERE user_id = p_target;
  INSERT INTO public.global_driver_permission_audit
    (actor_user_id, target_user_id, event, before_permissions, after_permissions)
  VALUES (p_actor, p_target, 'permissions_updated', v_before, v_codes);
  IF v_target_profile = 'rastreamento' THEN
    INSERT INTO public.global_usuario_acessos_auditoria
      (usuario_id, ator_id, acao, telas_anteriores, telas_novas)
    VALUES (p_target, p_actor, 'telas_atualizadas', v_legacy_screens_before, v_legacy_screens);
  END IF;
END;
$$;
REVOKE ALL ON FUNCTION public.global_driver_replace_user_permissions(uuid, uuid, text[]) FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION public.global_driver_replace_user_permissions(uuid, uuid, text[]) TO service_role;

-- Grandfather the effective access of existing active accounts once. New accounts receive
-- only the permissions explicitly submitted by the administrator in the create flow.
INSERT INTO public.global_driver_user_permissions (user_id, permission_code, granted_by)
SELECT u.user_id, c.permission_code, NULL::uuid
FROM public.global_entrega_usuarios u
CROSS JOIN public.global_driver_permission_catalog c
WHERE u.ativo = true AND u.perfil = 'admin'
ON CONFLICT (user_id, permission_code) DO NOTHING;

INSERT INTO public.global_driver_user_permissions (user_id, permission_code, granted_by)
SELECT u.user_id, c.permission_code, NULL::uuid
FROM public.global_entrega_usuarios u
JOIN public.global_driver_permission_catalog c
  ON c.permission_code = ANY(ARRAY[
    'nova.view','nova.geocode',
    'entregas.view','entregas.edit','entregas.complete','entregas.upload_proof','entregas.view_proof',
    'manifestos.view',
    'rotaIntegrada.view','rotaIntegrada.start','rotaIntegrada.pause','rotaIntegrada.complete',
    'rotaIntegrada.reorder','rotaIntegrada.navigate','rotaIntegrada.delivery_attempt',
    'rotaIntegrada.send_message','rotaIntegrada.read_messages','rotaIntegrada.track','rotaIntegrada.receive_notifications'
  ]::text[])
WHERE u.ativo = true AND u.perfil = 'motorista'
ON CONFLICT (user_id, permission_code) DO NOTHING;

INSERT INTO public.global_driver_user_permissions (user_id, permission_code, granted_by)
SELECT u.user_id, c.permission_code, NULL::uuid
FROM public.global_entrega_usuarios u
JOIN public.global_driver_permission_catalog c
  ON (u.telas_acesso @> ARRAY['monitoramento']::text[] AND c.permission_code IN ('monitoramento.view','monitoramento.view_gps'))
  OR (u.telas_acesso @> ARRAY['gdMonitor']::text[] AND c.permission_code IN ('gdMonitor.view','gdMonitor.view_gps','gdMonitor.read_messages'))
WHERE u.ativo = true AND u.perfil = 'rastreamento'
ON CONFLICT (user_id, permission_code) DO NOTHING;

-- Keep profile reads available for login and the intentionally limited users list;
-- account creation and permission changes go only through the audited service RPCs.
ALTER TABLE public.global_entrega_usuarios ENABLE ROW LEVEL SECURITY;
REVOKE INSERT, UPDATE, DELETE ON public.global_entrega_usuarios FROM PUBLIC, anon, authenticated;
GRANT SELECT ON public.global_entrega_usuarios TO authenticated, service_role;
DROP POLICY IF EXISTS gdp_global_entrega_usuarios_select ON public.global_entrega_usuarios;
CREATE POLICY gdp_global_entrega_usuarios_select
  ON public.global_entrega_usuarios FOR SELECT TO authenticated
  USING (user_id = auth.uid() OR (
    public.global_manifesto_admin_ativo()
    AND public.global_driver_has_permission('motoristas.view')
    AND public.global_driver_has_permission('motoristas.manage_permissions')
  ));
DROP POLICY IF EXISTS gdp_global_entrega_usuarios_select_guard ON public.global_entrega_usuarios;
CREATE POLICY gdp_global_entrega_usuarios_select_guard
  ON public.global_entrega_usuarios AS RESTRICTIVE FOR SELECT TO authenticated
  USING (user_id = auth.uid() OR (
    public.global_manifesto_admin_ativo()
    AND public.global_driver_has_permission('motoristas.view')
    AND public.global_driver_has_permission('motoristas.manage_permissions')
  ));

-- Explicit allowlist of Global Driver tables only. Restrictive policies AND with existing
-- permissive policies, so row ownership/manifest assignment scopes remain unchanged.
DO $$
DECLARE
  r record;
  v_policy_name text;
  v_clause text;
BEGIN
  FOR r IN
    SELECT * FROM (VALUES
      ('global_entregas','SELECT','public.global_driver_has_permission(''entregas.view'')'),
      ('global_entregas','INSERT','public.global_driver_has_permission(''nova.create'')'),
      ('global_entregas','UPDATE','public.global_driver_has_permission(''entregas.complete'')'),
      ('global_entregas','DELETE','public.global_driver_has_permission(''entregas.delete'')'),
      ('global_manifestos','SELECT','public.global_driver_has_permission(''manifestos.view'')'),
      ('global_manifestos','INSERT','public.global_driver_has_permission(''manifestos.create'')'),
      ('global_manifestos','UPDATE','(public.global_driver_has_permission(''manifestos.edit'') OR public.global_driver_has_permission(''manifestos.release''))'),
      ('global_manifestos','DELETE','public.global_driver_has_permission(''manifestos.delete_draft'')'),
      ('global_manifesto_paradas','SELECT','public.global_driver_has_permission(''manifestos.view'')'),
      ('global_manifesto_paradas','INSERT','public.global_driver_has_permission(''manifestos.create'')'),
      ('global_manifesto_paradas','UPDATE','public.global_driver_has_permission(''manifestos.edit'')'),
      ('global_manifesto_paradas','DELETE','public.global_driver_has_permission(''manifestos.delete_draft'')'),
      ('global_manifesto_entregas','SELECT','public.global_driver_has_permission(''manifestos.view'')'),
      ('global_manifesto_entregas','INSERT','public.global_driver_has_permission(''manifestos.create'')'),
      ('global_manifesto_entregas','UPDATE','public.global_driver_has_permission(''manifestos.edit'')'),
      ('global_manifesto_entregas','DELETE','public.global_driver_has_permission(''manifestos.delete_draft'')'),
      ('global_manifesto_restricoes','SELECT','public.global_driver_has_permission(''manifestos.view'')'),
      ('global_manifesto_restricoes','INSERT','public.global_driver_has_permission(''manifestos.create'')'),
      ('global_manifesto_restricoes','UPDATE','public.global_driver_has_permission(''manifestos.edit'')'),
      ('global_manifesto_restricoes','DELETE','public.global_driver_has_permission(''manifestos.delete_draft'')'),
      ('global_manifesto_rotas','SELECT','public.global_driver_has_permission(''manifestos.view'')'),
      ('global_manifesto_rotas','INSERT','public.global_driver_has_permission(''manifestos.edit'')'),
      ('global_manifesto_rotas','UPDATE','public.global_driver_has_permission(''manifestos.edit'')'),
      ('global_manifesto_rotas','DELETE','public.global_driver_has_permission(''manifestos.delete_draft'')'),
      ('global_manifesto_alteracoes','SELECT','public.global_driver_has_permission(''manifestos.view'')'),
      ('global_manifesto_alteracoes','INSERT','public.global_driver_has_permission(''rotaIntegrada.reorder'')'),
      ('global_manifesto_alteracoes','UPDATE','(public.global_driver_has_permission(''manifestos.approve'') OR public.global_driver_has_permission(''rotaIntegrada.reorder''))'),
      ('global_manifesto_alteracoes','DELETE','public.global_driver_has_permission(''manifestos.delete_draft'')'),
      ('global_manifesto_exclusoes_auditoria','SELECT','public.global_driver_has_permission(''manifestos.view_audit'')'),
      ('global_manifesto_rota_auditoria','SELECT','(public.global_driver_has_permission(''manifestos.view_audit'') OR public.global_driver_has_permission(''monitoramento.view_history'') OR public.global_driver_has_permission(''gdMonitor.view_history''))'),
      ('global_usuario_acessos_auditoria','SELECT','public.global_driver_has_permission(''motoristas.view_audit'')'),
      ('global_manifesto_mensagens','SELECT','(public.global_driver_has_permission(''rotaIntegrada.read_messages'') OR public.global_driver_has_permission(''gdMonitor.read_messages''))'),
      ('global_manifesto_mensagens','INSERT','(public.global_driver_has_permission(''rotaIntegrada.send_message'') OR public.global_driver_has_permission(''gdMonitor.send_message''))'),
      ('global_manifesto_mensagens','UPDATE','(public.global_driver_has_permission(''rotaIntegrada.read_messages'') OR public.global_driver_has_permission(''gdMonitor.read_messages''))'),
      ('global_rota_monitoramento','SELECT','(public.global_driver_has_permission(''monitoramento.view_gps'') OR public.global_driver_has_permission(''gdMonitor.view_gps'') OR public.global_driver_has_permission(''rotaIntegrada.track''))'),
      ('global_rota_monitoramento','INSERT','public.global_driver_has_permission(''rotaIntegrada.track'')'),
      ('global_rota_monitoramento','UPDATE','public.global_driver_has_permission(''rotaIntegrada.track'')'),
      ('global_rota_monitoramento','DELETE','public.global_driver_has_permission(''entregas.delete'')'),
      ('global_driver_location_latest','SELECT','(public.global_driver_has_permission(''monitoramento.view_gps'') OR public.global_driver_has_permission(''gdMonitor.view_gps''))'),
      ('global_driver_location_latest','INSERT','public.global_driver_has_permission(''rotaIntegrada.track'')'),
      ('global_driver_location_latest','UPDATE','public.global_driver_has_permission(''rotaIntegrada.track'')'),
      ('global_driver_location_samples','SELECT','(public.global_driver_has_permission(''monitoramento.view_history'') OR public.global_driver_has_permission(''gdMonitor.view_history''))'),
      ('global_driver_location_samples','INSERT','public.global_driver_has_permission(''rotaIntegrada.track'')'),
      ('global_driver_location_sessions','SELECT','(public.global_driver_has_permission(''monitoramento.view_history'') OR public.global_driver_has_permission(''gdMonitor.view_history''))'),
      ('global_driver_location_sessions','INSERT','public.global_driver_has_permission(''rotaIntegrada.track'')'),
      ('global_driver_location_sessions','UPDATE','public.global_driver_has_permission(''rotaIntegrada.track'')'),
      ('global_driver_logout_audit','SELECT','public.global_driver_has_permission(''gdMonitor.view_history'')'),
      ('global_driver_logout_audit','INSERT','public.global_driver_has_permission(''rotaIntegrada.track'')'),
      ('global_driver_native_pilot_access_audit','SELECT','public.global_driver_has_permission(''config.manage_pilot'')'),
      ('global_driver_operational_settings','SELECT','public.global_driver_has_permission(''config.view'')'),
      ('global_driver_operational_settings','INSERT','public.global_driver_has_permission(''config.edit'')'),
      ('global_driver_operational_settings','UPDATE','public.global_driver_has_permission(''config.edit'')'),
      ('global_driver_push_tokens','SELECT','false'),
      ('global_driver_push_tokens','INSERT','(user_id = auth.uid() AND public.global_driver_has_permission(''rotaIntegrada.receive_notifications''))'),
      ('global_driver_push_tokens','UPDATE','(user_id = auth.uid() AND public.global_driver_has_permission(''rotaIntegrada.receive_notifications''))'),
      ('global_driver_push_tokens','DELETE','(user_id = auth.uid() AND public.global_driver_has_permission(''rotaIntegrada.receive_notifications''))')
    ) AS policy_map(table_name, command_name, predicate)
  LOOP
    v_policy_name := 'gdp_' || r.table_name || '_' || lower(r.command_name);
    EXECUTE format('DROP POLICY IF EXISTS %I ON public.%I', v_policy_name, r.table_name);
    IF r.command_name IN ('SELECT','DELETE') THEN
      v_clause := format('USING (%s)', r.predicate);
    ELSIF r.command_name = 'INSERT' THEN
      v_clause := format('WITH CHECK (%s)', r.predicate);
    ELSE
      v_clause := format('USING (%s) WITH CHECK (%s)', r.predicate, r.predicate);
    END IF;
    EXECUTE format('CREATE POLICY %I ON public.%I AS RESTRICTIVE FOR %s TO authenticated %s',
      v_policy_name, r.table_name, r.command_name, v_clause);
  END LOOP;
END;
$$;

-- Manifest mutations are performed by the permission-checked Edge Function or the
-- audited draft-deletion RPC, never by direct authenticated table writes.
REVOKE INSERT, UPDATE, DELETE ON TABLE
  public.global_manifestos, public.global_manifesto_paradas,
  public.global_manifesto_entregas, public.global_manifesto_restricoes,
  public.global_manifesto_rotas, public.global_manifesto_alteracoes
  FROM PUBLIC, anon, authenticated;

-- The driver completion flow may update only completion/evidence fields. It cannot
-- rewrite NF, recipient, address, assignment, or other operational identity fields.
REVOKE UPDATE ON TABLE public.global_entregas FROM PUBLIC, anon, authenticated;
REVOKE DELETE ON TABLE public.global_entregas FROM PUBLIC, anon, authenticated;
GRANT UPDATE (recebedor_nome, recebedor_documento, recebedor_funcao, observacoes,
              latitude, longitude, precisao_gps, foto_path, foto_comprovante_path,
              confirmado, entregue_em, status)
  ON TABLE public.global_entregas TO authenticated;
REVOKE ALL ON TABLE public.global_driver_push_tokens FROM PUBLIC, anon, authenticated;

CREATE OR REPLACE FUNCTION public.global_driver_guard_entrega_update()
RETURNS trigger
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = pg_catalog, public, auth, pg_temp
AS $$
DECLARE
  v_actor uuid := auth.uid();
  v_operational_changed boolean;
  v_completion_changed boolean;
  v_photo_changed boolean;
BEGIN
  -- Trusted service-role Edge operations apply their own action-specific gates.
  IF v_actor IS NULL THEN RETURN NEW; END IF;

  v_operational_changed := ROW(
    OLD.motorista_id, OLD.motorista_nome, OLD.numero_nf, OLD.serie, OLD.chave_acesso,
    OLD.destinatario, OLD.endereco_entrega, OLD.cidade, OLD.uf, OLD.pdf_path
  ) IS DISTINCT FROM ROW(
    NEW.motorista_id, NEW.motorista_nome, NEW.numero_nf, NEW.serie, NEW.chave_acesso,
    NEW.destinatario, NEW.endereco_entrega, NEW.cidade, NEW.uf, NEW.pdf_path
  );
  v_completion_changed := ROW(
    OLD.recebedor_nome, OLD.recebedor_documento, OLD.recebedor_funcao, OLD.observacoes,
    OLD.latitude, OLD.longitude, OLD.precisao_gps, OLD.confirmado, OLD.entregue_em, OLD.status
  ) IS DISTINCT FROM ROW(
    NEW.recebedor_nome, NEW.recebedor_documento, NEW.recebedor_funcao, NEW.observacoes,
    NEW.latitude, NEW.longitude, NEW.precisao_gps, NEW.confirmado, NEW.entregue_em, NEW.status
  );
  v_photo_changed := ROW(OLD.foto_path, OLD.foto_comprovante_path)
    IS DISTINCT FROM ROW(NEW.foto_path, NEW.foto_comprovante_path);

  IF OLD.assinatura_path IS DISTINCT FROM NEW.assinatura_path THEN
    RAISE EXCEPTION 'Assinaturas históricas não podem ser alteradas pelo cliente' USING ERRCODE = '42501';
  END IF;
  IF v_operational_changed THEN
    RAISE EXCEPTION 'Edição operacional de entregas não está disponível por escrita direta' USING ERRCODE = '42501';
  END IF;
  IF v_completion_changed AND NOT public.global_driver_has_permission('entregas.complete') THEN
    RAISE EXCEPTION 'Permissão de baixa necessária' USING ERRCODE = '42501';
  END IF;
  IF v_photo_changed AND NOT public.global_driver_has_permission('entregas.upload_proof') THEN
    RAISE EXCEPTION 'Permissão de envio de evidências necessária' USING ERRCODE = '42501';
  END IF;
  RETURN NEW;
END;
$$;
REVOKE ALL ON FUNCTION public.global_driver_guard_entrega_update() FROM PUBLIC, anon, authenticated, service_role;
CREATE TRIGGER global_driver_entregas_update_permission_guard
  BEFORE UPDATE ON public.global_entregas
  FOR EACH ROW EXECUTE FUNCTION public.global_driver_guard_entrega_update();

-- Storage guards apply only to Global Driver's private bucket; other applications/buckets
-- receive TRUE from this policy term and keep their existing policy behavior unchanged.
CREATE POLICY global_driver_matrix_storage_select
  ON storage.objects AS RESTRICTIVE FOR SELECT TO authenticated
  USING (bucket_id <> 'global-entregas' OR (
    (name ~* '^[0-9a-f-]{36}/[0-9a-f-]{36}/foto_(local|comprovante)_[A-Za-z0-9._-]+\.(jpe?g|png|webp|heic)$'
      AND EXISTS (
        SELECT 1 FROM public.global_entregas e
        WHERE (e.foto_path = storage.objects.name OR e.foto_comprovante_path = storage.objects.name)
          AND ((e.motorista_id = auth.uid() AND public.global_driver_has_permission('entregas.view_proof'))
            OR (public.global_manifesto_admin_ativo() AND public.global_driver_has_permission('entregas.view_proof')))
      )) OR
    (EXISTS (
      SELECT 1 FROM public.global_entregas e
      WHERE e.assinatura_path = storage.objects.name
        AND ((e.motorista_id = auth.uid() AND public.global_driver_has_permission('entregas.view_proof'))
          OR (public.global_manifesto_admin_ativo() AND public.global_driver_has_permission('entregas.view_proof')))
    )) OR
    (name ~* '^programadas/[0-9a-f-]{36}/nota_[A-Za-z0-9._-]+\.pdf$'
      AND EXISTS (
        SELECT 1 FROM public.global_entregas e
        WHERE e.pdf_path = storage.objects.name
          AND ((e.motorista_id = auth.uid() AND public.global_driver_has_permission('entregas.view'))
            OR (public.global_manifesto_admin_ativo() AND public.global_driver_has_permission('manifestos.view')))
      )) OR
    (name ~ '^manifestos/[0-9a-fA-F-]{36}/[a-f0-9]{64}\.pdf$'
      AND public.global_manifesto_admin_ativo()
      AND public.global_driver_has_permission('manifestos.view'))
  ));
CREATE POLICY global_driver_matrix_storage_insert
  ON storage.objects AS RESTRICTIVE FOR INSERT TO authenticated
  WITH CHECK (bucket_id <> 'global-entregas' OR (
    (name ~* '^[0-9a-f-]{36}/[0-9a-f-]{36}/foto_(local|comprovante)_[A-Za-z0-9._-]+\.(jpe?g|png|webp|heic)$'
      AND (storage.foldername(name))[1] = auth.uid()::text
      AND public.global_driver_has_permission('entregas.upload_proof')) OR
    (name ~* '^programadas/[0-9a-f-]{36}/nota_[A-Za-z0-9._-]+\.pdf$'
      AND public.global_manifesto_admin_ativo()
      AND public.global_driver_has_permission('nova.create')
      AND public.global_driver_has_permission('nova.import_pdf')) OR
    (name ~ '^manifestos/[0-9a-fA-F-]{36}/[a-f0-9]{64}\.pdf$'
      AND public.global_manifesto_admin_ativo()
      AND public.global_driver_has_permission('manifestos.import_pdf'))
  ));
CREATE POLICY global_driver_matrix_storage_update
  ON storage.objects AS RESTRICTIVE FOR UPDATE TO authenticated
  USING (bucket_id <> 'global-entregas')
  WITH CHECK (bucket_id <> 'global-entregas');
CREATE POLICY global_driver_matrix_storage_delete
  ON storage.objects AS RESTRICTIVE FOR DELETE TO authenticated
  USING (bucket_id <> 'global-entregas' OR (
    name ~ '^manifestos/[0-9a-fA-F-]{36}/[a-f0-9]{64}\.pdf$'
    AND public.global_manifesto_admin_ativo()
    AND public.global_driver_has_permission('manifestos.delete_draft')
  ));

-- The only Global Driver RPCs directly called by the browser remain admin-only, and
-- now additionally require the explicit action permission. Other mutation RPCs remain
-- server/service-role only and are gated by their Edge Function.
CREATE OR REPLACE FUNCTION public.global_manifesto_excluir_rascunho(p_manifesto uuid)
RETURNS jsonb
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = pg_catalog, public, auth, pg_temp
AS $$
DECLARE
  v_manifest public.global_manifestos%ROWTYPE;
  v_actor_id uuid;
  v_actor_name text;
  v_audit_id uuid;
  v_restricoes_snapshot jsonb;
BEGIN
  v_actor_id := auth.uid();
  IF v_actor_id IS NULL OR NOT public.global_manifesto_admin_ativo() OR NOT public.global_driver_has_permission('manifestos.delete_draft') THEN
    RAISE EXCEPTION 'Somente administrador autorizado pode excluir rascunho' USING ERRCODE = '42501';
  END IF;

  SELECT * INTO v_manifest FROM public.global_manifestos WHERE id = p_manifesto FOR UPDATE;
  IF NOT FOUND THEN RAISE EXCEPTION 'Manifesto não encontrado' USING ERRCODE = 'P0002'; END IF;
  PERFORM 1 FROM public.global_manifesto_entregas i WHERE i.manifesto_id = p_manifesto FOR UPDATE;
  PERFORM 1 FROM public.global_manifesto_paradas p WHERE p.manifesto_id = p_manifesto FOR UPDATE;
  PERFORM 1 FROM public.global_manifesto_restricoes r WHERE r.manifesto_id = p_manifesto FOR UPDATE;
  IF v_manifest.status <> 'draft'
     OR v_manifest.liberado_em IS NOT NULL OR v_manifest.iniciado_em IS NOT NULL
     OR v_manifest.entregas_total <> 0 OR v_manifest.entregas_concluidas <> 0
     OR v_manifest.versao_rota <> 0
     OR v_manifest.hash_pdf !~ '^[a-f0-9]{64}$'
     OR v_manifest.caminho_pdf IS DISTINCT FROM ('manifestos/' || p_manifesto::text || '/' || v_manifest.hash_pdf || '.pdf')
     OR EXISTS (SELECT 1 FROM public.global_manifesto_entregas i WHERE i.manifesto_id = p_manifesto AND i.entrega_id IS NOT NULL)
     OR EXISTS (SELECT 1 FROM public.global_manifesto_rotas r WHERE r.manifesto_id = p_manifesto)
     OR EXISTS (SELECT 1 FROM public.global_manifesto_alteracoes c WHERE c.manifesto_id = p_manifesto)
     OR EXISTS (SELECT 1 FROM public.global_manifesto_rota_auditoria a WHERE a.manifesto_id = p_manifesto) THEN
    RAISE EXCEPTION 'Rascunho possui vínculo operacional, rota ou alteração auditada' USING ERRCODE = 'P0001';
  END IF;
  SELECT coalesce(jsonb_agg(to_jsonb(r)), '[]'::jsonb) INTO v_restricoes_snapshot
  FROM public.global_manifesto_restricoes r WHERE r.manifesto_id = p_manifesto;
  SELECT coalesce(nullif(btrim(u.nome), ''), nullif(btrim(u.email), ''), v_actor_id::text) INTO v_actor_name
  FROM public.global_entrega_usuarios u WHERE u.user_id = v_actor_id;
  INSERT INTO public.global_manifesto_exclusoes_auditoria
    (manifesto_id, numero_manifesto, hash_pdf, caminho_pdf, ator_id, ator_nome, restricoes_snapshot)
  VALUES (v_manifest.id, v_manifest.numero_manifesto, v_manifest.hash_pdf, v_manifest.caminho_pdf,
          v_actor_id, coalesce(v_actor_name, v_actor_id::text), v_restricoes_snapshot)
  RETURNING id INTO v_audit_id;
  DELETE FROM public.global_manifesto_restricoes WHERE manifesto_id = p_manifesto;
  DELETE FROM public.global_manifesto_entregas WHERE manifesto_id = p_manifesto;
  DELETE FROM public.global_manifesto_paradas WHERE manifesto_id = p_manifesto;
  DELETE FROM public.global_manifestos WHERE id = p_manifesto;
  IF NOT FOUND THEN RAISE EXCEPTION 'Manifesto mudou durante a exclusão' USING ERRCODE = 'P0001'; END IF;
  RETURN jsonb_build_object('audit_id', v_audit_id, 'numero_manifesto', v_manifest.numero_manifesto, 'pdf_path', v_manifest.caminho_pdf);
END;
$$;
REVOKE ALL ON FUNCTION public.global_manifesto_excluir_rascunho(uuid) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.global_manifesto_excluir_rascunho(uuid) TO authenticated, service_role;

CREATE OR REPLACE FUNCTION public.global_manifesto_marcar_pdf_excluido(p_audit_id uuid)
RETURNS boolean
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = pg_catalog, public, auth, pg_temp
AS $$
DECLARE
  v_actor_id uuid;
  v_rows integer;
BEGIN
  v_actor_id := auth.uid();
  IF v_actor_id IS NULL OR NOT public.global_manifesto_admin_ativo() OR NOT public.global_driver_has_permission('manifestos.delete_draft') THEN
    RAISE EXCEPTION 'Somente administrador autorizado pode concluir a limpeza do PDF' USING ERRCODE = '42501';
  END IF;
  UPDATE public.global_manifesto_exclusoes_auditoria
  SET pdf_cleanup_pending = false
  WHERE id = p_audit_id AND pdf_cleanup_pending = true
    AND NOT EXISTS (
      SELECT 1 FROM storage.objects o
      WHERE o.bucket_id = 'global-entregas'
        AND o.name = global_manifesto_exclusoes_auditoria.caminho_pdf
    );
  GET DIAGNOSTICS v_rows = ROW_COUNT;
  IF v_rows <> 1 THEN RAISE EXCEPTION 'Auditoria de limpeza não encontrada ou já concluída' USING ERRCODE = 'P0002'; END IF;
  RETURN true;
END;
$$;
REVOKE ALL ON FUNCTION public.global_manifesto_marcar_pdf_excluido(uuid) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.global_manifesto_marcar_pdf_excluido(uuid) TO authenticated, service_role;

COMMIT;
