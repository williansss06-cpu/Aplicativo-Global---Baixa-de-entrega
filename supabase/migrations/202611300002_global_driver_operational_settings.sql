-- Configuração operacional compartilhada pela única operação Global Driver.
-- Não preencher jornada, direção, pausas, atendimento ou margem: os valores começam NULL.
CREATE TABLE public.global_driver_operational_settings (
  id text PRIMARY KEY CHECK (id = 'global'),
  default_origin_address text NOT NULL DEFAULT 'Mundial, Estrada Velha Guarulhos-São Miguel, 1971, Guarulhos - SP, Brasil',
  max_shift_minutes integer,
  max_continuous_drive_minutes integer,
  break_minutes integer,
  average_service_minutes integer,
  safety_buffer_minutes integer,
  updated_at timestamptz NOT NULL DEFAULT now(),
  CONSTRAINT global_driver_operational_settings_origin_check
    CHECK (length(btrim(default_origin_address)) BETWEEN 1 AND 500),
  CONSTRAINT global_driver_operational_settings_shift_check
    CHECK (max_shift_minutes IS NULL OR max_shift_minutes BETWEEN 1 AND 1440),
  CONSTRAINT global_driver_operational_settings_continuous_drive_check
    CHECK (max_continuous_drive_minutes IS NULL OR max_continuous_drive_minutes BETWEEN 0 AND 1440),
  CONSTRAINT global_driver_operational_settings_break_check
    CHECK (break_minutes IS NULL OR break_minutes BETWEEN 0 AND 1440),
  CONSTRAINT global_driver_operational_settings_service_check
    CHECK (average_service_minutes IS NULL OR average_service_minutes BETWEEN 0 AND 1440),
  CONSTRAINT global_driver_operational_settings_buffer_check
    CHECK (safety_buffer_minutes IS NULL OR safety_buffer_minutes BETWEEN 0 AND 1440)
);

INSERT INTO public.global_driver_operational_settings (id)
VALUES ('global')
ON CONFLICT (id) DO NOTHING;

ALTER TABLE public.global_driver_operational_settings ENABLE ROW LEVEL SECURITY;

CREATE POLICY global_driver_operational_settings_admin_select
  ON public.global_driver_operational_settings FOR SELECT TO authenticated
  USING (public.global_manifesto_admin_ativo());
CREATE POLICY global_driver_operational_settings_admin_insert
  ON public.global_driver_operational_settings FOR INSERT TO authenticated
  WITH CHECK (public.global_manifesto_admin_ativo());
CREATE POLICY global_driver_operational_settings_admin_update
  ON public.global_driver_operational_settings FOR UPDATE TO authenticated
  USING (public.global_manifesto_admin_ativo())
  WITH CHECK (public.global_manifesto_admin_ativo());

REVOKE ALL ON public.global_driver_operational_settings FROM PUBLIC, anon, authenticated;
GRANT SELECT, INSERT, UPDATE ON public.global_driver_operational_settings TO authenticated;
