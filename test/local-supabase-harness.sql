\set ON_ERROR_STOP on

DO $$ BEGIN
  IF NOT EXISTS (SELECT 1 FROM pg_roles WHERE rolname = 'anon') THEN CREATE ROLE anon NOLOGIN; END IF;
  IF NOT EXISTS (SELECT 1 FROM pg_roles WHERE rolname = 'authenticated') THEN CREATE ROLE authenticated NOLOGIN; END IF;
  IF NOT EXISTS (SELECT 1 FROM pg_roles WHERE rolname = 'service_role') THEN CREATE ROLE service_role NOLOGIN BYPASSRLS; END IF;
END $$;
ALTER ROLE service_role BYPASSRLS;

CREATE SCHEMA IF NOT EXISTS auth;
CREATE SCHEMA IF NOT EXISTS storage;
CREATE TABLE auth.users (
  id uuid PRIMARY KEY,
  email text UNIQUE
);
CREATE OR REPLACE FUNCTION auth.uid()
RETURNS uuid LANGUAGE sql STABLE AS $$
  SELECT nullif(current_setting('request.jwt.claim.sub', true), '')::uuid
$$;
GRANT USAGE ON SCHEMA auth TO anon, authenticated, service_role;
GRANT EXECUTE ON FUNCTION auth.uid() TO anon, authenticated, service_role;

CREATE TABLE public.global_entrega_usuarios (
  user_id uuid PRIMARY KEY REFERENCES auth.users(id),
  nome text,
  email text,
  perfil text NOT NULL CHECK (perfil IN ('admin','motorista')),
  ativo boolean NOT NULL DEFAULT true,
  placa text
);
ALTER TABLE public.global_entrega_usuarios ENABLE ROW LEVEL SECURITY;
CREATE OR REPLACE FUNCTION public.global_entrega_is_admin()
RETURNS boolean LANGUAGE sql STABLE SECURITY DEFINER SET search_path = pg_catalog, public, auth AS $$
  SELECT EXISTS (SELECT 1 FROM public.global_entrega_usuarios u
                  WHERE u.user_id = auth.uid() AND u.perfil = 'admin' AND u.ativo = true)
$$;

CREATE TABLE public.global_entregas (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  motorista_id uuid NOT NULL REFERENCES auth.users(id),
  motorista_nome text,
  numero_nf text NOT NULL,
  serie text,
  chave_acesso text,
  destinatario text,
  cidade text,
  uf text,
  endereco_entrega text,
  pdf_path text,
  status text NOT NULL DEFAULT 'pendente' CHECK (status IN ('pendente','entregue')),
  confirmado boolean NOT NULL DEFAULT false,
  recebedor_nome text,
  recebedor_documento text,
  recebedor_funcao text,
  observacoes text,
  latitude double precision,
  longitude double precision,
  precisao_gps double precision,
  assinatura_path text,
  foto_path text,
  entregue_em timestamptz,
  created_at timestamptz NOT NULL DEFAULT now()
);
ALTER TABLE public.global_entregas ENABLE ROW LEVEL SECURITY;

CREATE TABLE storage.objects (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  bucket_id text NOT NULL,
  name text NOT NULL
);
ALTER TABLE storage.objects ENABLE ROW LEVEL SECURITY;
GRANT USAGE ON SCHEMA storage TO anon, authenticated, service_role;
