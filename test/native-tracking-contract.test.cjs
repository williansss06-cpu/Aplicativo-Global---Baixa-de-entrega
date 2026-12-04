const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');

const root = path.resolve(__dirname, '..');
const read = (relative) => fs.readFileSync(path.join(root, relative), 'utf8');
const manifestos = read('supabase/functions/global-manifestos/index.ts');
const ingest = read('supabase/functions/global-driver-location-ingest/index.ts');
const migration = read('supabase/migrations/20261204050000_global_driver_native_tracking.sql');
const lifecycle = read('mobile/src/native-lifecycle.js');
const android = read('mobile/plugins/global-driver-background/android/src/main/java/br/com/globaldriver/background/GlobalDriverLocationService.java');
const androidPlugin = read('mobile/plugins/global-driver-background/android/src/main/java/br/com/globaldriver/background/GlobalDriverBackgroundLocationPlugin.java');
const ios = read('mobile/plugins/global-driver-background/ios/Sources/GlobalDriverBackground/GlobalDriverBackgroundLocationPlugin.swift');
const docs = read('mobile/README.md');

const actionBlock = (action, nextAction) => {
  const start = manifestos.indexOf(`if (op === "${action}")`);
  const end = nextAction ? manifestos.indexOf(`if (op === "${nextAction}")`, start + 1) : manifestos.indexOf('\n    if (op === "list-unread-messages")', start + 1);
  assert.notEqual(start, -1, `ação ${action} deve existir`);
  assert.notEqual(end, -1, `limite do bloco ${action} deve existir`);
  return manifestos.slice(start, end);
};

test('abrir sessão exige motorista autenticado, manifesto atribuído e estado operacional ativo', () => {
  const block = actionBlock('open-location-session', 'update-location-session');
  assert.match(block, /profile\.perfil !== "motorista"/);
  assert.match(block, /m\.motorista_id !== user\.id/);
  assert.match(block, /\["released", "in_progress"\]/);
  assert.match(block, /crypto\.getRandomValues\(bytes\)/);
  assert.match(block, /tracking_token_hash: tokenHash/);
  assert.doesNotMatch(block, /tracking_token:\s*trackingToken\s*\}\).*insert/i);
  assert.match(migration, /CREATE UNIQUE INDEX global_driver_location_sessions_device_active_uidx[\s\S]*?WHERE ended_at IS NULL/);
});

test('retomada valida sessão, motorista, aparelho e manifesto, rotaciona token e não reabre sessão encerrada', () => {
  const block = actionBlock('resume-location-session', 'close-location-session');
  assert.match(block, /\.eq\("user_id", user\.id\)[\s\S]*?\.eq\("device_id", body\.device_id\)/);
  assert.match(block, /if \(session\.ended_at\) return response\(req, \{ ok: true, resumed: false, ended: true \}\)/);
  assert.match(block, /m\.motorista_id !== user\.id/);
  assert.match(block, /tracking_token_hash: tokenHash/);
  assert.match(block, /resumed: true, session_id: session\.id, tracking_token: trackingToken/);
  assert.match(lifecycle, /action: 'resume-location-session'/);
});

test('fechamento de sessão só confirma parada local quando o servidor não encontra manifestos ativos', () => {
  const block = actionBlock('close-location-session', 'register-push-token');
  assert.match(block, /\.eq\("user_id", user\.id\)[\s\S]*?\.eq\("device_id", body\.device_id\)/);
  assert.match(block, /currentlyActive[\s\S]*?\["released", "in_progress"\]/);
  assert.match(block, /closed: false, active_manifest_ids/);
  assert.match(block, /closed: !!closed, stop_tracking: !!closed/);
  assert.match(lifecycle, /serverConfirmed: true, flushPending: true/);
  assert.match(androidPlugin, /call\.getBoolean\("serverConfirmed", false\)/);
  assert.match(ios, /call\.getBool\("serverConfirmed"\) == true/);
});

