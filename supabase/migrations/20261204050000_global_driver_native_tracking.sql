-- Global Driver native tracking: additive only; no existing operational rows are changed.
-- Raw tracking tokens are never persisted. Only their SHA-256 hashes are stored.

-- Native pilot is disabled for every existing driver unless an administrator enables one.
ALTER TABLE public.global_entrega_usuarios
  ADD COLUMN IF NOT EXISTS native_tracking_test_enabled boolean NOT NULL DEFAULT false;
CREATE UNIQUE INDEX IF NOT EXISTS global_entrega_usuarios_single_native_test_driver_uidx
  ON public.global_entrega_usuarios (native_tracking_test_enabled)
  WHERE native_tracking_test_enabled = true AND perfil = 'motorista';

CREATE TABLE public.global_driver_native_pilot_access_audit (
  id bigint GENERATED ALWAYS AS IDENTITY PRIMARY KEY,
  driver_user_id uuid REFERENCES auth.users(id) ON DELETE RESTRICT,
  enabled boolean NOT NULL,
  actor_user_id uuid NOT NULL REFERENCES auth.users(id) ON DELETE RESTRICT,
  changed_at timestamptz NOT NULL DEFAULT now()
);
ALTER TABLE public.global_driver_native_pilot_access_audit ENABLE ROW LEVEL SECURITY;
REVOKE ALL ON public.global_driver_native_pilot_access_audit FROM PUBLIC, anon, authenticated;
GRANT SELECT, INSERT ON public.global_driver_native_pilot_access_audit TO service_role;

CREATE OR REPLACE FUNCTION public.global_driver_guard_native_pilot_flag()
RETURNS trigger
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public, pg_temp
AS $$
BEGIN
  IF NEW.native_tracking_test_enabled IS DISTINCT FROM OLD.native_tracking_test_enabled
     AND COALESCE(auth.role(), '') <> 'service_role'
     AND session_user NOT IN ('postgres', 'supabase_admin') THEN
    RAISE EXCEPTION 'Native tracking pilot access can only be changed by the authorized server action';
  END IF;
  RETURN NEW;
END;
$$;
REVOKE ALL ON FUNCTION public.global_driver_guard_native_pilot_flag() FROM PUBLIC, anon, authenticated;

CREATE TRIGGER global_driver_guard_native_pilot_flag_trg
  BEFORE UPDATE OF native_tracking_test_enabled ON public.global_entrega_usuarios
  FOR EACH ROW EXECUTE FUNCTION public.global_driver_guard_native_pilot_flag();

CREATE OR REPLACE FUNCTION public.global_driver_set_native_pilot_driver(
  p_driver_user_id uuid,
  p_actor_user_id uuid
) RETURNS void
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public, pg_temp
AS $$
BEGIN
  IF p_driver_user_id IS NOT NULL AND NOT EXISTS (
    SELECT 1 FROM public.global_entrega_usuarios
    WHERE user_id = p_driver_user_id AND perfil = 'motorista' AND ativo = true
  ) THEN
    RAISE EXCEPTION 'The selected pilot driver must be an active registered driver';
  END IF;

  UPDATE public.global_entrega_usuarios
  SET native_tracking_test_enabled = false
  WHERE native_tracking_test_enabled = true AND perfil = 'motorista';

  IF p_driver_user_id IS NOT NULL THEN
    UPDATE public.global_entrega_usuarios
    SET native_tracking_test_enabled = true
    WHERE user_id = p_driver_user_id AND perfil = 'motorista' AND ativo = true;
    IF NOT FOUND THEN
      RAISE EXCEPTION 'The selected pilot driver could not be enabled';
    END IF;
  END IF;

  INSERT INTO public.global_driver_native_pilot_access_audit(driver_user_id, enabled, actor_user_id)
  VALUES (p_driver_user_id, p_driver_user_id IS NOT NULL, p_actor_user_id);
