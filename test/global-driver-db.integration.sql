\set ON_ERROR_STOP on

-- Executar somente em global_driver_test, criado pelo harness local descartável.
INSERT INTO auth.users (id,email) VALUES
 ('10000000-0000-4000-8000-000000000001','admin@test.invalid'),
 ('10000000-0000-4000-8000-000000000002','driver1@test.invalid'),
 ('10000000-0000-4000-8000-000000000003','driver2@test.invalid');
INSERT INTO public.global_entrega_usuarios (user_id,nome,email,perfil,ativo) VALUES
 ('10000000-0000-4000-8000-000000000001','Admin Local','admin@test.invalid','admin',true),
 ('10000000-0000-4000-8000-000000000002','Motorista Um','driver1@test.invalid','motorista',true),
 ('10000000-0000-4000-8000-000000000003','Motorista Dois','driver2@test.invalid','motorista',true);

BEGIN;
SET LOCAL ROLE authenticated;
SELECT set_config('request.jwt.claim.sub','10000000-0000-4000-8000-000000000001',true);
DO $$ BEGIN
  IF (SELECT count(*) FROM public.global_driver_operational_settings) <> 1 THEN RAISE EXCEPTION 'TEST_FAILED: administrador ativo não lê configuração singleton'; END IF;
END $$;
SELECT set_config('request.jwt.claim.sub','10000000-0000-4000-8000-000000000002',true);
DO $$ BEGIN
  IF (SELECT count(*) FROM public.global_driver_operational_settings) <> 0 THEN RAISE EXCEPTION 'TEST_FAILED: motorista leu configuração administrativa'; END IF;
END $$;
ROLLBACK;

DO $$
DECLARE
  v_manifest uuid := '20000000-0000-4000-8000-000000000001';
  v_stop_a uuid := '30000000-0000-4000-8000-000000000001';
  v_stop_b uuid := '30000000-0000-4000-8000-000000000002';
  v_invoice_a uuid := '40000000-0000-4000-8000-000000000001';
  v_invoice_b uuid := '40000000-0000-4000-8000-000000000002';
  v_hash text := repeat('a',64);
  v_payload jsonb;
  v_sequence jsonb;
  v_reverse jsonb;
  v_route jsonb;
  v_route_id uuid;
  v_change jsonb;
  v_release_count integer;
  v_count integer;
  v_blocked boolean;
  v_audit_count integer;
