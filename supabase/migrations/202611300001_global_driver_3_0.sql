-- Global Driver 3.0 — schema aditivo e operações transacionais.
-- Não altera a policy existente de baixa em public.global_entregas.

CREATE TABLE public.global_manifestos (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  numero_manifesto text NOT NULL,
  data_emissao date,
  motorista_id uuid REFERENCES auth.users(id) ON DELETE RESTRICT,
  motorista_nome text,
  placa text,
  tipo_veiculo text,
  numero_frete text,
  endereco_origem text,
  partida_em timestamptz,
  jornada jsonb NOT NULL DEFAULT '{}'::jsonb,
  jornada_confirmada boolean NOT NULL DEFAULT false,
  veiculo_confirmado boolean NOT NULL DEFAULT false,
  checklist_confirmado boolean NOT NULL DEFAULT false,
  revisao_administrativa boolean NOT NULL DEFAULT false,
  observacoes_originais text NOT NULL DEFAULT '',
  totais jsonb NOT NULL DEFAULT '{}'::jsonb,
  cabecalho_extraido jsonb NOT NULL DEFAULT '{}'::jsonb,
  hash_pdf text NOT NULL UNIQUE CHECK (hash_pdf ~ '^[a-f0-9]{64}$'),
  caminho_pdf text NOT NULL,
  status text NOT NULL DEFAULT 'draft' CHECK (status IN ('draft','planned','released','in_progress','completed','cancelled')),
  entregas_total integer NOT NULL DEFAULT 0 CHECK (entregas_total >= 0),
  entregas_concluidas integer NOT NULL DEFAULT 0 CHECK (entregas_concluidas >= 0 AND entregas_concluidas <= entregas_total),
  iniciado_em timestamptz,
  versao_rota integer NOT NULL DEFAULT 0 CHECK (versao_rota >= 0),
  criado_por uuid NOT NULL REFERENCES auth.users(id) ON DELETE RESTRICT,
  criado_em timestamptz NOT NULL DEFAULT now(),
  atualizado_em timestamptz NOT NULL DEFAULT now(),
  liberado_em timestamptz,
  CHECK (length(btrim(numero_manifesto)) BETWEEN 1 AND 60),
  CHECK (caminho_pdf = 'manifestos/' || id::text || '/' || hash_pdf || '.pdf')
);

CREATE TABLE public.global_manifesto_paradas (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  manifesto_id uuid NOT NULL REFERENCES public.global_manifestos(id) ON DELETE CASCADE,
  sequencia integer NOT NULL CHECK (sequencia > 0),
  destinatario text NOT NULL,
  endereco text NOT NULL,
  cidade text NOT NULL,
  uf text NOT NULL CHECK (length(uf) = 2),
  latitude double precision,
  longitude double precision,
  minutos_atendimento integer NOT NULL CHECK (minutos_atendimento >= 0),
  janela_inicio timestamptz,
  janela_fim timestamptz,
  prazo_ate timestamptz,
  parada_descanso_permitida boolean NOT NULL DEFAULT false,
  dados_confirmados boolean NOT NULL DEFAULT false,
  criado_em timestamptz NOT NULL DEFAULT now(),
  UNIQUE (manifesto_id, sequencia),
  UNIQUE (manifesto_id, id),
  CHECK (janela_inicio IS NULL OR janela_fim IS NULL OR janela_inicio <= janela_fim),
  CHECK ((latitude IS NULL AND longitude IS NULL) OR (latitude BETWEEN -90 AND 90 AND longitude BETWEEN -180 AND 180))
);

CREATE TABLE public.global_manifesto_entregas (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  manifesto_id uuid NOT NULL REFERENCES public.global_manifestos(id) ON DELETE CASCADE,
  parada_id uuid NOT NULL REFERENCES public.global_manifesto_paradas(id) ON DELETE RESTRICT,
  numero_nf text NOT NULL,
  serie text NOT NULL DEFAULT '',
  chave_acesso text,
  destinatario text NOT NULL,
  endereco text NOT NULL,
  cidade text NOT NULL,
  uf text NOT NULL CHECK (length(uf) = 2),
  volumes integer CHECK (volumes IS NULL OR volumes >= 0),
  peso_real_kg numeric(12,3) CHECK (peso_real_kg IS NULL OR peso_real_kg >= 0),
  peso_taxado_kg numeric(12,3) CHECK (peso_taxado_kg IS NULL OR peso_taxado_kg >= 0),
  valor_nota numeric(14,2) CHECK (valor_nota IS NULL OR valor_nota >= 0),
  numero_pedido text,
  origem_pedido text NOT NULL DEFAULT 'unknown' CHECK (origem_pedido IN ('document_explicit','admin_confirmed','unknown')),
  entrega_id uuid UNIQUE REFERENCES public.global_entregas(id) ON DELETE RESTRICT,
  criado_em timestamptz NOT NULL DEFAULT now(),
  UNIQUE (manifesto_id, numero_nf, serie),
  UNIQUE (manifesto_id, id),
  FOREIGN KEY (manifesto_id, parada_id) REFERENCES public.global_manifesto_paradas(manifesto_id, id) ON DELETE RESTRICT,
  CHECK (length(btrim(numero_nf)) BETWEEN 1 AND 40)
);

