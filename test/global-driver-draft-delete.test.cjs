'use strict';

const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');

const root = path.join(__dirname, '..');
const ui = fs.readFileSync(path.join(root, 'global-driver-manifests.js'), 'utf8');
const initialMigration = fs.readFileSync(path.join(root, 'supabase/migrations/20261201153209_global_driver_draft_delete_audit.sql'), 'utf8');
const preservationMigration = fs.readFileSync(path.join(root, 'supabase/migrations/20261201181046_global_driver_preserve_restrictions_on_draft_delete.sql'), 'utf8');
const migration = `${initialMigration}\n${preservationMigration}`;

test('botão de exclusão aparece na lista e no editor aberto somente para Administrador com grant', () => {
  assert.match(ui, /const canDeleteDraft = \(\) => legacy\.perfil\?\.perfil === 'admin' && legacy\.hasPermission\?\.\('manifestos\.delete_draft'\) === true;/);
  assert.match(ui, /m\.status==='draft'&&canDeleteDraft\(\)\?`<button[^`]*data-gd-delete-draft=/);
  assert.match(ui, /state\.form\.status==='draft'&&state\.active&&canDeleteDraft\(\)\?'<button id="gdDeleteActiveDraft"/);
  assert.match(ui, /target\.querySelector\('#gdDeleteActiveDraft'\)\?\.addEventListener\('click',\(event\)=>deleteDraft\(state\.active,event\.currentTarget\)\)/);
  assert.match(ui, /if\(!canDeleteDraft\(\)\)\{showError\(new Error\('Somente Administrador pode excluir rascunhos\.'\)\);return;\}/);
  assert.match(ui, /Excluir definitivamente o rascunho do manifesto/);
  assert.match(ui, /confirmações administrativas serão mantidas em auditoria/);
  assert.match(ui, /rpc\('global_manifesto_excluir_rascunho',\{p_manifesto:id\}\)/);
  assert.match(ui, /Salvar e liberar para o motorista/);
});

test('RPC valida identidade JWT e perfil admin, sem aceitar ator fornecido pelo cliente', () => {
  const start = preservationMigration.indexOf('CREATE OR REPLACE FUNCTION public.global_manifesto_excluir_rascunho');
  const end = preservationMigration.indexOf('REVOKE ALL ON FUNCTION public.global_manifesto_excluir_rascunho');
  const branch = preservationMigration.slice(start, end);
  assert.match(branch, /v_actor_id := auth\.uid\(\)/);
  assert.match(branch, /NOT public\.global_manifesto_admin_ativo\(\)/);
  assert.doesNotMatch(branch, /p_ator/);
  assert.match(preservationMigration, /GRANT EXECUTE ON FUNCTION public\.global_manifesto_excluir_rascunho\(uuid\) TO authenticated/);
  assert.match(preservationMigration, /REVOKE ALL ON FUNCTION public\.global_manifesto_excluir_rascunho\(uuid\) FROM PUBLIC, anon/);
});

test('RPC continua recusando vínculo de entrega, rota e alterações operacionais', () => {
  const start = preservationMigration.indexOf('IF v_manifest.status');
  const end = preservationMigration.indexOf('THEN\n    RAISE EXCEPTION', start);
  const guards = preservationMigration.slice(start, end);
  assert.match(guards, /v_manifest\.status <> 'draft'/);
  assert.match(guards, /global_manifesto_entregas i WHERE i\.manifesto_id = p_manifesto AND i\.entrega_id IS NOT NULL/);
  assert.match(guards, /global_manifesto_rotas r WHERE r\.manifesto_id = p_manifesto/);
  assert.match(guards, /global_manifesto_alteracoes c WHERE c\.manifesto_id = p_manifesto/);
  assert.match(guards, /global_manifesto_rota_auditoria a WHERE a\.manifesto_id = p_manifesto/);
  assert.doesNotMatch(guards, /global_manifesto_restricoes/);
  assert.match(preservationMigration, /global_manifesto_restricoes r WHERE r\.manifesto_id = p_manifesto FOR UPDATE/);
});

test('snapshot integral das restrições é preservado e o PDF só pode ser removido via auditoria pendente', () => {
  assert.match(migration, /CREATE TABLE public\.global_manifesto_exclusoes_auditoria/);
  assert.match(migration, /restricoes_snapshot jsonb NOT NULL DEFAULT '\[\]'::jsonb/);
  assert.match(preservationMigration, /ADD COLUMN IF NOT EXISTS restricoes_snapshot jsonb NOT NULL DEFAULT '\[\]'::jsonb/);
  assert.match(preservationMigration, /jsonb_agg\(to_jsonb\(r\)\)/);
  assert.match(preservationMigration, /ator_nome, restricoes_snapshot\s*\)/);
  assert.match(migration, /ator_id uuid NOT NULL/);
  assert.match(migration, /ator_nome text NOT NULL/);
  assert.match(migration, /excluido_em timestamptz NOT NULL DEFAULT clock_timestamp\(\)/);
  assert.match(migration, /CREATE POLICY global_manifesto_admin_delete_pending_draft_pdf/);
  assert.match(migration, /a\.caminho_pdf = storage\.objects\.name/);
  assert.match(migration, /global_manifesto_marcar_pdf_excluido/);
  assert.match(ui, /storage\.from\('global-entregas'\)\.remove\(\[result\.pdf_path\]\)/);
});