BEGIN
  IF NOT EXISTS (
    SELECT 1 FROM public.global_driver_operational_settings
    WHERE id='global'
      AND default_origin_address='Mundial, Estrada Velha Guarulhos-São Miguel, 1971, Guarulhos - SP, Brasil'
      AND max_shift_minutes IS NULL AND max_continuous_drive_minutes IS NULL
      AND break_minutes IS NULL AND average_service_minutes IS NULL AND safety_buffer_minutes IS NULL
  ) THEN RAISE EXCEPTION 'TEST_FAILED: configuração inicial não preserva Mundial e parâmetros operacionais vazios'; END IF;
  IF has_table_privilege('anon','public.global_driver_operational_settings','SELECT') THEN RAISE EXCEPTION 'TEST_FAILED: anon recebeu privilégio de SELECT'; END IF;
  IF has_table_privilege('authenticated','public.global_driver_operational_settings','DELETE') THEN RAISE EXCEPTION 'TEST_FAILED: authenticated recebeu privilégio de DELETE'; END IF;
  v_payload := jsonb_build_object(
    'id',v_manifest,'manifest_number','TEST-MANIFEST-1','issue_date','2026-11-30',
    'driver_id','10000000-0000-4000-8000-000000000002','driver_name','Motorista Um',
    'vehicle_plate','TEST123','vehicle_type','Fiorino','origin_address','Depósito de teste, Rio de Janeiro/RJ',
    'departure_at','2026-12-01T07:00:00-03:00','duty',jsonb_build_object('max_shift_minutes',720,'max_continuous_drive_minutes',0,'break_minutes',0,'safety_buffer_minutes',17),
    'duty_confirmed',true,'vehicle_confirmed',true,'checklist_confirmed',true,'review_confirmed',true,
    'original_observations','Observação operacional de teste. Agendamento: recebimento às 10:00.','source_sha256',v_hash,
    'source_pdf_path','manifestos/'||v_manifest::text||'/'||v_hash||'.pdf',
    'stops',jsonb_build_array(
      jsonb_build_object('id',v_stop_a,'recipient','Destinatário A','address','Rua A, 10','city','Rio de Janeiro','state','RJ','service_minutes',10,'confirmed',true,
        'invoices',jsonb_build_array(jsonb_build_object('id',v_invoice_a,'invoice_number','1001','series','1','recipient','Destinatário A','address','Rua A, 10','city','Rio de Janeiro','state','RJ'))),
      jsonb_build_object('id',v_stop_b,'recipient','Destinatário B','address','Rua B, 20','city','Rio de Janeiro','state','RJ','service_minutes',10,'confirmed',true,
        'invoices',jsonb_build_array(jsonb_build_object('id',v_invoice_b,'invoice_number','1002','series','1','recipient','Destinatário B','address','Rua B, 20','city','Rio de Janeiro','state','RJ')))
    ),
    'restrictions',jsonb_build_array(
      jsonb_build_object('kind','appointment','scope','manifesto','required',true,'association_status','unresolved','original_text','Recebimento às 10:00'),
      jsonb_build_object('kind','deadline','scope','manifesto','required',true,'association_status','unresolved','original_text','Prazo obrigatório sem data confirmada')
    )
  );
  PERFORM public.global_manifesto_salvar_rascunho('10000000-0000-4000-8000-000000000001',v_payload);
  IF (SELECT jornada->>'safety_buffer_minutes' FROM public.global_manifestos WHERE id=v_manifest) <> '17' THEN RAISE EXCEPTION 'TEST_FAILED: safety_buffer_minutes não foi persistido em jornada'; END IF;
  SELECT jsonb_agg(to_jsonb(id) ORDER BY sequencia) INTO v_sequence FROM public.global_manifesto_paradas WHERE manifesto_id=v_manifest;
  v_route := jsonb_build_object('feasible',true,'source','google_routes_api','sequence',v_sequence,'arrivals','[]'::jsonb,'metrics',jsonb_build_object('legs','[]'::jsonb,'violations','[]'::jsonb),'traffic_aware',true);
  v_blocked := false;
  BEGIN
    PERFORM public.global_manifesto_planejar('10000000-0000-4000-8000-000000000001',v_manifest,v_route);
  EXCEPTION WHEN OTHERS THEN v_blocked := position('restrição obrigatória' in lower(SQLERRM)) > 0;
  END;
  IF NOT v_blocked THEN RAISE EXCEPTION 'TEST_FAILED: planejamento aceitou prazo obrigatório não resolvido'; END IF;

  v_payload := jsonb_set(v_payload,'{restrictions}',jsonb_build_array(
    jsonb_build_object('kind','appointment','scope','manifesto','required',true,'association_status','unresolved','original_text','Recebimento às 10:00')
  ));
  PERFORM public.global_manifesto_salvar_rascunho('10000000-0000-4000-8000-000000000001',v_payload);
  SELECT jsonb_agg(to_jsonb(id) ORDER BY sequencia) INTO v_sequence FROM public.global_manifesto_paradas WHERE manifesto_id=v_manifest;
  v_route := jsonb_build_object('feasible',true,'source','google_routes_api','sequence',v_sequence,'arrivals','[]'::jsonb,'metrics',jsonb_build_object('legs','[]'::jsonb,'violations','[]'::jsonb),'traffic_aware',true);
  v_route_id := public.global_manifesto_planejar('10000000-0000-4000-8000-000000000001',v_manifest,v_route);
  v_release_count := public.global_manifesto_liberar('10000000-0000-4000-8000-000000000001',v_manifest,v_route_id);
  IF v_release_count <> 2 THEN RAISE EXCEPTION 'TEST_FAILED: liberação atômica não criou duas NFs'; END IF;
  IF NOT EXISTS (SELECT 1 FROM public.global_manifesto_restricoes WHERE manifesto_id=v_manifest AND tipo='appointment' AND associacao_status='unresolved' AND manifesto_entrega_id IS NULL) THEN
    RAISE EXCEPTION 'TEST_FAILED: associação pendente de appointment foi alterada para liberar';
  END IF;
  IF (SELECT observacoes_originais FROM public.global_manifestos WHERE id=v_manifest) <> 'Observação operacional de teste. Agendamento: recebimento às 10:00.' THEN
    RAISE EXCEPTION 'TEST_FAILED: observações originais não foram preservadas integralmente';
  END IF;
  IF (SELECT status FROM public.global_manifestos WHERE id=v_manifest) <> 'released' THEN RAISE EXCEPTION 'TEST_FAILED: status inicial após release incorreto'; END IF;
  v_change := public.global_manifesto_iniciar('10000000-0000-4000-8000-000000000002',v_manifest);
  IF v_change->>'status' <> 'in_progress' OR coalesce((v_change->>'already_started')::boolean,true) THEN RAISE EXCEPTION 'TEST_FAILED: início do manifesto não foi gravado'; END IF;
  v_change := public.global_manifesto_iniciar('10000000-0000-4000-8000-000000000002',v_manifest);
  IF coalesce((v_change->>'already_started')::boolean,false) IS NOT TRUE THEN RAISE EXCEPTION 'TEST_FAILED: início repetido não foi idempotente'; END IF;

  v_reverse := jsonb_build_array(v_sequence->1,v_sequence->0);
  v_route := jsonb_build_object('feasible',true,'source','google_routes_api','sequence',v_reverse,'arrivals','[]'::jsonb,'metrics',jsonb_build_object('legs','[]'::jsonb,'violations','[]'::jsonb),'traffic_aware',true);
  v_blocked := false;
  BEGIN
    PERFORM public.global_manifesto_solicitar_reordenacao('10000000-0000-4000-8000-000000000002',v_manifest,v_reverse,jsonb_build_array('50000000-0000-4000-8000-000000000001','50000000-0000-4000-8000-000000000002'),'traffic',NULL,true,'Observação operacional de teste','no_impact','{}'::jsonb,v_route,true);
  EXCEPTION WHEN OTHERS THEN v_blocked := position('sequência original mudou' in SQLERRM)>0;
  END;
  IF NOT v_blocked THEN RAISE EXCEPTION 'TEST_FAILED: sequência-base obsoleta não foi recusada'; END IF;

  v_blocked := false;
  BEGIN
    PERFORM public.global_manifesto_solicitar_reordenacao('10000000-0000-4000-8000-000000000002',v_manifest,v_reverse,v_sequence,'traffic',NULL,false,'Observação operacional de teste','no_impact','{}'::jsonb,v_route,true);
  EXCEPTION WHEN OTHERS THEN v_blocked := position('Ciência e observações' in SQLERRM)>0;
  END;
  IF NOT v_blocked THEN RAISE EXCEPTION 'TEST_FAILED: reordenação sem ciência foi aceita'; END IF;
  v_blocked := false;
  BEGIN
    PERFORM public.global_manifesto_solicitar_reordenacao('10000000-0000-4000-8000-000000000002',v_manifest,v_reverse,v_sequence,'',NULL,true,'Observação operacional de teste','no_impact','{}'::jsonb,v_route,true);
  EXCEPTION WHEN OTHERS THEN v_blocked := position('Motivo inválido' in SQLERRM)>0;
  END;
  IF NOT v_blocked THEN RAISE EXCEPTION 'TEST_FAILED: reordenação sem motivo foi aceita'; END IF;

  v_change := public.global_manifesto_solicitar_reordenacao('10000000-0000-4000-8000-000000000002',v_manifest,v_reverse,v_sequence,'traffic',NULL,true,'Observação operacional de teste','no_impact','{}'::jsonb,v_route,true);
  IF v_change->>'status' <> 'applied' THEN RAISE EXCEPTION 'TEST_FAILED: reorder seguro não foi aplicado'; END IF;
  SELECT jsonb_agg(to_jsonb(id) ORDER BY sequencia) INTO v_sequence FROM public.global_manifesto_paradas WHERE manifesto_id=v_manifest;
  IF v_sequence <> v_reverse THEN RAISE EXCEPTION 'TEST_FAILED: ordem ativa não foi atualizada'; END IF;

  v_reverse := jsonb_build_array(v_sequence->1,v_sequence->0);
  v_route := jsonb_build_object('feasible',true,'source','google_routes_api','sequence',v_reverse,'arrivals','[]'::jsonb,'metrics',jsonb_build_object('legs','[]'::jsonb,'violations','[]'::jsonb),'traffic_aware',true);
  v_change := public.global_manifesto_solicitar_reordenacao('10000000-0000-4000-8000-000000000002',v_manifest,v_reverse,v_sequence,'traffic',NULL,true,'Observação operacional de teste','unknown','{}'::jsonb,NULL,true);
  IF v_change->>'status' <> 'pending_approval' THEN RAISE EXCEPTION 'TEST_FAILED: impacto desconhecido não foi encaminhado para aprovação'; END IF;
  v_route := jsonb_build_object('feasible',true,'source','google_routes_api','sequence',v_reverse,'arrivals','[]'::jsonb,'metrics',jsonb_build_object('legs','[]'::jsonb,'violations','[]'::jsonb),'traffic_aware',true);
  PERFORM public.global_manifesto_solicitar_reordenacao('10000000-0000-4000-8000-000000000002',v_manifest,v_reverse,v_sequence,'traffic',NULL,true,'Observação operacional de teste','no_impact','{}'::jsonb,v_route,true);
  v_blocked := false;
  BEGIN
    PERFORM public.global_manifesto_decidir_reordenacao('10000000-0000-4000-8000-000000000001',(v_change->>'id')::uuid,true,v_route,NULL);
  EXCEPTION WHEN OTHERS THEN v_blocked := position('sequência ativa mudou' in SQLERRM)>0;
  END;
  IF NOT v_blocked THEN RAISE EXCEPTION 'TEST_FAILED: aprovação obsoleta sobrescreveu rota mais nova'; END IF;

  SELECT jsonb_agg(to_jsonb(id) ORDER BY sequencia) INTO v_sequence FROM public.global_manifesto_paradas WHERE manifesto_id=v_manifest;
  v_reverse := jsonb_build_array(v_sequence->1,v_sequence->0);
  v_change := public.global_manifesto_solicitar_reordenacao('10000000-0000-4000-8000-000000000002',v_manifest,v_reverse,v_sequence,'traffic',NULL,true,'Observação operacional de teste','unknown','{}'::jsonb,NULL,true);
  v_route := jsonb_build_object('feasible',true,'source','google_routes_api','sequence',v_reverse,'arrivals','[]'::jsonb,'metrics',jsonb_build_object('legs','[]'::jsonb,'violations','[]'::jsonb),'traffic_aware',true);
  PERFORM public.global_manifesto_decidir_reordenacao('10000000-0000-4000-8000-000000000001',(v_change->>'id')::uuid,true,v_route,NULL);
  SELECT jsonb_agg(to_jsonb(id) ORDER BY sequencia) INTO v_sequence FROM public.global_manifesto_paradas WHERE manifesto_id=v_manifest;
  v_reverse := jsonb_build_array(v_sequence->1,v_sequence->0);
  v_change := public.global_manifesto_solicitar_reordenacao('10000000-0000-4000-8000-000000000002',v_manifest,v_reverse,v_sequence,'traffic',NULL,true,'Observação operacional de teste','unknown','{}'::jsonb,NULL,true);
  PERFORM public.global_manifesto_decidir_reordenacao('10000000-0000-4000-8000-000000000001',(v_change->>'id')::uuid,false,NULL,'Rejeição de teste');
  IF (SELECT status FROM public.global_manifesto_alteracoes WHERE id=(v_change->>'id')::uuid) <> 'rejected' THEN RAISE EXCEPTION 'TEST_FAILED: rejeição administrativa não foi gravada'; END IF;

  UPDATE public.global_entregas SET status='entregue',confirmado=true,entregue_em=now()
   WHERE id=(SELECT i.entrega_id FROM public.global_manifesto_entregas i WHERE i.manifesto_id=v_manifest AND i.parada_id=(v_sequence->>0)::uuid);
  IF (SELECT status FROM public.global_manifestos WHERE id=v_manifest) <> 'in_progress' OR
     (SELECT entregas_concluidas FROM public.global_manifestos WHERE id=v_manifest) <> 1 THEN
    RAISE EXCEPTION 'TEST_FAILED: baixa individual não iniciou o manifesto';
  END IF;
  v_blocked := false;
  BEGIN
    PERFORM public.global_manifesto_aplicar_rota('10000000-0000-4000-8000-000000000001',v_manifest,
      jsonb_build_object('feasible',true,'source','google_routes_api','sequence',jsonb_build_array(v_sequence->1,v_sequence->0),'arrivals','[]'::jsonb,'metrics','{}'::jsonb));
  EXCEPTION WHEN OTHERS THEN v_blocked := position('Entrega concluída não pode ser movida' in SQLERRM)>0;
  END;
  IF NOT v_blocked THEN RAISE EXCEPTION 'TEST_FAILED: parada concluída foi movida'; END IF;

  UPDATE public.global_entregas SET status='entregue',confirmado=true,entregue_em=now()
   WHERE id=(SELECT i.entrega_id FROM public.global_manifesto_entregas i WHERE i.manifesto_id=v_manifest AND i.parada_id=(v_sequence->>1)::uuid);
  IF (SELECT status FROM public.global_manifestos WHERE id=v_manifest) <> 'completed' OR
     (SELECT entregas_concluidas FROM public.global_manifestos WHERE id=v_manifest) <> 2 THEN
    RAISE EXCEPTION 'TEST_FAILED: todas as baixas não concluíram o manifesto';
  END IF;
  UPDATE public.global_entregas SET status='pendente',confirmado=false,entregue_em=NULL
   WHERE id=(SELECT i.entrega_id FROM public.global_manifesto_entregas i WHERE i.manifesto_id=v_manifest AND i.parada_id=(v_sequence->>1)::uuid);
  IF (SELECT status FROM public.global_manifestos WHERE id=v_manifest) <> 'in_progress' OR
     (SELECT entregas_concluidas FROM public.global_manifestos WHERE id=v_manifest) <> 1 THEN
    RAISE EXCEPTION 'TEST_FAILED: reversão administrativa de baixa não reabriu o manifesto';
  END IF;
  UPDATE public.global_entregas SET status='pendente',confirmado=false,entregue_em=NULL
   WHERE id=(SELECT i.entrega_id FROM public.global_manifesto_entregas i WHERE i.manifesto_id=v_manifest AND i.parada_id=(v_sequence->>0)::uuid);
  IF (SELECT status FROM public.global_manifestos WHERE id=v_manifest) <> 'in_progress' OR
     (SELECT entregas_concluidas FROM public.global_manifestos WHERE id=v_manifest) <> 0 THEN
    RAISE EXCEPTION 'TEST_FAILED: reabertura de todas as baixas perdeu o estado em andamento';
  END IF;

  v_blocked := false;
  BEGIN
    INSERT INTO public.global_entregas (motorista_id,numero_nf,serie,status)
    VALUES ('10000000-0000-4000-8000-000000000002','0001001','1','pendente');
  EXCEPTION WHEN unique_violation THEN v_blocked := true;
  END;
  IF NOT v_blocked THEN RAISE EXCEPTION 'TEST_FAILED: fluxo legado permitiu NF duplicada normalizada'; END IF;

  SELECT count(*) INTO v_audit_count FROM public.global_manifesto_rota_auditoria WHERE manifesto_id=v_manifest;
  IF v_audit_count < 6 THEN RAISE EXCEPTION 'TEST_FAILED: eventos de auditoria ausentes'; END IF;
  v_blocked := false;
  BEGIN
    UPDATE public.global_manifesto_rota_auditoria SET detalhes='{}'::jsonb WHERE manifesto_id=v_manifest;
  EXCEPTION WHEN OTHERS THEN v_blocked := position('imutável' in SQLERRM)>0;
  END;
  IF NOT v_blocked THEN RAISE EXCEPTION 'TEST_FAILED: auditoria foi alterável'; END IF;
  RAISE NOTICE 'PASS: release, bloqueio de restrição, reordenação, ciência/motivo, stale sequence, aprovação/rejeição, baixa, status, NF duplicada e auditoria';
