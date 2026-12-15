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
const migration = read('supabase/migrations/20261215114423_global_tracking_user_access.sql');

test('admin pode cadastrar rastreador com seleção explícita das telas existentes', () => {
  assert.match(html, /id=['"]mPerfil['"]/);
  assert.match(html, /value=['"]rastreamento['"]/);
  assert.match(html, /TELAS_RASTREAMENTO=\[\{id:'monitoramento'/);
  assert.match(html, /id:'gdMonitor'/);
  assert.match(html, /data-screen-choice/);
  assert.match(html, /telas_acesso:chosenPerfil==='rastreamento'\?screens:\[\]/);
  assert.match(admin, /if \(body\.action && body\.action !== "create"\)/);
});

test('administrador pode conceder e revogar telas e a ação passa pela Edge Function', () => {
  assert.match(html, /data-save-user-access/);
  assert.match(html, /action:'update_screens'/);
  assert.match(html, /telas_acesso:screens/);
  assert.match(admin, /authenticateAdmin\(req\)/);
  assert.match(admin, /actor\?\.perfil !== "admin" \|\| actor\?\.ativo !== true/);
  assert.match(admin, /ALLOWED_SCREENS = new Set\(\["monitoramento", "gdMonitor"\]\)/);
  assert.match(admin, /global_usuario_atualizar_telas_app/);
  assert.match(admin, /recovery_required: true/);
});

test('rastreadores só navegam às telas concedidas e recebem dados pela Edge Function', () => {
  assert.match(html, /if\(id==='config'\)return false/);
  assert.match(html, /return perfil\?\.perfil==='rastreamento'&&telasPermitidas\(\)\.includes\(id\)/);
  assert.match(ui, /onProfileLoaded:addNavigation/);
  assert.match(ui, /legacy\.hasScreenAccess\?\.\('gdMonitor'\)/);
  assert.match(ui, /action:'monitor-list'/);
  assert.match(ui, /action:'monitor-gps'/);
  assert.match(html, /action:'legacy-route-monitor'/);
});

test('Edge Function nega qualquer ação não liberada e mantém operações escritas restritas', () => {
  assert.match(edge, /const permitted = \(op === "legacy-route-monitor" && screens\.has\("monitoramento"\)\)/);
  assert.match(edge, /\(\(op === "monitor-list" \|\| op === "monitor-gps"\) && screens\.has\("gdMonitor"\)\)/);
  assert.match(edge, /Esta tela não foi liberada para o usuário de rastreamento/);
  assert.match(edge, /if \(profile\.perfil !== "admin"\) throw Object\.assign\(new Error\("Acesso administrativo necessário"\)/);
  assert.match(edge, /if \(profile\.perfil !== "motorista"\) throw Object\.assign\(new Error\("Somente o motorista atribuído pode iniciar o manifesto"\)/);
  assert.match(edge, /mapLimit\(page, 6,/);
});

test('migration limita telas, registra auditoria e reserva RPCs administrativas ao service_role', () => {
  assert.match(migration, /CHECK \(telas_acesso <@ ARRAY\['monitoramento'::text, 'gdMonitor'::text\]\)/);
  assert.match(migration, /global_manifesto_admin_ativo\(\)/);
  assert.match(migration, /global_usuario_acessos_auditoria/);
  assert.match(migration, /REVOKE ALL ON FUNCTION public\.global_usuario_criar_perfil_app[\s\S]*FROM PUBLIC, anon, authenticated/);
  assert.match(migration, /GRANT EXECUTE ON FUNCTION public\.global_usuario_criar_perfil_app[\s\S]*TO service_role/);
  assert.match(migration, /GRANT EXECUTE ON FUNCTION public\.global_usuario_atualizar_telas_app[\s\S]*TO service_role/);
});
