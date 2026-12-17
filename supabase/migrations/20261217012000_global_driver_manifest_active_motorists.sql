CREATE OR REPLACE FUNCTION public.global_driver_list_active_manifest_drivers(
  p_limit integer DEFAULT 200,
  p_offset integer DEFAULT 0
)
RETURNS TABLE(user_id uuid, nome text, placa text)
LANGUAGE plpgsql
STABLE
SECURITY DEFINER
SET search_path TO 'pg_catalog', 'public', 'auth', 'pg_temp'
AS $function$
BEGIN
  IF auth.uid() IS NULL OR NOT public.global_driver_has_permission('manifestos.view') THEN
    RAISE EXCEPTION 'Acesso aos motoristas do manifesto não autorizado' USING ERRCODE = '42501';
  END IF;

  IF p_limit IS NULL OR p_limit < 1 OR p_limit > 200
     OR p_offset IS NULL OR p_offset < 0 OR p_offset > 100000 THEN
    RAISE EXCEPTION 'Parâmetros de paginação inválidos' USING ERRCODE = '22023';
  END IF;

  RETURN QUERY
    SELECT u.user_id, u.nome, u.placa
      FROM public.global_entrega_usuarios AS u
     WHERE u.perfil = 'motorista'
       AND u.ativo = true
     ORDER BY u.nome NULLS LAST, u.user_id
     LIMIT p_limit OFFSET p_offset;
END;
$function$;

REVOKE ALL ON FUNCTION public.global_driver_list_active_manifest_drivers(integer, integer)
  FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION public.global_driver_list_active_manifest_drivers(integer, integer)
  TO authenticated;
