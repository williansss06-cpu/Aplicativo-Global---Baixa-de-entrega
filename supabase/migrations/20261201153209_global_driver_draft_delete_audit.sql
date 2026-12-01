CREATE TABLE public.global_manifesto_exclusoes_auditoria (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  manifesto_id uuid NOT NULL,
  numero_manifesto text NOT NULL,
  hash_pdf text NOT NULL,
  caminho_pdf text NOT NULL,
  ator_id uuid NOT NULL,
  ator_nome text NOT NULL,
  excluido_em timestamptz NOT NULL DEFAULT clock_timestamp(),
  pdf_cleanup_pending boolean NOT NULL DEFAULT true
);

ALTER TABLE public.global_manifesto_exclusoes_auditoria ENABLE ROW LEVEL SECURITY;
REVOKE ALL ON TABLE public.global_manifesto_exclusoes_auditoria FROM PUBLIC, anon, authenticated;
GRANT SELECT ON TABLE public.global_manifesto_exclusoes_auditoria TO authenticated;
GRANT SELECT, UPDATE ON TABLE public.global_manifesto_exclusoes_auditoria TO service_role;
CREATE POLICY global_manifesto_exclusoes_admin_select
  ON public.global_manifesto_exclusoes_auditoria FOR SELECT TO authenticated
  USING (public.global_manifesto_admin_ativo());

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
     OR EXISTS (SELECT 1 FROM public.global_manifesto_rota_auditoria a WHERE a.manifesto_id = p_manifesto)
     OR EXISTS (
       SELECT 1 FROM public.global_manifesto_restricoes r
       WHERE r.manifesto_id = p_manifesto
         AND (r.confirmada_por IS NOT NULL OR r.confirmada_em IS NOT NULL
              OR r.associacao_status IN ('confirmed','matched_from_document','not_applicable'))
     ) THEN
    RAISE EXCEPTION 'Rascunho possui histórico, confirmação ou vínculo operacional' USING ERRCODE = 'P0001';
  END IF;

  SELECT coalesce(nullif(btrim(u.nome), ''), nullif(btrim(u.email), ''), v_actor_id::text)
    INTO v_actor_name
  FROM public.global_entrega_usuarios u
  WHERE u.user_id = v_actor_id;

  INSERT INTO public.global_manifesto_exclusoes_auditoria (
    manifesto_id, numero_manifesto, hash_pdf, caminho_pdf, ator_id, ator_nome
  ) VALUES (
    v_manifest.id, v_manifest.numero_manifesto, v_manifest.hash_pdf, v_manifest.caminho_pdf, v_actor_id, coalesce(v_actor_name, v_actor_id::text)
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

CREATE OR REPLACE FUNCTION public.global_manifesto_marcar_pdf_excluido(p_audit_id uuid)
RETURNS boolean
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = pg_catalog, public, auth, pg_temp
AS $$
DECLARE
  v_actor_id uuid;
  v_rows integer;
BEGIN
  v_actor_id := auth.uid();
  IF v_actor_id IS NULL OR NOT public.global_manifesto_admin_ativo() THEN
    RAISE EXCEPTION 'Somente administrador ativo' USING ERRCODE = '42501';
  END IF;

  UPDATE public.global_manifesto_exclusoes_auditoria
  SET pdf_cleanup_pending = false
  WHERE id = p_audit_id AND pdf_cleanup_pending = true
    AND NOT EXISTS (
      SELECT 1 FROM storage.objects o
      WHERE o.bucket_id = 'global-entregas'
        AND o.name = global_manifesto_exclusoes_auditoria.caminho_pdf
    );
  GET DIAGNOSTICS v_rows = ROW_COUNT;
  IF v_rows <> 1 THEN
    RAISE EXCEPTION 'Auditoria de limpeza não encontrada ou já concluída' USING ERRCODE = 'P0002';
  END IF;
  RETURN true;
END;
$$;

REVOKE ALL ON FUNCTION public.global_manifesto_marcar_pdf_excluido(uuid) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.global_manifesto_marcar_pdf_excluido(uuid) TO authenticated;

GRANT SELECT, DELETE ON TABLE storage.objects TO authenticated;
CREATE POLICY global_manifesto_admin_select_pending_draft_pdf
  ON storage.objects FOR SELECT TO authenticated
  USING (
    bucket_id = 'global-entregas'
    AND name ~ '^manifestos/[0-9a-f-]{36}/[a-f0-9]{64}\.pdf$'
    AND public.global_manifesto_admin_ativo()
    AND EXISTS (
      SELECT 1 FROM public.global_manifesto_exclusoes_auditoria a
      WHERE a.caminho_pdf = storage.objects.name
        AND a.pdf_cleanup_pending = true
    )
  );
CREATE POLICY global_manifesto_admin_delete_pending_draft_pdf
  ON storage.objects FOR DELETE TO authenticated
  USING (
    bucket_id = 'global-entregas'
    AND name ~ '^manifestos/[0-9a-f-]{36}/[a-f0-9]{64}\.pdf$'
    AND public.global_manifesto_admin_ativo()
    AND EXISTS (
      SELECT 1 FROM public.global_manifesto_exclusoes_auditoria a
      WHERE a.caminho_pdf = storage.objects.name
        AND a.pdf_cleanup_pending = true
    )
  );
