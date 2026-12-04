const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');

const root = path.resolve(__dirname, '..');
const read = (name) => fs.readFileSync(path.join(root, name), 'utf8');

test('motorista consegue abrir a reordenação sobre o mapa expandido sem remover as validações de segurança', () => {
  const html = read('index.html');
  const ui = read('global-driver-manifests.js');
  const css = read('global-driver-manifests.css');
  const edge = read('supabase/functions/global-manifestos/index.ts');

  assert.match(ui, /data-gd-driver-reorder/);
  assert.match(ui, /id="gdReorderModal"/);
  assert.match(html, /menuNavAcao\('reorder'\)">Alterar sequência<\/button>/);

  const mapZ = Number(html.match(/#rotaIntegrada\.nav-expand\{[^}]*z-index:(\d+)/)?.[1]);
  const modalZ = Number(css.match(/#gdReorderModal\{z-index:(\d+)\}/)?.[1]);
  assert.ok(Number.isFinite(mapZ) && Number.isFinite(modalZ) && modalZ > mapZ,
    'o modal de reordenação deve ficar acima da navegação expandida');

  assert.match(ui, /legacy\.navigationActive/);
  assert.match(ui, /parked_confirmed/);
  assert.match(edge, /CORE\.validateParkedLocation\(body\?\.location, body\?\.parked_confirmed, Date\.now\(\)\)/);
});
