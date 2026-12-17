-- Global Driver: appointment é informação operacional; deadline e demais restrições continuam decisórias.
-- Altera exclusivamente os corpos das rotinas e do gatilho já existentes, por patch textual
-- guardado contra a definição de produção conferida antes da publicação. Nenhum dado é reescrito.

DO $migration$
DECLARE
  v_def text;
  v_old text;
  v_new text;
BEGIN
  -- O planejador colaborativo pode salvar rota manual_review sem depender de uma exceção de appointment.
  -- A liberação permanece restrita ao ADMIN ou ao usuário com grant operacional de Manifestos e Rotas.
  SELECT pg_get_functiondef('public.global_manifesto_aplicar_rota(uuid,uuid,jsonb)'::regprocedure) INTO v_def;
  v_old := $old$
  IF v_source = 'manual_review' THEN
    IF v_manifesto.status NOT IN ('draft','planned') OR NOT (
      v_actor_admin OR (v_actor_planner AND p_rota->'metrics'->>'unresolved_appointment_release' = 'true'
        AND CASE WHEN coalesce(p_rota->'metrics'->>'unlinked_appointment_count','') ~ '^[1-9][0-9]?$'
          THEN public.global_manifesto_provisional_appointment_count(p_manifesto) = (p_rota->'metrics'->>'unlinked_appointment_count')::integer
          ELSE false END)
    ) THEN RAISE EXCEPTION 'Rota provisória exige ADMIN ou exceção de agendamento documentada em manifesto não liberado'; END IF;
$old$;
  v_new := $new$
  IF v_source = 'manual_review' THEN
    IF v_manifesto.status NOT IN ('draft','planned') OR NOT (v_actor_admin OR v_actor_planner) THEN
      RAISE EXCEPTION 'Rota provisória exige ADMIN ou usuário autorizado a planejar em manifesto não liberado';
    END IF;
$new$;
  IF position(v_old IN v_def) = 0 THEN RAISE EXCEPTION 'Migration interrompida: definição de global_manifesto_aplicar_rota divergiu do baseline conferido'; END IF;
  v_def := replace(v_def, v_old, v_new);
  IF position('unresolved_appointment_release' IN v_def) > 0 OR position('unlinked_appointment_count' IN v_def) > 0 THEN
    RAISE EXCEPTION 'Migration interrompida: marcador de bypass permaneceu em global_manifesto_aplicar_rota';
  END IF;
  EXECUTE v_def;

  -- Planejamento ignora appointments e mantém íntegros todos os outros gates obrigatórios, inclusive deadline.
  SELECT pg_get_functiondef('public.global_manifesto_planejar(uuid,uuid,jsonb)'::regprocedure) INTO v_def;
  v_old := $old$
  IF EXISTS (SELECT 1 FROM public.global_manifesto_restricoes r WHERE r.manifesto_id = p_manifesto AND r.obrigatoria AND
      (r.associacao_status NOT IN ('confirmed','matched_from_document','not_applicable') OR
       (r.escopo IN ('order','all_except_order') AND r.manifesto_entrega_id IS NULL)))
     AND NOT (p_rota->>'source' = 'manual_review' AND p_rota->'metrics'->>'unresolved_appointment_release' = 'true'
       AND CASE WHEN coalesce(p_rota->'metrics'->>'unlinked_appointment_count','') ~ '^[1-9][0-9]?$'
         THEN public.global_manifesto_provisional_appointment_count(p_manifesto) = (p_rota->'metrics'->>'unlinked_appointment_count')::integer
         ELSE false END) THEN
    RAISE EXCEPTION 'Há restrição obrigatória sem associação ou confirmação';
  END IF;
$old$;
  v_new := $new$
  IF EXISTS (SELECT 1 FROM public.global_manifesto_restricoes r WHERE r.manifesto_id = p_manifesto
      AND r.tipo IS DISTINCT FROM 'appointment' AND r.obrigatoria AND
      (r.associacao_status NOT IN ('confirmed','matched_from_document','not_applicable') OR
       (r.escopo IN ('order','all_except_order') AND r.manifesto_entrega_id IS NULL))) THEN
    RAISE EXCEPTION 'Há restrição obrigatória sem associação ou confirmação';
  END IF;
