-- Rascunhos podem guardar dados ainda não conferidos; planejamento/liberação seguem estritos.
-- Não altera RLS, privilégios de cliente, Storage, baixas ou auditoria.
ALTER TABLE public.global_manifesto_paradas
  ALTER COLUMN destinatario DROP NOT NULL,
  ALTER COLUMN endereco DROP NOT NULL,
  ALTER COLUMN cidade DROP NOT NULL,
  ALTER COLUMN uf DROP NOT NULL,
  ALTER COLUMN minutos_atendimento DROP NOT NULL;

ALTER TABLE public.global_manifesto_entregas
  ALTER COLUMN numero_nf DROP NOT NULL,
  ALTER COLUMN destinatario DROP NOT NULL,
  ALTER COLUMN endereco DROP NOT NULL,
  ALTER COLUMN cidade DROP NOT NULL,
  ALTER COLUMN uf DROP NOT NULL;

CREATE OR REPLACE FUNCTION public.global_manifesto_salvar_rascunho(p_ator uuid, p_payload jsonb)
RETURNS uuid LANGUAGE plpgsql SECURITY DEFINER SET search_path = pg_catalog, public, auth, pg_temp AS $$
DECLARE
  v_id uuid := coalesce(nullif(p_payload->>'id','')::uuid, gen_random_uuid());
  v_existing public.global_manifestos%ROWTYPE;
  v_stop jsonb;
  v_invoice jsonb;
  v_rule jsonb;
  v_stop_id uuid;
  v_invoice_id uuid;
  v_idx integer := 0;
