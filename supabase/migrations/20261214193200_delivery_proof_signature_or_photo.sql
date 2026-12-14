-- Permite comprovação da baixa do motorista por assinatura OU foto do comprovante.
-- Preserva vínculo do motorista, status pendente na linha de origem, confirmação e recebedor.
-- Não modifica registros existentes nem suas evidências históricas.
ALTER POLICY global_entregas_motorista_update ON public.global_entregas
WITH CHECK (
  motorista_id = (SELECT auth.uid())
  AND status = 'entregue'
  AND confirmado = true
  AND recebedor_nome IS NOT NULL
  AND (assinatura_path IS NOT NULL OR foto_path IS NOT NULL)
);