$new$;
  IF position(v_old IN v_def) = 0 THEN RAISE EXCEPTION 'Migration interrompida: definição de global_manifesto_planejar divergiu do baseline conferido'; END IF;
  v_def := replace(v_def, v_old, v_new);
  EXECUTE v_def;

  -- Liberação ignora appointment, mantendo o gate existente de ADMIN ou planner autorizado.
  SELECT pg_get_functiondef('public.global_manifesto_liberar(uuid,uuid,uuid)'::regprocedure) INTO v_def;
  v_old := $old$IF NOT v_actor_admin AND NOT (v_actor_planner
      AND v_route.metricas->>'unresolved_appointment_release' = 'true'
      AND CASE WHEN coalesce(v_route.metricas->>'unlinked_appointment_count','') ~ '^[1-9][0-9]?$'
        THEN public.global_manifesto_provisional_appointment_count(p_manifesto) = (v_route.metricas->>'unlinked_appointment_count')::integer
        ELSE false END) THEN
      RAISE EXCEPTION 'Rota provisória exige ADMIN ou exceção de agendamento documentada' USING ERRCODE = '42501';
    END IF;$old$;
  v_new := $new$IF NOT v_actor_admin AND NOT v_actor_planner THEN
      RAISE EXCEPTION 'Rota provisória exige ADMIN ou usuário autorizado a liberar' USING ERRCODE = '42501';
    END IF;$new$;
  IF position(v_old IN v_def) = 0 THEN RAISE EXCEPTION 'Migration interrompida: gate manual_review de global_manifesto_liberar divergiu do baseline conferido'; END IF;
  v_def := replace(v_def, v_old, v_new);
  v_old := $old$
  IF EXISTS (SELECT 1 FROM public.global_manifesto_restricoes r WHERE r.manifesto_id = p_manifesto AND r.obrigatoria AND (r.associacao_status NOT IN ('confirmed','matched_from_document','not_applicable') OR (r.escopo IN ('order','all_except_order') AND r.manifesto_entrega_id IS NULL)))
    AND NOT (v_route.fonte = 'manual_review' AND v_route.metricas->>'unresolved_appointment_release' = 'true'
      AND CASE WHEN coalesce(v_route.metricas->>'unlinked_appointment_count','') ~ '^[1-9][0-9]?$'
        THEN public.global_manifesto_provisional_appointment_count(p_manifesto) = (v_route.metricas->>'unlinked_appointment_count')::integer
        ELSE false END) THEN RAISE EXCEPTION 'Há restrição obrigatória pendente'; END IF;
$old$;
  v_new := $new$
  IF EXISTS (SELECT 1 FROM public.global_manifesto_restricoes r WHERE r.manifesto_id = p_manifesto
      AND r.tipo IS DISTINCT FROM 'appointment' AND r.obrigatoria
      AND (r.associacao_status NOT IN ('confirmed','matched_from_document','not_applicable')
        OR (r.escopo IN ('order','all_except_order') AND r.manifesto_entrega_id IS NULL))) THEN
    RAISE EXCEPTION 'Há restrição obrigatória pendente';
  END IF;
$new$;
  IF position(v_old IN v_def) = 0 THEN RAISE EXCEPTION 'Migration interrompida: gate de restrições de global_manifesto_liberar divergiu do baseline conferido'; END IF;
  v_def := replace(v_def, v_old, v_new);
  EXECUTE v_def;

  -- O gatilho não examina associações nem auditorias de appointment; todas as outras validações ficam intactas.
  SELECT pg_get_functiondef('public.global_manifesto_exigir_auditoria_vinculo_antes_liberar()'::regprocedure) INTO v_def;
  v_old := $old$
     WHERE r.manifesto_id = NEW.id
       AND r.obrigatoria = true
       AND ($old$;
  v_new := $new$
     WHERE r.manifesto_id = NEW.id
       AND r.tipo IS DISTINCT FROM 'appointment'
       AND r.obrigatoria = true
       AND ($new$;
  IF position(v_old IN v_def) = 0 THEN RAISE EXCEPTION 'Migration interrompida: gatilho de auditoria divergiu do baseline conferido'; END IF;
  EXECUTE replace(v_def, v_old, v_new);
END;
$migration$;
