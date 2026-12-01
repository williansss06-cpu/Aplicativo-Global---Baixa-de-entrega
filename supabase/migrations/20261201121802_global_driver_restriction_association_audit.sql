-- Registro imutável da confirmação administrativa do vínculo pedido–NF.
-- O ator e o horário vêm da RPC SECURITY DEFINER existente; não são aceitos do cliente.
-- Policies e grants de RLS permanecem inalterados.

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
    'restriction_association_confirmed'
  ));

CREATE OR REPLACE FUNCTION public.global_manifesto_auditar_confirmacao_pedido_nf()
RETURNS trigger
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = pg_catalog, public, auth, pg_temp
AS $$
DECLARE
  v_invoice public.global_manifesto_entregas%ROWTYPE;
BEGIN
  IF NEW.tipo NOT IN ('appointment', 'deadline') OR NEW.associacao_status <> 'confirmed' THEN
    RETURN NEW;
  END IF;

  IF (NEW.tipo = 'appointment' AND NEW.escopo <> 'order') OR
     (NEW.tipo = 'deadline' AND NEW.escopo <> 'all_except_order') OR
     NEW.manifesto_entrega_id IS NULL OR NULLIF(btrim(NEW.referencia_pedido), '') IS NULL THEN
    RAISE EXCEPTION 'Confirmação de agendamento/prazo exige escopo, pedido e NF correspondentes';
  END IF;

  IF NEW.confirmada_por IS NULL OR NEW.confirmada_em IS NULL THEN
    RAISE EXCEPTION 'Confirmação pedido–NF exige ator e horário gerados pelo servidor';
  END IF;

  IF NOT EXISTS (
    SELECT 1
      FROM public.global_entrega_usuarios u
     WHERE u.user_id = NEW.confirmada_por
       AND u.perfil = 'admin'
       AND u.ativo = true
  ) THEN
    RAISE EXCEPTION 'Somente administrador ativo pode confirmar vínculo pedido–NF';
  END IF;

  SELECT * INTO v_invoice
    FROM public.global_manifesto_entregas i
   WHERE i.id = NEW.manifesto_entrega_id
     AND i.manifesto_id = NEW.manifesto_id;
  IF NOT FOUND THEN
    RAISE EXCEPTION 'NF associada à restrição não pertence ao manifesto';
  END IF;

  INSERT INTO public.global_manifesto_rota_auditoria (
    manifesto_id, ator_id, evento, detalhes, registrado_em
  ) VALUES (
    NEW.manifesto_id,
    NEW.confirmada_por,
    'restriction_association_confirmed',
    jsonb_build_object(
      'restriction_id', NEW.id,
      'kind', NEW.tipo,
      'scope', NEW.escopo,
      'order_reference', NEW.referencia_pedido,
      'invoice_id', v_invoice.id,
      'invoice_number', v_invoice.numero_nf,
      'order_number_source', v_invoice.origem_pedido,
      'confirmed_at', NEW.confirmada_em
    ),
    now()
  );
  RETURN NEW;
END;
$$;

REVOKE ALL ON FUNCTION public.global_manifesto_auditar_confirmacao_pedido_nf() FROM PUBLIC, anon, authenticated;

CREATE TRIGGER global_manifesto_restricao_auditar_confirmacao
  AFTER INSERT ON public.global_manifesto_restricoes
  FOR EACH ROW
  WHEN (NEW.tipo IN ('appointment', 'deadline') AND NEW.associacao_status = 'confirmed')
  EXECUTE FUNCTION public.global_manifesto_auditar_confirmacao_pedido_nf();

CREATE OR REPLACE FUNCTION public.global_manifesto_exigir_auditoria_vinculo_antes_liberar()
RETURNS trigger
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = pg_catalog, public, auth, pg_temp
AS $$
BEGIN
  IF EXISTS (
    SELECT 1
      FROM public.global_manifesto_restricoes r
     WHERE r.manifesto_id = NEW.id
       AND r.obrigatoria = true
       AND (
         r.associacao_status NOT IN ('confirmed', 'matched_from_document', 'not_applicable')
         OR (r.tipo = 'appointment' AND (
           r.escopo <> 'order'
           OR r.associacao_status <> 'confirmed'
           OR r.manifesto_entrega_id IS NULL
           OR NULLIF(btrim(r.referencia_pedido), '') IS NULL
           OR r.confirmada_por IS NULL
           OR r.confirmada_em IS NULL
           OR NOT EXISTS (
             SELECT 1
               FROM public.global_manifesto_rota_auditoria a
              WHERE a.manifesto_id = r.manifesto_id
                AND a.evento = 'restriction_association_confirmed'
                AND a.ator_id = r.confirmada_por
                AND a.detalhes->>'restriction_id' = r.id::text
                AND a.detalhes->>'invoice_id' = r.manifesto_entrega_id::text
                AND a.detalhes->>'kind' = r.tipo
                AND a.detalhes->>'scope' = r.escopo
                AND coalesce(a.detalhes->>'order_reference', '') = coalesce(r.referencia_pedido, '')
                AND (a.detalhes->>'confirmed_at')::timestamptz = r.confirmada_em
           )
         ))
         OR (r.tipo = 'deadline' AND (
           r.escopo <> 'all_except_order'
           OR r.associacao_status <> 'confirmed'
           OR r.manifesto_entrega_id IS NULL
           OR NULLIF(btrim(r.referencia_pedido), '') IS NULL
           OR r.confirmada_por IS NULL
           OR r.confirmada_em IS NULL
           OR NOT EXISTS (
             SELECT 1
               FROM public.global_manifesto_rota_auditoria a
              WHERE a.manifesto_id = r.manifesto_id
                AND a.evento = 'restriction_association_confirmed'
                AND a.ator_id = r.confirmada_por
                AND a.detalhes->>'restriction_id' = r.id::text
                AND a.detalhes->>'invoice_id' = r.manifesto_entrega_id::text
                AND a.detalhes->>'kind' = r.tipo
                AND a.detalhes->>'scope' = r.escopo
                AND coalesce(a.detalhes->>'order_reference', '') = coalesce(r.referencia_pedido, '')
                AND (a.detalhes->>'confirmed_at')::timestamptz = r.confirmada_em
           )
         ))
         OR (r.tipo NOT IN ('appointment', 'deadline') AND r.escopo <> 'manifesto')
         OR (r.escopo IN ('order', 'all_except_order') AND r.tipo NOT IN ('appointment', 'deadline'))
       )
  ) THEN
    RAISE EXCEPTION 'Liberação recusada: restrição obrigatória com escopo inválido ou vínculo pedido–NF sem confirmação administrativa auditada';
  END IF;
  RETURN NEW;
END;
$$;

REVOKE ALL ON FUNCTION public.global_manifesto_exigir_auditoria_vinculo_antes_liberar() FROM PUBLIC, anon, authenticated;

CREATE TRIGGER global_manifesto_exigir_auditoria_vinculo_antes_liberar
  BEFORE UPDATE OF status ON public.global_manifestos
  FOR EACH ROW
  WHEN (OLD.status IS DISTINCT FROM 'released' AND NEW.status = 'released')
  EXECUTE FUNCTION public.global_manifesto_exigir_auditoria_vinculo_antes_liberar();
