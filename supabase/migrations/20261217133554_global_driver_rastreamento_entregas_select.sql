-- Central de Rastreamento: consulta de entregas somente com tela Entregas liberada.
-- As regras restritivas existentes continuam ativas; motorista mantém o próprio escopo.
CREATE POLICY global_entregas_rastreamento_select ON public.global_entregas
  AS PERMISSIVE FOR SELECT TO authenticated
  USING (
    public.global_driver_has_permission('entregas.view')
    AND EXISTS (
      SELECT 1 FROM public.global_entrega_usuarios u
      WHERE u.user_id = (SELECT auth.uid()) AND u.perfil = 'rastreamento' AND u.ativo = true
    )
  );
