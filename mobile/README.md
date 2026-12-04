# Global Driver para Android e iOS (Capacitor)

Este diretório prepara o aplicativo nativo sobre a interface web existente. A Torre de Controle e a operação web continuam na raiz do repositório; `npm run sync:web` copia para `mobile/www/` o `index.html`, os scripts e CSS atuais e acrescenta somente a ponte mobile. Isso não publica o site nem altera a versão web de produção.

## Desenvolvimento local

A configuração usa Capacitor 8.6.3 (plugins Capacitor 8.x) e Node.js 22+. Instale com `npm install`, gere o bundle com `npm run sync:web`, crie as plataformas uma vez com `npm run android:add` e `npm run ios:add` e sincronize alterações posteriores com `npm run cap:sync`. Use `npm run android:open` no Android Studio e `npm run ios:open` em macOS/Xcode. O `tar` transitivo do CLI está fixado em 8.0.2 por override; `npm audit` deve confirmar a árvore local depois da instalação.

## Rastreamento e backend

A autenticação de pessoas permanece no Supabase Auth usado pelo Global Driver. A ponte só inicia rastreamento para motorista autenticado com manifesto `released` ou `in_progress`, depois de informar o motorista e obter as permissões de localização de segundo plano. O backend da Edge Function `global-manifestos` fornece as ações `open-location-session`, `update-location-session`, `resume-location-session`, `close-location-session`, `list-location-latest`, `list-location-history` e `list-driver-logout-audit`. A função separada `global-driver-location-ingest` recebe amostras usando um token opaco de sessão; esse token não é uma chave Supabase e não autoriza consultar manifestos nem conversas.

O plugin nativo grava amostras e eventos de logout em uma fila SQLite; transmite `captured_at` e o servidor registra `received_at`. Os lotes são repetidos de forma idempotente e só são removidos após ACK. O encerramento local requer `stop({ serverConfirmed: true, flushPending: true })`, enviado somente depois que o servidor confirma o fechamento e que não restam manifestos ativos. A fila pendente é drenada antes da remoção do token. A migration e as Edge Functions descritas permanecem apenas no checkout desta branch; não foram aplicadas ou publicadas em produção nesta etapa.

## Permissões, push e segurança

Android declara localização aproximada e precisa, localização em segundo plano, foreground service de localização, notificações e wake lock; o usuário ainda precisa conceder as permissões no dispositivo. iOS exige `UIBackgroundModes` com `location` e descrições de uso no `Info.plist` do app hospedeiro; detalhes estão em `plugins/global-driver-background/ios/README.md`. Tokens de tracking, chaves service-role e credenciais APNs/FCM não devem ser embutidos no bundle. O app pode registrar tokens push, mas o envio de notificações APNs/FCM pelo backend ainda não está implementado/configurado; portanto push não deve ser considerado operacional.

## Validação e limites atuais

Os testes automatizados de contrato e o `cap sync` são executados no checkout. O workflow `.github/workflows/android-debug.yml` compila um APK debug no GitHub Actions e publica o artefato por 14 dias após uma execução bem-sucedida; siga `HOMOLOGATION.md` para baixar, instalar e testar somente em ambiente isolado. O workflow iOS é manual e compila para simulador sem assinatura. Este sandbox Linux não tem Android SDK/ADB, Gradle nem Xcode/macOS, e nenhum teste em aparelho real por 30 minutos foi realizado aqui. A migration e as Edge Functions ainda não foram implantadas; não teste rastreamento contra dados de produção. O envio APNs/FCM permanece não implementado/configurado. O sistema operacional pode limitar localização e rede em segundo plano; force-quit explícito pode impedir callbacks até que o app seja aberto novamente. Não houve contratação, assinatura paga ou configuração de credenciais externas.
