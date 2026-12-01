-- Rota provisória sem ETA: libera dados operacionais com revisão administrativa explícita,
-- sem tratar ausência do provedor como viabilidade comprovada. Não altera RLS nem grants.

CREATE OR REPLACE FUNCTION public.global_manifesto_aplicar_rota(p_ator uuid, p_manifesto uuid, p_rota jsonb)
RETURNS uuid LANGUAGE plpgsql SECURITY DEFINER SET search_path = pg_catalog, public, auth, pg_temp AS $$
DECLARE
  v_manifesto public.global_manifestos%ROWTYPE;
  v_route_id uuid := gen_random_uuid();
  v_route_version integer;
  v_actor_admin boolean;
  v_count integer;
  v_completed_stop uuid;
  v_source text := p_rota->>'source';
  v_validation_status text := p_rota->>'validation_status';
  v_provisional boolean := coalesce((p_rota->>'provisional')::boolean,false);
  v_route_metrics jsonb := coalesce(p_rota->'metrics','{}'::jsonb);
BEGIN
  SELECT * INTO v_manifesto FROM public.global_manifestos WHERE id = p_manifesto FOR UPDATE;
  IF NOT FOUND THEN RAISE EXCEPTION 'Manifesto não encontrado'; END IF;
  SELECT EXISTS (SELECT 1 FROM public.global_entrega_usuarios u WHERE u.user_id = p_ator AND u.perfil = 'admin' AND u.ativo = true) INTO v_actor_admin;
  IF NOT v_actor_admin AND NOT EXISTS (SELECT 1 FROM public.global_entrega_usuarios u WHERE u.user_id = p_ator AND u.perfil = 'motorista' AND u.ativo = true AND u.user_id = v_manifesto.motorista_id) THEN
    RAISE EXCEPTION 'Ator sem permissão para este manifesto';
  END IF;
  IF v_manifesto.status NOT IN ('draft','planned','released','in_progress') THEN RAISE EXCEPTION 'Estado do manifesto não permite alterar rota'; END IF;
  IF v_manifesto.status = 'released' AND (v_manifesto.iniciado_em IS NOT NULL OR coalesce(v_manifesto.entregas_concluidas,0) > 0) THEN
    RAISE EXCEPTION 'Rota só pode ser recalculada em manifesto liberado ainda não iniciado';
  END IF;
  IF jsonb_typeof(p_rota) <> 'object' OR jsonb_typeof(p_rota->'sequence') <> 'array' OR jsonb_typeof(v_route_metrics) <> 'object' THEN
    RAISE EXCEPTION 'Documento de rota inválido';
  END IF;
  IF v_source = 'manual_review' THEN
    IF NOT v_actor_admin OR v_manifesto.status NOT IN ('draft','planned') THEN
      RAISE EXCEPTION 'Rota provisória exige administrador em manifesto ainda não liberado';
    END IF;
    IF coalesce((p_rota->>'feasible')::boolean,true) IS NOT FALSE OR v_validation_status <> 'pending' OR NOT v_provisional OR
       jsonb_typeof(p_rota->'arrivals') <> 'array' OR jsonb_array_length(p_rota->'arrivals') <> 0 OR
       coalesce(v_route_metrics->'distance_meters','null'::jsonb) <> 'null'::jsonb OR
       coalesce(v_route_metrics->'estimated_completion_at','null'::jsonb) <> 'null'::jsonb OR
       coalesce(v_route_metrics->'legs','[]'::jsonb) <> '[]'::jsonb OR
       coalesce(p_rota->'geometry','null'::jsonb) <> 'null'::jsonb OR
       coalesce(v_route_metrics->'geometry','null'::jsonb) <> 'null'::jsonb OR
       coalesce((p_rota->>'traffic_aware')::boolean,false) IS NOT FALSE OR
       coalesce((v_route_metrics->>'validation_status'),'') <> 'pending' THEN
      RAISE EXCEPTION 'Rota manual_review precisa permanecer sem ETA, distância, trechos, geometria ou viabilidade afirmada';
    END IF;
  ELSIF v_source = 'google_routes_api' THEN
    IF coalesce((p_rota->>'feasible')::boolean,false) IS NOT TRUE AND NOT (
      v_actor_admin AND coalesce((p_rota->>'admin_override')::boolean,false)
      AND length(btrim(coalesce(p_rota->>'approval_reason',''))) >= 10
      AND jsonb_typeof(v_route_metrics->'violations') = 'array'
      AND jsonb_array_length(v_route_metrics->'violations') > 0
    ) THEN
      RAISE EXCEPTION 'Rota não comprovada como viável; exceção exige justificativa e aprovação administrativa';
    END IF;
    IF v_validation_status = 'pending' OR coalesce(v_route_metrics->>'validation_status','validated') <> 'validated' THEN
      RAISE EXCEPTION 'Rota Google não está validada';
    END IF;
  ELSE
    RAISE EXCEPTION 'Rota sem fonte reconhecida';
  END IF;
  SELECT count(*) INTO v_count FROM public.global_manifesto_paradas WHERE manifesto_id = p_manifesto;
  IF jsonb_array_length(p_rota->'sequence') <> v_count OR
     (SELECT count(DISTINCT value) FROM jsonb_array_elements_text(p_rota->'sequence')) <> v_count OR
     EXISTS (SELECT 1 FROM jsonb_array_elements_text(p_rota->'sequence') s(value) WHERE NOT EXISTS (SELECT 1 FROM public.global_manifesto_paradas p WHERE p.id = s.value::uuid AND p.manifesto_id = p_manifesto)) THEN
    RAISE EXCEPTION 'A sequência precisa conter exatamente as paradas deste manifesto';
  END IF;
  FOR v_completed_stop IN
    SELECT DISTINCT i.parada_id
      FROM public.global_manifesto_entregas i JOIN public.global_entregas e ON e.id = i.entrega_id
     WHERE i.manifesto_id = p_manifesto AND e.status = 'entregue'
  LOOP
    IF (SELECT array_position(ARRAY(SELECT value::uuid FROM jsonb_array_elements_text(p_rota->'sequence')), v_completed_stop)) IS DISTINCT FROM
       (SELECT array_position(ARRAY(SELECT p.id FROM public.global_manifesto_paradas p WHERE p.manifesto_id = p_manifesto ORDER BY p.sequencia), v_completed_stop)) THEN
      RAISE EXCEPTION 'Entrega concluída não pode ser movida';
    END IF;
  END LOOP;
  UPDATE public.global_manifesto_paradas SET sequencia = sequencia + 100000000 WHERE manifesto_id = p_manifesto;
  WITH nova AS (
    SELECT value::uuid AS parada_id, ordinality::integer AS ordem
      FROM jsonb_array_elements_text(p_rota->'sequence') WITH ORDINALITY
  )
  UPDATE public.global_manifesto_paradas p SET sequencia = nova.ordem
    FROM nova WHERE p.id = nova.parada_id AND p.manifesto_id = p_manifesto;
  UPDATE public.global_manifesto_rotas SET status = 'superseded' WHERE manifesto_id = p_manifesto AND status = 'active';
  v_route_version := v_manifesto.versao_rota + 1;
  INSERT INTO public.global_manifesto_rotas (id, manifesto_id, versao, status, sequencia, chegadas, metricas, fonte, trafego_considerado, calculada_em, calculada_por)
  VALUES (v_route_id, p_manifesto, v_route_version, 'active', p_rota->'sequence', coalesce(p_rota->'arrivals','[]'::jsonb),
          v_route_metrics, v_source, coalesce((p_rota->>'traffic_aware')::boolean,false), now(), p_ator);
  UPDATE public.global_manifestos
     SET versao_rota = v_route_version,
         status = CASE WHEN status IN ('draft','planned') THEN 'planned' ELSE status END,
         atualizado_em = now()
   WHERE id = p_manifesto;
  RETURN v_route_id;
