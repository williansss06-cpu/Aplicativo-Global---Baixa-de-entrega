const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');

const root = path.resolve(__dirname, '..');
const read = (relative) => fs.readFileSync(path.join(root, relative), 'utf8');
const html = read('index.html');
const ui = read('global-driver-manifests.js');
const edge = read('supabase/functions/global-manifestos/index.ts');
const admin = read('supabase/functions/admin-create-user/index.ts');
const legacyMigration = read('supabase/migrations/20261215114423_global_tracking_user_access.sql');
const migration = read('supabase/migrations/20261215204100_global_driver_permission_matrix.sql');

test('cadastro de novos usuários transmite somente as permissões selecionadas', () => {
  assert.match(html, /value=['"]rastreamento['"]/);
  assert.match(html, /mNewPermissionChoices/);
  assert.match(html, /permission_codes:codes/);
  assert.match(html, /Nenhum acesso operacional é concedido automaticamente pelo perfil/);
  assert.match(admin, /const requested = action === "update_screens" \? legacyScreensToCodes\(body\.telas_acesso\) : parseCodes\(body\.permission_codes\)/);
});

test('administrador pode conceder ou revogar qualquer grant sem recriar usuário', () => {
  assert.match(html, /data-save-user-access/);
  assert.match(html, /action:'update_permissions'/);
  assert.match(html, /permission_codes:codes/);
  assert.match(admin, /requirePermission\(permissions, "motoristas\.manage_permissions"\)/);
  assert.match(admin, /global_driver_replace_user_permissions/);
  assert.match(migration, /event, before_permissions, after_permissions/);
});

test('navegação e tela de usuários respeitam grants e mantêm listagem limitada', () => {
  assert.match(html, /function temAcessoTela\(id\)\{return permissionForScreen\(id\)\}/);
  assert.match(html, /permissionCodes\.has\(id\+'\.view'\)/);
  assert.match(html, /global_driver_list_users_limited/);
  assert.match(ui, /legacy\.hasScreenAccess\?\.\('gdMonitor'\)/);
  assert.match(ui, /action:'monitor-list'/);
  assert.match(ui, /action:'monitor-gps'/);
  assert.match(html, /action:'legacy-route-monitor'/);
});

test('Edge Function aplica gates explícitos e preserva escopo por motorista atribuído', () => {
  assert.match(edge, /"legacy-route-monitor": "monitoramento\.view"/);
  assert.match(edge, /"monitor-list": "gdMonitor\.view"/);
  assert.match(edge, /"monitor-gps": "gdMonitor\.view_gps"/);
  assert.match(edge, /Ação não reconhecida/);
  assert.match(edge, /profile\.perfil !== "admin" && manifest\.motorista_id !== profile\.user_id/);
  assert.match(edge, /if \(profile\.perfil !== "motorista"\) throw Object\.assign\(new Error\("Somente o motorista atribuído pode iniciar o manifesto"\)/);
  assert.match(edge, /mapLimit\(page, 6,/);
});

test('migration nova preserva a migration legada e cria catálogo, auditoria, grants e RLS restritos ao Global Driver', () => {
  assert.match(legacyMigration, /CHECK \(telas_acesso <@ ARRAY\['monitoramento'::text, 'gdMonitor'::text\]\)/);
  assert.match(migration, /CREATE TABLE public\.global_driver_permission_catalog/);
  assert.match(migration, /CREATE TABLE public\.global_driver_user_permissions/);
  assert.match(migration, /CREATE TABLE public\.global_driver_permission_audit/);
  assert.match(migration, /global_driver_has_permission/);
  assert.match(migration, /CREATE POLICY global_driver_matrix_storage_select/);
  assert.match(migration, /bucket_id <> 'global-entregas'/);
  assert.match(migration, /BEFORE TRUNCATE ON public\.global_driver_permission_audit/);
  assert.doesNotMatch(migration, /\bDROP TABLE\b|\bTRUNCATE TABLE\b|\bDELETE FROM public\.global_entrega_usuarios\b/i);
});