CREATE TABLE public.global_manifesto_restricoes (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  manifesto_id uuid NOT NULL REFERENCES public.global_manifestos(id) ON DELETE CASCADE,
  parada_id uuid REFERENCES public.global_manifesto_paradas(id) ON DELETE RESTRICT,
  manifesto_entrega_id uuid REFERENCES public.global_manifesto_entregas(id) ON DELETE RESTRICT,
  tipo text NOT NULL,
  escopo text NOT NULL DEFAULT 'manifesto',
  referencia_pedido text,
  obrigatoria boolean NOT NULL DEFAULT true,
  associacao_status text NOT NULL DEFAULT 'unresolved' CHECK (associacao_status IN ('unresolved','needs_review','confirmed','matched_from_document','not_applicable')),
  regra jsonb NOT NULL DEFAULT '{}'::jsonb,
  evidencia_original text NOT NULL DEFAULT '',
  confirmada_por uuid REFERENCES auth.users(id) ON DELETE RESTRICT,
  confirmada_em timestamptz,
  criado_em timestamptz NOT NULL DEFAULT now(),
  FOREIGN KEY (manifesto_id, parada_id) REFERENCES public.global_manifesto_paradas(manifesto_id, id) ON DELETE RESTRICT,
  FOREIGN KEY (manifesto_id, manifesto_entrega_id) REFERENCES public.global_manifesto_entregas(manifesto_id, id) ON DELETE RESTRICT,
  CHECK (NOT (parada_id IS NOT NULL AND manifesto_entrega_id IS NOT NULL)),
  CHECK (escopo IN ('manifesto','order','all_except_order','unresolved')),
  CHECK (associacao_status NOT IN ('confirmed','not_applicable') OR (confirmada_por IS NOT NULL AND confirmada_em IS NOT NULL)),
  CHECK (escopo NOT IN ('order','all_except_order') OR manifesto_entrega_id IS NOT NULL OR associacao_status IN ('unresolved','needs_review'))
);

CREATE TABLE public.global_manifesto_rotas (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  manifesto_id uuid NOT NULL REFERENCES public.global_manifestos(id) ON DELETE CASCADE,
  versao integer NOT NULL CHECK (versao > 0),
  status text NOT NULL CHECK (status IN ('planned','active','superseded')),
  sequencia jsonb NOT NULL,
  chegadas jsonb NOT NULL DEFAULT '[]'::jsonb,
  metricas jsonb NOT NULL DEFAULT '{}'::jsonb,
  fonte text NOT NULL CHECK (fonte IN ('google_routes_api','manual_review')),
  trafego_considerado boolean NOT NULL DEFAULT false,
  calculada_em timestamptz NOT NULL DEFAULT now(),
  calculada_por uuid NOT NULL REFERENCES auth.users(id) ON DELETE RESTRICT,
  UNIQUE (manifesto_id, versao),
  CHECK (jsonb_typeof(sequencia) = 'array')
);

CREATE TABLE public.global_manifesto_alteracoes (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  manifesto_id uuid NOT NULL REFERENCES public.global_manifestos(id) ON DELETE RESTRICT,
  motorista_id uuid NOT NULL REFERENCES auth.users(id) ON DELETE RESTRICT,
  sequencia_original jsonb NOT NULL,
  sequencia_proposta jsonb NOT NULL,
  motivo text NOT NULL CHECK (motivo IN ('traffic','road_block','client_request','recipient_closed','vehicle_problem','access_restriction','other')),
  motivo_detalhe text,
  ciente boolean NOT NULL,
  observacoes_apresentadas text NOT NULL,
  impacto_sla text NOT NULL CHECK (impacto_sla IN ('no_impact','at_risk','mandatory_violation','unknown')),
  requer_aprovacao boolean NOT NULL,
  localizacao jsonb,
  status text NOT NULL CHECK (status IN ('pending_approval','applied','applied_with_warning','rejected')),
  resultado text,
  criado_em timestamptz NOT NULL DEFAULT now(),
  decidido_por uuid REFERENCES auth.users(id) ON DELETE RESTRICT,
  decidido_em timestamptz,
  CHECK (jsonb_typeof(sequencia_original) = 'array' AND jsonb_typeof(sequencia_proposta) = 'array'),
  CHECK (motivo <> 'other' OR length(btrim(coalesce(motivo_detalhe,''))) >= 5)
);

CREATE TABLE public.global_manifesto_rota_auditoria (
  id bigint GENERATED ALWAYS AS IDENTITY PRIMARY KEY,
  manifesto_id uuid NOT NULL REFERENCES public.global_manifestos(id) ON DELETE RESTRICT,
  alteracao_id uuid REFERENCES public.global_manifesto_alteracoes(id) ON DELETE RESTRICT,
  ator_id uuid NOT NULL REFERENCES auth.users(id) ON DELETE RESTRICT,
  evento text NOT NULL CHECK (evento IN ('route_planned','manifest_released','manifest_started','reorder_requested','reorder_applied','reorder_applied_with_warning','reorder_approved','reorder_rejected')),
  sequencia_anterior jsonb,
  sequencia_nova jsonb,
  detalhes jsonb NOT NULL DEFAULT '{}'::jsonb,
  registrado_em timestamptz NOT NULL DEFAULT now()
);

CREATE INDEX global_manifestos_motorista_status_idx ON public.global_manifestos (motorista_id, status, criado_em DESC);
CREATE INDEX global_manifestos_status_criado_idx ON public.global_manifestos (status, criado_em DESC);
CREATE INDEX global_manifesto_paradas_manifesto_seq_idx ON public.global_manifesto_paradas (manifesto_id, sequencia);
CREATE INDEX global_manifesto_entregas_manifesto_parada_idx ON public.global_manifesto_entregas (manifesto_id, parada_id);
CREATE INDEX global_manifesto_restricoes_manifesto_estado_idx ON public.global_manifesto_restricoes (manifesto_id, obrigatoria, associacao_status);
CREATE INDEX global_manifesto_rotas_manifesto_status_idx ON public.global_manifesto_rotas (manifesto_id, status, versao DESC);
CREATE INDEX global_manifesto_alteracoes_fila_idx ON public.global_manifesto_alteracoes (status, criado_em DESC);
CREATE INDEX global_manifesto_alteracoes_alertas_idx ON public.global_manifesto_alteracoes (criado_em DESC) WHERE status IN ('pending_approval','applied_with_warning');
CREATE INDEX global_manifesto_auditoria_manifesto_data_idx ON public.global_manifesto_rota_auditoria (manifesto_id, registrado_em DESC);
CREATE UNIQUE INDEX global_manifesto_rotas_uma_ativa_idx ON public.global_manifesto_rotas (manifesto_id) WHERE status = 'active';

