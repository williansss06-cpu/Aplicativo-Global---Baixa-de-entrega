-- Rollback for migration 20261216220000 only.
-- No users, grants, audit rows, existing RPCs, or operational records are removed.
DROP FUNCTION IF EXISTS public.global_driver_create_motorist_for_operator(uuid, uuid, text, text, text);