END $$;

-- Em produção as tabelas novas revogam SELECT dos papéis cliente. Concedemos SELECT apenas
-- neste banco local para testar também a filtragem RLS sob motorista ativo/inativo.
GRANT SELECT ON public.global_manifestos, public.global_manifesto_paradas, public.global_manifesto_entregas,
  public.global_manifesto_restricoes, public.global_manifesto_rotas, public.global_manifesto_alteracoes,
  public.global_manifesto_rota_auditoria TO authenticated;
SET ROLE authenticated;
SELECT set_config('request.jwt.claim.sub','10000000-0000-4000-8000-000000000002',false);
DO $$ BEGIN
  IF (SELECT count(*) FROM public.global_manifestos WHERE id='20000000-0000-4000-8000-000000000001') <> 1 THEN RAISE EXCEPTION 'TEST_FAILED: motorista ativo não vê manifesto atribuído'; END IF;
  IF (SELECT count(*) FROM public.global_manifesto_paradas WHERE manifesto_id='20000000-0000-4000-8000-000000000001') <> 2 THEN RAISE EXCEPTION 'TEST_FAILED: motorista ativo não vê paradas atribuídas'; END IF;
END $$;
SELECT set_config('request.jwt.claim.sub','10000000-0000-4000-8000-000000000003',false);
DO $$ BEGIN
  IF (SELECT count(*) FROM public.global_manifestos WHERE id='20000000-0000-4000-8000-000000000001') <> 0 THEN RAISE EXCEPTION 'TEST_FAILED: motorista cruzado acessou manifesto alheio'; END IF;
  IF (SELECT count(*) FROM public.global_manifesto_paradas WHERE manifesto_id='20000000-0000-4000-8000-000000000001') <> 0 THEN RAISE EXCEPTION 'TEST_FAILED: motorista cruzado acessou paradas alheias'; END IF;