ALTER TABLE public.global_manifestos ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.global_manifesto_paradas ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.global_manifesto_entregas ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.global_manifesto_restricoes ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.global_manifesto_rotas ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.global_manifesto_alteracoes ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.global_manifesto_rota_auditoria ENABLE ROW LEVEL SECURITY;

CREATE OR REPLACE FUNCTION public.global_manifesto_admin_ativo()
RETURNS boolean LANGUAGE sql STABLE SECURITY DEFINER SET search_path = pg_catalog, public, auth, pg_temp AS $$
  SELECT EXISTS (SELECT 1 FROM public.global_entrega_usuarios u
                  WHERE u.user_id = auth.uid() AND u.perfil = 'admin' AND u.ativo = true)
$$;
CREATE OR REPLACE FUNCTION public.global_manifesto_motorista_ativo()
RETURNS boolean LANGUAGE sql STABLE SECURITY DEFINER SET search_path = pg_catalog, public, auth, pg_temp AS $$
  SELECT EXISTS (SELECT 1 FROM public.global_entrega_usuarios u
                  WHERE u.user_id = auth.uid() AND u.perfil = 'motorista' AND u.ativo = true)
$$;
CREATE OR REPLACE FUNCTION public.global_manifesto_motorista_pode_acessar(p_manifesto uuid)
RETURNS boolean LANGUAGE sql STABLE SECURITY DEFINER SET search_path = pg_catalog, public, auth, pg_temp AS $$
  SELECT EXISTS (
    SELECT 1 FROM public.global_manifestos m
    JOIN public.global_entrega_usuarios u ON u.user_id = m.motorista_id
    WHERE m.id = p_manifesto AND m.motorista_id = auth.uid()
      AND m.status IN ('released','in_progress','completed')
      AND u.perfil = 'motorista' AND u.ativo = true
  )
$$;
REVOKE ALL ON FUNCTION public.global_manifesto_admin_ativo() FROM PUBLIC, anon;
REVOKE ALL ON FUNCTION public.global_manifesto_motorista_ativo() FROM PUBLIC, anon;
REVOKE ALL ON FUNCTION public.global_manifesto_motorista_pode_acessar(uuid) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.global_manifesto_admin_ativo() TO authenticated, service_role;
GRANT EXECUTE ON FUNCTION public.global_manifesto_motorista_ativo() TO authenticated, service_role;
GRANT EXECUTE ON FUNCTION public.global_manifesto_motorista_pode_acessar(uuid) TO authenticated, service_role;

CREATE POLICY global_manifestos_admin_select ON public.global_manifestos FOR SELECT TO authenticated
  USING (public.global_manifesto_admin_ativo());
CREATE POLICY global_manifestos_motorista_select ON public.global_manifestos FOR SELECT TO authenticated
  USING (motorista_id = auth.uid() AND status IN ('released','in_progress','completed') AND public.global_manifesto_motorista_ativo());

CREATE POLICY global_manifesto_paradas_admin_select ON public.global_manifesto_paradas FOR SELECT TO authenticated
  USING (public.global_manifesto_admin_ativo());
CREATE POLICY global_manifesto_paradas_motorista_select ON public.global_manifesto_paradas FOR SELECT TO authenticated
  USING (public.global_manifesto_motorista_pode_acessar(manifesto_id));

CREATE POLICY global_manifesto_entregas_admin_select ON public.global_manifesto_entregas FOR SELECT TO authenticated
  USING (public.global_manifesto_admin_ativo());
CREATE POLICY global_manifesto_entregas_motorista_select ON public.global_manifesto_entregas FOR SELECT TO authenticated
  USING (public.global_manifesto_motorista_pode_acessar(manifesto_id));

CREATE POLICY global_manifesto_restricoes_admin_select ON public.global_manifesto_restricoes FOR SELECT TO authenticated
  USING (public.global_manifesto_admin_ativo());
CREATE POLICY global_manifesto_restricoes_motorista_select ON public.global_manifesto_restricoes FOR SELECT TO authenticated
  USING (public.global_manifesto_motorista_pode_acessar(manifesto_id));

CREATE POLICY global_manifesto_rotas_admin_select ON public.global_manifesto_rotas FOR SELECT TO authenticated
  USING (public.global_manifesto_admin_ativo());
CREATE POLICY global_manifesto_rotas_motorista_select ON public.global_manifesto_rotas FOR SELECT TO authenticated
  USING (public.global_manifesto_motorista_pode_acessar(manifesto_id));

CREATE POLICY global_manifesto_alteracoes_admin_select ON public.global_manifesto_alteracoes FOR SELECT TO authenticated
  USING (public.global_manifesto_admin_ativo());
CREATE POLICY global_manifesto_alteracoes_motorista_select ON public.global_manifesto_alteracoes FOR SELECT TO authenticated
  USING (motorista_id = auth.uid() AND public.global_manifesto_motorista_pode_acessar(manifesto_id));

CREATE POLICY global_manifesto_auditoria_admin_select ON public.global_manifesto_rota_auditoria FOR SELECT TO authenticated
  USING (public.global_manifesto_admin_ativo());
