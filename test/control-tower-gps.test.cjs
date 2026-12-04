const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const vm = require('node:vm');

const root = path.resolve(__dirname, '..');
const uiSource = fs.readFileSync(path.join(root, 'global-driver-manifests.js'), 'utf8');
const indexSource = fs.readFileSync(path.join(root, 'index.html'), 'utf8');

function monitorHarness() {
  const mapNode = { innerHTML: '', textContent: '' };
  const calls = { setView: [], fitBounds: [], markers: [], circles: [], polylines: [] };
  const map = {
    setView(point, zoom) { calls.setView.push({ point: [...point], zoom }); return this; },
    fitBounds(bounds, options) { calls.fitBounds.push({ bounds, options }); return this; },
    invalidateSize() {},
    remove() {}
  };
  const layer = { addTo() { return this; } };
  const feature = () => ({ addTo() { return this; }, bindPopup(value) { this.popup = value; return this; } });
  const leaflet = {
    map() { return map; },
    layerGroup() { return layer; },
    tileLayer() { return { addTo() { return this; } }; },
    polyline(points, options) { calls.polylines.push({ points, options }); return feature(); },
    circleMarker(point, options) { calls.circles.push({ point, options }); return feature(); },
    divIcon(options) { return options; },
    marker(point, options) { calls.markers.push({ point, options }); return feature(); }
  };
  const document = {
    readyState: 'loading',
    addEventListener() {},
    querySelector() { return null; },
    querySelectorAll() { return []; },
    getElementById(id) { return id === 'gdMonitorMap' ? mapNode : null; }
  };
  const window = { GlobalDriverCore: {}, GlobalDriverLegacy: {}, L: leaflet };
  const injection = `window.__monitorTest = { state, parseMonitorCoordinate, monitorGeoPoint, monitorTimestampLabel, monitorElapsedLabel, gpsSignalInfo, getNativeMonitorGps, getMonitorGps, monitorHistoryRows, monitorSpeedLabel, monitorHeadingLabel, monitorStoppedSeconds, monitorStoppedLabel, buildMonitorTimeline, monitorTarget, monitorRiskLabel, renderMonitorMap };`;
  const close = '\n})();';
  const closeAt = uiSource.lastIndexOf(close);
  assert.notEqual(closeAt, -1, 'o módulo deve manter o fechamento da IIFE reconhecível');
  const instrumented = `${uiSource.slice(0, closeAt)}\n${injection}${uiSource.slice(closeAt)}`;
  const context = { window, document, L: leaflet, setTimeout(callback) { callback(); return 1; }, clearTimeout() {}, console };
  vm.runInNewContext(instrumented, context, { filename: 'global-driver-manifests.js' });
  return { api: window.__monitorTest, calls, mapNode };
}

test('coordenadas nulas, vazias, fora de faixa e 0,0 não são posições GPS válidas', () => {
  const { api } = monitorHarness();
  assert.equal(api.parseMonitorCoordinate(null, -90, 90), null);
  assert.equal(api.parseMonitorCoordinate('', -180, 180), null);
  assert.equal(api.parseMonitorCoordinate('   ', -180, 180), null);
  assert.equal(api.parseMonitorCoordinate('NaN', -90, 90), null);
  assert.equal(api.monitorGeoPoint(null, null), null);
  assert.equal(api.monitorGeoPoint('', ''), null);
  assert.equal(api.monitorGeoPoint(0, 0), null);
  assert.equal(api.monitorGeoPoint(91, -46), null);
  assert.equal(api.monitorGeoPoint(-23.55, -46.63).join(','), '-23.55,-46.63');
});

test('indicador GPS respeita exatamente os limites de 30 e 60 segundos', () => {
  const { api } = monitorHarness();
  const now = Date.parse('2026-12-04T02:50:00.000Z');
  const signal = (age) => api.gpsSignalInfo({ atualizado_em: new Date(now - age).toISOString() }, now).color;
  assert.equal(signal(30000), 'green');
  assert.equal(signal(30001), 'yellow');
  assert.equal(signal(60000), 'yellow');
  assert.equal(signal(60001), 'red');
  assert.match(api.monitorTimestampLabel('2026-12-04T02:50:00.000Z'), /:\d{2}:\d{2}/);
});

