-- Global Driver only: safe provisional release for a strictly unresolved appointment,
-- plus an explicit active-ADMIN permission bypass. No rows are changed by this migration.
-- The RPC bodies are patched in place from their current production definitions so
-- all unrelated delivery, duplicate, driver, checklist, sequence and audit logic stays intact.

CREATE OR REPLACE FUNCTION public.global_manifesto_provisional_appointment_count(p_manifesto uuid)
RETURNS integer
LANGUAGE plpgsql
STABLE
SECURITY DEFINER
SET search_path TO 'pg_catalog', 'public', 'auth', 'pg_temp'
AS $function$
DECLARE
  v_restriction record;
  v_rule jsonb;
  v_reference text;
  v_evidence text;
  v_at_local text;
  v_at timestamp without time zone;
  v_count integer := 0;
BEGIN
  IF p_manifesto IS NULL THEN RETURN -1; END IF;

  FOR v_restriction IN
    SELECT r.tipo, r.escopo, r.obrigatoria, r.associacao_status, r.manifesto_entrega_id,
           r.referencia_pedido, r.regra, r.evidencia_original
      FROM public.global_manifesto_restricoes r
     WHERE r.manifesto_id = p_manifesto AND r.obrigatoria = true
  LOOP
    IF v_restriction.tipo = 'appointment'
       AND v_restriction.escopo = 'unresolved'
       AND v_restriction.associacao_status = 'unresolved'
       AND v_restriction.manifesto_entrega_id IS NULL THEN
      v_rule := coalesce(v_restriction.regra, '{}'::jsonb);
      v_reference := coalesce(nullif(btrim(v_restriction.referencia_pedido),''), nullif(btrim(v_rule->>'reference'),''),
        nullif(btrim(v_rule->>'order_number'),''), nullif(btrim(v_rule->'rule'->>'reference'),''), nullif(btrim(v_rule->'rule'->>'order_number'),''));
      v_evidence := coalesce(nullif(btrim(v_restriction.evidencia_original),''), nullif(btrim(v_rule->>'original_text'),''), nullif(btrim(v_rule->'rule'->>'original_text'),''));
      v_at_local := coalesce(nullif(v_rule->>'at_local',''), nullif(v_rule->'rule'->>'at_local',''),
        CASE WHEN coalesce(v_rule->>'date', v_rule->'rule'->>'date') IS NOT NULL
               AND coalesce(v_rule->>'time', v_rule->'rule'->>'time') IS NOT NULL
          THEN coalesce(v_rule->>'date', v_rule->'rule'->>'date') || 'T' || coalesce(v_rule->>'time', v_rule->'rule'->>'time')
          ELSE NULL END);
      IF v_reference IS NULL OR v_evidence IS NULL OR v_at_local IS NULL
         OR position(lower(v_reference) IN lower(v_evidence)) = 0
         OR v_at_local !~ '^\d{4}-\d{2}-\d{2}T([01]\d|2[0-3]):[0-5]\d(:[0-5]\d)?$' THEN
        RETURN -1;
      END IF;
      BEGIN
        v_at := v_at_local::timestamp without time zone;
      EXCEPTION WHEN others THEN
        RETURN -1;
      END;
      v_count := v_count + 1;
      CONTINUE;
    END IF;

    IF v_restriction.tipo = 'appointment' THEN
      IF coalesce(v_restriction.escopo,'') <> 'order'
         OR coalesce(v_restriction.associacao_status,'') NOT IN ('confirmed','matched_from_document')
         OR v_restriction.manifesto_entrega_id IS NULL THEN RETURN -1; END IF;
    ELSIF v_restriction.tipo = 'deadline' THEN
      IF NOT ((coalesce(v_restriction.escopo,'') = 'manifesto' AND coalesce(v_restriction.associacao_status,'') = 'matched_from_document' AND v_restriction.manifesto_entrega_id IS NULL)
           OR (coalesce(v_restriction.escopo,'') = 'all_except_order' AND coalesce(v_restriction.associacao_status,'') IN ('confirmed','matched_from_document') AND v_restriction.manifesto_entrega_id IS NOT NULL)) THEN RETURN -1; END IF;
    ELSE
      IF coalesce(v_restriction.escopo,'') <> 'manifesto'
         OR coalesce(v_restriction.associacao_status,'') NOT IN ('confirmed','matched_from_document','not_applicable') THEN RETURN -1; END IF;
    END IF;
  END LOOP;

  RETURN v_count;
END;
$function$;

REVOKE ALL ON FUNCTION public.global_manifesto_provisional_appointment_count(uuid) FROM PUBLIC, anon, authenticated, service_role;