CREATE POLICY global_manifesto_auditoria_motorista_select ON public.global_manifesto_rota_auditoria FOR SELECT TO authenticated
  USING (public.global_manifesto_motorista_pode_acessar(manifesto_id));

REVOKE ALL ON public.global_manifestos, public.global_manifesto_paradas, public.global_manifesto_entregas,
  public.global_manifesto_restricoes, public.global_manifesto_rotas, public.global_manifesto_alteracoes,
  public.global_manifesto_rota_auditoria FROM PUBLIC, anon, authenticated;
GRANT ALL ON public.global_manifestos, public.global_manifesto_paradas, public.global_manifesto_entregas,
  public.global_manifesto_restricoes, public.global_manifesto_rotas, public.global_manifesto_alteracoes,
  public.global_manifesto_rota_auditoria TO service_role;
REVOKE INSERT, UPDATE, DELETE, TRUNCATE, REFERENCES, TRIGGER ON public.global_manifesto_rota_auditoria FROM service_role;
GRANT SELECT ON public.global_manifesto_rota_auditoria TO service_role;
GRANT USAGE, SELECT ON SEQUENCE public.global_manifesto_rota_auditoria_id_seq TO service_role;

CREATE OR REPLACE FUNCTION public.global_manifesto_auditoria_imutavel()
RETURNS trigger LANGUAGE plpgsql SET search_path = pg_catalog, public, auth, pg_temp AS $$
BEGIN
  RAISE EXCEPTION 'A auditoria de rota é imutável';
END;
$$;
REVOKE ALL ON FUNCTION public.global_manifesto_auditoria_imutavel() FROM PUBLIC, anon, authenticated;
CREATE TRIGGER global_manifesto_rota_auditoria_no_change
  BEFORE UPDATE OR DELETE ON public.global_manifesto_rota_auditoria
  FOR EACH ROW EXECUTE FUNCTION public.global_manifesto_auditoria_imutavel();

-- Serializa NFs tanto no release de manifestos quanto no fluxo legado de DANFE.
CREATE OR REPLACE FUNCTION public.global_manifesto_proteger_nf_duplicada()
RETURNS trigger LANGUAGE plpgsql SECURITY DEFINER SET search_path = pg_catalog, public, auth, pg_temp AS $$
DECLARE
  v_nf text;
  v_serie text;
  v_key text;
BEGIN
  v_nf := coalesce(nullif(upper(regexp_replace(btrim(coalesce(NEW.numero_nf,'')), '^0+', '')), ''), '0');
  v_serie := upper(btrim(coalesce(NEW.serie,'')));
  v_key := 'global-entrega:' || pg_catalog.jsonb_build_array(v_nf, v_serie)::text;
  PERFORM pg_catalog.pg_advisory_xact_lock(pg_catalog.hashtextextended(v_key, 0));
  IF EXISTS (
    SELECT 1 FROM public.global_entregas e
     WHERE e.id IS DISTINCT FROM NEW.id
       AND coalesce(nullif(upper(regexp_replace(btrim(coalesce(e.numero_nf,'')), '^0+', '')), ''), '0') = v_nf
       AND upper(btrim(coalesce(e.serie,''))) = v_serie
  ) THEN
    RAISE EXCEPTION 'NF e série já existem no fluxo de entregas' USING ERRCODE = '23505';
  END IF;
  RETURN NEW;
END;
$$;
REVOKE ALL ON FUNCTION public.global_manifesto_proteger_nf_duplicada() FROM PUBLIC, anon, authenticated;
CREATE TRIGGER global_entregas_nf_unica_compatibilidade
  BEFORE INSERT OR UPDATE OF numero_nf, serie ON public.global_entregas
  FOR EACH ROW EXECUTE FUNCTION public.global_manifesto_proteger_nf_duplicada();

-- A contagem delta é aplicada com UPDATE atômico e acompanha a baixa individual legada.
CREATE OR REPLACE FUNCTION public.global_manifesto_sincronizar_baixa()
RETURNS trigger LANGUAGE plpgsql SECURITY DEFINER SET search_path = pg_catalog, public, auth, pg_temp AS $$
DECLARE
  v_manifesto uuid;
  v_delta integer;
BEGIN
  v_delta := (CASE WHEN NEW.status = 'entregue' THEN 1 ELSE 0 END)
           - (CASE WHEN OLD.status = 'entregue' THEN 1 ELSE 0 END);
  IF v_delta = 0 THEN RETURN NEW; END IF;
  SELECT i.manifesto_id INTO v_manifesto
    FROM public.global_manifesto_entregas i WHERE i.entrega_id = NEW.id;
  IF NOT FOUND THEN RETURN NEW; END IF;
  UPDATE public.global_manifestos m
     SET entregas_concluidas = greatest(0, least(m.entregas_total, m.entregas_concluidas + v_delta)),
         status = CASE
           WHEN greatest(0, least(m.entregas_total, m.entregas_concluidas + v_delta)) >= m.entregas_total THEN 'completed'
           WHEN greatest(0, least(m.entregas_total, m.entregas_concluidas + v_delta)) > 0 THEN 'in_progress'
           WHEN m.iniciado_em IS NOT NULL THEN 'in_progress'
           ELSE 'released'
         END,
         atualizado_em = now()
   WHERE m.id = v_manifesto AND m.status IN ('released','in_progress','completed') AND m.entregas_total > 0;
  RETURN NEW;
END;
$$;
REVOKE ALL ON FUNCTION public.global_manifesto_sincronizar_baixa() FROM PUBLIC, anon, authenticated;
CREATE TRIGGER global_entregas_sincronizar_manifesto
  AFTER UPDATE OF status ON public.global_entregas
  FOR EACH ROW WHEN (OLD.status IS DISTINCT FROM NEW.status)
  EXECUTE FUNCTION public.global_manifesto_sincronizar_baixa();