test('última coordenada válida permanece no cache se a leitura seguinte for nula ou inválida', () => {
  const { api } = monitorHarness();
  const detail = { manifest: { id: 'manifest-1', status: 'in_progress' }, invoices: [{ entrega_id: 'delivery-1' }], stops: [], routes: [] };
  api.state.monitorGps = [{ entrega_id: 'delivery-1', latitude: -23.55, longitude: -46.63, atualizado_em: '2026-12-04T02:49:00.000Z' }];
  assert.deepEqual(Array.from([api.getMonitorGps(detail).latitude, api.getMonitorGps(detail).longitude]), [-23.55, -46.63]);
  api.state.monitorGps = [{ entrega_id: 'delivery-1', latitude: null, longitude: '', atualizado_em: '2026-12-04T02:50:00.000Z' }];
  const retained = api.getMonitorGps(detail);
  assert.equal(retained.latitude, -23.55);
  assert.equal(retained.longitude, -46.63);
  assert.equal(retained.atualizado_em, '2026-12-04T02:49:00.000Z');
});

test('posição nativa mais recente é associada somente ao motorista e manifesto correspondentes', () => {
  const { api } = monitorHarness();
  const detail = { manifest: { id: 'manifest-1', motorista_id: 'driver-1', status: 'in_progress' }, invoices: [{ entrega_id: 'delivery-1' }], stops: [], routes: [] };
  api.state.monitorGps = [{ entrega_id: 'delivery-1', latitude: -23.5, longitude: -46.5, atualizado_em: '2026-12-04T02:50:00.000Z' }];
  api.state.monitorNativeLatest = [
    { user_id: 'driver-1', manifest_ids: ['manifest-1'], latitude: -23.55, longitude: -46.63, captured_at: '2026-12-04T02:51:00.000Z', received_at: '2026-12-04T02:51:03.000Z' },
    { user_id: 'driver-2', manifest_ids: ['manifest-1'], latitude: -22, longitude: -45, captured_at: '2026-12-04T02:52:00.000Z' },
    { user_id: 'driver-1', manifest_ids: ['other-manifest'], latitude: -21, longitude: -44, captured_at: '2026-12-04T02:53:00.000Z' }
  ];
  const gps = api.getMonitorGps(detail);
  assert.equal(gps.source, 'native');
  assert.equal(gps.latitude, -23.55);
  assert.equal(gps.longitude, -46.63);
  assert.equal(gps.received_at, '2026-12-04T02:51:03.000Z');
  assert.equal(api.getNativeMonitorGps({ ...detail, manifest: { ...detail.manifest, id: 'unrelated-manifest' } }), null);
});

test('histórico nativo rejeita pontos inválidos e estima parada apenas com sequência de amostras', () => {
  const { api } = monitorHarness();
  const detail = { manifest: { id: 'manifest-1', motorista_id: 'driver-1' }, invoices: [], stops: [], routes: [] };
  api.state.monitorNativeLatest = [{ user_id: 'driver-1', manifest_ids: ['manifest-1'], latitude: -23.55, longitude: -46.63, captured_at: '2026-12-04T03:04:00.000Z' }];
  api.state.monitorNativeHistory = [
    { user_id: 'driver-1', manifest_ids: ['manifest-1'], latitude: -23.55, longitude: -46.63, speed_mps: 0.2, captured_at: '2026-12-04T03:00:00.000Z' },
    { user_id: 'driver-1', manifest_ids: ['manifest-1'], latitude: -23.55001, longitude: -46.63001, speed_mps: 0.1, captured_at: '2026-12-04T03:02:00.000Z' },
    { user_id: 'driver-1', manifest_ids: ['manifest-1'], latitude: 0, longitude: 0, speed_mps: 0, captured_at: '2026-12-04T03:03:00.000Z' },
    { user_id: 'driver-1', manifest_ids: ['manifest-1'], latitude: -23.55001, longitude: -46.63001, speed_mps: 0.2, captured_at: '2026-12-04T03:04:00.000Z' },
    { user_id: 'driver-2', manifest_ids: ['manifest-1'], latitude: -23.55, longitude: -46.63, speed_mps: 0.1, captured_at: '2026-12-04T03:04:00.000Z' }
  ];
  assert.equal(api.monitorHistoryRows(detail).length, 3);
  assert.equal(api.monitorStoppedSeconds(detail), 240);
  assert.equal(api.monitorStoppedLabel(detail), '4 min');
  assert.equal(api.monitorSpeedLabel({ speed_mps: null }), 'Indisponível');
  assert.equal(api.monitorHeadingLabel({ heading_deg: null }), 'Indisponível');
  assert.equal(api.monitorHeadingLabel({ heading_deg: 0 }), 'N (0°)');
  assert.equal(api.monitorSpeedLabel({ speed_mps: 4 }), '14 km/h');
});