END;
$$;
REVOKE ALL ON FUNCTION public.global_driver_set_native_pilot_driver(uuid,uuid) FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION public.global_driver_set_native_pilot_driver(uuid,uuid) TO service_role;

CREATE TABLE public.global_driver_location_sessions (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  user_id uuid NOT NULL REFERENCES auth.users(id) ON DELETE RESTRICT,
  device_id uuid NOT NULL,
  tracking_token_hash text NOT NULL UNIQUE CHECK (tracking_token_hash ~ '^[a-f0-9]{64}$'),
  manifest_ids uuid[] NOT NULL CHECK (cardinality(manifest_ids) BETWEEN 1 AND 20),
  disclosure_version text NOT NULL CHECK (length(btrim(disclosure_version)) BETWEEN 1 AND 80),
  consented_at timestamptz NOT NULL,
  started_at timestamptz NOT NULL DEFAULT now(),
  last_received_at timestamptz,
  last_logout_at timestamptz,
  ended_at timestamptz,
  end_reason text CHECK (end_reason IS NULL OR end_reason IN ('all_manifests_completed','manifest_cancelled','revoked','expired','administrative')),
  created_at timestamptz NOT NULL DEFAULT now(),
  CHECK ((ended_at IS NULL AND end_reason IS NULL) OR (ended_at IS NOT NULL AND end_reason IS NOT NULL))
);
CREATE INDEX global_driver_location_sessions_user_active_idx
  ON public.global_driver_location_sessions(user_id, started_at DESC) WHERE ended_at IS NULL;
CREATE UNIQUE INDEX global_driver_location_sessions_device_active_uidx
  ON public.global_driver_location_sessions(device_id) WHERE ended_at IS NULL;
ALTER TABLE public.global_driver_location_sessions ENABLE ROW LEVEL SECURITY;
REVOKE ALL ON public.global_driver_location_sessions FROM PUBLIC, anon, authenticated;
GRANT SELECT, INSERT, UPDATE ON public.global_driver_location_sessions TO service_role;

CREATE TABLE public.global_driver_location_samples (
  id bigint GENERATED ALWAYS AS IDENTITY PRIMARY KEY,
  sample_id uuid NOT NULL,
  session_id uuid NOT NULL REFERENCES public.global_driver_location_sessions(id) ON DELETE RESTRICT,
  user_id uuid NOT NULL REFERENCES auth.users(id) ON DELETE RESTRICT,
  device_id uuid NOT NULL,
  manifest_ids uuid[] NOT NULL CHECK (cardinality(manifest_ids) BETWEEN 1 AND 20),
  latitude double precision NOT NULL CHECK (latitude BETWEEN -90 AND 90),
  longitude double precision NOT NULL CHECK (longitude BETWEEN -180 AND 180),
  accuracy_m double precision NOT NULL CHECK (accuracy_m BETWEEN 0 AND 5000),
  speed_mps double precision CHECK (speed_mps IS NULL OR speed_mps BETWEEN 0 AND 120),
  heading_deg double precision CHECK (heading_deg IS NULL OR heading_deg BETWEEN 0 AND 360),
  captured_at timestamptz NOT NULL,
  received_at timestamptz NOT NULL DEFAULT now(),
  CONSTRAINT global_driver_location_samples_not_null_island CHECK (latitude <> 0 OR longitude <> 0),
  CONSTRAINT global_driver_location_samples_device_sample_uidx UNIQUE (device_id, sample_id)
);
CREATE INDEX global_driver_location_samples_user_captured_idx
  ON public.global_driver_location_samples(user_id, captured_at DESC, id DESC);
CREATE INDEX global_driver_location_samples_session_received_idx
  ON public.global_driver_location_samples(session_id, received_at DESC, id DESC);
ALTER TABLE public.global_driver_location_samples ENABLE ROW LEVEL SECURITY;
REVOKE ALL ON public.global_driver_location_samples FROM PUBLIC, anon, authenticated;
GRANT SELECT, INSERT ON public.global_driver_location_samples TO service_role;