test('ingest autentica token opaco por hash, confere perfil e aparelho, sem aceitar identidade enviada pelo cliente', () => {
  assert.match(ingest, /get\("Authorization"\)\?\.replace/);
  assert.match(ingest, /\^\[a-f0-9\]\{64\}\$/);
  assert.match(ingest, /crypto\.subtle\.digest\("SHA-256"/);
  assert.match(ingest, /tracking_token_hash/);
  assert.match(ingest, /profile\.perfil !== "motorista"/);
  assert.match(ingest, /body\.device_id !== session\.device_id/);
  assert.match(ingest, /user_id: session\.user_id/);
  assert.match(ingest, /manifest_ids: session\.manifest_ids/);
  assert.doesNotMatch(ingest, /body\.user_id\s*\|\|/);
  assert.doesNotMatch(ingest, /SUPABASE_SERVICE_ROLE_KEY\s*=\s*"[A-Za-z0-9._-]{20,}"/);
});

test('amostras rejeitam coordenadas inválidas e tempos fora da sessão; repetição não duplica nem regride latest', () => {
  assert.match(ingest, /\(latitude === 0 && longitude === 0\)/);
  assert.match(ingest, /captured > now \+ 5 \* 60_000/);
  assert.match(ingest, /captured < Date\.parse\(session\.started_at\) - 60 \* 60_000/);
  assert.match(ingest, /captured > Date\.parse\(session\.ended_at\)/);
  assert.match(ingest, /seen\.has\(sample\.sample_id\)/);
  assert.match(ingest, /onConflict: "device_id,sample_id", ignoreDuplicates: true/);
  assert.match(ingest, /acknowledged_sample_ids: sampleIds/);
  assert.match(migration, /WHERE EXCLUDED\.captured_at > public\.global_driver_location_latest\.captured_at/);
  assert.match(ingest, /global_driver_update_location_latest/);
});

test('evento de logout é vinculado à sessão, limitado a operação ativa e deduplicado', () => {
  const start = ingest.indexOf('if (op === "logout")');
  const end = ingest.indexOf('if (op !== "batch")', start + 1);
  const block = ingest.slice(start, end);
  assert.match(block, /body\.session_id !== session\.id/);
  assert.match(block, /activeManifestIds\(db, session\)/);
  assert.match(block, /global_driver_logout_audit"\)\.upsert/);
  assert.match(block, /onConflict: "session_id,event_id", ignoreDuplicates: true/);
  assert.match(migration, /UNIQUE \(session_id, event_id\)/);
});

test('consultas de latest, histórico e auditoria exigem perfil administrativo', () => {
  for (const action of ['list-location-latest', 'list-location-history', 'list-driver-logout-audit']) {
    const start = manifestos.indexOf(`if (op === "${action}")`);
    assert.notEqual(start, -1);
    const snippet = manifestos.slice(start, start + 1200);
    assert.match(snippet, /profile\.perfil !== "admin"/);
  }
  assert.match(manifestos, /\.eq\("user_id", body\.user_id\)[\s\S]*?\.order\("captured_at", \{ ascending: false \}\)/);
});

test('Android e iOS mantêm itens sem ACK, e Android declara serviço foreground de localização', () => {
  assert.match(android, /acknowledgedIds\(response/);
  assert.match(android, /queue\.acknowledgeSamples\(sampleAcks\)/);
  assert.match(android, /logout_recorded|ignored/);
  assert.match(ios, /store\.deleteSamples\(ids: idsToDelete\)/);
  assert.match(ios, /acknowledged_sample_ids/);
  assert.match(ios, /stopRequestedByServer/);
  assert.match(read('mobile/plugins/global-driver-background/android/src/main/AndroidManifest.xml'), /android:foregroundServiceType="location"/);
});

test('Android trata a parada remota somente pelo fluxo de confirmação implementado', () => {
  assert.doesNotMatch(android, /stopTracking\s*\(/);
  assert.match(android, /if \(shouldStop\) handler\.post\(this::acceptServerStop\)/);
  assert.match(android, /private void acceptServerStop\(\)/);
});

test('documentação não confunde registro de token push com envio APNs/FCM operacional', () => {
  assert.match(lifecycle, /register-push-token/);
  assert.match(docs, /envio de notificações APNs\/FCM pelo backend ainda não está implementado\/configurado/);
  assert.match(docs, /sandbox Linux não tem Android SDK\/ADB/);
  assert.match(docs, /nenhum teste em aparelho real por 30 minutos foi realizado aqui/);
});

test('migration aplica RLS a cada tabela e restringe leituras autenticadas de telemetria a administradores', () => {
  const tables = [
    'global_driver_location_sessions',
    'global_driver_location_samples',
    'global_driver_location_latest',
    'global_driver_logout_audit',
    'global_driver_push_tokens',
  ];
  for (const table of tables) {
    assert.match(migration, new RegExp(`ALTER TABLE public\\.${table} ENABLE ROW LEVEL SECURITY`));
    if (table === 'global_driver_location_latest') {
      assert.match(migration, /REVOKE ALL ON public\.global_driver_location_latest FROM PUBLIC, anon/);
    } else {
      assert.match(migration, new RegExp(`REVOKE ALL ON public\\.${table} FROM PUBLIC, anon, authenticated`));
    }
  }
  assert.match(migration, /GRANT SELECT ON public\.global_driver_location_latest TO authenticated/);
  assert.match(migration, /CREATE POLICY global_driver_location_latest_admin_read[\s\S]*?FOR SELECT TO authenticated[\s\S]*?p\.user_id = auth\.uid\(\) AND p\.perfil = 'admin' AND p\.ativo = true/);
  for (const table of tables.filter((name) => name !== 'global_driver_location_latest')) {
    assert.doesNotMatch(migration, new RegExp(`GRANT [^;]* ON public\\.${table} TO [^;]*authenticated`));
  }
  assert.match(migration, /SECURITY DEFINER[\s\S]*?SET search_path = public, pg_temp/);
  assert.match(migration, /GRANT EXECUTE ON FUNCTION public\.global_driver_update_location_latest[\s\S]*?TO service_role/);
});
