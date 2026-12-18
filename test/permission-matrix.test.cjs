const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const root = path.resolve(__dirname, '..');
const read = (p) => fs.readFileSync(path.join(root, p), 'utf8');
const migration = read('supabase/migrations/20261215204100_global_driver_permission_matrix.sql');
const index = read('index.html');
const manifestEdge = read('supabase/functions/global-manifestos/index.ts');
const adminEdge = read('supabase/functions/admin-create-user/index.ts');
const gpsIngest = read('supabase/functions/global-driver-location-ingest/index.ts');
const geocode = read('supabase/functions/global-geocodificar-entrega/index.ts');
const clearDelivery = read('supabase/functions/global-limpar-baixa/index.ts');
const googleStatus = read('supabase/functions/global-google-status/index.ts');

test('catálogo cobre telas principais e ações distintas, com seleção por ação', () => {
  for (const code of ['dashboard.view','motoristas.view','motoristas.manage_permissions','nova.create','entregas.delete','entregas.complete','manifestos.approve','manifestos.delete_draft','gdMonitor.view_gps','monitoramento.view_history','config.edit','rotaIntegrada.track']) {
    assert.ok(migration.includes(`'${code}'`), `catálogo ausente: ${code}`);
  }
  assert.match(migration, /UNIQUE \(screen_code, action_code\)/);
  assert.match(index, /Liberar tudo/);
  assert.match(index, /Bloquear tudo/);
  assert.match(index, /data-permission-code/);
  for (const unsupported of ['dashboard.export','motoristas.edit','motoristas.disable','nova.edit','nova.delete','entregas.create','entregas.edit','manifestos.reorder','manifestos.export','gdMonitor.export']) {
    assert.doesNotMatch(migration.slice(migration.indexOf('INSERT INTO public.global_driver_permission_catalog'), migration.indexOf('ON CONFLICT (permission_code)')), new RegExp(`'${unsupported}'`));
  }
});