CREATE TABLE public.global_driver_location_latest (
  user_id uuid PRIMARY KEY REFERENCES auth.users(id) ON DELETE RESTRICT,
  session_id uuid NOT NULL REFERENCES public.global_driver_location_sessions(id) ON DELETE RESTRICT,
  device_id uuid NOT NULL,
  manifest_ids uuid[] NOT NULL CHECK (cardinality(manifest_ids) BETWEEN 1 AND 20),
  sample_id uuid NOT NULL,
  latitude double precision NOT NULL CHECK (latitude BETWEEN -90 AND 90),
  longitude double precision NOT NULL CHECK (longitude BETWEEN -180 AND 180),
  accuracy_m double precision NOT NULL CHECK (accuracy_m BETWEEN 0 AND 5000),
  speed_mps double precision CHECK (speed_mps IS NULL OR speed_mps BETWEEN 0 AND 120),
  heading_deg double precision CHECK (heading_deg IS NULL OR heading_deg BETWEEN 0 AND 360),
  captured_at timestamptz NOT NULL,
  received_at timestamptz NOT NULL,
  updated_at timestamptz NOT NULL DEFAULT now(),
  CHECK (latitude <> 0 OR longitude <> 0)
);
CREATE INDEX global_driver_location_latest_updated_idx
  ON public.global_driver_location_latest(updated_at DESC);
ALTER TABLE public.global_driver_location_latest ENABLE ROW LEVEL SECURITY;
REVOKE ALL ON public.global_driver_location_latest FROM PUBLIC, anon;
GRANT SELECT ON public.global_driver_location_latest TO authenticated;
GRANT SELECT, INSERT, UPDATE ON public.global_driver_location_latest TO service_role;
CREATE POLICY global_driver_location_latest_admin_read
  ON public.global_driver_location_latest FOR SELECT TO authenticated
  USING (EXISTS (
    SELECT 1 FROM public.global_entrega_usuarios p
    WHERE p.user_id = auth.uid() AND p.perfil = 'admin' AND p.ativo = true
  ));

CREATE TABLE public.global_driver_logout_audit (
  id bigint GENERATED ALWAYS AS IDENTITY PRIMARY KEY,
  event_id uuid NOT NULL,
  session_id uuid NOT NULL REFERENCES public.global_driver_location_sessions(id) ON DELETE RESTRICT,
  user_id uuid NOT NULL REFERENCES auth.users(id) ON DELETE RESTRICT,
  device_id uuid NOT NULL,
  manifest_ids uuid[] NOT NULL CHECK (cardinality(manifest_ids) BETWEEN 1 AND 20),
  logged_out_at timestamptz NOT NULL,
  received_at timestamptz NOT NULL DEFAULT now(),
  CONSTRAINT global_driver_logout_audit_session_event_uidx UNIQUE (session_id, event_id)
);
CREATE INDEX global_driver_logout_audit_user_received_idx
  ON public.global_driver_logout_audit(user_id, received_at DESC);
ALTER TABLE public.global_driver_logout_audit ENABLE ROW LEVEL SECURITY;
REVOKE ALL ON public.global_driver_logout_audit FROM PUBLIC, anon, authenticated;
GRANT SELECT, INSERT ON public.global_driver_logout_audit TO service_role;

CREATE TABLE public.global_driver_push_tokens (
  id bigint GENERATED ALWAYS AS IDENTITY PRIMARY KEY,
  user_id uuid NOT NULL REFERENCES auth.users(id) ON DELETE RESTRICT,
  device_id uuid NOT NULL,
  platform text NOT NULL CHECK (platform IN ('android','ios')),
  token text NOT NULL CHECK (length(token) BETWEEN 20 AND 4096),
  token_hash text NOT NULL CHECK (token_hash ~ '^[a-f0-9]{64}$'),
  created_at timestamptz NOT NULL DEFAULT now(),
  updated_at timestamptz NOT NULL DEFAULT now(),
  revoked_at timestamptz,
  UNIQUE (user_id, device_id, token_hash)
);
CREATE INDEX global_driver_push_tokens_user_active_idx
  ON public.global_driver_push_tokens(user_id, updated_at DESC) WHERE revoked_at IS NULL;
