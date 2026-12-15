BEGIN;

ALTER TABLE public.global_entrega_usuarios
  ADD COLUMN IF NOT EXISTS telas_acesso text[] NOT NULL DEFAULT '{}';

ALTER TABLE public.global_entrega_usuarios
  DROP CONSTRAINT IF EXISTS global_entrega_usuarios_perfil_check;
ALTER TABLE public.global_entrega_usuarios
  ADD CONSTRAINT global_entrega_usuarios_perfil_check
  CHECK (perfil = ANY (ARRAY['admin'::text, 'motorista'::text, 'rastreamento'::text]));

ALTER TABLE public.global_entrega_usuarios
  ADD CONSTRAINT global_entrega_usuarios_telas_acesso_check
  CHECK (telas_acesso <@ ARRAY['monitoramento'::text, 'gdMonitor'::text]);

CREATE TABLE public.global_usuario_acessos_auditoria (
  id bigint GENERATED ALWAYS AS IDENTITY PRIMARY KEY,
  usuario_id uuid NOT NULL,
  ator_id uuid NOT NULL,
  acao text NOT NULL CHECK (acao IN ('usuario_criado', 'telas_atualizadas')),
  telas_anteriores text[] NOT NULL DEFAULT '{}',
  telas_novas text[] NOT NULL DEFAULT '{}',
  registrado_em timestamptz NOT NULL DEFAULT now()
);
CREATE INDEX global_usuario_acessos_auditoria_usuario_data_idx
  ON public.global_usuario_acessos_auditoria (usuario_id, registrado_em DESC);
ALTER TABLE public.global_usuario_acessos_auditoria ENABLE ROW LEVEL SECURITY;
REVOKE ALL ON public.global_usuario_acessos_auditoria FROM PUBLIC, anon, authenticated;
GRANT SELECT ON public.global_usuario_acessos_auditoria TO authenticated;
GRANT ALL ON public.global_usuario_acessos_auditoria TO service_role;
GRANT USAGE, SELECT ON SEQUENCE public.global_usuario_acessos_auditoria_id_seq TO service_role;
CREATE POLICY global_usuario_acessos_auditoria_admin_select
  ON public.global_usuario_acessos_auditoria FOR SELECT TO authenticated
  USING (public.global_manifesto_admin_ativo());

CREATE OR REPLACE FUNCTION public.global_usuario_criar_perfil_app(
  p_ator uuid,
  p_usuario uuid,
  p_nome text,
  p_email text,
  p_perfil text,
  p_placa text,
  p_telas text[]
) RETURNS void
LANGUAGE plpgsql SECURITY DEFINER
SET search_path = pg_catalog, public, auth, pg_temp
AS $$
DECLARE
  v_telas text[] := COALESCE(p_telas, '{}'::text[]);
BEGIN
  IF NOT EXISTS (
    SELECT 1 FROM public.global_entrega_usuarios u
    WHERE u.user_id = p_ator AND u.perfil = 'admin' AND u.ativo = true
  ) THEN
    RAISE EXCEPTION 'Somente administrador ativo pode cadastrar usuários';
  END IF;
  IF p_perfil NOT IN ('motorista', 'rastreamento') THEN
    RAISE EXCEPTION 'Perfil de usuário inválido';
  END IF;
  IF NOT (v_telas <@ ARRAY['monitoramento'::text, 'gdMonitor'::text]) THEN
    RAISE EXCEPTION 'Tela não autorizada para concessão';
  END IF;
  IF p_perfil = 'rastreamento' AND cardinality(v_telas) = 0 THEN
    RAISE EXCEPTION 'Conceda ao menos uma tela para o usuário de rastreamento';
  END IF;
  IF p_perfil = 'motorista' THEN
    v_telas := '{}'::text[];
  END IF;

  INSERT INTO public.global_entrega_usuarios
    (user_id, nome, email, perfil, placa, ativo, telas_acesso)
  VALUES
    (p_usuario, p_nome, lower(p_email), p_perfil, NULLIF(p_placa, ''), true, v_telas);

  INSERT INTO public.global_usuario_acessos_auditoria
    (usuario_id, ator_id, acao, telas_anteriores, telas_novas)
  VALUES
    (p_usuario, p_ator, 'usuario_criado', '{}'::text[], v_telas);
END;
$$;

CREATE OR REPLACE FUNCTION public.global_usuario_atualizar_telas_app(
  p_ator uuid,
  p_usuario uuid,
  p_telas text[]
) RETURNS void
LANGUAGE plpgsql SECURITY DEFINER
SET search_path = pg_catalog, public, auth, pg_temp
AS $$
DECLARE
  v_anteriores text[];
  v_telas text[] := COALESCE(p_telas, '{}'::text[]);
BEGIN
  IF NOT EXISTS (
    SELECT 1 FROM public.global_entrega_usuarios u
    WHERE u.user_id = p_ator AND u.perfil = 'admin' AND u.ativo = true
  ) THEN
    RAISE EXCEPTION 'Somente administrador ativo pode alterar acessos';
  END IF;
  IF NOT (v_telas <@ ARRAY['monitoramento'::text, 'gdMonitor'::text]) THEN
    RAISE EXCEPTION 'Tela não autorizada para concessão';
  END IF;

  SELECT u.telas_acesso INTO v_anteriores
  FROM public.global_entrega_usuarios u
  WHERE u.user_id = p_usuario AND u.perfil = 'rastreamento'
  FOR UPDATE;
  IF NOT FOUND THEN
    RAISE EXCEPTION 'Usuário de rastreamento não encontrado';
  END IF;

  UPDATE public.global_entrega_usuarios
  SET telas_acesso = v_telas
  WHERE user_id = p_usuario AND perfil = 'rastreamento';

  INSERT INTO public.global_usuario_acessos_auditoria
    (usuario_id, ator_id, acao, telas_anteriores, telas_novas)
  VALUES
    (p_usuario, p_ator, 'telas_atualizadas', COALESCE(v_anteriores, '{}'::text[]), v_telas);
END;
$$;

REVOKE ALL ON FUNCTION public.global_usuario_criar_perfil_app(uuid, uuid, text, text, text, text, text[]) FROM PUBLIC, anon, authenticated;
REVOKE ALL ON FUNCTION public.global_usuario_atualizar_telas_app(uuid, uuid, text[]) FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION public.global_usuario_criar_perfil_app(uuid, uuid, text, text, text, text, text[]) TO service_role;
GRANT EXECUTE ON FUNCTION public.global_usuario_atualizar_telas_app(uuid, uuid, text[]) TO service_role;

COMMIT;