CREATE OR REPLACE FUNCTION public.global_manifesto_iniciar(p_ator uuid, p_manifesto uuid)
RETURNS jsonb LANGUAGE plpgsql SECURITY DEFINER SET search_path = pg_catalog, public, auth, pg_temp AS $$
DECLARE
  v_manifest public.global_manifestos%ROWTYPE;
  v_sequence jsonb;
BEGIN
  IF NOT EXISTS (SELECT 1 FROM public.global_entrega_usuarios u
                  WHERE u.user_id=p_ator AND u.perfil='motorista' AND u.ativo=true) THEN
    RAISE EXCEPTION 'Motorista inativo ou não autorizado';
  END IF;
  SELECT * INTO v_manifest FROM public.global_manifestos WHERE id=p_manifesto FOR UPDATE;
  IF NOT FOUND OR v_manifest.motorista_id<>p_ator OR v_manifest.status NOT IN ('released','in_progress') THEN
    RAISE EXCEPTION 'Manifesto não atribuído ou não disponível para início';
  END IF;
  IF v_manifest.status='in_progress' THEN
    RETURN jsonb_build_object('id',p_manifesto,'status','in_progress','started_at',v_manifest.iniciado_em,'already_started',true);
  END IF;
  UPDATE public.global_manifestos SET status='in_progress', iniciado_em=now(), atualizado_em=now() WHERE id=p_manifesto;
  SELECT coalesce(jsonb_agg(to_jsonb(id) ORDER BY sequencia),'[]'::jsonb) INTO v_sequence
    FROM public.global_manifesto_paradas WHERE manifesto_id=p_manifesto;
  INSERT INTO public.global_manifesto_rota_auditoria (manifesto_id,ator_id,evento,sequencia_nova,detalhes)
  VALUES (p_manifesto,p_ator,'manifest_started',v_sequence,jsonb_build_object('started_at',now()));
  RETURN jsonb_build_object('id',p_manifesto,'status','in_progress','started_at',now(),'already_started',false);
END;
$$;
REVOKE ALL ON FUNCTION public.global_manifesto_iniciar(uuid,uuid) FROM PUBLIC, anon, authenticated;

-- Helper transacional: apenas service_role pode chamá-lo diretamente. O Edge Function verifica JWT/perfil.
CREATE OR REPLACE FUNCTION public.global_manifesto_aplicar_rota(p_ator uuid, p_manifesto uuid, p_rota jsonb)
RETURNS uuid LANGUAGE plpgsql SECURITY DEFINER SET search_path = pg_catalog, public, auth, pg_temp AS $$
DECLARE
  v_manifesto public.global_manifestos%ROWTYPE;
  v_route_id uuid := gen_random_uuid();
  v_route_version integer;
  v_actor_admin boolean;
  v_count integer;
  v_completed_stop uuid;
BEGIN
  SELECT * INTO v_manifesto FROM public.global_manifestos WHERE id = p_manifesto FOR UPDATE;
  IF NOT FOUND THEN RAISE EXCEPTION 'Manifesto não encontrado'; END IF;
  SELECT EXISTS (SELECT 1 FROM public.global_entrega_usuarios u WHERE u.user_id = p_ator AND u.perfil = 'admin' AND u.ativo = true) INTO v_actor_admin;
  IF NOT v_actor_admin AND NOT EXISTS (SELECT 1 FROM public.global_entrega_usuarios u WHERE u.user_id = p_ator AND u.perfil = 'motorista' AND u.ativo = true AND u.user_id = v_manifesto.motorista_id) THEN
    RAISE EXCEPTION 'Ator sem permissão para este manifesto';
  END IF;
  IF v_manifesto.status NOT IN ('draft','planned','released','in_progress') THEN RAISE EXCEPTION 'Estado do manifesto não permite alterar rota'; END IF;
  IF p_rota->>'source' <> 'google_routes_api' OR jsonb_typeof(p_rota->'sequence') <> 'array' THEN
    RAISE EXCEPTION 'Rota sem fonte ou sequência comprovada';
  END IF;
  IF coalesce((p_rota->>'feasible')::boolean,false) IS NOT TRUE AND NOT (
    v_actor_admin AND coalesce((p_rota->>'admin_override')::boolean,false)
    AND length(btrim(coalesce(p_rota->>'approval_reason',''))) >= 10
    AND jsonb_typeof(p_rota->'metrics'->'violations') = 'array'
    AND jsonb_array_length(p_rota->'metrics'->'violations') > 0
  ) THEN
    RAISE EXCEPTION 'Rota não comprovada como viável; exceção exige justificativa e aprovação administrativa';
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
          coalesce(p_rota->'metrics','{}'::jsonb), 'google_routes_api', coalesce((p_rota->>'traffic_aware')::boolean,false), now(), p_ator);
  UPDATE public.global_manifestos
     SET versao_rota = v_route_version,
         status = CASE WHEN status IN ('draft','planned') THEN 'planned' ELSE status END,
         atualizado_em = now()
   WHERE id = p_manifesto;
  RETURN v_route_id;