ALTER TABLE public.global_driver_push_tokens ENABLE ROW LEVEL SECURITY;
REVOKE ALL ON public.global_driver_push_tokens FROM PUBLIC, anon, authenticated;
GRANT SELECT, INSERT, UPDATE ON public.global_driver_push_tokens TO service_role;
REVOKE ALL ON SEQUENCE public.global_driver_native_pilot_access_audit_id_seq, public.global_driver_location_samples_id_seq, public.global_driver_logout_audit_id_seq, public.global_driver_push_tokens_id_seq FROM PUBLIC, anon, authenticated;
GRANT USAGE, SELECT ON SEQUENCE public.global_driver_native_pilot_access_audit_id_seq, public.global_driver_location_samples_id_seq, public.global_driver_logout_audit_id_seq, public.global_driver_push_tokens_id_seq TO service_role;

DO $$
BEGIN
  IF NOT EXISTS (
    SELECT 1 FROM pg_publication_tables
    WHERE pubname = 'supabase_realtime' AND schemaname = 'public' AND tablename = 'global_driver_location_latest'
  ) THEN
    ALTER PUBLICATION supabase_realtime ADD TABLE public.global_driver_location_latest;
  END IF;
END;
$$;

-- Atomically retain the newest valid captured point; delayed batches never move a vehicle backwards.
CREATE OR REPLACE FUNCTION public.global_driver_update_location_latest(
  p_user_id uuid,
  p_session_id uuid,
  p_device_id uuid,
  p_manifest_ids uuid[],
  p_sample_id uuid,
  p_latitude double precision,
  p_longitude double precision,
  p_accuracy_m double precision,
  p_speed_mps double precision,
  p_heading_deg double precision,
  p_captured_at timestamptz,
  p_received_at timestamptz
) RETURNS void
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public, pg_temp
AS $$
BEGIN
  INSERT INTO public.global_driver_location_latest(
    user_id, session_id, device_id, manifest_ids, sample_id, latitude, longitude,
    accuracy_m, speed_mps, heading_deg, captured_at, received_at, updated_at
  ) VALUES (
    p_user_id, p_session_id, p_device_id, p_manifest_ids, p_sample_id, p_latitude, p_longitude,
    p_accuracy_m, p_speed_mps, p_heading_deg, p_captured_at, p_received_at, now()
  )
  ON CONFLICT (user_id) DO UPDATE SET
    session_id = EXCLUDED.session_id,
    device_id = EXCLUDED.device_id,
    manifest_ids = EXCLUDED.manifest_ids,
    sample_id = EXCLUDED.sample_id,
    latitude = EXCLUDED.latitude,
    longitude = EXCLUDED.longitude,
    accuracy_m = EXCLUDED.accuracy_m,
    speed_mps = EXCLUDED.speed_mps,
    heading_deg = EXCLUDED.heading_deg,
    captured_at = EXCLUDED.captured_at,
    received_at = EXCLUDED.received_at,
    updated_at = now()
  WHERE EXCLUDED.captured_at > public.global_driver_location_latest.captured_at;
END;
$$;
REVOKE ALL ON FUNCTION public.global_driver_update_location_latest(uuid,uuid,uuid,uuid[],uuid,double precision,double precision,double precision,double precision,double precision,timestamptz,timestamptz) FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION public.global_driver_update_location_latest(uuid,uuid,uuid,uuid[],uuid,double precision,double precision,double precision,double precision,double precision,timestamptz,timestamptz) TO service_role;
