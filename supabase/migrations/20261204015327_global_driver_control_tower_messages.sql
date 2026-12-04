-- Torre de controle: thresholds operacionais e mensagens vinculadas à viagem.
-- A tabela é aditiva; mensagens só são criadas pelo Edge Function autenticado.
ALTER TABLE public.global_driver_operational_settings
  ADD COLUMN IF NOT EXISTS gps_stale_minutes integer NOT NULL DEFAULT 5,
  ADD COLUMN IF NOT EXISTS risk_warning_minutes integer NOT NULL DEFAULT 30,
  ADD COLUMN IF NOT EXISTS delay_tolerance_minutes integer NOT NULL DEFAULT 0;

DO $$ BEGIN
  IF NOT EXISTS (SELECT 1 FROM pg_constraint WHERE conname='global_driver_operational_settings_gps_stale_check') THEN
    ALTER TABLE public.global_driver_operational_settings ADD CONSTRAINT global_driver_operational_settings_gps_stale_check CHECK (gps_stale_minutes BETWEEN 1 AND 1440);
  END IF;
  IF NOT EXISTS (SELECT 1 FROM pg_constraint WHERE conname='global_driver_operational_settings_risk_warning_check') THEN
    ALTER TABLE public.global_driver_operational_settings ADD CONSTRAINT global_driver_operational_settings_risk_warning_check CHECK (risk_warning_minutes BETWEEN 0 AND 1440);
  END IF;
  IF NOT EXISTS (SELECT 1 FROM pg_constraint WHERE conname='global_driver_operational_settings_delay_tolerance_check') THEN
    ALTER TABLE public.global_driver_operational_settings ADD CONSTRAINT global_driver_operational_settings_delay_tolerance_check CHECK (delay_tolerance_minutes BETWEEN 0 AND 1440);
  END IF;
END $$;

CREATE TABLE IF NOT EXISTS public.global_manifesto_mensagens (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  manifesto_id uuid NOT NULL REFERENCES public.global_manifestos(id) ON DELETE RESTRICT,
  sender_user_id uuid NOT NULL REFERENCES auth.users(id) ON DELETE RESTRICT,
  recipient_user_id uuid NOT NULL REFERENCES auth.users(id) ON DELETE RESTRICT,
  body text NOT NULL CHECK (length(btrim(body)) BETWEEN 1 AND 1000),
  created_at timestamptz NOT NULL DEFAULT now(),
  read_at timestamptz,
  CONSTRAINT global_manifesto_mensagens_distinct_users CHECK (sender_user_id <> recipient_user_id)
);
CREATE INDEX IF NOT EXISTS global_manifesto_mensagens_manifesto_created_idx
  ON public.global_manifesto_mensagens(manifesto_id, created_at DESC);
CREATE INDEX IF NOT EXISTS global_manifesto_mensagens_recipient_unread_idx
  ON public.global_manifesto_mensagens(recipient_user_id, created_at DESC) WHERE read_at IS NULL;
ALTER TABLE public.global_manifesto_mensagens ENABLE ROW LEVEL SECURITY;
REVOKE ALL ON public.global_manifesto_mensagens FROM PUBLIC, anon, authenticated;
GRANT SELECT ON public.global_manifesto_mensagens TO authenticated;
GRANT ALL ON public.global_manifesto_mensagens TO service_role;
CREATE POLICY global_manifesto_mensagens_participant_select
  ON public.global_manifesto_mensagens FOR SELECT TO authenticated
  USING (
    (sender_user_id = auth.uid() OR recipient_user_id = auth.uid())
    AND EXISTS (
      SELECT 1 FROM public.global_manifestos m
      WHERE m.id = manifesto_id
        AND (m.motorista_id = auth.uid() OR public.global_manifesto_admin_ativo())
    )
  );
-- Nenhuma policy de INSERT/UPDATE/DELETE para clientes: mensagens e confirmação de leitura
-- passam pelo Edge Function, que valida sessão, perfil, atribuição e viagem.
DO $$ BEGIN
  IF EXISTS (SELECT 1 FROM pg_publication WHERE pubname='supabase_realtime')
     AND NOT EXISTS (SELECT 1 FROM pg_publication_tables WHERE pubname='supabase_realtime' AND schemaname='public' AND tablename='global_manifesto_mensagens') THEN
    ALTER PUBLICATION supabase_realtime ADD TABLE public.global_manifesto_mensagens;
  END IF;
END $$;