BEGIN
  IF NOT EXISTS (SELECT 1 FROM public.global_entrega_usuarios u WHERE u.user_id = p_ator AND u.perfil = 'admin' AND u.ativo = true) THEN RAISE EXCEPTION 'Somente administrador ativo'; END IF;
  IF jsonb_typeof(p_payload) <> 'object' OR jsonb_typeof(p_payload->'stops') <> 'array' OR jsonb_array_length(p_payload->'stops') NOT BETWEEN 1 AND 100 THEN RAISE EXCEPTION 'Manifesto exige de 1 a 100 paradas'; END IF;
  IF jsonb_typeof(coalesce(p_payload->'restrictions','[]'::jsonb)) <> 'array' THEN RAISE EXCEPTION 'Formato de restrições inválido'; END IF;
  IF length(btrim(coalesce(p_payload->>'manifest_number',''))) NOT BETWEEN 1 AND 60 THEN RAISE EXCEPTION 'Número de manifesto inválido'; END IF;
  IF coalesce(p_payload->>'source_sha256','') !~ '^[a-f0-9]{64}$' THEN RAISE EXCEPTION 'Hash SHA-256 inválido'; END IF;
  IF p_payload->>'source_pdf_path' IS DISTINCT FROM ('manifestos/' || v_id::text || '/' || (p_payload->>'source_sha256') || '.pdf') THEN RAISE EXCEPTION 'Caminho do PDF incompatível com manifesto e hash'; END IF;
  SELECT * INTO v_existing FROM public.global_manifestos WHERE id = v_id FOR UPDATE;
  IF FOUND AND v_existing.status NOT IN ('draft','planned') THEN RAISE EXCEPTION 'Manifesto liberado não pode ser editado como rascunho'; END IF;
  IF FOUND THEN
    UPDATE public.global_manifesto_rotas SET status = 'superseded' WHERE manifesto_id = v_id AND status = 'active';
    DELETE FROM public.global_manifesto_restricoes WHERE manifesto_id = v_id;
    DELETE FROM public.global_manifesto_entregas WHERE manifesto_id = v_id AND entrega_id IS NULL;
    DELETE FROM public.global_manifesto_paradas WHERE manifesto_id = v_id;
    UPDATE public.global_manifestos SET status = 'draft' WHERE id = v_id;
  END IF;
  INSERT INTO public.global_manifestos (
    id, numero_manifesto, data_emissao, motorista_id, motorista_nome, placa, tipo_veiculo, numero_frete,
    endereco_origem, partida_em, jornada, jornada_confirmada, veiculo_confirmado, checklist_confirmado,
    revisao_administrativa, observacoes_originais, totais, cabecalho_extraido, hash_pdf, caminho_pdf, status, criado_por, atualizado_em
  ) VALUES (
    v_id, btrim(p_payload->>'manifest_number'), nullif(p_payload->>'issue_date','')::date,
    nullif(p_payload->>'driver_id','')::uuid, nullif(p_payload->>'driver_name',''), nullif(p_payload->>'vehicle_plate',''),
    nullif(p_payload->>'vehicle_type',''), nullif(p_payload->>'freight_number',''), nullif(p_payload->>'origin_address',''),
    nullif(p_payload->>'departure_at','')::timestamptz, coalesce(p_payload->'duty','{}'::jsonb),
    coalesce((p_payload->>'duty_confirmed')::boolean,false), coalesce((p_payload->>'vehicle_confirmed')::boolean,false),
    coalesce((p_payload->>'checklist_confirmed')::boolean,false), coalesce((p_payload->>'review_confirmed')::boolean,false),
    coalesce(p_payload->>'original_observations',''), coalesce(p_payload->'totals','{}'::jsonb),
    coalesce(p_payload->'parsed_header','{}'::jsonb), p_payload->>'source_sha256', p_payload->>'source_pdf_path', 'draft', p_ator, now()
  ) ON CONFLICT (id) DO UPDATE SET
    numero_manifesto = excluded.numero_manifesto, data_emissao = excluded.data_emissao,
    motorista_id = excluded.motorista_id, motorista_nome = excluded.motorista_nome, placa = excluded.placa,
    tipo_veiculo = excluded.tipo_veiculo, numero_frete = excluded.numero_frete, endereco_origem = excluded.endereco_origem,
    partida_em = excluded.partida_em, jornada = excluded.jornada, jornada_confirmada = excluded.jornada_confirmada,
    veiculo_confirmado = excluded.veiculo_confirmado, checklist_confirmado = excluded.checklist_confirmado,
    revisao_administrativa = excluded.revisao_administrativa, observacoes_originais = excluded.observacoes_originais,
    totais = excluded.totais, cabecalho_extraido = excluded.cabecalho_extraido, hash_pdf = excluded.hash_pdf,
    caminho_pdf = excluded.caminho_pdf, status = 'draft', atualizado_em = now();

  FOR v_stop IN SELECT value FROM jsonb_array_elements(p_payload->'stops') LOOP
    v_idx := v_idx + 1;
    v_stop_id := coalesce(nullif(v_stop->>'id','')::uuid, gen_random_uuid());
    INSERT INTO public.global_manifesto_paradas (
      id, manifesto_id, sequencia, destinatario, endereco, cidade, uf, latitude, longitude,
      minutos_atendimento, janela_inicio, janela_fim, prazo_ate, parada_descanso_permitida, dados_confirmados
    ) VALUES (
      v_stop_id, v_id, v_idx,
      nullif(btrim(coalesce(v_stop->>'recipient','')),''), nullif(btrim(coalesce(v_stop->>'address','')),''),
      nullif(btrim(coalesce(v_stop->>'city','')),''), nullif(upper(btrim(coalesce(v_stop->>'state',''))),''),
      nullif(v_stop->>'latitude','')::double precision, nullif(v_stop->>'longitude','')::double precision,
      nullif(v_stop->>'service_minutes','')::integer, nullif(v_stop->>'window_start','')::timestamptz,
      nullif(v_stop->>'window_end','')::timestamptz, nullif(v_stop->>'deadline_at','')::timestamptz,
      coalesce((v_stop->>'rest_allowed')::boolean,false), coalesce((v_stop->>'confirmed')::boolean,false)
    );
    IF jsonb_typeof(coalesce(v_stop->'invoices','[]'::jsonb)) <> 'array' OR jsonb_array_length(coalesce(v_stop->'invoices','[]'::jsonb)) < 1 THEN RAISE EXCEPTION 'Cada parada precisa ter ao menos uma NF'; END IF;
    FOR v_invoice IN SELECT value FROM jsonb_array_elements(v_stop->'invoices') LOOP
      v_invoice_id := coalesce(nullif(v_invoice->>'id','')::uuid, gen_random_uuid());
      INSERT INTO public.global_manifesto_entregas (
        id, manifesto_id, parada_id, numero_nf, serie, chave_acesso, destinatario, endereco, cidade, uf,
        volumes, peso_real_kg, peso_taxado_kg, valor_nota, numero_pedido, origem_pedido
      ) VALUES (
        v_invoice_id, v_id, v_stop_id, nullif(btrim(coalesce(v_invoice->>'invoice_number','')),''),
        coalesce(v_invoice->>'series',''), nullif(v_invoice->>'access_key',''),
        coalesce(nullif(btrim(coalesce(v_invoice->>'recipient','')),''),nullif(btrim(coalesce(v_stop->>'recipient','')),'')),
        coalesce(nullif(btrim(coalesce(v_invoice->>'address','')),''),nullif(btrim(coalesce(v_stop->>'address','')),'')),
        coalesce(nullif(btrim(coalesce(v_invoice->>'city','')),''),nullif(btrim(coalesce(v_stop->>'city','')),'')),
        coalesce(nullif(upper(btrim(coalesce(v_invoice->>'state',''))),''),nullif(upper(btrim(coalesce(v_stop->>'state',''))),'')),
        nullif(v_invoice->>'volumes','')::integer, nullif(v_invoice->>'real_weight_kg','')::numeric,
        nullif(v_invoice->>'taxed_weight_kg','')::numeric, nullif(v_invoice->>'invoice_value','')::numeric,
        nullif(v_invoice->>'order_number',''), coalesce(v_invoice->>'order_number_source','unknown')
      );
    END LOOP;
  END LOOP;
  FOR v_rule IN SELECT value FROM jsonb_array_elements(coalesce(p_payload->'restrictions','[]'::jsonb)) LOOP
    INSERT INTO public.global_manifesto_restricoes (
      id, manifesto_id, parada_id, manifesto_entrega_id, tipo, escopo, referencia_pedido, obrigatoria,
      associacao_status, regra, evidencia_original, confirmada_por, confirmada_em
    ) VALUES (
      coalesce(nullif(v_rule->>'id','')::uuid, gen_random_uuid()), v_id,
      nullif(v_rule->>'stop_id','')::uuid, nullif(v_rule->>'invoice_id','')::uuid,
      btrim(coalesce(v_rule->>'kind','other')), coalesce(v_rule->>'scope','manifesto'),
      nullif(coalesce(v_rule->>'order_number',v_rule->>'excluded_order_number'),'')::text,
      coalesce((v_rule->>'required')::boolean,true), coalesce(v_rule->>'association_status','unresolved'),
      v_rule, coalesce(v_rule->>'original_text',p_payload->>'original_observations',''),
      CASE WHEN v_rule->>'association_status' IN ('confirmed','not_applicable') THEN p_ator ELSE NULL END,
      CASE WHEN v_rule->>'association_status' IN ('confirmed','not_applicable') THEN now() ELSE NULL END
    );
  END LOOP;
  RETURN v_id;
