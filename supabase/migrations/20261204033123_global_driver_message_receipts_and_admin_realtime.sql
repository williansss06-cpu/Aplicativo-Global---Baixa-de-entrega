-- Recebimento é confirmado pelo cliente autenticado por meio da Edge Function.
-- Não há escrita direta para anon/authenticated; created_at/read_at históricos permanecem intactos.
ALTER TABLE public.global_manifesto_mensagens
  ADD COLUMN IF NOT EXISTS received_at timestamptz;

CREATE INDEX IF NOT EXISTS global_manifesto_mensagens_manifesto_unread_idx
  ON public.global_manifesto_mensagens (manifesto_id, created_at, id)
  WHERE read_at IS NULL;

-- A Torre é uma caixa compartilhada da operação: qualquer administrador ativo
-- pode receber eventos e ler mensagens do manifesto. Motoristas continuam restritos
-- às mensagens em que são remetente/destinatário e ao manifesto que lhes foi atribuído.
DROP POLICY IF EXISTS global_manifesto_mensagens_participant_select
  ON public.global_manifesto_mensagens;

CREATE POLICY global_manifesto_mensagens_participant_select
  ON public.global_manifesto_mensagens FOR SELECT TO authenticated
  USING (
    EXISTS (
      SELECT 1
      FROM public.global_manifestos AS m
      WHERE m.id = manifesto_id
        AND (
          public.global_manifesto_admin_ativo()
          OR (
            m.motorista_id = auth.uid()
            AND (sender_user_id = auth.uid() OR recipient_user_id = auth.uid())
          )
        )
    )
  );

-- Supabase Realtime already includes this table; no changes to the publication or grants.