END $$;
RESET ROLE;
UPDATE public.global_entrega_usuarios SET ativo=false WHERE user_id='10000000-0000-4000-8000-000000000002';
SET ROLE authenticated;
SELECT set_config('request.jwt.claim.sub','10000000-0000-4000-8000-000000000002',false);
DO $$ BEGIN
  IF (SELECT count(*) FROM public.global_manifestos WHERE id='20000000-0000-4000-8000-000000000001') <> 0 THEN RAISE EXCEPTION 'TEST_FAILED: motorista desativado ainda vê manifesto'; END IF;
END $$;
RESET ROLE;

DO $$ BEGIN
  IF has_table_privilege('anon','public.global_manifestos','SELECT') THEN RAISE EXCEPTION 'TEST_FAILED: anon recebeu privilégio direto'; END IF;
  IF has_table_privilege('authenticated','public.global_manifesto_rota_auditoria','DELETE') THEN RAISE EXCEPTION 'TEST_FAILED: authenticated recebeu DELETE em auditoria'; END IF;
  IF has_table_privilege('service_role','public.global_manifesto_rota_auditoria','UPDATE') OR has_table_privilege('service_role','public.global_manifesto_rota_auditoria','DELETE') THEN RAISE EXCEPTION 'TEST_FAILED: service_role recebeu edição de auditoria'; END IF;
  IF has_function_privilege('authenticated','public.global_manifesto_iniciar(uuid,uuid)','EXECUTE') OR has_function_privilege('anon','public.global_manifesto_iniciar(uuid,uuid)','EXECUTE') THEN RAISE EXCEPTION 'TEST_FAILED: papel cliente pode iniciar manifesto fora da Edge Function'; END IF;
END $$;
SELECT 'PASS: RLS por atribuição/perfil ativo e grants mínimos' AS result;

-- Policy estreita de Storage: somente administrador ativo pode inserir no prefixo de manifestos.
GRANT INSERT ON storage.objects TO authenticated;
SET ROLE authenticated;
SELECT set_config('request.jwt.claim.sub','10000000-0000-4000-8000-000000000001',false);
INSERT INTO storage.objects (bucket_id,name)
VALUES ('global-entregas','manifestos/60000000-0000-4000-8000-000000000001/'||repeat('b',64)||'.pdf');
RESET ROLE;
UPDATE public.global_entrega_usuarios SET ativo=false WHERE user_id='10000000-0000-4000-8000-000000000001';
SET ROLE authenticated;
SELECT set_config('request.jwt.claim.sub','10000000-0000-4000-8000-000000000001',false);
DO $$
DECLARE v_denied boolean := false;
BEGIN
  BEGIN
    INSERT INTO storage.objects (bucket_id,name)
    VALUES ('global-entregas','manifestos/60000000-0000-4000-8000-000000000002/'||repeat('c',64)||'.pdf');
  EXCEPTION WHEN insufficient_privilege THEN v_denied := true;
  END;
  IF NOT v_denied THEN RAISE EXCEPTION 'TEST_FAILED: administrador inativo fez upload direto para manifestos'; END IF;
END $$;
RESET ROLE;
UPDATE public.global_entrega_usuarios SET ativo=true WHERE user_id='10000000-0000-4000-8000-000000000001';
SELECT 'PASS: policy de Storage exige administrador ativo' AS result;

UPDATE public.global_entrega_usuarios SET ativo=true WHERE user_id='10000000-0000-4000-8000-000000000002';
-- Um ponto de entrega pode manter várias NFs, cada qual ligada à sua entrega individual.
DO $$
DECLARE
  v_manifest uuid := '20000000-0000-4000-8000-000000000002';
  v_stop uuid := '30000000-0000-4000-8000-000000000003';
  v_hash text := repeat('d',64);
  v_payload jsonb;
  v_route jsonb;
  v_route_id uuid;
  v_released integer;
BEGIN
  v_payload := jsonb_build_object(
    'id',v_manifest,'manifest_number','TEST-MULTI-NF','driver_id','10000000-0000-4000-8000-000000000002',
    'driver_name','Motorista Um','vehicle_plate','TEST123','vehicle_type','Fiorino','origin_address','Depósito, Rio de Janeiro/RJ',
    'departure_at','2026-12-01T07:00:00-03:00','duty',jsonb_build_object('max_shift_minutes',720,'max_continuous_drive_minutes',0,'break_minutes',0,'safety_buffer_minutes',0),
    'duty_confirmed',true,'vehicle_confirmed',true,'checklist_confirmed',true,'review_confirmed',true,
    'source_sha256',v_hash,'source_pdf_path','manifestos/'||v_manifest::text||'/'||v_hash||'.pdf',
    'stops',jsonb_build_array(jsonb_build_object(
      'id',v_stop,'recipient','Destinatário compartilhado','address','Rua Única, 10','city','Rio de Janeiro','state','RJ',
      'service_minutes',12,'confirmed',true,'invoices',jsonb_build_array(
        jsonb_build_object('id','40000000-0000-4000-8000-000000000003','invoice_number','2001','series','1','recipient','Destinatário compartilhado','address','Rua Única, 10','city','Rio de Janeiro','state','RJ'),
        jsonb_build_object('id','40000000-0000-4000-8000-000000000004','invoice_number','2002','series','1','recipient','Destinatário compartilhado','address','Rua Única, 10','city','Rio de Janeiro','state','RJ')
      )
    )),
    'restrictions','[]'::jsonb
  );
  PERFORM public.global_manifesto_salvar_rascunho('10000000-0000-4000-8000-000000000001',v_payload);
  v_route := jsonb_build_object('feasible',true,'source','google_routes_api','sequence',jsonb_build_array(to_jsonb(v_stop)),'arrivals','[]'::jsonb,'metrics',jsonb_build_object('legs','[]'::jsonb,'violations','[]'::jsonb),'traffic_aware',true);
  v_route_id := public.global_manifesto_planejar('10000000-0000-4000-8000-000000000001',v_manifest,v_route);
  v_released := public.global_manifesto_liberar('10000000-0000-4000-8000-000000000001',v_manifest,v_route_id);
  IF v_released <> 2 OR (SELECT count(*) FROM public.global_manifesto_paradas WHERE manifesto_id=v_manifest) <> 1 OR
     (SELECT count(DISTINCT parada_id) FROM public.global_manifesto_entregas WHERE manifesto_id=v_manifest) <> 1 OR
     (SELECT count(*) FROM public.global_entregas e JOIN public.global_manifesto_entregas i ON i.entrega_id=e.id WHERE i.manifesto_id=v_manifest) <> 2 THEN
    RAISE EXCEPTION 'TEST_FAILED: múltiplas NFs na mesma parada não foram liberadas com baixas individuais';
  END IF;
