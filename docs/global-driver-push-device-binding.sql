-- Apply once before deploying the push-enabled function. No credentials are stored here.
-- Existing historical rows remain intact; only duplicated active device registrations are retired.
WITH ranked AS (
  SELECT id, row_number() OVER (PARTITION BY device_id ORDER BY updated_at DESC,id DESC) AS rn
  FROM public.global_driver_push_tokens WHERE revoked_at IS NULL
)
UPDATE public.global_driver_push_tokens t SET revoked_at=now()
FROM ranked r WHERE r.id=t.id AND r.rn>1;
WITH ranked AS (
  SELECT id, row_number() OVER (PARTITION BY token_hash ORDER BY updated_at DESC,id DESC) AS rn
  FROM public.global_driver_push_tokens WHERE revoked_at IS NULL
)
UPDATE public.global_driver_push_tokens t SET revoked_at=now()
FROM ranked r WHERE r.id=t.id AND r.rn>1;
CREATE UNIQUE INDEX IF NOT EXISTS global_driver_push_one_active_device_uidx ON public.global_driver_push_tokens(device_id) WHERE revoked_at IS NULL;
CREATE UNIQUE INDEX IF NOT EXISTS global_driver_push_one_active_token_uidx ON public.global_driver_push_tokens(token_hash) WHERE revoked_at IS NULL;
CREATE OR REPLACE FUNCTION public.global_driver_bind_push_device(p_user_id uuid,p_device_id uuid,p_platform text,p_token text,p_token_hash text)
RETURNS void LANGUAGE plpgsql SECURITY INVOKER SET search_path='' AS $$
BEGIN
  IF p_user_id IS NULL OR p_device_id IS NULL OR p_platform NOT IN ('android','ios') OR length(p_token) NOT BETWEEN 20 AND 4096 OR p_token_hash !~ '^[0-9a-f]{64}$' THEN
    RAISE EXCEPTION 'Invalid push registration';
  END IF;
  IF NOT EXISTS(SELECT 1 FROM public.global_entrega_usuarios WHERE user_id=p_user_id AND ativo AND perfil IN ('motorista','admin')) OR NOT public.global_driver_user_has_permission(p_user_id,'rotaIntegrada.receive_notifications') THEN
    RAISE EXCEPTION 'Push registration not authorized';
  END IF;
  -- Serialize registration to safely transfer an installation/token between accounts.
  PERFORM pg_advisory_xact_lock(61540039361::bigint);
  UPDATE public.global_driver_push_tokens SET revoked_at=now(),updated_at=now()
   WHERE revoked_at IS NULL AND (device_id=p_device_id OR token_hash=p_token_hash)
     AND NOT(user_id=p_user_id AND device_id=p_device_id AND token_hash=p_token_hash);
  INSERT INTO public.global_driver_push_tokens(user_id,device_id,platform,token,token_hash,updated_at,revoked_at)
  VALUES(p_user_id,p_device_id,p_platform,p_token,p_token_hash,now(),NULL)
  ON CONFLICT(user_id,device_id,token_hash) DO UPDATE SET platform=excluded.platform,token=excluded.token,updated_at=excluded.updated_at,revoked_at=NULL;
END
$$;
REVOKE ALL ON FUNCTION public.global_driver_bind_push_device(uuid,uuid,text,text,text) FROM PUBLIC,anon,authenticated;
GRANT EXECUTE ON FUNCTION public.global_driver_bind_push_device(uuid,uuid,text,text,text) TO service_role;