END;
$$;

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
      btrim(coalesce(v_stop->>'recipient','')), btrim(coalesce(v_stop->>'address','')),
      btrim(coalesce(v_stop->>'city','')), upper(btrim(coalesce(v_stop->>'state',''))),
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
        v_invoice_id, v_id, v_stop_id, btrim(coalesce(v_invoice->>'invoice_number','')),
        coalesce(v_invoice->>'series',''), nullif(v_invoice->>'access_key',''),
        btrim(coalesce(v_invoice->>'recipient',v_stop->>'recipient','')),
        btrim(coalesce(v_invoice->>'address',v_stop->>'address','')),
        btrim(coalesce(v_invoice->>'city',v_stop->>'city','')),
        upper(btrim(coalesce(v_invoice->>'state',v_stop->>'state',''))),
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
  IF NOT EXISTS (SELECT 1 FROM public.global_manifestos m WHERE m.id = p_manifesto AND m.status IN ('draft','planned') AND m.motorista_id IS NOT NULL AND m.veiculo_confirmado AND m.jornada_confirmada AND m.checklist_confirmado AND m.revisao_administrativa AND m.endereco_origem IS NOT NULL AND m.partida_em IS NOT NULL) THEN
    RAISE EXCEPTION 'Confirme motorista, veículo, checklist, revisão, origem, partida e jornada antes da rota';
  END IF;
  IF EXISTS (SELECT 1 FROM public.global_manifesto_restricoes r WHERE r.manifesto_id = p_manifesto AND r.obrigatoria AND (r.associacao_status NOT IN ('confirmed','matched_from_document','not_applicable') OR (r.escopo IN ('order','all_except_order') AND r.manifesto_entrega_id IS NULL))) THEN
    RAISE EXCEPTION 'Há restrição obrigatória sem associação ou confirmação';
  END IF;
  IF EXISTS (SELECT 1 FROM public.global_manifesto_paradas p WHERE p.manifesto_id = p_manifesto AND (NOT p.dados_confirmados OR p.minutos_atendimento IS NULL OR length(btrim(p.endereco)) < 5 OR length(btrim(p.destinatario)) < 2 OR length(btrim(p.cidade)) < 2 OR length(p.uf) <> 2)) THEN
    RAISE EXCEPTION 'Há parada com dados incompletos ou não confirmados';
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
  IF NOT EXISTS (SELECT 1 FROM public.global_manifesto_rotas r WHERE r.id = p_rota AND r.manifesto_id = p_manifesto AND r.status = 'active' AND r.versao = v_m.versao_rota) THEN RAISE EXCEPTION 'Rota atual não encontrada'; END IF;
  IF EXISTS (SELECT 1 FROM public.global_manifesto_restricoes r WHERE r.manifesto_id = p_manifesto AND r.obrigatoria AND (r.associacao_status NOT IN ('confirmed','matched_from_document','not_applicable') OR (r.escopo IN ('order','all_except_order') AND r.manifesto_entrega_id IS NULL))) THEN RAISE EXCEPTION 'Há restrição obrigatória pendente'; END IF;
  IF EXISTS (SELECT 1 FROM public.global_manifesto_paradas p WHERE p.manifesto_id = p_manifesto AND (NOT p.dados_confirmados OR p.minutos_atendimento IS NULL OR length(btrim(p.endereco)) < 5 OR length(btrim(p.destinatario)) < 2 OR length(btrim(p.cidade)) < 2 OR length(p.uf) <> 2)) THEN RAISE EXCEPTION 'Há parada incompleta'; END IF;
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

CREATE OR REPLACE FUNCTION public.global_manifesto_solicitar_reordenacao(
  p_ator uuid, p_manifesto uuid, p_sequencia jsonb, p_sequencia_original jsonb, p_motivo text, p_detalhe text, p_ciente boolean,
  p_observacoes text, p_impacto text, p_localizacao jsonb, p_rota jsonb, p_estacionado boolean
) RETURNS jsonb LANGUAGE plpgsql SECURITY DEFINER SET search_path = pg_catalog, public, auth, pg_temp AS $$
DECLARE
  v_m public.global_manifestos%ROWTYPE;
  v_original jsonb;
  v_request uuid := gen_random_uuid();
  v_status text;
  v_need_approval boolean;
  v_event text;
  v_route uuid;
  v_count integer;
  v_completed_stop uuid;