END $$;
SELECT 'PASS: duas NFs em uma parada, com entregas individuais' AS result;


-- Rascunho incompleto é armazenado sem inventar valores; rota e liberação continuam bloqueadas.
DO $$
DECLARE
  v_manifest uuid := '20000000-0000-4000-8000-000000000003';
  v_stop uuid := '30000000-0000-4000-8000-000000000004';
  v_invoice uuid := '40000000-0000-4000-8000-000000000005';
  v_route uuid := '50000000-0000-4000-8000-000000000003';
  v_hash text := repeat('e',64);
  v_payload jsonb;
  v_route_doc jsonb;
  v_blocked boolean;
BEGIN
  v_payload := jsonb_build_object(
    'id',v_manifest,'manifest_number','TEST-PARTIAL-DRAFT','driver_id','10000000-0000-4000-8000-000000000002',
    'driver_name','Motorista Um','vehicle_plate','TEST123','vehicle_type','Fiorino',
    'origin_address','Mundial, Estrada Velha Guarulhos-São Miguel, 1971, Guarulhos - SP, Brasil',
    'departure_at','2026-12-01T07:00:00-03:00',
    'duty',jsonb_build_object('max_shift_minutes',720,'max_continuous_drive_minutes',0,'break_minutes',0,'safety_buffer_minutes',0),
    'duty_confirmed',true,'vehicle_confirmed',true,'checklist_confirmed',true,'review_confirmed',true,
    'source_sha256',v_hash,'source_pdf_path','manifestos/'||v_manifest::text||'/'||v_hash||'.pdf',
    'stops',jsonb_build_array(jsonb_build_object(
      'id',v_stop,'recipient','','address','','city','','state','','service_minutes',null,'confirmed',false,
      'invoices',jsonb_build_array(jsonb_build_object('id',v_invoice,'invoice_number','','series','1','recipient','','address','','city','','state',''))
    )),
    'restrictions','[]'::jsonb
  );
  PERFORM public.global_manifesto_salvar_rascunho('10000000-0000-4000-8000-000000000001',v_payload);
  IF NOT EXISTS (SELECT 1 FROM public.global_manifesto_paradas WHERE id=v_stop AND destinatario IS NULL AND endereco IS NULL AND cidade IS NULL AND uf IS NULL AND minutos_atendimento IS NULL AND dados_confirmados=false) OR
     NOT EXISTS (SELECT 1 FROM public.global_manifesto_entregas WHERE id=v_invoice AND numero_nf IS NULL AND destinatario IS NULL AND endereco IS NULL AND cidade IS NULL AND uf IS NULL) THEN
    RAISE EXCEPTION 'TEST_FAILED: campos pendentes do rascunho não foram preservados como NULL';
  END IF;

  v_route_doc := jsonb_build_object('feasible',true,'source','google_routes_api','sequence',jsonb_build_array(to_jsonb(v_stop)),'arrivals','[]'::jsonb,'metrics',jsonb_build_object('legs','[]'::jsonb,'violations','[]'::jsonb),'traffic_aware',true);
  v_blocked := false;
  BEGIN
    PERFORM public.global_manifesto_planejar('10000000-0000-4000-8000-000000000001',v_manifest,v_route_doc);
  EXCEPTION WHEN OTHERS THEN v_blocked := position('parada' in lower(SQLERRM))>0;
  END;
  IF NOT v_blocked THEN RAISE EXCEPTION 'TEST_FAILED: planejamento aceitou parada de rascunho incompleta'; END IF;

  UPDATE public.global_manifesto_paradas SET destinatario='Destinatário de teste',endereco='Rua de teste, 10',cidade='Guarulhos',uf='SP',minutos_atendimento=10,dados_confirmados=true WHERE id=v_stop;
  UPDATE public.global_manifesto_entregas SET destinatario='Destinatário de teste',endereco='Rua de teste, 10',cidade='Guarulhos',uf='SP' WHERE id=v_invoice;
  v_blocked := false;
  BEGIN
    PERFORM public.global_manifesto_planejar('10000000-0000-4000-8000-000000000001',v_manifest,v_route_doc);
  EXCEPTION WHEN OTHERS THEN v_blocked := position('nota fiscal' in lower(SQLERRM))>0;
  END;
  IF NOT v_blocked THEN RAISE EXCEPTION 'TEST_FAILED: planejamento aceitou NF sem número'; END IF;

  INSERT INTO public.global_manifesto_rotas (id,manifesto_id,versao,status,sequencia,chegadas,metricas,fonte,trafego_considerado,calculada_por)
  VALUES (v_route,v_manifest,1,'active',jsonb_build_array(to_jsonb(v_stop)),'[]'::jsonb,'{}'::jsonb,'google_routes_api',true,'10000000-0000-4000-8000-000000000001');
  UPDATE public.global_manifestos SET status='planned',versao_rota=1 WHERE id=v_manifest;
  v_blocked := false;
  BEGIN
    PERFORM public.global_manifesto_liberar('10000000-0000-4000-8000-000000000001',v_manifest,v_route);
  EXCEPTION WHEN OTHERS THEN v_blocked := position('nota fiscal' in lower(SQLERRM))>0;
  END;
  IF NOT v_blocked OR (SELECT status FROM public.global_manifestos WHERE id=v_manifest) <> 'planned' THEN
    RAISE EXCEPTION 'TEST_FAILED: liberação não recusou NF incompleta ou alterou o estado do rascunho';
  END IF;
  RAISE NOTICE 'PASS: rascunho incompleto persistido; planejamento e liberação recusam parada/NF pendentes';
