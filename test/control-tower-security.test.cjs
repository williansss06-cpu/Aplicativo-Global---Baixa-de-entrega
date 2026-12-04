const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const root = path.resolve(__dirname, '..');
const edge = fs.readFileSync(path.join(root, 'supabase/functions/global-manifestos/index.ts'), 'utf8');
const originalMigration = fs.readFileSync(path.join(root, 'supabase/migrations/20261204015327_global_driver_control_tower_messages.sql'), 'utf8');
const receiptMigration = fs.readFileSync(path.join(root, 'supabase/migrations/20261204033123_global_driver_message_receipts_and_admin_realtime.sql'), 'utf8');
const ui = fs.readFileSync(path.join(root, 'global-driver-manifests.js'), 'utf8');

test('mensagens são vinculadas ao manifesto e validam a identidade do motorista atribuído', () => {
  assert.match(edge, /op === "list-messages" \|\| op === "send-message" \|\| op === "receive-message" \|\| op === "read-message"/);
  assert.match(edge, /authorizeManifest\(db, profile, String\(body\.manifest_id/);
  assert.match(edge, /isAssignedDriver = profile\.perfil === "motorista" && user\.id === assignedDriver/);
  assert.match(edge, /message\.recipient_user_id !== user\.id && !isCentralReceipt/);
  assert.match(edge, /else query = query\.eq\("sender_user_id", assignedDriver\)/);
});

test('motorista só envia durante viagem ativa, confirma local seguro e respeita limite de texto', () => {
  assert.match(edge, /body\.safe_to_message !== true/);
  assert.match(edge, /isAssignedDriver && manifest\.status !== "in_progress"/);
  assert.match(edge, /text\.length<1\|\|text\.length>1000/);
  assert.match(ui, /Confirmo que estou parado em local seguro/);
});

test('RLS mantém leitura do motorista limitada ao manifesto atribuído e do admin ativo à Torre', () => {
  assert.match(originalMigration, /ALTER TABLE public\.global_manifesto_mensagens ENABLE ROW LEVEL SECURITY/);
  assert.match(originalMigration, /GRANT SELECT ON public\.global_manifesto_mensagens TO authenticated/);
  assert.match(originalMigration, /GRANT ALL ON public\.global_manifesto_mensagens TO service_role/);
  assert.match(receiptMigration, /m\.motorista_id = auth\.uid\(\)/);
  assert.match(receiptMigration, /sender_user_id = auth\.uid\(\) OR recipient_user_id = auth\.uid\(\)/);
  assert.match(receiptMigration, /public\.global_manifesto_admin_ativo\(\)/);
  assert.doesNotMatch(receiptMigration, /GRANT (?:INSERT|UPDATE|ALL) ON public\.global_manifesto_mensagens TO authenticated/);
  assert.doesNotMatch(receiptMigration, /ALTER PUBLICATION supabase_realtime ADD TABLE/);
});

test('histórico é cronológico, paginado e registra recebimento e leitura sem alterar registros operacionais', () => {
  assert.match(edge, /\.order\("created_at", \{ ascending: true \}\)\.order\("id", \{ ascending: true \}\)/);
  assert.match(edge, /\.range\(offset, offset \+ limit - 1\)/);
  assert.match(edge, /received_at: receivedAt/);
  assert.match(edge, /read_at: new Date\(\)\.toISOString\(\)/);
  assert.match(edge, /has_more:\(data\|\|\[\]\)\.length===limit/);
});

test('comunicação em tempo real, recuperação e leitura efetiva estão ligadas ao frontend existente', () => {
  assert.match(ui, /table:'global_manifesto_mensagens'/);
  assert.match(ui, /recoverPendingMessages\(true\)/);
  assert.match(ui, /setInterval\(\(\)=>\{if\(document\.visibilityState==='visible'\)recoverPendingMessages\(false\)/);
  assert.match(ui, /data-gd-message-unread="true"/);
  assert.match(ui, /entry\.intersectionRatio>=\.7/);
  assert.match(ui, /esc\(message\.body\|\|''\)/);
  const start = ui.indexOf('const manageConversation=async(manifestId)=>');
  const end = ui.indexOf('const lockDriverConversation=', start);
  assert.ok(start >= 0 && end > start, 'deve existir apenas uma interface de conversa');
  assert.doesNotMatch(ui.slice(start, end), /\b(?:alert|prompt|confirm)\s*\(/);
});

test('badges, atalho em tela cheia e painel lateral acessível ficam no CSS/interface existente', () => {
  const html = fs.readFileSync(path.join(root, 'index.html'), 'utf8');
  const css = fs.readFileSync(path.join(root, 'global-driver-manifests.css'), 'utf8');
  assert.match(html, /id="gdNavMessages"/);
  const coreVersion = html.match(/global-driver-core\.js\?v=([\w-]+)/)?.[1];
  const manifestsVersion = html.match(/global-driver-manifests\.js\?v=([\w-]+)/)?.[1];
  assert.ok(coreVersion, 'o core deve ter cache-buster');
  assert.equal(manifestsVersion, coreVersion, 'core e runtime devem usar o mesmo cache-buster');
  assert.match(ui, /global-driver-manifests\.css\?v=driver-route-reorder-20261204/);
  assert.match(css, /\.gd-conversation-panel/);
  assert.match(css, /\.gd-unread-badge/);
  assert.match(css, /\.gd-message-toast\[data-navigation="true"\]/);
});

test('alerta de nova mensagem continua sobre o mapa em tela cheia e orienta o motorista a parar', () => {
  const css = fs.readFileSync(path.join(root, 'global-driver-manifests.css'), 'utf8');
  assert.match(ui, /Você tem uma nova mensagem/);
  assert.match(ui, /Consulte quando estiver parado em local seguro/);
  assert.match(ui, /document\.fullscreenElement/);
  assert.match(ui, /toastHost\.append\(toast\)/);
  assert.match(css, /#rotaIntegrada\.nav-expand>\.gd-message-toast\[data-navigation="true"\]/);
  assert.match(css, /:fullscreen>\.gd-message-toast\[data-navigation="true"\]/);
});

test('timeline da torre usa apenas registros existentes e previsões dependem de rota ativa não provisória', () => {
  assert.match(ui, /for\(const a of d\.timeline\|\|\[\]\)/);
  assert.match(ui, /const eta=\(!provisional&&arrival\?\.arrival_at\)/);
  assert.match(ui, /OTD realizado compara a baixa registrada.*não mede pontualidade de chegada/);
  assert.match(ui, /Distância restante: indisponível/);
});
