const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const root = path.resolve(__dirname, '..');
const edge = fs.readFileSync(path.join(root, 'supabase/functions/global-manifestos/index.ts'), 'utf8');
const migration = fs.readFileSync(path.join(root, 'supabase/migrations/20261204015200_global_driver_control_tower_messages.sql'), 'utf8');
const ui = fs.readFileSync(path.join(root, 'global-driver-manifests.js'), 'utf8');

test('mensagens são vinculadas ao manifesto e a cada identidade autenticada', () => {
  assert.match(edge, /op === "list-messages" \|\| op === "send-message" \|\| op === "read-message"/);
  assert.match(edge, /authorizeManifest\(db, profile, String\(body\.manifest_id/);
  assert.match(edge, /isAssignedDriver = profile\.perfil === "motorista" && user\.id === assignedDriver/);
  assert.match(edge, /recipient_user_id",user\.id\)\.is\("read_at",null\)/);
  assert.match(edge, /if\(isAssignedDriver&&manifest\.status!=="in_progress"\)/);
});

test('motorista não pode enviar sem sinalização de parada segura e mensagem tem limite', () => {
  assert.match(edge, /body\.safe_to_message!==true/);
  assert.match(edge, /text\.length<1\|\|text\.length>1000/);
  assert.match(ui, /Confirme somente se estiver parado em local seguro/);
});

test('RLS permite leitura apenas a remetente/destinatário participante e não concede escrita a cliente', () => {
  assert.match(migration, /sender_user_id = auth\.uid\(\) OR recipient_user_id = auth\.uid\(\)/);
  assert.match(migration, /m\.motorista_id = auth\.uid\(\) OR public\.global_manifesto_admin_ativo\(\)/);
  assert.match(migration, /GRANT SELECT ON public\.global_manifesto_mensagens TO authenticated/);
  assert.doesNotMatch(migration, /GRANT (?:INSERT|UPDATE|ALL) ON public\.global_manifesto_mensagens TO authenticated/);
  assert.match(migration, /ALTER PUBLICATION supabase_realtime ADD TABLE public\.global_manifesto_mensagens/);
});

test('timeline da torre usa apenas registros existentes e previsões dependem de rota ativa não provisória', () => {
  assert.match(ui, /for\(const a of d\.timeline\|\|\[\]\)/);
  assert.match(ui, /const eta=\(!provisional&&arrival\?\.arrival_at\)/);
  assert.match(ui, /OTD realizado compara a baixa registrada.*não mede pontualidade de chegada/);
  assert.match(ui, /Distância restante: indisponível/);
});