END $$;
SELECT 'PASS: rascunho parcial com guardas de planejamento e liberação' AS result;


-- Rota manual_review: libera somente dados conferidos, ignora agendamento informativo,
-- não persiste ETA/distância e permite recálculo administrativo apenas antes do início.
DO $$
DECLARE
  v_manifest uuid := '20000000-0000-4000-8000-000000000004';
  v_stop_a uuid := '30000000-0000-4000-8000-000000000005';
  v_stop_b uuid := '30000000-0000-4000-8000-000000000006';
  v_invoice_a uuid := '40000000-0000-4000-8000-000000000006';
  v_invoice_b uuid := '40000000-0000-4000-8000-000000000007';
  v_hash text := repeat('f',64);
  v_payload jsonb;
  v_sequence jsonb;
  v_route jsonb;
  v_validated jsonb;
  v_route_id uuid;
  v_new_route_id uuid;
  v_release_count integer;
  v_status text;
  v_link_count integer;
  v_blocked boolean;
BEGIN
  v_payload := jsonb_build_object(
    'id',v_manifest,'manifest_number','TEST-MANUAL-REVIEW','issue_date','2026-12-01',
    'driver_id','10000000-0000-4000-8000-000000000002','driver_name','Motorista Um',
    'vehicle_plate','TEST123','vehicle_type','Fiorino','origin_address','Mundial, Estrada Velha Guarulhos-São Miguel, 1971, Guarulhos - SP, Brasil',
    'departure_at','2026-12-01T07:00:00-03:00',
    'duty',jsonb_build_object('max_shift_minutes',720,'max_continuous_drive_minutes',0,'break_minutes',0,'safety_buffer_minutes',0),
    'duty_confirmed',true,'vehicle_confirmed',true,'checklist_confirmed',true,'review_confirmed',true,
    'original_observations','Agendamento da entrega A às 08:00. Orientação operacional original.',
    'source_sha256',v_hash,'source_pdf_path','manifestos/'||v_manifest::text||'/'||v_hash||'.pdf',
    'stops',jsonb_build_array(
      jsonb_build_object('id',v_stop_a,'recipient','Destinatário A','address','Rua A, 10','city','Guarulhos','state','SP','service_minutes',10,'confirmed',true,
        'invoices',jsonb_build_array(jsonb_build_object('id',v_invoice_a,'invoice_number','3001','series','1','recipient','Destinatário A','address','Rua A, 10','city','Guarulhos','state','SP'))),
      jsonb_build_object('id',v_stop_b,'recipient','Destinatário B','address','Rua B, 20','city','Guarulhos','state','SP','service_minutes',10,'confirmed',true,
        'invoices',jsonb_build_array(jsonb_build_object('id',v_invoice_b,'invoice_number','3002','series','1','recipient','Destinatário B','address','Rua B, 20','city','Guarulhos','state','SP')))
    ),
    'restrictions',jsonb_build_array(jsonb_build_object('kind','appointment','scope','manifesto','required',true,'association_status','unresolved','original_text','Agendamento obrigatório sem vínculo confirmado'))
  );
  PERFORM public.global_manifesto_salvar_rascunho('10000000-0000-4000-8000-000000000001',v_payload);
  v_sequence := jsonb_build_array(to_jsonb(v_stop_a),to_jsonb(v_stop_b));
  v_route := jsonb_build_object(
    'feasible',false,'source','manual_review','validation_status','pending','provisional',true,
    'sequence',v_sequence,'arrivals','[]'::jsonb,'geometry',NULL,'traffic_aware',false,
    'metrics',jsonb_build_object('validation_status','pending','provisional',true,'validation_reason','route_provider_unavailable',
      'distance_meters',NULL,'estimated_completion_at',NULL,'legs','[]'::jsonb,'pauses','[]'::jsonb,
      'violations','[]'::jsonb,'blockers',jsonb_build_array('Rota ainda não validada; não há horários estimados.'),'geometry',NULL)
  );
  v_blocked := false;
  BEGIN
    PERFORM public.global_manifesto_planejar('10000000-0000-4000-8000-000000000001',v_manifest,
      jsonb_set(v_route,'{metrics,distance_meters}','123'::jsonb));
  EXCEPTION WHEN OTHERS THEN v_blocked := position('sem ETA' in SQLERRM)>0;
  END;
  IF NOT v_blocked OR (SELECT versao_rota FROM public.global_manifestos WHERE id=v_manifest) <> 0 OR
     EXISTS (SELECT 1 FROM public.global_manifesto_rotas WHERE manifesto_id=v_manifest) THEN
    RAISE EXCEPTION 'TEST_FAILED: rota manual persistiu distância ou deixou estado parcial após erro';
  END IF;
  v_route_id := public.global_manifesto_planejar('10000000-0000-4000-8000-000000000001',v_manifest,v_route);
  IF (SELECT fonte FROM public.global_manifesto_rotas WHERE id=v_route_id) <> 'manual_review' OR
     (SELECT chegadas FROM public.global_manifesto_rotas WHERE id=v_route_id) <> '[]'::jsonb OR
     (SELECT metricas->'distance_meters' FROM public.global_manifesto_rotas WHERE id=v_route_id) <> 'null'::jsonb OR
     (SELECT metricas->'estimated_completion_at' FROM public.global_manifesto_rotas WHERE id=v_route_id) <> 'null'::jsonb OR
     (SELECT sequencia FROM public.global_manifesto_rotas WHERE id=v_route_id) <> v_sequence THEN
    RAISE EXCEPTION 'TEST_FAILED: manual_review não preservou sequência sem ETA/distância';
  END IF;
  v_release_count := public.global_manifesto_liberar('10000000-0000-4000-8000-000000000001',v_manifest,v_route_id);
  SELECT status INTO v_status FROM public.global_manifestos WHERE id=v_manifest;
  SELECT count(*) INTO v_link_count FROM public.global_manifesto_entregas WHERE manifesto_id=v_manifest AND entrega_id IS NOT NULL;
  IF v_release_count <> 2 OR v_status <> 'released' OR v_link_count <> 2 THEN
    RAISE EXCEPTION 'TEST_FAILED: liberação manual_review retornou deliveries=%, status=%, vínculos=%',v_release_count,v_status,v_link_count;
  END IF;
  IF NOT EXISTS (SELECT 1 FROM public.global_manifesto_restricoes WHERE manifesto_id=v_manifest AND tipo='appointment' AND associacao_status='unresolved' AND manifesto_entrega_id IS NULL) THEN
    RAISE EXCEPTION 'TEST_FAILED: appointment não associado deixou de ser apenas informativo';
  END IF;
  RAISE NOTICE 'PASS: rota manual_review liberada sem ETA com appointment não associado e observação preservada';
END $$;