-- ADMIN bypasses per-user grants and catalog enablement; Motorista defaults and
-- individual grants for every other profile retain the existing behavior.
CREATE OR REPLACE FUNCTION public.global_driver_user_has_permission(p_user_id uuid, p_permission_code text)
RETURNS boolean
LANGUAGE sql
STABLE
SECURITY DEFINER
SET search_path TO 'pg_catalog', 'public', 'auth', 'pg_temp'
AS $function$
  SELECT p_user_id IS NOT NULL AND (
    EXISTS (SELECT 1 FROM public.global_entrega_usuarios u WHERE u.user_id = p_user_id AND u.ativo = true AND u.perfil = 'admin')
    OR EXISTS (
      SELECT 1 FROM public.global_entrega_usuarios u
      JOIN public.global_driver_permission_catalog c ON c.permission_code = p_permission_code AND c.enabled = true
      WHERE u.user_id = p_user_id AND u.ativo = true AND u.perfil <> 'admin'
        AND (
          (u.perfil = 'motorista' AND p_permission_code = ANY(ARRAY[
            'entregas.view','entregas.complete','entregas.upload_proof','entregas.view_proof',
            'rotaIntegrada.view','rotaIntegrada.start','rotaIntegrada.pause','rotaIntegrada.complete',
            'rotaIntegrada.reorder','rotaIntegrada.navigate','rotaIntegrada.delivery_attempt',
            'rotaIntegrada.send_message','rotaIntegrada.read_messages','rotaIntegrada.track','rotaIntegrada.receive_notifications'
          ]))
          OR (u.perfil NOT IN ('admin','motorista') AND EXISTS (
            SELECT 1 FROM public.global_driver_user_permissions p
             WHERE p.user_id = u.user_id AND p.permission_code = p_permission_code
          ))
        )
    )
  );
$function$;

-- Current-user helper mirrors the active ADMIN bypass for RLS and RPC policies.
CREATE OR REPLACE FUNCTION public.global_driver_has_permission(p_permission_code text)
RETURNS boolean
LANGUAGE sql
STABLE
SECURITY DEFINER
SET search_path TO 'pg_catalog', 'public', 'auth', 'pg_temp'
AS $function$
  SELECT auth.uid() IS NOT NULL AND (
    EXISTS (SELECT 1 FROM public.global_entrega_usuarios u WHERE u.user_id = auth.uid() AND u.perfil = 'admin' AND u.ativo = true)
    OR public.global_driver_user_has_permission(auth.uid(), p_permission_code)
  );
$function$;

DO $patch$
DECLARE
  v_def text;
  v_old text;
  v_new text;
  v_count integer;