test('novos perfis recebem somente permission_codes enviados explicitamente', () => {
  assert.match(adminEdge, /permission_codes: permissionCodes/);
  assert.match(adminEdge, /global_driver_create_profile_with_permissions/);
  assert.match(migration, /v_codes := public\.global_driver_validate_permission_codes\(p_permission_codes\)/);
  assert.match(migration, /global_driver_replace_user_permissions/);
  assert.match(index, /Nenhum acesso operacional é concedido automaticamente pelo perfil/);
  assert.doesNotMatch(adminEdge, /perfil\s*===?\s*["']rastreamento["']\s*\?\s*\[[^\]]+\]/);
});

test('frontend esconde telas por grants, edita matriz existente e mantém gestão exclusiva', () => {
  assert.match(index, /function temAcessoTela\(id\)\{return permissionForScreen\(id\)\}/);
  assert.match(index, /permissionCodes\.has\(id\+'\.view'\)/);
  assert.match(index, /action:'update_permissions',user_id:row\.dataset\.userId,permission_codes:codes/);
  assert.match(index, /userCreationPanel/);
  assert.match(index, /global_driver_list_users_limited/);
  assert.match(index, /function show\(id,btn\)\{if\(id==='baixa'\)\{if\(!podeAbrirBaixa\(entregaEmBaixa\)\)return false;\}else if\(!temAcessoTela\(id\)\)return false/);
});

test('Edge manifestos valida grants e nega ações não mapeadas; mantém escopo de manifesto não-admin', () => {
  assert.match(manifestEdge, /global_driver_user_permissions/);
  assert.match(manifestEdge, /global_driver_permission_catalog/);
  assert.match(manifestEdge, /eq\("enabled", true\)/);
  assert.match(manifestEdge, /function requirePermission/);
  assert.match(manifestEdge, /Ação não reconhecida/);
  assert.match(manifestEdge, /profile\.perfil !== "admin" && manifest\.motorista_id !== profile\.user_id/);
  assert.match(manifestEdge, /manifestos\.release/);
  assert.match(manifestEdge, /rotaIntegrada\.track/);
  assert.match(manifestEdge, /profile\.perfil !== "admin".*?upload-pdf/s);
  assert.match(manifestEdge, /profile\.native_tracking_test_enabled === true\) return response\(req, \{ allowed: true, source: "single-driver-pilot" \}\)/);
  assert.match(manifestEdge, /getNativeSessionState\(db, user\.id, body\.device_id, body\.session_id\)/);
  assert.match(manifestEdge, /source: "existing-session", existing_session: true/);
  assert.match(manifestEdge, /profile\.native_tracking_test_enabled !== true\) throw Object\.assign\(new Error\("O acesso piloto ao rastreamento nativo foi revogado"\)/);
});

test('RLS aditiva é limitada às tabelas Global Driver e bucket privado global-entregas', () => {
  assert.match(migration, /global_driver_has_permission\(''entregas\.view''\)/);
  assert.match(migration, /CREATE POLICY global_driver_matrix_storage_select/);
  assert.match(migration, /bucket_id <> 'global-entregas'/);
  assert.match(migration, /CREATE OR REPLACE FUNCTION public\.global_driver_has_permission/);
  assert.match(migration, /CREATE OR REPLACE FUNCTION public\.global_driver_create_profile_with_permissions/);
  assert.match(migration, /CREATE OR REPLACE FUNCTION public\.global_driver_replace_user_permissions/);
  assert.match(migration, /BEFORE TRUNCATE ON public\.global_driver_permission_audit/);
  assert.doesNotMatch(migration, /\bDROP TABLE\b|\bTRUNCATE TABLE\b|\bDELETE FROM public\.global_entrega_usuarios\b/i);
});

test('GPS nativo mantém o token opaco e exige grant de rastreamento no servidor', () => {
  assert.match(gpsIngest, /tracking_token_hash/);
  assert.match(gpsIngest, /global_driver_user_has_permission/);
  assert.match(gpsIngest, /rotaIntegrada\.track/);
  assert.doesNotMatch(gpsIngest, /native_tracking_test_enabled/);
  assert.match(gpsIngest, /if \(op !== "batch"\)/);
  assert.match(migration, /requires pre-existing native GPS relation public/);
  assert.match(migration, /requires the existing native GPS RPCs/);
});

test('endpoints complementares exigem grants individuais', () => {
  assert.match(geocode, /const permission=profile\.perfil==="motorista"\?"rotaIntegrada\.navigate":"nova\.geocode"/);
  assert.match(geocode, /global_driver_has_permission",\{p_permission_code:permission\}/);
  assert.match(geocode, /profile\.perfil==="motorista"&&entrega\.motorista_id!==user\.id/);
  assert.match(clearDelivery, /global_driver_user_has_permission.*?entregas\.delete/s);
  assert.match(googleStatus, /global_driver_user_has_permission.*?config\.test_integrations/s);
  assert.match(adminEdge, /global_driver_permission_catalog/);
  assert.match(index, /enabledCodes=new Set\(permissionCatalog\.map/);
});

test('auditoria de permissões é append-only e lista limitada pagina sem expor e-mail ou credenciais', () => {
  assert.match(migration, /BEFORE UPDATE OR DELETE ON public\.global_driver_permission_audit/);
  assert.match(migration, /BEFORE TRUNCATE ON public\.global_driver_permission_audit/);
  assert.match(migration, /A auditoria de permissões é imutável/);
  assert.match(migration, /REVOKE UPDATE, DELETE, TRUNCATE ON public\.global_driver_permission_audit FROM PUBLIC, anon, authenticated, service_role/);
  assert.match(migration, /global_driver_list_users_limited\(p_limit integer DEFAULT 100, p_offset integer DEFAULT 0\)/);
  assert.match(migration, /RETURNS TABLE\(user_id uuid, nome text, perfil text, ativo boolean\)/);
  assert.match(migration, /p_limit > 200 OR p_offset IS NULL OR p_offset < 0/);
  assert.match(migration, /LIMIT p_limit OFFSET p_offset/);
});

test('Storage privado valida caminho, tipo, proprietário ou entrega vinculada e grant da operação', () => {
  const selectPolicy = migration.slice(migration.indexOf('CREATE POLICY global_driver_matrix_storage_select'), migration.indexOf('CREATE POLICY global_driver_matrix_storage_insert'));
  const insertPolicy = migration.slice(migration.indexOf('CREATE POLICY global_driver_matrix_storage_insert'), migration.indexOf('CREATE POLICY global_driver_matrix_storage_update'));
  const updatePolicy = migration.slice(migration.indexOf('CREATE POLICY global_driver_matrix_storage_update'), migration.indexOf('CREATE POLICY global_driver_matrix_storage_delete'));
  assert.match(selectPolicy, /bucket_id <> 'global-entregas' OR/);
  assert.match(selectPolicy, /foto_\(local\|comprovante\)_\[A-Za-z0-9\._-\]\+\\\.\(jpe\?g\|png\|webp\|heic\)/);
  assert.match(selectPolicy, /global_driver_has_permission\('entregas\.view_proof'\)/);
  assert.match(selectPolicy, /e\.foto_path = storage\.objects\.name OR e\.foto_comprovante_path = storage\.objects\.name/);
  assert.match(selectPolicy, /e\.assinatura_path = storage\.objects\.name/);
  assert.match(selectPolicy, /e\.pdf_path = storage\.objects\.name/);
  assert.match(selectPolicy, /e\.motorista_id = auth\.uid\(\).*?global_driver_has_permission\('entregas\.view_proof'\)/s);
  assert.match(selectPolicy, /e\.motorista_id = auth\.uid\(\).*?global_driver_has_permission\('entregas\.view'\)/s);
  assert.match(selectPolicy, /programadas\/\[0-9a-f-\]\{36\}\/nota_.*\\\.pdf/);
  assert.match(selectPolicy, /manifestos\/\[0-9a-fA-F-\]\{36\}\/\[a-f0-9\]\{64\}\\\.pdf/);
  assert.match(insertPolicy, /global_driver_has_permission\('entregas\.upload_proof'\)/);
  assert.match(insertPolicy, /global_driver_has_permission\('manifestos\.import_pdf'\)/);
  assert.match(insertPolicy, /global_driver_has_permission\('nova\.create'\)[\s\S]*global_driver_has_permission\('nova\.import_pdf'/);
  assert.match(updatePolicy, /USING \(bucket_id <> 'global-entregas'\)[\s\S]*WITH CHECK \(bucket_id <> 'global-entregas'\)/);
  assert.match(migration, /global_driver_has_permission\('manifestos\.delete_draft'\)/);
});

test('escrita de perfis não é direta e os campos permitidos na baixa mantêm assinatura histórica', () => {
  assert.match(migration, /REVOKE INSERT, UPDATE, DELETE ON public\.global_entrega_usuarios FROM PUBLIC, anon, authenticated/);
  assert.match(migration, /global_driver_create_profile_with_permissions/);
  assert.match(migration, /global_driver_replace_user_permissions/);
  assert.match(migration, /CREATE OR REPLACE FUNCTION public\.global_driver_guard_entrega_update/);
  assert.match(migration, /global_driver_entregas_update_permission_guard/);
  assert.match(migration, /OLD\.assinatura_path IS DISTINCT FROM NEW\.assinatura_path/);
  assert.doesNotMatch(migration, /GRANT UPDATE \([^)]*assinatura_path/);
  assert.match(migration, /public\.global_manifestos, public\.global_manifesto_paradas,[\s\S]*FROM PUBLIC, anon, authenticated/);
  assert.match(migration, /REVOKE DELETE ON TABLE public\.global_entregas FROM PUBLIC, anon, authenticated/);
  assert.match(migration, /global_entrega_usuarios_select_guard/);
  assert.match(migration, /global_manifesto_admin_ativo\(\)[\s\S]*global_driver_has_permission\('motoristas\.view'\)[\s\S]*global_driver_has_permission\('motoristas\.manage_permissions'\)/);
  assert.match(migration, /global_driver_user_has_permission\(p_actor, 'motoristas\.manage_permissions'\)/);
});

test('Dashboard tem consulta limitada própria sem alterar escopo da tela Entregas', () => {
  assert.match(index, /id="dashboardScopeNotice"/);
  assert.match(index, /if\(id==='dashboard'\)carregarDashboard\(\)/);
  const dashboard = index.slice(index.indexOf('async function carregarDashboard(){'), index.indexOf('async function carregarEntregas(){'));
  assert.match(dashboard, /temAcessoTela\('dashboard'\)/);
  assert.match(dashboard, /sb\.functions\.invoke\('global-dashboard'/);
  assert.doesNotMatch(dashboard, /sb\.from\('global_entregas'\)|permissionCodes\.has\('entregas\.view'\)/);
  const loader = index.slice(index.indexOf('async function carregarEntregas(){'), index.indexOf('function proofButton'));
  assert.match(loader, /if\(!permissionCodes\.has\('entregas\.view'\)\)return/);
  assert.match(loader, /if\(perfil\?\.perfil==='motorista'\)q=q\.eq\('motorista_id',perfil\.user_id\)/);
});

test('token push mantém segredo fora de leitura direta e recebe grant somente via fluxo nativo autorizado', () => {
  assert.match(migration, /\('global_driver_push_tokens','SELECT','false'\)/);
  assert.match(migration, /user_id = auth\.uid\(\) AND public\.global_driver_has_permission\(''rotaIntegrada\.receive_notifications''\)/);
  assert.match(migration, /REVOKE ALL ON TABLE public\.global_driver_push_tokens FROM PUBLIC, anon, authenticated/);
  assert.match(manifestEdge, /register-push-token/);
  assert.match(manifestEdge, /unregister-push-token/);
  assert.match(manifestEdge, /profile\.perfil === "motorista" && profile\.native_tracking_test_enabled !== true/);
  assert.match(manifestEdge, /global_driver_push_tokens/);
});