END;
$$;

CREATE OR REPLACE FUNCTION public.global_manifesto_planejar(p_ator uuid, p_manifesto uuid, p_rota jsonb)
RETURNS uuid LANGUAGE plpgsql SECURITY DEFINER SET search_path = pg_catalog, public, auth, pg_temp AS $$
DECLARE
  v_route_id uuid;
  v_manifest public.global_manifestos%ROWTYPE;
BEGIN
  IF NOT EXISTS (SELECT 1 FROM public.global_entrega_usuarios u WHERE u.user_id = p_ator AND u.perfil = 'admin' AND u.ativo = true) THEN RAISE EXCEPTION 'Somente administrador ativo'; END IF;
  SELECT * INTO v_manifest FROM public.global_manifestos WHERE id = p_manifesto FOR UPDATE;
  IF NOT FOUND OR v_manifest.status NOT IN ('draft','planned','released') THEN RAISE EXCEPTION 'Estado do manifesto não permite planejar ou recalcular a rota'; END IF;
  IF v_manifest.status = 'released' AND (v_manifest.iniciado_em IS NOT NULL OR coalesce(v_manifest.entregas_concluidas,0) > 0) THEN
    RAISE EXCEPTION 'Manifesto liberado só permite recálculo antes do início';
  END IF;
  IF v_manifest.motorista_id IS NULL OR NOT v_manifest.veiculo_confirmado OR NOT v_manifest.jornada_confirmada OR
     NOT v_manifest.checklist_confirmado OR NOT v_manifest.revisao_administrativa OR
     length(btrim(coalesce(v_manifest.endereco_origem,''))) < 5 OR v_manifest.partida_em IS NULL THEN
    RAISE EXCEPTION 'Confirme motorista, veículo, checklist, revisão, origem, partida e jornada antes da rota';
  END IF;
  IF EXISTS (SELECT 1 FROM public.global_manifesto_restricoes r WHERE r.manifesto_id = p_manifesto AND r.obrigatoria AND
      (r.associacao_status NOT IN ('confirmed','matched_from_document','not_applicable') OR
       (r.escopo IN ('order','all_except_order') AND r.manifesto_entrega_id IS NULL))) THEN
    RAISE EXCEPTION 'Há restrição obrigatória sem associação ou confirmação';
  END IF;
  IF NOT EXISTS (SELECT 1 FROM public.global_manifesto_paradas p WHERE p.manifesto_id = p_manifesto) OR
     EXISTS (SELECT 1 FROM public.global_manifesto_paradas p WHERE p.manifesto_id = p_manifesto AND
       (NOT coalesce(p.dados_confirmados,false) OR p.minutos_atendimento IS NULL OR
        length(btrim(coalesce(p.endereco,''))) < 5 OR length(btrim(coalesce(p.destinatario,''))) < 2 OR
        length(btrim(coalesce(p.cidade,''))) < 2 OR length(btrim(coalesce(p.uf,''))) <> 2)) THEN
    RAISE EXCEPTION 'Há parada com dados incompletos ou não confirmados';
  END IF;
  IF NOT EXISTS (SELECT 1 FROM public.global_manifesto_entregas i WHERE i.manifesto_id = p_manifesto) OR
     EXISTS (SELECT 1 FROM public.global_manifesto_entregas i WHERE i.manifesto_id = p_manifesto AND
       (length(btrim(coalesce(i.numero_nf,''))) NOT BETWEEN 1 AND 40 OR
        length(btrim(coalesce(i.destinatario,''))) < 2 OR length(btrim(coalesce(i.endereco,''))) < 5 OR
        length(btrim(coalesce(i.cidade,''))) < 2 OR length(btrim(coalesce(i.uf,''))) <> 2)) THEN
    RAISE EXCEPTION 'Há nota fiscal com dados incompletos';
  END IF;
  v_route_id := public.global_manifesto_aplicar_rota(p_ator,p_manifesto,p_rota);
  INSERT INTO public.global_manifesto_rota_auditoria (manifesto_id, ator_id, evento, sequencia_nova, detalhes)
  VALUES (p_manifesto, p_ator, 'route_planned', p_rota->'sequence',
          jsonb_build_object('route_id',v_route_id,'source',p_rota->>'source',
                             'traffic_aware',coalesce((p_rota->>'traffic_aware')::boolean,false),
                             'validation_status',p_rota->>'validation_status',
                             'provisional',coalesce((p_rota->>'provisional')::boolean,false),
                             'recalculation',v_manifest.status='released'));
  RETURN v_route_id;
