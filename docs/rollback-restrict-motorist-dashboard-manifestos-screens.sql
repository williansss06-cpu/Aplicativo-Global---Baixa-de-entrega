-- Rollback for migration 20261217005227_restrict_motorist_dashboard_manifestos_screens.
-- Restores the previously active 17-code Motorista allowlist and creation defaults.
-- Existing permission rows are untouched by both forward migration and rollback.

CREATE OR REPLACE FUNCTION public.global_driver_user_has_permission(
  p_user_id uuid,
  p_permission_code text
) RETURNS boolean
LANGUAGE sql
STABLE
SECURITY DEFINER
SET search_path = pg_catalog, public, auth, pg_temp
AS $$
  SELECT p_user_id IS NOT NULL AND EXISTS (
    SELECT 1
      FROM public.global_entrega_usuarios u
      JOIN public.global_driver_permission_catalog c
        ON c.permission_code = p_permission_code AND c.enabled = true
     WHERE u.user_id = p_user_id AND u.ativo = true
       AND (
         u.perfil = 'admin'
         OR (u.perfil = 'motorista' AND p_permission_code = ANY(ARRAY[
           'dashboard.view','entregas.view','entregas.complete','entregas.upload_proof','entregas.view_proof',
           'manifestos.view','rotaIntegrada.view','rotaIntegrada.start','rotaIntegrada.pause',
           'rotaIntegrada.complete','rotaIntegrada.reorder','rotaIntegrada.navigate',
           'rotaIntegrada.delivery_attempt','rotaIntegrada.send_message','rotaIntegrada.read_messages',
           'rotaIntegrada.track','rotaIntegrada.receive_notifications'
         ]))
         OR (u.perfil NOT IN ('admin','motorista') AND EXISTS (
           SELECT 1 FROM public.global_driver_user_permissions p
            WHERE p.user_id = u.user_id AND p.permission_code = p_permission_code
         ))
       )
  );
$$;

CREATE OR REPLACE FUNCTION public.global_driver_create_motorist_for_operator(
  p_actor uuid,
  p_user uuid,
  p_name text,
  p_email text,
  p_plate text
) RETURNS void
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = pg_catalog, public, auth, pg_temp
AS $$
DECLARE
  v_codes text[] := ARRAY[
    'dashboard.view',
    'entregas.view',
    'entregas.complete',
    'entregas.upload_proof',
    'entregas.view_proof',
    'manifestos.view',
    'rotaIntegrada.view',
    'rotaIntegrada.start',
    'rotaIntegrada.pause',
    'rotaIntegrada.complete',
    'rotaIntegrada.reorder',
    'rotaIntegrada.navigate',
    'rotaIntegrada.delivery_attempt',
    'rotaIntegrada.send_message',
    'rotaIntegrada.read_messages',
    'rotaIntegrada.track',
    'rotaIntegrada.receive_notifications'
  ]::text[];
BEGIN
  IF p_actor IS NULL OR NOT EXISTS (
    SELECT 1
    FROM public.global_entrega_usuarios u
    WHERE u.user_id = p_actor
      AND u.perfil = 'rastreamento'
      AND u.ativo IS TRUE
  ) THEN
    RAISE EXCEPTION 'Operador Rastreamento ativo é obrigatório' USING ERRCODE = '42501';
  END IF;

  IF NOT public.global_driver_user_has_permission(p_actor, 'motoristas.view')
     OR NOT public.global_driver_user_has_permission(p_actor, 'motoristas.create') THEN
    RAISE EXCEPTION 'Permissões de visualização e cadastro de Motoristas são obrigatórias' USING ERRCODE = '42501';
  END IF;

  IF p_user IS NULL OR p_user = p_actor
     OR btrim(COALESCE(p_name, '')) = ''
     OR position('@' in lower(COALESCE(p_email, ''))) < 2 THEN
    RAISE EXCEPTION 'Dados do perfil Motorista inválidos' USING ERRCODE = '22023';
  END IF;

  v_codes := public.global_driver_validate_permission_codes(v_codes);

  INSERT INTO public.global_entrega_usuarios
    (user_id, nome, email, perfil, placa, ativo, telas_acesso)
  VALUES
    (p_user, btrim(p_name), lower(btrim(p_email)), 'motorista',
     NULLIF(upper(btrim(COALESCE(p_plate, ''))), ''), true, '{}'::text[]);

  INSERT INTO public.global_driver_user_permissions (user_id, permission_code, granted_by)
  SELECT p_user, code, p_actor FROM unnest(v_codes) AS code;

  INSERT INTO public.global_usuario_acessos_auditoria
    (usuario_id, ator_id, acao, telas_anteriores, telas_novas)
  VALUES (p_user, p_actor, 'usuario_criado', '{}'::text[], '{}'::text[]);

  INSERT INTO public.global_driver_permission_audit
    (actor_user_id, target_user_id, event, before_permissions, after_permissions)
  VALUES (p_actor, p_user, 'user_created', '{}'::text[], v_codes);
END;
$$;