BEGIN
  SELECT * INTO v_m FROM public.global_manifestos WHERE id = p_manifesto FOR UPDATE;
  IF NOT FOUND OR v_m.motorista_id <> p_ator OR v_m.status NOT IN ('released','in_progress') THEN RAISE EXCEPTION 'Manifesto não atribuído ou sem estado ativo'; END IF;
  IF NOT EXISTS (SELECT 1 FROM public.global_entrega_usuarios u WHERE u.user_id = p_ator AND u.perfil = 'motorista' AND u.ativo = true) THEN RAISE EXCEPTION 'Motorista inativo'; END IF;
  IF p_estacionado IS NOT TRUE THEN RAISE EXCEPTION 'Confirme que o veículo está estacionado'; END IF;
  IF p_ciente IS NOT TRUE OR p_observacoes IS DISTINCT FROM v_m.observacoes_originais THEN RAISE EXCEPTION 'Ciência e observações originais são obrigatórias'; END IF;
  IF p_motivo NOT IN ('traffic','road_block','client_request','recipient_closed','vehicle_problem','access_restriction','other') OR (p_motivo='other' AND length(btrim(coalesce(p_detalhe,'')))<5) THEN RAISE EXCEPTION 'Motivo inválido ou descrição insuficiente'; END IF;
  IF p_impacto NOT IN ('no_impact','at_risk','mandatory_violation','unknown') OR jsonb_typeof(p_sequencia) <> 'array' THEN RAISE EXCEPTION 'Impacto ou sequência inválidos'; END IF;
  SELECT coalesce(jsonb_agg(to_jsonb(id) ORDER BY sequencia),'[]'::jsonb) INTO v_original FROM public.global_manifesto_paradas WHERE manifesto_id = p_manifesto;
  IF p_sequencia_original IS DISTINCT FROM v_original THEN RAISE EXCEPTION 'A sequência original mudou; recalcule antes de solicitar a alteração'; END IF;
  IF p_sequencia IS NOT DISTINCT FROM v_original THEN RAISE EXCEPTION 'A sequência proposta é igual à rota atual'; END IF;
  SELECT count(*) INTO v_count FROM public.global_manifesto_paradas WHERE manifesto_id = p_manifesto;
  IF jsonb_array_length(p_sequencia) <> v_count OR (SELECT count(DISTINCT value) FROM jsonb_array_elements_text(p_sequencia)) <> v_count OR
     EXISTS (SELECT 1 FROM jsonb_array_elements_text(p_sequencia) s(value) WHERE NOT EXISTS (SELECT 1 FROM public.global_manifesto_paradas p WHERE p.id=s.value::uuid AND p.manifesto_id=p_manifesto)) THEN
    RAISE EXCEPTION 'A proposta deve conter as mesmas paradas sem repetição';
  END IF;
  FOR v_completed_stop IN
    SELECT DISTINCT i.parada_id FROM public.global_manifesto_entregas i JOIN public.global_entregas e ON e.id=i.entrega_id WHERE i.manifesto_id=p_manifesto AND e.status='entregue'
  LOOP
    IF (SELECT array_position(ARRAY(SELECT value::uuid FROM jsonb_array_elements_text(p_sequencia)),v_completed_stop)) IS DISTINCT FROM
       (SELECT array_position(ARRAY(SELECT p.id FROM public.global_manifesto_paradas p WHERE p.manifesto_id=p_manifesto ORDER BY p.sequencia),v_completed_stop)) THEN RAISE EXCEPTION 'Entrega concluída não pode ser movida'; END IF;
  END LOOP;
  v_need_approval := p_impacto IN ('mandatory_violation','unknown');
  IF v_need_approval THEN
    v_status := 'pending_approval';
    v_event := 'reorder_requested';
  ELSE
    IF coalesce((p_rota->>'feasible')::boolean,false) IS NOT TRUE OR p_rota->'sequence' IS DISTINCT FROM p_sequencia THEN RAISE EXCEPTION 'Reordenação exige rota recalculada e viável para a sequência proposta'; END IF;
    v_status := CASE WHEN p_impacto='at_risk' THEN 'applied_with_warning' ELSE 'applied' END;
    v_event := CASE WHEN p_impacto='at_risk' THEN 'reorder_applied_with_warning' ELSE 'reorder_applied' END;
    v_route := public.global_manifesto_aplicar_rota(p_ator,p_manifesto,p_rota);
  END IF;
  INSERT INTO public.global_manifesto_alteracoes (id,manifesto_id,motorista_id,sequencia_original,sequencia_proposta,motivo,motivo_detalhe,ciente,observacoes_apresentadas,impacto_sla,requer_aprovacao,localizacao,status,resultado)
  VALUES (v_request,p_manifesto,p_ator,v_original,p_sequencia,p_motivo,nullif(p_detalhe,''),p_ciente,p_observacoes,p_impacto,v_need_approval,p_localizacao,v_status,
          CASE WHEN v_status='pending_approval' THEN 'Aguardando aprovação administrativa' WHEN v_status='applied_with_warning' THEN 'Aplicada com alerta de risco; verificar fila administrativa' ELSE 'Aplicada sem impacto previsto' END);
  INSERT INTO public.global_manifesto_rota_auditoria (manifesto_id,alteracao_id,ator_id,evento,sequencia_anterior,sequencia_nova,detalhes)
  VALUES (p_manifesto,v_request,p_ator,v_event,v_original,p_sequencia,
    jsonb_build_object('reason',p_motivo,'reason_detail',nullif(p_detalhe,''),'acknowledged',p_ciente,'observations_snapshot',p_observacoes,'sla_impact',p_impacto,
                       'approval_required',v_need_approval,'location',p_localizacao,'result',v_status,'route_id',v_route));

  RETURN jsonb_build_object('id',v_request,'status',v_status,'route_id',v_route,'approval_required',v_need_approval);
END;
$$;

CREATE OR REPLACE FUNCTION public.global_manifesto_decidir_reordenacao(
  p_ator uuid, p_solicitacao uuid, p_aprovar boolean, p_rota jsonb, p_motivo_admin text DEFAULT NULL
)
RETURNS jsonb LANGUAGE plpgsql SECURITY DEFINER SET search_path = pg_catalog, public, auth, pg_temp AS $$
DECLARE
  v_change public.global_manifesto_alteracoes%ROWTYPE;
  v_manifest public.global_manifestos%ROWTYPE;
  v_route uuid;
  v_status text;
  v_current_sequence jsonb;
