const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');

const root = path.resolve(__dirname, '..');
const ui = fs.readFileSync(path.join(root, 'global-driver-manifests.js'), 'utf8');
const edge = fs.readFileSync(path.join(root, 'supabase/functions/global-manifestos/index.ts'), 'utf8');
const sql = fs.readFileSync(path.join(root, 'supabase/migrations/20261217012000_global_driver_manifest_active_motorists.sql'), 'utf8');

test('Manifestos consulta a RPC escopada usando somente manifestos.view', () => {
  assert.match(ui, /requireUiPermission\('manifestos\.view'\)/);
  assert.match(ui, /legacy\.sb\.rpc\('global_driver_list_active_manifest_drivers'/);
  assert.match(sql, /auth\.uid\(\) IS NULL OR NOT public\.global_driver_has_permission\('manifestos\.view'\)/);
});

test('o backend retorna somente motoristas ativos e campos mínimos com paginação', () => {
  assert.match(sql, /RETURNS TABLE\(user_id uuid, nome text, placa text\)/);
  assert.match(sql, /u\.perfil = 'motorista'[\s\S]*u\.ativo = true/);
  assert.match(sql, /LIMIT p_limit OFFSET p_offset/);
  assert.match(sql, /REVOKE ALL ON FUNCTION[\s\S]*FROM PUBLIC, anon, authenticated/);
  assert.match(sql, /GRANT EXECUTE ON FUNCTION[\s\S]*TO authenticated/);
  assert.doesNotMatch(sql, /email|telas_acesso|permission_code/);
});

test('PDF, seletor, edição e liberação usam a lista escopada em vez do cache de Usuários e Acessos', () => {
  assert.match(ui, /await loadDriverOptions\(\);\s*const matchedDriver=matchExtractedDriver/s);
  assert.match(ui, /const renderEditor = async \(\) => \{[\s\S]*?await loadDriverOptions\(\);[\s\S]*?state\.driverOptions\|\|\[\]/);
  assert.match(ui, /const drivers=\(state\.driverOptions\|\|\[\]\)\.map/);
  assert.match(ui, /const candidates=\(state\.driverOptions\|\|\[\]\)\.filter/);
  assert.match(ui, /const selectedDriver=\(state\.driverOptions\|\|\[\]\)\.find\(\(item\)=>item\.user_id===f\.driver_id/);
  assert.doesNotMatch(ui, /legacy\.carregarUsuarios\(\)/);
  assert.doesNotMatch(ui, /legacy\.motoristas/);
});

test('a seleção não remove as validações de motorista ativo do fluxo operacional', () => {
  assert.match(ui, /if\(!selectedDriver\) throw new Error\('Selecione um motorista cadastrado e ativo\.'/);
  assert.match(edge, /await loadActiveDriver\(db, p\.driver_id\)/);
  assert.match(edge, /data\.ativo !== true \|\| data\.perfil !== "motorista"/);
});