BEGIN
  -- Persisting a route: allow non-admin planners only for the marked, validated exception.
  v_def := pg_get_functiondef('public.global_manifesto_aplicar_rota(uuid,uuid,jsonb)'::regprocedure);
  v_old := $old$SELECT EXISTS (SELECT 1 FROM public.global_entrega_usuarios u WHERE u.user_id = p_ator AND u.perfil = 'admin' AND u.ativo = true
    AND public.global_driver_user_has_permission(p_ator, 'manifestos.edit')) INTO v_actor_admin;$old$;
  v_new := $new$SELECT EXISTS (SELECT 1 FROM public.global_entrega_usuarios u WHERE u.user_id = p_ator AND u.perfil = 'admin' AND u.ativo = true) INTO v_actor_admin;$new$;
  IF position(v_old IN v_def) = 0 THEN RAISE EXCEPTION 'Patch seguro interrompido: gate ADMIN inesperado em global_manifesto_aplicar_rota'; END IF;
  v_def := replace(v_def, v_old, v_new);
  v_old := $old$IF v_source = 'manual_review' THEN
    IF NOT v_actor_admin OR v_manifesto.status NOT IN ('draft','planned') THEN
      RAISE EXCEPTION 'Rota provisória exige administrador em manifesto ainda não liberado';
    END IF;$old$;
  v_new := $new$IF v_source = 'manual_review' THEN
    IF v_manifesto.status NOT IN ('draft','planned') OR NOT (
      v_actor_admin OR (v_actor_planner AND p_rota->'metrics'->>'unresolved_appointment_release' = 'true'
        AND CASE WHEN coalesce(p_rota->'metrics'->>'unlinked_appointment_count','') ~ '^[1-9][0-9]?$'
          THEN public.global_manifesto_provisional_appointment_count(p_manifesto) = (p_rota->'metrics'->>'unlinked_appointment_count')::integer
          ELSE false END)
    ) THEN RAISE EXCEPTION 'Rota provisória exige ADMIN ou exceção de agendamento documentada em manifesto não liberado'; END IF;$new$;
  IF position(v_old IN v_def) = 0 THEN RAISE EXCEPTION 'Patch seguro interrompido: gate manual_review inesperado em global_manifesto_aplicar_rota'; END IF;
  v_def := replace(v_def, v_old, v_new);
  EXECUTE v_def;

  -- Planning RPC: retain every existing operational check; allow only the marked exception.
  v_def := pg_get_functiondef('public.global_manifesto_planejar(uuid,uuid,jsonb)'::regprocedure);
  v_old := $old$SELECT EXISTS (SELECT 1 FROM public.global_entrega_usuarios u WHERE u.user_id = p_ator AND u.perfil = 'admin' AND u.ativo = true
    AND public.global_driver_user_has_permission(p_ator, 'manifestos.edit')) INTO v_actor_admin;$old$;
  v_new := $new$SELECT EXISTS (SELECT 1 FROM public.global_entrega_usuarios u WHERE u.user_id = p_ator AND u.perfil = 'admin' AND u.ativo = true) INTO v_actor_admin;$new$;
  IF position(v_old IN v_def) = 0 THEN RAISE EXCEPTION 'Patch seguro interrompido: gate ADMIN inesperado em global_manifesto_planejar'; END IF;
  v_def := replace(v_def, v_old, v_new);
  v_old := $old$IF EXISTS (SELECT 1 FROM public.global_manifesto_restricoes r WHERE r.manifesto_id = p_manifesto AND r.obrigatoria AND
      (r.associacao_status NOT IN ('confirmed','matched_from_document','not_applicable') OR
       (r.escopo IN ('order','all_except_order') AND r.manifesto_entrega_id IS NULL))) THEN
    RAISE EXCEPTION 'Há restrição obrigatória sem associação ou confirmação';
  END IF;$old$;
  v_new := $new$IF EXISTS (SELECT 1 FROM public.global_manifesto_restricoes r WHERE r.manifesto_id = p_manifesto AND r.obrigatoria AND
      (r.associacao_status NOT IN ('confirmed','matched_from_document','not_applicable') OR
       (r.escopo IN ('order','all_except_order') AND r.manifesto_entrega_id IS NULL)))
     AND NOT (p_rota->>'source' = 'manual_review' AND p_rota->'metrics'->>'unresolved_appointment_release' = 'true'
       AND CASE WHEN coalesce(p_rota->'metrics'->>'unlinked_appointment_count','') ~ '^[1-9][0-9]?$'
         THEN public.global_manifesto_provisional_appointment_count(p_manifesto) = (p_rota->'metrics'->>'unlinked_appointment_count')::integer
         ELSE false END) THEN
    RAISE EXCEPTION 'Há restrição obrigatória sem associação ou confirmação';
  END IF;$new$;
  IF position(v_old IN v_def) = 0 THEN RAISE EXCEPTION 'Patch seguro interrompido: gate de restrições inesperado em global_manifesto_planejar'; END IF;
  v_def := replace(v_def, v_old, v_new);
  v_old := $old$jsonb_build_object('route_id',v_route_id,'source',p_rota->>'source',
                             'traffic_aware',coalesce((p_rota->>'traffic_aware')::boolean,false),
                             'validation_status',p_rota->>'validation_status',
                             'provisional',coalesce((p_rota->>'provisional')::boolean,false),
                             'recalculation',v_manifest.status='released')$old$;
  v_new := $new$jsonb_build_object('route_id',v_route_id,'source',p_rota->>'source',
                             'traffic_aware',coalesce((p_rota->>'traffic_aware')::boolean,false),
                             'validation_status',p_rota->>'validation_status',
                             'provisional',coalesce((p_rota->>'provisional')::boolean,false),
                             'recalculation',v_manifest.status='released',
                             'unresolved_appointment_release',coalesce((p_rota->'metrics'->>'unresolved_appointment_release')::boolean,false),
                             'unlinked_appointment_count',coalesce((p_rota->'metrics'->>'unlinked_appointment_count')::integer,0))$new$;
  IF position(v_old IN v_def) = 0 THEN RAISE EXCEPTION 'Patch seguro interrompido: auditoria de planejamento inesperada'; END IF;
  v_def := replace(v_def, v_old, v_new);
  EXECUTE v_def;

  -- Release RPC: allow a qualified planner only when the active route carries the matching marker.
  v_def := pg_get_functiondef('public.global_manifesto_liberar(uuid,uuid,uuid)'::regprocedure);
  v_old := $old$SELECT EXISTS (SELECT 1 FROM public.global_entrega_usuarios u WHERE u.user_id = p_ator AND u.perfil = 'admin' AND u.ativo = true
    AND public.global_driver_user_has_permission(p_ator, 'manifestos.release')) INTO v_actor_admin;$old$;
  v_new := $new$SELECT EXISTS (SELECT 1 FROM public.global_entrega_usuarios u WHERE u.user_id = p_ator AND u.perfil = 'admin' AND u.ativo = true) INTO v_actor_admin;$new$;
  IF position(v_old IN v_def) = 0 THEN RAISE EXCEPTION 'Patch seguro interrompido: gate ADMIN inesperado em global_manifesto_liberar'; END IF;
  v_def := replace(v_def, v_old, v_new);
  v_old := $old$IF v_route.fonte = 'manual_review' THEN
    IF NOT v_actor_admin THEN
      RAISE EXCEPTION 'Rota provisória pendente de revisão exige liberação administrativa' USING ERRCODE = '42501';
    END IF;$old$;
  v_new := $new$IF v_route.fonte = 'manual_review' THEN
    IF NOT v_actor_admin AND NOT (v_actor_planner
      AND v_route.metricas->>'unresolved_appointment_release' = 'true'
      AND CASE WHEN coalesce(v_route.metricas->>'unlinked_appointment_count','') ~ '^[1-9][0-9]?$'
        THEN public.global_manifesto_provisional_appointment_count(p_manifesto) = (v_route.metricas->>'unlinked_appointment_count')::integer
        ELSE false END) THEN
      RAISE EXCEPTION 'Rota provisória exige ADMIN ou exceção de agendamento documentada' USING ERRCODE = '42501';
    END IF;$new$;
  IF position(v_old IN v_def) = 0 THEN RAISE EXCEPTION 'Patch seguro interrompido: gate manual_review inesperado em global_manifesto_liberar'; END IF;
  v_def := replace(v_def, v_old, v_new);
  v_old := $old$IF EXISTS (SELECT 1 FROM public.global_manifesto_restricoes r WHERE r.manifesto_id = p_manifesto AND r.obrigatoria AND (r.associacao_status NOT IN ('confirmed','matched_from_document','not_applicable') OR (r.escopo IN ('order','all_except_order') AND r.manifesto_entrega_id IS NULL))) THEN RAISE EXCEPTION 'Há restrição obrigatória pendente'; END IF;$old$;
  v_new := $new$IF EXISTS (SELECT 1 FROM public.global_manifesto_restricoes r WHERE r.manifesto_id = p_manifesto AND r.obrigatoria AND (r.associacao_status NOT IN ('confirmed','matched_from_document','not_applicable') OR (r.escopo IN ('order','all_except_order') AND r.manifesto_entrega_id IS NULL)))
    AND NOT (v_route.fonte = 'manual_review' AND v_route.metricas->>'unresolved_appointment_release' = 'true'
      AND CASE WHEN coalesce(v_route.metricas->>'unlinked_appointment_count','') ~ '^[1-9][0-9]?$'
        THEN public.global_manifesto_provisional_appointment_count(p_manifesto) = (v_route.metricas->>'unlinked_appointment_count')::integer
        ELSE false END) THEN RAISE EXCEPTION 'Há restrição obrigatória pendente'; END IF;$new$;
  IF position(v_old IN v_def) = 0 THEN RAISE EXCEPTION 'Patch seguro interrompido: gate de restrições inesperado em global_manifesto_liberar'; END IF;
  v_def := replace(v_def, v_old, v_new);
  v_old := $old$jsonb_build_object('route_id',v_route.id,'route_version',v_route.versao,'invoice_count',v_count,
                             'source',v_route.fonte,'validation_status',v_route.metricas->>'validation_status',
                             'provisional',coalesce((v_route.metricas->>'provisional')::boolean,false))$old$;
  v_new := $new$jsonb_build_object('route_id',v_route.id,'route_version',v_route.versao,'invoice_count',v_count,
                             'source',v_route.fonte,'validation_status',v_route.metricas->>'validation_status',
                             'provisional',coalesce((v_route.metricas->>'provisional')::boolean,false),
                             'unresolved_appointment_release',coalesce((v_route.metricas->>'unresolved_appointment_release')::boolean,false),
                             'unlinked_appointment_count',coalesce((v_route.metricas->>'unlinked_appointment_count')::integer,0))$new$;
  IF position(v_old IN v_def) = 0 THEN RAISE EXCEPTION 'Patch seguro interrompido: auditoria de liberação inesperada'; END IF;
  v_def := replace(v_def, v_old, v_new);
  EXECUTE v_def;
END;
$patch$;
