-- Mantém foto_path como foto do local e adiciona foto_comprovante_path separada.
-- A policy de atualização mantém o USING original e exige as duas imagens na baixa.
-- Não altera linhas existentes nem remove evidências históricas.
ALTER TABLE public.global_entregas
  ADD COLUMN IF NOT EXISTS foto_comprovante_path text;

ALTER POLICY global_entregas_motorista_update ON public.global_entregas
WITH CHECK (
  motorista_id = (SELECT auth.uid())
  AND status = 'entregue'
  AND confirmado = true
  AND recebedor_nome IS NOT NULL
  AND foto_path IS NOT NULL
  AND foto_comprovante_path IS NOT NULL
);
