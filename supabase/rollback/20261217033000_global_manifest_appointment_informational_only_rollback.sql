-- Rollback da migration 20261217033000_global_manifest_appointment_informational_only.sql.
-- Restaura os corpos anteriores a partir das definições atuais; nenhuma tabela ou dado é alterado.

DO $rollback$
DECLARE
  v_def text;
  v_old text;
  v_new text;
BEGIN
  SELECT pg_get_functiondef('public.global_manifesto_aplicar_rota(uuid,uuid,jsonb)'::regprocedure) INTO v_def;
  v_old := $old$
  IF v_source = 'manual_review' THEN
    IF v_manifesto.status NOT IN ('draft','planned') OR NOT (v_actor_admin OR v_actor_planner) THEN
      RAISE EXCEPTION 'Rota provisória exige ADMIN ou usuário autorizado a planejar em manifesto não liberado';
    END IF;
$old$;
  v_new := $new$
  IF v_source = 'manual_review' THEN
    IF v_manifesto.status NOT IN ('draft','planned') OR NOT (
      v_actor_admin OR (v_actor_planner AND p_rota->'metrics'->>'unresolved_appointment_release' = 'true'
        AND CASE WHEN coalesce(p_rota->'metrics'->>'unlinked_appointment_count','') ~ '^[1-9][0-9]?$'
          THEN public.global_manifesto_provisional_appointment_count(p_manifesto) = (p_rota->'metrics'->>'unlinked_appointment_count')::integer
          ELSE false END)
    ) THEN RAISE EXCEPTION 'Rota provisória exige ADMIN ou exceção de agendamento documentada em manifesto não liberado'; END IF;
$new$;
  IF position(v_old IN v_def) = 0 THEN RAISE EXCEPTION 'Rollback interrompido: definição de global_manifesto_aplicar_rota não corresponde à migration'; END IF;
  EXECUTE replace(v_def, v_old, v_new);

  SELECT pg_get_functiondef('public.global_manifesto_planejar(uuid,uuid,jsonb)'::regprocedure) INTO v_def;
  v_old := $old$
  IF EXISTS (SELECT 1 FROM public.global_manifesto_restricoes r WHERE r.manifesto_id = p_manifesto
      AND r.tipo IS DISTINCT FROM 'appointment' AND r.obrigatoria AND
      (r.associacao_status NOT IN ('confirmed','matched_from_document','not_applicable') OR
       (r.escopo IN ('order','all_except_order') AND r.manifesto_entrega_id IS NULL))) THEN
    RAISE EXCEPTION 'Há restrição obrigatória sem associação ou confirmação';
  END IF;
$old$;
  v_new := $new$
  IF EXISTS (SELECT 1 FROM public.global_manifesto_restricoes r WHERE r.manifesto_id = p_manifesto AND r.obrigatoria AND
      (r.associacao_status NOT IN ('confirmed','matched_from_document','not_applicable') OR
       (r.escopo IN ('order','all_except_order') AND r.manifesto_entrega_id IS NULL)))
     AND NOT (p_rota->>'source' = 'manual_review' AND p_rota->'metrics'->>'unresolved_appointment_release' = 'true'
       AND CASE WHEN coalesce(p_rota->'metrics'->>'unlinked_appointment_count','') ~ '^[1-9][0-9]?$'
         THEN public.global_manifesto_provisional_appointment_count(p_manifesto) = (p_rota->'metrics'->>'unlinked_appointment_count')::integer
         ELSE false END) THEN
    RAISE EXCEPTION 'Há restrição obrigatória sem associação ou confirmação';
  END IF;
$new$;
  IF position(v_old IN v_def) = 0 THEN RAISE EXCEPTION 'Rollback interrompido: gate de global_manifesto_planejar não corresponde à migration'; END IF;
  v_def := replace(v_def, v_old, v_new);
  EXECUTE v_def;

  SELECT pg_get_functiondef('public.global_manifesto_liberar(uuid,uuid,uuid)'::regprocedure) INTO v_def;
  v_old := $old$
  IF v_route.fonte = 'manual_review' THEN
    IF NOT v_actor_admin AND NOT v_actor_planner THEN
      RAISE EXCEPTION 'Rota provisória exige ADMIN ou usuário autorizado a liberar' USING ERRCODE = '42501';
    END IF;
$old$;
  v_new := $new$
  IF v_route.fonte = 'manual_review' THEN
    IF NOT v_actor_admin AND NOT (v_actor_planner
      AND v_route.metricas->>'unresolved_appointment_release' = 'true'
      AND CASE WHEN coalesce(v_route.metricas->>'unlinked_appointment_count','') ~ '^[1-9][0-9]?$'
        THEN public.global_manifesto_provisional_appointment_count(p_manifesto) = (v_route.metricas->>'unlinked_appointment_count')::integer
        ELSE false END) THEN
      RAISE EXCEPTION 'Rota provisória exige ADMIN ou exceção de agendamento documentada' USING ERRCODE = '42501';
    END IF;
$new$;
  IF position(v_old IN v_def) = 0 THEN RAISE EXCEPTION 'Rollback interrompido: gate manual_review de global_manifesto_liberar não corresponde à migration'; END IF;
  v_def := replace(v_def, v_old, v_new);
  v_old := $old$
  IF EXISTS (SELECT 1 FROM public.global_manifesto_restricoes r WHERE r.manifesto_id = p_manifesto
      AND r.tipo IS DISTINCT FROM 'appointment' AND r.obrigatoria
      AND (r.associacao_status NOT IN ('confirmed','matched_from_document','not_applicable')
        OR (r.escopo IN ('order','all_except_order') AND r.manifesto_entrega_id IS NULL))) THEN
    RAISE EXCEPTION 'Há restrição obrigatória pendente';
  END IF;
$old$;
  v_new := $new$
  IF EXISTS (SELECT 1 FROM public.global_manifesto_restricoes r WHERE r.manifesto_id = p_manifesto AND r.obrigatoria AND (r.associacao_status NOT IN ('confirmed','matched_from_document','not_applicable') OR (r.escopo IN ('order','all_except_order') AND r.manifesto_entrega_id IS NULL)))
    AND NOT (v_route.fonte = 'manual_review' AND v_route.metricas->>'unresolved_appointment_release' = 'true'
      AND CASE WHEN coalesce(v_route.metricas->>'unlinked_appointment_count','') ~ '^[1-9][0-9]?$'
        THEN public.global_manifesto_provisional_appointment_count(p_manifesto) = (v_route.metricas->>'unlinked_appointment_count')::integer
        ELSE false END) THEN RAISE EXCEPTION 'Há restrição obrigatória pendente'; END IF;
$new$;
  IF position(v_old IN v_def) = 0 THEN RAISE EXCEPTION 'Rollback interrompido: gate de restrições de global_manifesto_liberar não corresponde à migration'; END IF;
  v_def := replace(v_def, v_old, v_new);
  EXECUTE v_def;

  SELECT pg_get_functiondef('public.global_manifesto_exigir_auditoria_vinculo_antes_liberar()'::regprocedure) INTO v_def;
  v_old := $old$
     WHERE r.manifesto_id = NEW.id
       AND r.tipo IS DISTINCT FROM 'appointment'
       AND r.obrigatoria = true
       AND ($old$;
  v_new := $new$
     WHERE r.manifesto_id = NEW.id
       AND r.obrigatoria = true
       AND ($new$;
  IF position(v_old IN v_def) = 0 THEN RAISE EXCEPTION 'Rollback interrompido: função do gatilho não corresponde à migration'; END IF;
  EXECUTE replace(v_def, v_old, v_new);
END;
$rollback$;
