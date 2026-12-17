-- Rollback da migration 20261217012000_global_driver_manifest_active_motorists.sql
-- Execute somente depois de publicar o frontend sem a chamada a esta RPC.
-- Esta função é aditiva; o rollback remove apenas a RPC recém-criada.
DROP FUNCTION IF EXISTS public.global_driver_list_active_manifest_drivers(integer, integer);
