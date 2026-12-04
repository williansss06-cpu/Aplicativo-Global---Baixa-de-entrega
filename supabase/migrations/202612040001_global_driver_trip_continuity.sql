-- Continuidade de viagem, ciência operacional e tentativas individuais sem baixa fictícia.
-- Nenhuma entrega é marcada como entregue por esta migração.

ALTER TABLE public.global_manifesto_rota_auditoria
  DROP CONSTRAINT IF EXISTS global_manifesto_rota_auditoria_evento_check;

ALTER TABLE public.global_manifesto_rota_auditoria
  ADD CONSTRAINT global_manifesto_rota_auditoria_evento_check
  CHECK (evento IN (
    'route_planned',
    'manifest_released',
    'manifest_started',
    'reorder_requested',
    'reorder_applied',
    'reorder_applied_with_warning',
    'reorder_approved',
    'reorder_rejected',
    'restriction_association_confirmed',
    'delivery_attempt_failed',
    'manifest_completed'
  ));

CREATE OR REPLACE FUNCTION public.global_manifesto_iniciar_com_ciencia(
  p_ator uuid,
  p_manifesto uuid,
  p_ciente boolean,
  p_observacoes_sha256 text
)
RETURNS jsonb
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = pg_catalog, public, auth, pg_temp
AS $$
DECLARE
  v_manifest public.global_manifestos%ROWTYPE;
  v_sequence jsonb;
  v_started_at timestamptz;
BEGIN
  IF p_ciente IS DISTINCT FROM true OR coalesce(p_observacoes_sha256, '') !~ '^[a-f0-9]{64}$' THEN
    RAISE EXCEPTION 'A ciência das observações originais é obrigatória';
  END IF;
  IF NOT EXISTS (
    SELECT 1 FROM public.global_entrega_usuarios u
     WHERE u.user_id = p_ator AND u.perfil = 'motorista' AND u.ativo = true
  ) THEN RAISE EXCEPTION 'Motorista inativo ou não autorizado'; END IF;

  SELECT * INTO v_manifest FROM public.global_manifestos WHERE id = p_manifesto FOR UPDATE;
  IF NOT FOUND OR v_manifest.motorista_id <> p_ator OR v_manifest.status NOT IN ('released','in_progress') THEN
    RAISE EXCEPTION 'Manifesto não atribuído ou não disponível para início';
  END IF;
  IF v_manifest.status = 'in_progress' THEN
    RETURN jsonb_build_object('id', p_manifesto, 'status', 'in_progress', 'started_at', v_manifest.iniciado_em, 'already_started', true);
  END IF;

  v_started_at := now();
  UPDATE public.global_manifestos
     SET status = 'in_progress', iniciado_em = v_started_at, atualizado_em = v_started_at
   WHERE id = p_manifesto;
  SELECT coalesce(jsonb_agg(to_jsonb(id) ORDER BY sequencia), '[]'::jsonb)
    INTO v_sequence FROM public.global_manifesto_paradas WHERE manifesto_id = p_manifesto;
  INSERT INTO public.global_manifesto_rota_auditoria (manifesto_id, ator_id, evento, sequencia_nova, detalhes, registrado_em)
  VALUES (
    p_manifesto, p_ator, 'manifest_started', v_sequence,
    jsonb_build_object('started_at', v_started_at, 'acknowledged', true, 'observations_sha256', p_observacoes_sha256, 'acknowledged_at', v_started_at),
    v_started_at
  );
  RETURN jsonb_build_object('id', p_manifesto, 'status', 'in_progress', 'started_at', v_started_at, 'already_started', false);
END;
$$;
REVOKE ALL ON FUNCTION public.global_manifesto_iniciar_com_ciencia(uuid, uuid, boolean, text) FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION public.global_manifesto_iniciar_com_ciencia(uuid, uuid, boolean, text) TO service_role;

CREATE OR REPLACE FUNCTION public.global_manifesto_concluir_com_tentativas(p_ator uuid, p_manifesto uuid)
RETURNS jsonb
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = pg_catalog, public, auth, pg_temp
AS $$
DECLARE
  v_manifest public.global_manifestos%ROWTYPE;
  v_delivered integer;
  v_failed integer;
  v_total integer;
  v_now timestamptz := now();
BEGIN
  IF NOT EXISTS (
    SELECT 1 FROM public.global_entrega_usuarios u
     WHERE u.user_id = p_ator AND u.perfil = 'motorista' AND u.ativo = true
  ) THEN RAISE EXCEPTION 'Motorista inativo ou não autorizado'; END IF;

  SELECT * INTO v_manifest FROM public.global_manifestos WHERE id = p_manifesto FOR UPDATE;
  IF NOT FOUND OR v_manifest.motorista_id <> p_ator OR v_manifest.status NOT IN ('in_progress','completed') THEN
    RAISE EXCEPTION 'Manifesto não atribuído ou indisponível para conclusão';
  END IF;

  SELECT count(*)::integer,
         count(*) FILTER (WHERE e.status = 'entregue')::integer,
         count(*) FILTER (WHERE e.status <> 'entregue' AND EXISTS (
           SELECT 1 FROM public.global_manifesto_rota_auditoria a
            WHERE a.manifesto_id = p_manifesto
              AND a.evento = 'delivery_attempt_failed'
              AND a.detalhes->>'invoice_id' = i.id::text
              AND a.detalhes->>'delivery_id' = e.id::text
         ))::integer
    INTO v_total, v_delivered, v_failed
    FROM public.global_manifesto_entregas i
    LEFT JOIN public.global_entregas e ON e.id = i.entrega_id
   WHERE i.manifesto_id = p_manifesto;

  IF v_total = 0 OR v_delivered + v_failed <> v_total THEN
    RAISE EXCEPTION 'Há entregas sem baixa nem tentativa malsucedida registrada';
  END IF;

  IF v_manifest.status <> 'completed' THEN
    UPDATE public.global_manifestos SET status = 'completed', atualizado_em = v_now WHERE id = p_manifesto;
    INSERT INTO public.global_manifesto_rota_auditoria (manifesto_id, ator_id, evento, detalhes, registrado_em)
    VALUES (p_manifesto, p_ator, 'manifest_completed', jsonb_build_object('delivered_invoices', v_delivered, 'failed_attempt_invoices', v_failed), v_now);
  END IF;
  RETURN jsonb_build_object('id', p_manifesto, 'status', 'completed', 'delivered_invoices', v_delivered, 'failed_attempt_invoices', v_failed);
END;
$$;
REVOKE ALL ON FUNCTION public.global_manifesto_concluir_com_tentativas(uuid, uuid) FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION public.global_manifesto_concluir_com_tentativas(uuid, uuid) TO service_role;