BEGIN
  IF NOT EXISTS (SELECT 1 FROM public.global_entrega_usuarios u WHERE u.user_id=p_ator AND u.perfil='admin' AND u.ativo=true) THEN RAISE EXCEPTION 'Somente administrador ativo'; END IF;
  SELECT * INTO v_change FROM public.global_manifesto_alteracoes WHERE id=p_solicitacao FOR UPDATE;
  IF NOT FOUND OR v_change.status <> 'pending_approval' THEN RAISE EXCEPTION 'Solicitação não aguarda aprovação'; END IF;
  SELECT * INTO v_manifest FROM public.global_manifestos WHERE id=v_change.manifesto_id FOR UPDATE;
  IF NOT FOUND OR v_manifest.motorista_id <> v_change.motorista_id OR v_manifest.status NOT IN ('released','in_progress') THEN RAISE EXCEPTION 'Manifesto não está mais ativo para esta solicitação'; END IF;
  IF p_aprovar THEN
    SELECT coalesce(jsonb_agg(to_jsonb(id) ORDER BY sequencia),'[]'::jsonb) INTO v_current_sequence
      FROM public.global_manifesto_paradas WHERE manifesto_id=v_change.manifesto_id;
    IF v_current_sequence IS DISTINCT FROM v_change.sequencia_original THEN RAISE EXCEPTION 'A sequência ativa mudou desde a solicitação; revise o impacto antes de aprovar'; END IF;
    IF p_rota->'sequence' IS DISTINCT FROM v_change.sequencia_proposta OR p_rota->>'source' <> 'google_routes_api' THEN RAISE EXCEPTION 'A aprovação exige recálculo da sequência solicitada pela fonte de rotas autorizada'; END IF;
    IF coalesce((p_rota->>'feasible')::boolean,false) IS NOT TRUE AND NOT (
      v_change.impacto_sla = 'mandatory_violation'
      AND coalesce((p_rota->>'admin_override')::boolean,false)
      AND length(btrim(coalesce(p_motivo_admin,''))) >= 10
      AND p_rota->>'approval_reason' = btrim(p_motivo_admin)
      AND jsonb_typeof(p_rota->'metrics'->'violations') = 'array'
      AND jsonb_array_length(p_rota->'metrics'->'violations') > 0
    ) THEN RAISE EXCEPTION 'Exceção a compromisso obrigatório exige autorização explícita e justificativa administrativa'; END IF;
    v_route := public.global_manifesto_aplicar_rota(p_ator,v_change.manifesto_id,p_rota);
    v_status := CASE WHEN coalesce((p_rota->>'admin_override')::boolean,false) THEN 'applied_with_warning' ELSE 'applied' END;
    UPDATE public.global_manifesto_alteracoes SET status=v_status, resultado=CASE WHEN v_status='applied_with_warning' THEN 'Aprovada com exceção administrativa justificada' ELSE 'Aprovada e aplicada após recálculo' END, decidido_por=p_ator, decidido_em=now() WHERE id=p_solicitacao;
    INSERT INTO public.global_manifesto_rota_auditoria (manifesto_id,alteracao_id,ator_id,evento,sequencia_anterior,sequencia_nova,detalhes)
    VALUES (v_change.manifesto_id,p_solicitacao,p_ator,'reorder_approved',v_change.sequencia_original,v_change.sequencia_proposta,
      jsonb_build_object('route_id',v_route,'approved_by',p_ator,'approved_at',now(),
                         'admin_reason',nullif(btrim(coalesce(p_motivo_admin,'')),''),
                         'admin_override',coalesce((p_rota->>'admin_override')::boolean,false),
                         'violations',coalesce(p_rota->'metrics'->'violations','[]'::jsonb)));
  ELSE
    v_status := 'rejected';
    UPDATE public.global_manifesto_alteracoes SET status=v_status, resultado='Rejeitada pelo administrador', decidido_por=p_ator, decidido_em=now() WHERE id=p_solicitacao;
    INSERT INTO public.global_manifesto_rota_auditoria (manifesto_id,alteracao_id,ator_id,evento,sequencia_anterior,sequencia_nova,detalhes)
    VALUES (v_change.manifesto_id,p_solicitacao,p_ator,'reorder_rejected',v_change.sequencia_original,v_change.sequencia_proposta,jsonb_build_object('rejected_by',p_ator,'rejected_at',now()));
  END IF;
  RETURN jsonb_build_object('id',p_solicitacao,'status',v_status,'route_id',v_route);
END;
$$;

REVOKE ALL ON FUNCTION public.global_manifesto_aplicar_rota(uuid,uuid,jsonb) FROM PUBLIC, anon, authenticated;
REVOKE ALL ON FUNCTION public.global_manifesto_salvar_rascunho(uuid,jsonb) FROM PUBLIC, anon, authenticated;
REVOKE ALL ON FUNCTION public.global_manifesto_planejar(uuid,uuid,jsonb) FROM PUBLIC, anon, authenticated;
REVOKE ALL ON FUNCTION public.global_manifesto_liberar(uuid,uuid,uuid) FROM PUBLIC, anon, authenticated;
REVOKE ALL ON FUNCTION public.global_manifesto_iniciar(uuid,uuid) FROM PUBLIC, anon, authenticated;
REVOKE ALL ON FUNCTION public.global_manifesto_solicitar_reordenacao(uuid,uuid,jsonb,jsonb,text,text,boolean,text,text,jsonb,jsonb,boolean) FROM PUBLIC, anon, authenticated;
REVOKE ALL ON FUNCTION public.global_manifesto_decidir_reordenacao(uuid,uuid,boolean,jsonb,text) FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION public.global_manifesto_salvar_rascunho(uuid,jsonb) TO service_role;
GRANT EXECUTE ON FUNCTION public.global_manifesto_planejar(uuid,uuid,jsonb) TO service_role;
GRANT EXECUTE ON FUNCTION public.global_manifesto_liberar(uuid,uuid,uuid) TO service_role;
GRANT EXECUTE ON FUNCTION public.global_manifesto_iniciar(uuid,uuid) TO service_role;
GRANT EXECUTE ON FUNCTION public.global_manifesto_solicitar_reordenacao(uuid,uuid,jsonb,jsonb,text,text,boolean,text,text,jsonb,jsonb,boolean) TO service_role;
GRANT EXECUTE ON FUNCTION public.global_manifesto_decidir_reordenacao(uuid,uuid,boolean,jsonb,text) TO service_role;

-- Upload administrativo apenas no prefixo manifestos/<uuid>/<sha256>.pdf. Bucket segue privado.
DROP POLICY IF EXISTS global_storage_admin_manifestos_insert ON storage.objects;
CREATE POLICY global_storage_admin_manifestos_insert ON storage.objects FOR INSERT TO authenticated
  WITH CHECK (
    bucket_id = 'global-entregas'
    AND name ~ '^manifestos/[0-9a-fA-F-]{36}/[a-f0-9]{64}\.pdf$'
    AND public.global_manifesto_admin_ativo()
  );
