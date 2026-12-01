ALTER TABLE public.global_manifesto_exclusoes_auditoria
  ADD COLUMN IF NOT EXISTS restricoes_snapshot jsonb NOT NULL DEFAULT '[]'::jsonb;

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
  IF v_actor_id IS NULL OR NOT public.global_manifesto_admin_ativo() THEN
    RAISE EXCEPTION 'Somente administrador ativo' USING ERRCODE = '42501';
  END IF;

  SELECT * INTO v_manifest
  FROM public.global_manifestos
  WHERE id = p_manifesto
  FOR UPDATE;
  IF NOT FOUND THEN
    RAISE EXCEPTION 'Manifesto não encontrado' USING ERRCODE = 'P0002';
  END IF;

  PERFORM 1 FROM public.global_manifesto_entregas i WHERE i.manifesto_id = p_manifesto FOR UPDATE;
  PERFORM 1 FROM public.global_manifesto_paradas p WHERE p.manifesto_id = p_manifesto FOR UPDATE;
  PERFORM 1 FROM public.global_manifesto_restricoes r WHERE r.manifesto_id = p_manifesto FOR UPDATE;

  IF v_manifest.status <> 'draft'
     OR v_manifest.liberado_em IS NOT NULL
     OR v_manifest.iniciado_em IS NOT NULL
     OR v_manifest.entregas_total <> 0
     OR v_manifest.entregas_concluidas <> 0
     OR v_manifest.versao_rota <> 0
     OR v_manifest.hash_pdf !~ '^[a-f0-9]{64}$'
     OR v_manifest.caminho_pdf IS DISTINCT FROM ('manifestos/' || p_manifesto::text || '/' || v_manifest.hash_pdf || '.pdf')
     OR EXISTS (SELECT 1 FROM public.global_manifesto_entregas i WHERE i.manifesto_id = p_manifesto AND i.entrega_id IS NOT NULL)
     OR EXISTS (SELECT 1 FROM public.global_manifesto_rotas r WHERE r.manifesto_id = p_manifesto)
     OR EXISTS (SELECT 1 FROM public.global_manifesto_alteracoes c WHERE c.manifesto_id = p_manifesto)
     OR EXISTS (SELECT 1 FROM public.global_manifesto_rota_auditoria a WHERE a.manifesto_id = p_manifesto) THEN
    RAISE EXCEPTION 'Rascunho possui vínculo operacional, rota ou alteração auditada' USING ERRCODE = 'P0001';
  END IF;

  SELECT coalesce(jsonb_agg(to_jsonb(r)), '[]'::jsonb)
    INTO v_restricoes_snapshot
  FROM public.global_manifesto_restricoes r
  WHERE r.manifesto_id = p_manifesto;

  SELECT coalesce(nullif(btrim(u.nome), ''), nullif(btrim(u.email), ''), v_actor_id::text)
    INTO v_actor_name
  FROM public.global_entrega_usuarios u
  WHERE u.user_id = v_actor_id;

  INSERT INTO public.global_manifesto_exclusoes_auditoria (
    manifesto_id, numero_manifesto, hash_pdf, caminho_pdf, ator_id, ator_nome, restricoes_snapshot
  ) VALUES (
    v_manifest.id, v_manifest.numero_manifesto, v_manifest.hash_pdf, v_manifest.caminho_pdf,
    v_actor_id, coalesce(v_actor_name, v_actor_id::text), v_restricoes_snapshot
  ) RETURNING id INTO v_audit_id;

  DELETE FROM public.global_manifesto_restricoes WHERE manifesto_id = p_manifesto;
  DELETE FROM public.global_manifesto_entregas WHERE manifesto_id = p_manifesto;
  DELETE FROM public.global_manifesto_paradas WHERE manifesto_id = p_manifesto;
  DELETE FROM public.global_manifestos WHERE id = p_manifesto;
  IF NOT FOUND THEN
    RAISE EXCEPTION 'Manifesto mudou durante a exclusão' USING ERRCODE = 'P0001';
  END IF;

  RETURN jsonb_build_object(
    'audit_id', v_audit_id,
    'numero_manifesto', v_manifest.numero_manifesto,
    'pdf_path', v_manifest.caminho_pdf
  );
END;
$$;

REVOKE ALL ON FUNCTION public.global_manifesto_excluir_rascunho(uuid) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.global_manifesto_excluir_rascunho(uuid) TO authenticated;
