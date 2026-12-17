# Plugin Global Driver Background Location

Plugin Capacitor local, compatível com Capacitor 8.6.x e sem SDK/licença comercial de rastreamento. A ponte nativa usa serviço foreground/Fused Location no Android e Core Location no iOS.

## API

- `requestPermissions()` solicita localização em primeiro plano e em segundo plano e retorna `{ foreground, background }`.
- `start({ sessionId, trackingToken, deviceId, userId, manifestIds, ingestUrl, apiKey })` inicia a sessão local depois da autorização do servidor e persiste credenciais em armazenamento protegido pelo sistema operacional.
- `updateManifests({ manifestIds })` atualiza o escopo operacional sem interromper a coleta.
- `recordLogout({ sessionId, deviceId, occurredAt })` registra o evento na fila, inclusive sem rede.
- `getStatus()` retorna `{ active, sessionId, deviceId, userId, manifestIds, pendingSamples }`; não retorna o token.
- `stop({ reason, serverConfirmed, flushPending })` só aceita parar após `serverConfirmed: true`. A ponte deve usar isso apenas quando `close-location-session` ou `resume-location-session` confirmar o estado no servidor; a fila pendente é drenada antes de apagar credenciais. Uma entrega individual concluída não autoriza parar uma sessão com outros manifestos ativos.

## Fila e protocolo de ingestão

Cada amostra preserva `latitude`, `longitude`, precisão, velocidade/rumo quando fornecidos pelo sistema e `captured_at`; o servidor define `received_at`. Cada item possui `sample_id` idempotente por instalação. A entrega é *at-least-once*: amostras permanecem em SQLite até ACK explícito do backend e dados offline são reenviados quando a rede retorna.

Endpoint de ingestão: `POST /functions/v1/global-driver-location-ingest`, com `Authorization: Bearer <tracking_token>` opaco e limitado à sessão, e header `apikey` correspondente ao projeto. O token não é uma chave de API Supabase e não permite acesso a manifestos, conversas ou documentos. A resposta pode confirmar itens por `acknowledged_sample_ids`/`acknowledgedSampleIds`, recusar o ACK com `acknowledged: false` ou `accepted: false`, e ordenar parada com `stop_tracking: true` somente após confirmação da regra operacional no servidor. Não inclua service-role keys ou tokens APNs/FCM no aplicativo.

## Permissões e limites

No Android, o manifesto declara `INTERNET`, `ACCESS_COARSE_LOCATION`, `ACCESS_FINE_LOCATION`, `ACCESS_BACKGROUND_LOCATION`, `FOREGROUND_SERVICE`, `FOREGROUND_SERVICE_LOCATION`, `POST_NOTIFICATIONS` e `WAKE_LOCK`; o serviço é privado, com `foregroundServiceType="location"` e `stopWithTask="false"`. No iOS, consulte o README específico para as chaves Info.plist do app hospedeiro.

O registro de token push no app não significa que o backend envie notificações: o envio APNs/FCM ainda depende de uma rotina server-side e credenciais configuradas fora do bundle. Force-quit pode interromper callbacks; build, distribuição, permissões e rastreamento com tela bloqueada precisam de validação em aparelhos reais. Neste ambiente não houve build móvel nem homologação física de 30 minutos.