END;
$$;

CREATE OR REPLACE FUNCTION public.global_manifesto_planejar(p_ator uuid, p_manifesto uuid, p_rota jsonb)
RETURNS uuid LANGUAGE plpgsql SECURITY DEFINER SET search_path = pg_catalog, public, auth, pg_temp AS $$
DECLARE
  v_route_id uuid;
BEGIN
  IF NOT EXISTS (SELECT 1 FROM public.global_entrega_usuarios u WHERE u.user_id = p_ator AND u.perfil = 'admin' AND u.ativo = true) THEN RAISE EXCEPTION 'Somente administrador ativo'; END IF;
  IF NOT EXISTS (
    SELECT 1 FROM public.global_manifestos m WHERE m.id = p_manifesto AND m.status IN ('draft','planned')
      AND m.motorista_id IS NOT NULL AND m.veiculo_confirmado AND m.jornada_confirmada
      AND m.checklist_confirmado AND m.revisao_administrativa
      AND length(btrim(coalesce(m.endereco_origem,''))) >= 5 AND m.partida_em IS NOT NULL
  ) THEN RAISE EXCEPTION 'Confirme motorista, veículo, checklist, revisão, origem, partida e jornada antes da rota'; END IF;
  IF EXISTS (SELECT 1 FROM public.global_manifesto_restricoes r WHERE r.manifesto_id = p_manifesto AND r.obrigatoria AND (r.associacao_status NOT IN ('confirmed','matched_from_document','not_applicable') OR (r.escopo IN ('order','all_except_order') AND r.manifesto_entrega_id IS NULL))) THEN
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
                             'traffic_aware',coalesce((p_rota->>'traffic_aware')::boolean,false)));
  RETURN v_route_id;
END;
$$;

CREATE OR REPLACE FUNCTION public.global_manifesto_liberar(p_ator uuid, p_manifesto uuid, p_rota uuid)
RETURNS integer LANGUAGE plpgsql SECURITY DEFINER SET search_path = pg_catalog, public, auth, pg_temp AS $$
DECLARE
  v_m public.global_manifestos%ROWTYPE;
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
  IF NOT EXISTS (SELECT 1 FROM public.global_manifesto_rotas r WHERE r.id = p_rota AND r.manifesto_id = p_manifesto AND r.status = 'active' AND r.versao = v_m.versao_rota) THEN RAISE EXCEPTION 'Rota atual não encontrada'; END IF;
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
  SELECT p_manifesto, p_ator, 'manifest_released', r.sequencia, jsonb_build_object('route_id',r.id,'route_version',r.versao,'invoice_count',v_count)
    FROM public.global_manifesto_rotas r WHERE r.id = p_rota;
  RETURN v_count;
END;
$$;