test('a Torre registra logout auditado na timeline e carrega endpoint nativo para latest/history', () => {
  const { api } = monitorHarness();
  const detail = { manifest: { id: 'manifest-1', status: 'in_progress' }, invoices: [], stops: [], routes: [], timeline: [], changes: [] };
  api.state.monitorLogoutAudit = [{ manifest_ids: ['manifest-1'], logged_out_at: '2026-12-04T03:00:00.000Z', received_at: '2026-12-04T03:00:02.000Z' }];
  assert.ok(api.buildMonitorTimeline(detail).some(([, label]) => /logout do motorista.*auditoria do servidor/i.test(label)));
  assert.match(uiSource, /action:'list-location-latest'/);
  assert.match(uiSource, /action:'list-location-history'/);
  assert.match(uiSource, /action:'list-driver-logout-audit'/);
  assert.match(uiSource, /Recebida pela central:/);
  assert.match(uiSource, /Última atualização da central:/);
});

test('mapa foca o motorista selecionado em zoom 16 e desenha um ícone de veículo, não um círculo GPS', () => {
  const { api, calls } = monitorHarness();
  api.state.monitorSelected = 'manifest-1';
  api.state.monitorData = [{
    manifest: { id: 'manifest-1', numero_manifesto: 'M-1', motorista_nome: 'Motorista', status: 'in_progress' },
    stops: [{ latitude: null, longitude: null, destinatario: 'Parada sem coordenadas' }],
    invoices: [{ entrega_id: 'delivery-1', delivery_status: 'pending', parada_id: 'stop-1' }],
    routes: []
  }];
  api.state.monitorGps = [{ entrega_id: 'delivery-1', latitude: '-23.55', longitude: '-46.63', atualizado_em: '2026-12-04T02:49:00.000Z' }];
  api.renderMonitorMap();
  assert.deepEqual(calls.setView.at(-1), { point: [-23.55, -46.63], zoom: 16 });
  assert.equal(calls.markers.length, 1);
  assert.match(calls.markers[0].options.icon.className, /gd-monitor-vehicle-marker/);
  assert.match(calls.markers[0].options.icon.html, /<svg/);
  assert.equal(calls.circles.length, 0, 'a parada sem coordenadas não pode virar marcador em 0,0');
});

test('sem coordenada real, o mapa não inventa posição nem enquadra 0,0', () => {
  const { api, calls, mapNode } = monitorHarness();
  api.state.monitorSelected = 'manifest-1';
  api.state.monitorData = [{
    manifest: { id: 'manifest-1', numero_manifesto: 'M-1', status: 'in_progress' },
    stops: [{ latitude: '', longitude: null }],
    invoices: [{ entrega_id: 'delivery-1', delivery_status: 'pending', parada_id: 'stop-1' }],
    routes: []
  }];
  api.state.monitorGps = [{ entrega_id: 'delivery-1', latitude: null, longitude: null, atualizado_em: '2026-12-04T02:49:00.000Z' }];
  api.renderMonitorMap();
  assert.equal(calls.setView.length, 0);
  assert.equal(calls.markers.length, 0);
  assert.match(mapNode.innerHTML, /Nenhuma coordenada válida registrada/);
});

test('risco de ETA e disponibilidade GPS são estados independentes', () => {
  const { api } = monitorHarness();
  const now = Date.now();
  const deadline = new Date(now + 3 * 60 * 60 * 1000).toISOString();
  const eta = new Date(now + 15 * 60 * 1000).toISOString();
  const detail = {
    manifest: { id: 'manifest-1', status: 'in_progress' },
    stops: [{ id: 'stop-1', janela_fim: deadline }],
    invoices: [{ entrega_id: 'delivery-1', parada_id: 'stop-1', delivery_status: 'pending' }],
    routes: [{ status: 'active', fonte: 'google_routes_api', metricas: { validation_status: 'validated' }, sequencia: ['stop-1'], chegadas: [{ stop_id: 'stop-1', arrival_at: eta }] }]
  };
  api.state.monitorData = [detail];
  api.state.monitorGps = [];
  const target = api.monitorTarget(detail);
  assert.equal(target.signal.color, 'red');
  assert.notEqual(target.risk, 'gray');
  assert.equal(api.monitorRiskLabel('gray'), 'Sem previsão de chegada');
});

test('captura e envio de GPS também rejeitam coordenadas não utilizáveis', () => {
  assert.match(indexSource, /function pontoCoordenadoValido\(latitude,longitude\)/);
  assert.match(indexSource, /const ponto=pontoCoordenadoValido\(p\?\.coords\?\.latitude,p\?\.coords\?\.longitude\)/);
  assert.match(indexSource, /const origem=pontoCoordenadoValido\(p\.coords\.latitude,p\.coords\.longitude\)/);
  assert.match(indexSource, /global-driver-manifests\.js\?v=[\w-]+/);
});
