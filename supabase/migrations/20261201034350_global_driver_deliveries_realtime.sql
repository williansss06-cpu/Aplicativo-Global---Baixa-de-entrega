-- Publica somente eventos de novas entregas para a assinatura filtrada do motorista.
-- A tabela já mantém RLS; a policy SELECT existente limita motorista_id a auth.uid() ou admin.
-- Nenhuma policy, grant, linha ou configuração de Storage é alterada.
ALTER PUBLICATION supabase_realtime ADD TABLE public.global_entregas;