BEGIN;
SET LOCAL ROLE authenticated;
SELECT set_config('request.jwt.claim.sub','10000000-0000-4000-8000-000000000002',true);
DO $$ BEGIN
  IF (SELECT count(*) FROM public.global_manifestos WHERE id='20000000-0000-4000-8000-000000000004' AND status='released') <> 1 THEN
    RAISE EXCEPTION 'TEST_FAILED: motorista não vê manifesto liberado com rota provisória';
  END IF;
  IF (SELECT count(*) FROM public.global_manifesto_paradas WHERE manifesto_id='20000000-0000-4000-8000-000000000004') <> 2 THEN
    RAISE EXCEPTION 'TEST_FAILED: motorista não vê endereços das entregas provisórias';
  END IF;
  IF NOT EXISTS (SELECT 1 FROM public.global_manifesto_rotas WHERE manifesto_id='20000000-0000-4000-8000-000000000004' AND status='active' AND fonte='manual_review' AND chegadas='[]'::jsonb) THEN
    RAISE EXCEPTION 'TEST_FAILED: motorista não vê estado manual_review sem horários';
  END IF;
END $$;
ROLLBACK;

DO $$
DECLARE
  v_manifest uuid := '20000000-0000-4000-8000-000000000004';
  v_stop_a uuid := '30000000-0000-4000-8000-000000000005';
  v_stop_b uuid := '30000000-0000-4000-8000-000000000006';
  v_sequence jsonb := jsonb_build_array(to_jsonb('30000000-0000-4000-8000-000000000005'::uuid),to_jsonb('30000000-0000-4000-8000-000000000006'::uuid));
  v_route jsonb;
  v_bad_route jsonb;
  v_first_route uuid;
  v_new_route uuid;
  v_blocked boolean;
BEGIN
  SELECT id INTO v_first_route FROM public.global_manifesto_rotas WHERE manifesto_id=v_manifest AND status='active';
  v_route := jsonb_build_object('feasible',true,'source','google_routes_api','validation_status','validated','sequence',v_sequence,
    'arrivals',jsonb_build_array(
      jsonb_build_object('stop_id',v_stop_a,'arrival_at','2026-12-01T11:00:00Z','completion_at','2026-12-01T11:10:00Z'),
      jsonb_build_object('stop_id',v_stop_b,'arrival_at','2026-12-01T12:00:00Z','completion_at','2026-12-01T12:10:00Z')),
    'geometry',NULL,'traffic_aware',true,
    'metrics',jsonb_build_object('validation_status','validated','distance_meters',2500,'estimated_completion_at','2026-12-01T12:10:00Z','legs',jsonb_build_array('{}'::jsonb,'{}'::jsonb),'violations','[]'::jsonb));
  v_new_route := public.global_manifesto_planejar('10000000-0000-4000-8000-000000000001',v_manifest,v_route);
  IF v_new_route=v_first_route OR (SELECT versao_rota FROM public.global_manifestos WHERE id=v_manifest) <> 2 OR
     (SELECT status FROM public.global_manifestos WHERE id=v_manifest) <> 'released' OR
     (SELECT status FROM public.global_manifesto_rotas WHERE id=v_first_route) <> 'superseded' OR
     (SELECT status FROM public.global_manifesto_rotas WHERE id=v_new_route) <> 'active' THEN
    RAISE EXCEPTION 'TEST_FAILED: recálculo pré-início não versionou/substituiu a rota ativa mantendo o manifesto liberado';
  END IF;
  v_bad_route := jsonb_set(v_route,'{sequence}',jsonb_build_array(to_jsonb(v_stop_a),to_jsonb(v_stop_a)));
  v_blocked := false;
  BEGIN
    PERFORM public.global_manifesto_planejar('10000000-0000-4000-8000-000000000001',v_manifest,v_bad_route);
  EXCEPTION WHEN OTHERS THEN v_blocked := position('exatamente as paradas' in SQLERRM)>0;
  END;
  IF NOT v_blocked OR (SELECT id FROM public.global_manifesto_rotas WHERE manifesto_id=v_manifest AND status='active') <> v_new_route OR
     (SELECT versao_rota FROM public.global_manifestos WHERE id=v_manifest) <> 2 THEN
    RAISE EXCEPTION 'TEST_FAILED: falha de recálculo substituiu ou alterou a rota ativa';
  END IF;
  UPDATE public.global_manifestos SET iniciado_em=now() WHERE id=v_manifest;
  v_blocked := false;
  BEGIN
    PERFORM public.global_manifesto_planejar('10000000-0000-4000-8000-000000000001',v_manifest,v_route);
  EXCEPTION WHEN OTHERS THEN v_blocked := position('antes do início' in SQLERRM)>0;
  END;
  IF NOT v_blocked OR (SELECT id FROM public.global_manifesto_rotas WHERE manifesto_id=v_manifest AND status='active') <> v_new_route THEN
    RAISE EXCEPTION 'TEST_FAILED: recálculo após início foi aceito ou alterou a rota';
  END IF;
  IF NOT EXISTS (SELECT 1 FROM public.global_manifesto_rota_auditoria WHERE manifesto_id=v_manifest AND evento='route_planned' AND detalhes->>'recalculation'='true') THEN
    RAISE EXCEPTION 'TEST_FAILED: recálculo não foi auditado';
  END IF;
  RAISE NOTICE 'PASS: recálculo, versionamento, preservação em falha e bloqueio após início';
END $$;


DO $$
DECLARE
  v_case integer;
  v_manifest uuid;
  v_stop uuid;
  v_invoice uuid;
  v_delivery uuid;
  v_hash text;
  v_payload jsonb;
  v_result jsonb;
  v_blocked boolean;
