-- Rollback for 20261217020000_global_driver_provisional_appointment_release_admin_bypass.sql
-- Before running: deploy the saved global-manifestos v16 bundle and restore the previous frontend.
-- This script changes functions only. It does not delete or modify operational rows.

CREATE OR REPLACE FUNCTION public.global_driver_user_has_permission(p_user_id uuid, p_permission_code text)
RETURNS boolean
LANGUAGE sql
STABLE
SECURITY DEFINER
SET search_path TO 'pg_catalog', 'public', 'auth', 'pg_temp'
AS $function$
  SELECT p_user_id IS NOT NULL AND EXISTS (
    SELECT 1
      FROM public.global_entrega_usuarios u
      JOIN public.global_driver_permission_catalog c
        ON c.permission_code = p_permission_code AND c.enabled = true
     WHERE u.user_id = p_user_id AND u.ativo = true
       AND (
         u.perfil = 'admin'
         OR (u.perfil = 'motorista' AND p_permission_code = ANY(ARRAY[
           'entregas.view','entregas.complete','entregas.upload_proof','entregas.view_proof',
           'rotaIntegrada.view','rotaIntegrada.start','rotaIntegrada.pause',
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
$function$;

CREATE OR REPLACE FUNCTION public.global_driver_has_permission(p_permission_code text)
RETURNS boolean
LANGUAGE sql
STABLE
SECURITY DEFINER
SET search_path TO 'pg_catalog', 'public', 'auth', 'pg_temp'
AS $function$
  SELECT auth.uid() IS NOT NULL AND public.global_driver_user_has_permission(auth.uid(), p_permission_code);
$function$;

DO $rollback$
DECLARE
  v_def text;
  v_old text;
  v_new text;
BEGIN
  v_def := pg_get_functiondef('public.global_manifesto_aplicar_rota(uuid,uuid,jsonb)'::regprocedure);
  v_old := $new$SELECT EXISTS (SELECT 1 FROM public.global_entrega_usuarios u WHERE u.user_id = p_ator AND u.perfil = 'admin' AND u.ativo = true) INTO v_actor_admin;$new$;
  v_new := $old$SELECT EXISTS (SELECT 1 FROM public.global_entrega_usuarios u WHERE u.user_id = p_ator AND u.perfil = 'admin' AND u.ativo = true
    AND public.global_driver_user_has_permission(p_ator, 'manifestos.edit')) INTO v_actor_admin;$old$;
  IF position(v_old IN v_def) = 0 THEN RAISE EXCEPTION 'Rollback interrompido: gate ADMIN inesperado em global_manifesto_aplicar_rota'; END IF;
  v_def := replace(v_def, v_old, v_new);
  v_old := $new$IF v_source = 'manual_review' THEN
    IF v_manifesto.status NOT IN ('draft','planned') OR NOT (
      v_actor_admin OR (v_actor_planner AND p_rota->'metrics'->>'unresolved_appointment_release' = 'true'
        AND CASE WHEN coalesce(p_rota->'metrics'->>'unlinked_appointment_count','') ~ '^[1-9][0-9]?$'
          THEN public.global_manifesto_provisional_appointment_count(p_manifesto) = (p_rota->'metrics'->>'unlinked_appointment_count')::integer
          ELSE false END)
    ) THEN RAISE EXCEPTION 'Rota provisória exige ADMIN ou exceção de agendamento documentada em manifesto não liberado'; END IF;$new$;
  v_new := $old$IF v_source = 'manual_review' THEN
    IF NOT v_actor_admin OR v_manifesto.status NOT IN ('draft','planned') THEN
      RAISE EXCEPTION 'Rota provisória exige administrador em manifesto ainda não liberado';
    END IF;$old$;
  IF position(v_old IN v_def) = 0 THEN RAISE EXCEPTION 'Rollback interrompido: gate manual_review inesperado em global_manifesto_aplicar_rota'; END IF;
  v_def := replace(v_def, v_old, v_new);
  EXECUTE v_def;

  v_def := pg_get_functiondef('public.global_manifesto_planejar(uuid,uuid,jsonb)'::regprocedure);
  v_old := $new$SELECT EXISTS (SELECT 1 FROM public.global_entrega_usuarios u WHERE u.user_id = p_ator AND u.perfil = 'admin' AND u.ativo = true) INTO v_actor_admin;$new$;
  v_new := $old$SELECT EXISTS (SELECT 1 FROM public.global_entrega_usuarios u WHERE u.user_id = p_ator AND u.perfil = 'admin' AND u.ativo = true
    AND public.global_driver_user_has_permission(p_ator, 'manifestos.edit')) INTO v_actor_admin;$old$;
  IF position(v_old IN v_def) = 0 THEN RAISE EXCEPTION 'Rollback interrompido: gate ADMIN inesperado em global_manifesto_planejar'; END IF;
  v_def := replace(v_def, v_old, v_new);
  v_old := $new$IF EXISTS (SELECT 1 FROM public.global_manifesto_restricoes r WHERE r.manifesto_id = p_manifesto AND r.obrigatoria AND
      (r.associacao_status NOT IN ('confirmed','matched_from_document','not_applicable') OR
       (r.escopo IN ('order','all_except_order') AND r.manifesto_entrega_id IS NULL)))
     AND NOT (p_rota->>'source' = 'manual_review' AND p_rota->'metrics'->>'unresolved_appointment_release' = 'true'
       AND CASE WHEN coalesce(p_rota->'metrics'->>'unlinked_appointment_count','') ~ '^[1-9][0-9]?$'
         THEN public.global_manifesto_provisional_appointment_count(p_manifesto) = (p_rota->'metrics'->>'unlinked_appointment_count')::integer
         ELSE false END) THEN
    RAISE EXCEPTION 'Há restrição obrigatória sem associação ou confirmação';
  END IF;$new$;
  v_new := $old$IF EXISTS (SELECT 1 FROM public.global_manifesto_restricoes r WHERE r.manifesto_id = p_manifesto AND r.obrigatoria AND
      (r.associacao_status NOT IN ('confirmed','matched_from_document','not_applicable') OR
       (r.escopo IN ('order','all_except_order') AND r.manifesto_entrega_id IS NULL))) THEN
    RAISE EXCEPTION 'Há restrição obrigatória sem associação ou confirmação';
  END IF;$old$;
  IF position(v_old IN v_def) = 0 THEN RAISE EXCEPTION 'Rollback interrompido: gate de restrições inesperado em global_manifesto_planejar'; END IF;
  v_def := replace(v_def, v_old, v_new);
  v_old := $new$jsonb_build_object('route_id',v_route_id,'source',p_rota->>'source',
                             'traffic_aware',coalesce((p_rota->>'traffic_aware')::boolean,false),
                             'validation_status',p_rota->>'validation_status',
                             'provisional',coalesce((p_rota->>'provisional')::boolean,false),
                             'recalculation',v_manifest.status='released',
                             'unresolved_appointment_release',coalesce((p_rota->'metrics'->>'unresolved_appointment_release')::boolean,false),
                             'unlinked_appointment_count',coalesce((p_rota->'metrics'->>'unlinked_appointment_count')::integer,0))$new$;
  v_new := $old$jsonb_build_object('route_id',v_route_id,'source',p_rota->>'source',
                             'traffic_aware',coalesce((p_rota->>'traffic_aware')::boolean,false),
                             'validation_status',p_rota->>'validation_status',
                             'provisional',coalesce((p_rota->>'provisional')::boolean,false),
                             'recalculation',v_manifest.status='released')$old$;
  IF position(v_old IN v_def) = 0 THEN RAISE EXCEPTION 'Rollback interrompido: auditoria de planejamento inesperada'; END IF;
  v_def := replace(v_def, v_old, v_new);
  EXECUTE v_def;

  v_def := pg_get_functiondef('public.global_manifesto_liberar(uuid,uuid,uuid)'::regprocedure);
  v_old := $new$SELECT EXISTS (SELECT 1 FROM public.global_entrega_usuarios u WHERE u.user_id = p_ator AND u.perfil = 'admin' AND u.ativo = true) INTO v_actor_admin;$new$;
  v_new := $old$SELECT EXISTS (SELECT 1 FROM public.global_entrega_usuarios u WHERE u.user_id = p_ator AND u.perfil = 'admin' AND u.ativo = true
    AND public.global_driver_user_has_permission(p_ator, 'manifestos.release')) INTO v_actor_admin;$old$;
  IF position(v_old IN v_def) = 0 THEN RAISE EXCEPTION 'Rollback interrompido: gate ADMIN inesperado em global_manifesto_liberar'; END IF;
  v_def := replace(v_def, v_old, v_new);
  v_old := $new$IF v_route.fonte = 'manual_review' THEN
    IF NOT v_actor_admin AND NOT (v_actor_planner
      AND v_route.metricas->>'unresolved_appointment_release' = 'true'
      AND CASE WHEN coalesce(v_route.metricas->>'unlinked_appointment_count','') ~ '^[1-9][0-9]?$'
        THEN public.global_manifesto_provisional_appointment_count(p_manifesto) = (v_route.metricas->>'unlinked_appointment_count')::integer
        ELSE false END) THEN
      RAISE EXCEPTION 'Rota provisória exige ADMIN ou exceção de agendamento documentada' USING ERRCODE = '42501';
    END IF;$new$;
  v_new := $old$IF v_route.fonte = 'manual_review' THEN
    IF NOT v_actor_admin THEN
      RAISE EXCEPTION 'Rota provisória pendente de revisão exige liberação administrativa' USING ERRCODE = '42501';
    END IF;$old$;
  IF position(v_old IN v_def) = 0 THEN RAISE EXCEPTION 'Rollback interrompido: gate manual_review inesperado em global_manifesto_liberar'; END IF;
  v_def := replace(v_def, v_old, v_new);
  v_old := $new$IF EXISTS (SELECT 1 FROM public.global_manifesto_restricoes r WHERE r.manifesto_id = p_manifesto AND r.obrigatoria AND (r.associacao_status NOT IN ('confirmed','matched_from_document','not_applicable') OR (r.escopo IN ('order','all_except_order') AND r.manifesto_entrega_id IS NULL)))
    AND NOT (v_route.fonte = 'manual_review' AND v_route.metricas->>'unresolved_appointment_release' = 'true'
      AND CASE WHEN coalesce(v_route.metricas->>'unlinked_appointment_count','') ~ '^[1-9][0-9]?$'
        THEN public.global_manifesto_provisional_appointment_count(p_manifesto) = (v_route.metricas->>'unlinked_appointment_count')::integer
        ELSE false END) THEN RAISE EXCEPTION 'Há restrição obrigatória pendente'; END IF;$new$;
  v_new := $old$IF EXISTS (SELECT 1 FROM public.global_manifesto_restricoes r WHERE r.manifesto_id = p_manifesto AND r.obrigatoria AND (r.associacao_status NOT IN ('confirmed','matched_from_document','not_applicable') OR (r.escopo IN ('order','all_except_order') AND r.manifesto_entrega_id IS NULL))) THEN RAISE EXCEPTION 'Há restrição obrigatória pendente'; END IF;$old$;
  IF position(v_old IN v_def) = 0 THEN RAISE EXCEPTION 'Rollback interrompido: gate de restrições inesperado em global_manifesto_liberar'; END IF;
  v_def := replace(v_def, v_old, v_new);
  v_old := $new$jsonb_build_object('route_id',v_route.id,'route_version',v_route.versao,'invoice_count',v_count,
                             'source',v_route.fonte,'validation_status',v_route.metricas->>'validation_status',
                             'provisional',coalesce((v_route.metricas->>'provisional')::boolean,false),
                             'unresolved_appointment_release',coalesce((v_route.metricas->>'unresolved_appointment_release')::boolean,false),
                             'unlinked_appointment_count',coalesce((v_route.metricas->>'unlinked_appointment_count')::integer,0))$new$;
  v_new := $old$jsonb_build_object('route_id',v_route.id,'route_version',v_route.versao,'invoice_count',v_count,
                             'source',v_route.fonte,'validation_status',v_route.metricas->>'validation_status',
                             'provisional',coalesce((v_route.metricas->>'provisional')::boolean,false))$old$;
  IF position(v_old IN v_def) = 0 THEN RAISE EXCEPTION 'Rollback interrompido: auditoria de liberação inesperada'; END IF;
  v_def := replace(v_def, v_old, v_new);
  EXECUTE v_def;
END;
$rollback$;

DROP FUNCTION public.global_manifesto_provisional_appointment_count(uuid);
