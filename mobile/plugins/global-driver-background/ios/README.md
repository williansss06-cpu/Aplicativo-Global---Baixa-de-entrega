# Integração iOS — Global Driver

A classe nativa registra `GlobalDriverBackgroundLocation` como plugin Capacitor. Métodos Promise: `requestPermissions()`, `start({ sessionId, trackingToken, deviceId, userId, manifestIds, ingestUrl, apiKey })`, `updateManifests({ manifestIds })`, `recordLogout({ sessionId, deviceId, occurredAt })`, `getStatus()` e `stop({ reason, serverConfirmed, flushPending })`.

## Configuração do app hospedeiro

A autorização de localização em segundo plano depende do `Info.plist` do app hospedeiro; o podspec não injeta de forma confiável essas chaves no bundle principal. Inclua as entradas abaixo e substitua os textos por explicações específicas do Global Driver:

```xml
<key>UIBackgroundModes</key>
<array>
  <string>location</string>
</array>
<key>NSLocationWhenInUseUsageDescription</key>
<string>O Global Driver usa a localização durante uma operação de entrega ativa.</string>
<key>NSLocationAlwaysAndWhenInUseUsageDescription</key>
<string>Durante uma operação ativa, a localização continua sendo enviada em segundo plano para a Torre de Controle, inclusive com a tela bloqueada.</string>
```

A permissão deve ser solicitada em contexto, com ciência do motorista. `requestPermissions()` solicita autorização em uso e tenta obter `Always`; `start()` exige autorização adequada para coleta em segundo plano. O target iOS do podspec é 15.0 e sua dependência é `Capacitor ~> 8.0`.

## Persistência, ACK e encerramento

A localização e os eventos de logout são mantidos em SQLite em Application Support. Amostras usam `sample_id` e `captured_at`; inválidas, precisão negativa/inválida e coordenadas `(0, 0)` são rejeitadas. O endpoint recebe lotes JSON com `session_id`, `device_id`, `user_id`, `manifest_ids` e `samples`; os headers são `apikey: <apiKey>` e `Authorization: Bearer <trackingToken>`. A fila apaga amostras somente após ACK explícito (inclusive ACK parcial via `acknowledged_sample_ids` ou `acknowledgedSampleIds`); `acknowledged: false`/`accepted: false` mantém o lote para nova tentativa.

`stop()` só deve ser chamado com `serverConfirmed: true`, após a função do servidor confirmar que não há manifestos ativos. Se a resposta autorizar parada, a localização local é suspensa, mas itens pendentes continuam sendo enviados antes da remoção das credenciais. Tokens e API key ficam no Keychain com `AfterFirstUnlockThisDeviceOnly`; não são gravados em UserDefaults nem na fila SQLite. O servidor define `received_at`; o app mantém `captured_at` para separar o horário da amostra do horário de ingestão.

Não há credenciais APNs/FCM nem rotina server-side de envio push configurada neste código. Registrar o token do dispositivo, por si só, não habilita notificações push. O sistema operacional pode suspender callbacks/rede; force-quit explícito pode impedir novos callbacks até reabertura. Este checkout não foi compilado com Xcode e não foi testado em iPhone físico; o teste de 30 minutos com tela bloqueada continua pendente.