END;
$$;

CREATE OR REPLACE FUNCTION public.global_manifesto_liberar(p_ator uuid, p_manifesto uuid, p_rota uuid)
RETURNS integer LANGUAGE plpgsql SECURITY DEFINER SET search_path = pg_catalog, public, auth, pg_temp AS $$
DECLARE
  v_m public.global_manifestos%ROWTYPE;
  v_route public.global_manifesto_rotas%ROWTYPE;
  v_count integer;
  v_invoice record;
  v_delivery_id uuid;
BEGIN
  IF NOT EXISTS (SELECT 1 FROM public.global_entrega_usuarios u WHERE u.user_id = p_ator AND u.perfil = 'admin' AND u.ativo = true) THEN RAISE EXCEPTION 'Somente administrador ativo'; END IF;
  SELECT * INTO v_m FROM public.global_manifestos WHERE id = p_manifesto FOR UPDATE;
  IF NOT FOUND OR v_m.status <> 'planned' THEN RAISE EXCEPTION 'Manifesto não está planejado'; END IF;
  IF v_m.motorista_id IS NULL OR NOT EXISTS (SELECT 1 FROM public.global_entrega_usuarios u WHERE u.user_id = v_m.motorista_id AND u.perfil = 'motorista' AND u.ativo = true) THEN RAISE EXCEPTION 'Motorista não está ativo'; END IF;
  IF NOT v_m.veiculo_confirmado OR NOT v_m.jornada_confirmada OR NOT v_m.checklist_confirmado OR NOT v_m.revisao_administrativa THEN RAISE EXCEPTION 'Checklist, veículo, jornada ou revisão não confirmados'; END IF;
  IF length(btrim(coalesce(v_m.endereco_origem,''))) < 5 OR v_m.partida_em IS NULL THEN RAISE EXCEPTION 'Origem e partida precisam estar confirmadas'; END IF;
  SELECT * INTO v_route FROM public.global_manifesto_rotas r WHERE r.id = p_rota AND r.manifesto_id = p_manifesto AND r.status = 'active' AND r.versao = v_m.versao_rota FOR UPDATE;
  IF NOT FOUND THEN RAISE EXCEPTION 'Rota atual não encontrada'; END IF;
  IF v_route.fonte = 'manual_review' THEN
    IF coalesce(v_route.metricas->>'validation_status','') <> 'pending' OR
       coalesce((v_route.metricas->>'provisional')::boolean,false) IS NOT TRUE OR
       jsonb_array_length(v_route.chegadas) <> 0 OR
       coalesce(v_route.metricas->'distance_meters','null'::jsonb) <> 'null'::jsonb OR
       coalesce(v_route.metricas->'estimated_completion_at','null'::jsonb) <> 'null'::jsonb OR
       coalesce(v_route.metricas->'legs','[]'::jsonb) <> '[]'::jsonb OR
       coalesce(v_route.metricas->'geometry','null'::jsonb) <> 'null'::jsonb OR v_route.trafego_considerado THEN
      RAISE EXCEPTION 'Rota provisória inválida ou contém previsões não validadas';
    END IF;
  ELSIF v_route.fonte <> 'google_routes_api' OR coalesce(v_route.metricas->>'validation_status','validated') <> 'validated' THEN
    RAISE EXCEPTION 'Rota Google não está validada';
  END IF;
  IF EXISTS (SELECT 1 FROM public.global_manifesto_restricoes r WHERE r.manifesto_id = p_manifesto AND r.obrigatoria AND (r.associacao_status NOT IN ('confirmed','matched_from_document','not_applicable') OR (r.escopo IN ('order','all_except_order') AND r.manifesto_entrega_id IS NULL))) THEN RAISE EXCEPTION 'Há restrição obrigatória pendente'; END IF;
  IF NOT EXISTS (SELECT 1 FROM public.global_manifesto_paradas p WHERE p.manifesto_id = p_manifesto) OR
     EXISTS (SELECT 1 FROM public.global_manifesto_paradas p WHERE p.manifesto_id = p_manifesto AND
       (NOT coalesce(p.dados_confirmados,false) OR p.minutos_atendimento IS NULL OR
        length(btrim(coalesce(p.endereco,''))) < 5 OR length(btrim(coalesce(p.destinatario,''))) < 2 OR
        length(btrim(coalesce(p.cidade,''))) < 2 OR length(btrim(coalesce(p.uf,''))) <> 2)) THEN
    RAISE EXCEPTION 'Há parada incompleta';
  END IF;
  IF NOT EXISTS (SELECT 1 FROM public.global_manifesto_entregas i WHERE i.manifesto_id = p_manifesto) OR
     EXISTS (SELECT 1 FROM public.global_manifesto_entregas i WHERE i.manifesto_id = p_manifesto AND
       (length(btrim(coalesce(i.numero_nf,''))) NOT BETWEEN 1 AND 40 OR
        length(btrim(coalesce(i.destinatario,''))) < 2 OR length(btrim(coalesce(i.endereco,''))) < 5 OR
        length(btrim(coalesce(i.cidade,''))) < 2 OR length(btrim(coalesce(i.uf,''))) <> 2)) THEN
    RAISE EXCEPTION 'Há nota fiscal incompleta';
  END IF;
  IF EXISTS (
    SELECT 1
      FROM public.global_manifesto_entregas a
      JOIN public.global_manifesto_entregas b ON b.manifesto_id = a.manifesto_id AND b.id > a.id
       AND coalesce(nullif(upper(regexp_replace(btrim(b.numero_nf),'^0+','')), ''),'0') = coalesce(nullif(upper(regexp_replace(btrim(a.numero_nf),'^0+','')), ''),'0')
       AND upper(btrim(coalesce(b.serie,''))) = upper(btrim(coalesce(a.serie,'')))
     WHERE a.manifesto_id = p_manifesto
  ) THEN RAISE EXCEPTION 'Há NFs duplicadas no próprio manifesto'; END IF;
  FOR v_invoice IN
    SELECT id, numero_nf, serie FROM public.global_manifesto_entregas
     WHERE manifesto_id = p_manifesto
     ORDER BY coalesce(nullif(upper(regexp_replace(btrim(numero_nf),'^0+','')), ''),'0'), upper(btrim(coalesce(serie,'')))
     FOR UPDATE
  LOOP
    PERFORM pg_catalog.pg_advisory_xact_lock(pg_catalog.hashtextextended(
      'global-entrega:' || pg_catalog.jsonb_build_array(
        coalesce(nullif(upper(regexp_replace(btrim(v_invoice.numero_nf),'^0+','')), ''),'0'),
        upper(btrim(coalesce(v_invoice.serie,'')))
      )::text, 0
    ));
  END LOOP;
  IF EXISTS (
    SELECT 1 FROM public.global_manifesto_entregas i JOIN public.global_entregas e
      ON coalesce(nullif(upper(regexp_replace(btrim(e.numero_nf),'^0+','')), ''),'0') = coalesce(nullif(upper(regexp_replace(btrim(i.numero_nf),'^0+','')), ''),'0')
     AND upper(btrim(coalesce(e.serie,''))) = upper(btrim(coalesce(i.serie,'')))
    WHERE i.manifesto_id = p_manifesto
  ) THEN RAISE EXCEPTION 'Uma NF já existe no fluxo de entregas; revise duplicidade antes de liberar'; END IF;
  v_count := 0;
  FOR v_invoice IN SELECT * FROM public.global_manifesto_entregas WHERE manifesto_id = p_manifesto ORDER BY criado_em, numero_nf FOR UPDATE LOOP
    v_delivery_id := gen_random_uuid();
    INSERT INTO public.global_entregas (id, motorista_id, motorista_nome, numero_nf, serie, chave_acesso, destinatario, cidade, uf, endereco_entrega, pdf_path, status, confirmado)
    VALUES (v_delivery_id, v_m.motorista_id, v_m.motorista_nome, v_invoice.numero_nf, nullif(v_invoice.serie,''), v_invoice.chave_acesso,
            v_invoice.destinatario, v_invoice.cidade, v_invoice.uf, v_invoice.endereco, NULL, 'pendente', false);
    UPDATE public.global_manifesto_entregas SET entrega_id = v_delivery_id WHERE id = v_invoice.id;
    v_count := v_count + 1;
  END LOOP;
  IF v_count = 0 THEN RAISE EXCEPTION 'Manifesto sem notas fiscais'; END IF;
  UPDATE public.global_manifestos SET status = 'released', entregas_total = v_count, entregas_concluidas = 0,
    liberado_em = now(), atualizado_em = now() WHERE id = p_manifesto;
  INSERT INTO public.global_manifesto_rota_auditoria (manifesto_id, ator_id, evento, sequencia_nova, detalhes)
  VALUES (p_manifesto, p_ator, 'manifest_released', v_route.sequencia,
          jsonb_build_object('route_id',v_route.id,'route_version',v_route.versao,'invoice_count',v_count,
                             'source',v_route.fonte,'validation_status',v_route.metricas->>'validation_status',
                             'provisional',coalesce((v_route.metricas->>'provisional')::boolean,false)));
  RETURN v_count;
END;
$$;