BEGIN
  IF NOT has_function_privilege('authenticated','public.global_manifesto_excluir_rascunho(uuid)','EXECUTE') OR
     has_function_privilege('anon','public.global_manifesto_excluir_rascunho(uuid)','EXECUTE') OR
     NOT has_table_privilege('authenticated','storage.objects','SELECT') OR
     NOT has_table_privilege('authenticated','storage.objects','DELETE') THEN
    RAISE EXCEPTION 'TEST_FAILED: privilégios da RPC/Storage não estão delimitados aos usuários esperados';
  END IF;
  PERFORM set_config('request.jwt.claim.sub','10000000-0000-4000-8000-000000000001',true);

  FOR v_case IN 1..4 LOOP
    v_hash := repeat('d',60)||lpad(to_hex(v_case),4,'0');
    v_manifest := ('20000000-0000-4000-8000-'||lpad((100+v_case)::text,12,'0'))::uuid;
    v_stop := ('30000000-0000-4000-8000-'||lpad((120+v_case)::text,12,'0'))::uuid;
    v_invoice := ('40000000-0000-4000-8000-'||lpad((120+v_case)::text,12,'0'))::uuid;
    v_payload := jsonb_build_object(
      'id',v_manifest,'manifest_number','TEST-MANIFEST-DELETE-'||v_case,'issue_date','2026-12-01',
      'source_sha256',v_hash,'source_pdf_path','manifestos/'||v_manifest::text||'/'||v_hash||'.pdf',
      'original_observations','Rascunho local de teste sem dados operacionais',
      'stops',jsonb_build_array(jsonb_build_object(
        'id',v_stop,'recipient','Destinatário teste','address','Rua de teste, 10','city','Guarulhos','state','SP',
        'service_minutes',10,'confirmed',false,
        'invoices',jsonb_build_array(jsonb_build_object(
          'id',v_invoice,'invoice_number','DELETE-'||v_case,'series','1','recipient','Destinatário teste',
          'address','Rua de teste, 10','city','Guarulhos','state','SP'
        ))
      )),
      'restrictions',jsonb_build_array(
        jsonb_build_object('invoice_id',v_invoice,'kind','scheduled_order','scope','order','order_number','ORDER-TEST-1','required',true,'association_status','confirmed','original_text','Agendamento confirmado pelo administrador'),
        jsonb_build_object('invoice_id',v_invoice,'kind','scheduled_order','scope','order','order_number','ORDER-TEST-2','required',true,'association_status','confirmed','original_text','Associação confirmada pelo administrador'),
        jsonb_build_object('invoice_id',v_invoice,'kind','scheduled_order','scope','order','order_number','ORDER-TEST-3','required',true,'association_status','matched_from_document','original_text','Associação localizada no documento')
      )
    );
    PERFORM public.global_manifesto_salvar_rascunho('10000000-0000-4000-8000-000000000001',v_payload);

    IF v_case=1 THEN
      INSERT INTO storage.objects(bucket_id,name) VALUES
        ('global-entregas','manifestos/'||v_manifest::text||'/'||v_hash||'.pdf'),
        ('global-entregas','manifestos/20000000-0000-4000-8000-999999999999/'||v_hash||'.pdf');
      v_result := public.global_manifesto_excluir_rascunho(v_manifest);
      IF EXISTS (SELECT 1 FROM public.global_manifestos WHERE id=v_manifest) OR
         EXISTS (SELECT 1 FROM public.global_manifesto_restricoes WHERE manifesto_id=v_manifest) OR
         NOT EXISTS (SELECT 1 FROM public.global_manifesto_exclusoes_auditoria a
                     WHERE a.id=(v_result->>'audit_id')::uuid AND a.manifesto_id=v_manifest
                       AND a.ator_id='10000000-0000-4000-8000-000000000001'
                       AND a.ator_nome='Admin Local' AND a.pdf_cleanup_pending
                       AND jsonb_array_length(a.restricoes_snapshot)=3
                       AND (SELECT count(*) FROM jsonb_array_elements(a.restricoes_snapshot) r
                            WHERE r->>'associacao_status'='confirmed'
                              AND r->>'confirmada_por'='10000000-0000-4000-8000-000000000001'
                              AND r->>'confirmada_em' IS NOT NULL)=2
                       AND (SELECT count(*) FROM jsonb_array_elements(a.restricoes_snapshot) r
                            WHERE r->>'associacao_status'='matched_from_document'
                              AND r->>'confirmada_por' IS NULL
                              AND r->>'confirmada_em' IS NULL)=1) THEN
        RAISE EXCEPTION 'TEST_FAILED: draft foi removido sem preservar confirmações, ator e horário no snapshot';
      END IF;
    ELSE
      IF v_case=2 THEN
        UPDATE public.global_manifestos SET status='planned' WHERE id=v_manifest;
      ELSIF v_case=3 THEN
        INSERT INTO public.global_manifesto_rota_auditoria (manifesto_id,ator_id,evento,detalhes)
        VALUES (v_manifest,'10000000-0000-4000-8000-000000000001','route_planned','{}'::jsonb);
      ELSE
        v_delivery := '50000000-0000-4000-8000-900000000104';
        INSERT INTO public.global_entregas (id,motorista_id,numero_nf,destinatario,status,confirmado)
        VALUES (v_delivery,'10000000-0000-4000-8000-000000000002','DELETE-4','Destinatário teste','pendente',false);
        UPDATE public.global_manifesto_entregas SET entrega_id=v_delivery WHERE id=v_invoice;
      END IF;
      v_blocked := false;
      BEGIN
        PERFORM public.global_manifesto_excluir_rascunho(v_manifest);
      EXCEPTION WHEN SQLSTATE 'P0001' THEN
        v_blocked := true;
      END;
      IF NOT v_blocked OR NOT EXISTS (SELECT 1 FROM public.global_manifestos WHERE id=v_manifest) THEN
        RAISE EXCEPTION 'TEST_FAILED: exclusão aceitou ou removeu caso não elegível %',v_case;
      END IF;
    END IF;
  END LOOP;
  RAISE NOTICE 'PASS: exclusão arquiva confirmações administrativas, bloqueia rotas/vínculos e preserva ator e horário';
END $$;

BEGIN;
SET LOCAL ROLE authenticated;
SELECT set_config('request.jwt.claim.sub','10000000-0000-4000-8000-000000000001',true);
DO $$
DECLARE
  v_rows integer;
  v_audit_id uuid;
  v_marked boolean;
  v_pending boolean;
  v_path text := 'manifestos/20000000-0000-4000-8000-000000000101/'||repeat('d',60)||'0001.pdf';
BEGIN
  PERFORM set_config('request.jwt.claim.sub','10000000-0000-4000-8000-000000000002',true);
  DELETE FROM storage.objects WHERE bucket_id='global-entregas' AND name=v_path;
  GET DIAGNOSTICS v_rows = ROW_COUNT;
  IF v_rows <> 0 THEN RAISE EXCEPTION 'TEST_FAILED: motorista não administrador removeu PDF pendente'; END IF;

  PERFORM set_config('request.jwt.claim.sub','10000000-0000-4000-8000-000000000001',true);
  DELETE FROM storage.objects WHERE bucket_id='global-entregas' AND name=v_path;
  GET DIAGNOSTICS v_rows = ROW_COUNT;
  IF v_rows <> 1 THEN RAISE EXCEPTION 'TEST_FAILED: administrador não removeu o PDF pendente auditado'; END IF;

  DELETE FROM storage.objects WHERE bucket_id='global-entregas'
    AND name='manifestos/20000000-0000-4000-8000-999999999999/'||repeat('d',60)||'0001.pdf';
  GET DIAGNOSTICS v_rows = ROW_COUNT;
  IF v_rows <> 0 THEN RAISE EXCEPTION 'TEST_FAILED: policy Storage permitiu apagar PDF sem autorização de auditoria'; END IF;

  SELECT id INTO v_audit_id FROM public.global_manifesto_exclusoes_auditoria
  WHERE manifesto_id='20000000-0000-4000-8000-000000000101' AND pdf_cleanup_pending;
  v_marked := public.global_manifesto_marcar_pdf_excluido(v_audit_id);
  SELECT pdf_cleanup_pending INTO v_pending FROM public.global_manifesto_exclusoes_auditoria WHERE id=v_audit_id;
  IF NOT v_marked OR v_pending IS DISTINCT FROM false THEN
    RAISE EXCEPTION 'TEST_FAILED: limpeza não foi marcada após a remoção do objeto';
  END IF;
END $$;
ROLLBACK;
