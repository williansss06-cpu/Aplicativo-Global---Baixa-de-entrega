'use strict';

const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');

const root = path.join(__dirname, '..');
const ui = fs.readFileSync(path.join(root, 'global-driver-manifests.js'), 'utf8');
const migration = fs.readFileSync(path.join(root, 'supabase/migrations/20261201153209_global_driver_draft_delete_audit.sql'), 'utf8');

test('botão de exclusão só é renderizado para draft e exige confirmação explícita', () => {
  assert.match(ui, /m\.status==='draft'\?`<button[^`]*data-gd-delete-draft=/);
  assert.match(ui, /Excluir definitivamente o rascunho do manifesto/);
  assert.match(ui, /rpc\('global_manifesto_excluir_rascunho',\{p_manifesto:id\}\)/);
  assert.match(ui, /Salvar e liberar para o motorista/);
});

test('RPC valida identidade JWT e perfil admin, sem aceitar ator fornecido pelo cliente', () => {
  const branch = migration.slice(migration.indexOf('CREATE OR REPLACE FUNCTION public.global_manifesto_excluir_rascunho'), migration.indexOf('CREATE OR REPLACE FUNCTION public.global_manifesto_marcar_pdf_excluido'));
  assert.match(branch, /v_actor_id := auth\.uid\(\)/);
  assert.match(branch, /NOT public\.global_manifesto_admin_ativo\(\)/);
  assert.doesNotMatch(branch, /p_ator/);
  assert.match(migration, /GRANT EXECUTE ON FUNCTION public\.global_manifesto_excluir_rascunho\(uuid\) TO authenticated/);
  assert.match(migration, /REVOKE ALL ON FUNCTION public\.global_manifesto_excluir_rascunho\(uuid\) FROM PUBLIC, anon/);
});

test('RPC recusa status, vínculo operacional, rota e auditoria', () => {
  assert.match(migration, /v_manifest\.status <> 'draft'/);
  assert.match(migration, /global_manifesto_entregas i WHERE i\.manifesto_id = p_manifesto AND i\.entrega_id IS NOT NULL/);
  assert.match(migration, /global_manifesto_rotas r WHERE r\.manifesto_id = p_manifesto/);
  assert.match(migration, /global_manifesto_rota_auditoria a WHERE a\.manifesto_id = p_manifesto/);
});

test('auditoria preserva ator/horário e Storage só remove PDF autorizado por exclusão pendente', () => {
  assert.match(migration, /CREATE TABLE public\.global_manifesto_exclusoes_auditoria/);
  assert.match(migration, /ator_id uuid NOT NULL/);
  assert.match(migration, /ator_nome text NOT NULL/);
  assert.match(migration, /excluido_em timestamptz NOT NULL DEFAULT clock_timestamp\(\)/);
  assert.match(migration, /pdf_cleanup_pending boolean NOT NULL DEFAULT true/);
  assert.match(migration, /CREATE POLICY global_manifesto_admin_delete_pending_draft_pdf/);
  assert.match(migration, /a\.caminho_pdf = storage\.objects\.name/);
  assert.match(migration, /global_manifesto_marcar_pdf_excluido/);
  assert.match(ui, /storage\.from\('global-entregas'\)\.remove\(\[result\.pdf_path\]\)/);
});
