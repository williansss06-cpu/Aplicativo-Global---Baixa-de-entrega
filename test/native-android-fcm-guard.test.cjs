const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const vm = require('node:vm');

const source = fs.readFileSync(path.join(__dirname, '../mobile/src/native-lifecycle.js'), 'utf8');

test('Android sem Firebase não solicita push, não invoca registro nativo e inicia GPS normalmente', async () => {
  const calls = [];
  const user = { id: 'driver-1' };
  const tracker = {
    async getStatus() { return { active: false }; },
    async requestPermissions() { calls.push('location-permissions'); return { foreground: true, background: true }; },
    async start(config) { calls.push('gps-start'); assert.equal(config.sessionId, 'session-1'); }
  };
  const push = {
    async checkPermissions() { calls.push('push-check'); throw Error('FCM não configurado'); },
    async requestPermissions() { calls.push('push-permissions'); },
    async register() { calls.push('push-register'); throw Error('FirebaseApp não inicializado'); }
  };
  const store = new Map([['gd-location-consent:driver-1','global-driver-location-2026-12-v1'], ['gd-native-device-id-v1','device-1']]);
  const api = {
    perfil: { perfil: 'motorista' }, supabaseUrl: 'https://example.invalid', supabaseAnonKey: 'test',
    sb: {
      auth: { async getSession() { return { data: { session: { user } } }; } },
      functions: {
        async invoke(name, { body }) {
          calls.push(body.action);
          if (body.action === 'native-tracking-access') return { data: { allowed: true } };
          if (body.action === 'list') return { data: { manifests: [{ id: 'manifest-1', status: 'released' }] } };
          if (body.action === 'open-location-session') return { data: { session_id: 'session-1', tracking_token: 'test' } };
          throw Error('Ação não esperada: ' + body.action);
        }
      }
    }
  };
  const el = { style: {}, setAttribute() {} };
  const context = {
    window: { Capacitor: { isNativePlatform: () => true, getPlatform: () => 'android', Plugins: { GlobalDriverBackgroundLocation: tracker, PushNotifications: push } }, GlobalDriverLegacy: api, addEventListener() {} },
    document: { readyState: 'complete', visibilityState: 'visible', getElementById: () => el, addEventListener() {} },
    localStorage: { getItem: key => store.get(key), setItem: (key, value) => store.set(key, value) },
    setInterval: () => 1, setTimeout: () => 1, clearTimeout() {}, console
  };
  vm.runInNewContext(source, context);
  await new Promise(resolve => setImmediate(resolve));
  assert.deepEqual(calls, ['native-tracking-access', 'list', 'location-permissions', 'open-location-session', 'gps-start']);
});

test('distribuição Android não entra no caminho de push antes de as notificações FCM serem configuradas', () => {
  const registration = source.slice(source.indexOf('const ensurePushRegistration'), source.indexOf('const reconcile'));
  assert.ok(registration.indexOf("if (window.Capacitor.getPlatform() === 'android') return;") < registration.indexOf('await push.checkPermissions()'));
  assert.ok(registration.includes("if (window.Capacitor.getPlatform() === 'android') return;"));
});
