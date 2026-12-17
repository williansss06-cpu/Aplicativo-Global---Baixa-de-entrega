# Global Driver para Android e iOS (Capacitor)

Este diretório prepara o aplicativo nativo sobre a interface web existente. A Torre de Controle e a operação web continuam na raiz do repositório; `npm run sync:web` copia para `mobile/www/` o `index.html`, os scripts e CSS atuais e acrescenta somente a ponte mobile. Isso não publica o site nem altera a versão web de produção.

## Desenvolvimento local

A configuração usa Capacitor 8.6.3 (plugins Capacitor 8.x) e Node.js 22+. Instale com `npm install`, gere o bundle com `npm run sync:web`, crie as plataformas uma vez com `npm run android:add` e `npm run ios:add` e sincronize alterações posteriores com `npm run cap:sync`. Use `npm run android:open` no Android Studio e `npm run ios:open` em macOS/Xcode. O `tar` transitivo do CLI está fixado em 8.0.2 por override; `npm audit` deve confirmar a árvore local depois da instalação.

## Rastreamento e backend

A autenticação de pessoas permanece no Supabase Auth existente do Global Driver. A ponte consulta o servidor antes de pedir ciência, permissões ou registrar push. A migration deixa o piloto nativo desligado por padrão e aplica um índice único que permite autorizar no máximo um motorista ativo de cada vez. A seleção exige ação autenticada de administrador, é auditada no banco e não pode ser alterada pelo próprio motorista.

`global-manifestos` conserva `verify_jwt=true` e controla abertura/continuidade de sessões e acesso à Torre. Sessões já autorizadas podem continuar até o servidor confirmar que não restam manifestos ativos; a trava impede abrir uma nova sessão para qualquer motorista não autorizado. A função separada `global-driver-location-ingest` recebe amostras com token opaco de sessão, armazenado no servidor somente como hash; ela exige `verify_jwt=false`, valida o token internamente e não aceita identidade enviada pelo cliente.

O plugin nativo grava amostras e eventos de logout em uma fila SQLite; transmite `captured_at` e o servidor registra `received_at`. Os lotes são idempotentes e só são removidos após ACK. O encerramento local requer `stop({ serverConfirmed: true, flushPending: true })`, enviado somente depois que o servidor confirma o fechamento e que não restam manifestos ativos. A migration e as funções preparadas ainda não foram aplicadas ao projeto de produção; por isso o rastreamento nativo permanece desligado até a implantação controlada e a designação explícita do motorista piloto.

## Permissões, push e segurança

Android declara localização aproximada e precisa, localização em segundo plano, foreground service de localização, notificações e wake lock; o usuário ainda precisa conceder permissões no dispositivo. iOS exige `UIBackgroundModes` com `location` e descrições de uso no `Info.plist`; detalhes estão em `plugins/global-driver-background/ios/README.md`. Tokens de tracking, chaves service-role e credenciais APNs/FCM não devem ser embutidos no bundle. O app registra tokens push apenas para o motorista autorizado, mas o envio APNs/FCM pelo backend ainda não está configurado; push nativo não deve ser considerado operacional.

## Validação e limites atuais

A suíte de contratos automatizados valida sessão, allowlist, token, auditoria, RLS, isolamento e ciclo de GPS. O workflow `.github/workflows/android-debug.yml` compila um APK debug no GitHub Actions e publica o artefato por 14 dias após uma execução bem-sucedida; siga `HOMOLOGATION.md` para baixar, instalar e testar apenas com um motorista designado e manifesto de teste. A implantação será no projeto Supabase existente; nenhum ambiente novo deve ser criado. O workflow iOS é manual e compila para simulador sem assinatura. Este sandbox Linux não tem Android SDK/ADB, Gradle nem Xcode/macOS, e não foi feito teste em aparelho real por 30 minutos. A validação física depende de aparelho Android e dados operacionais de teste que não alterem manifestos reais. Nenhum custo de assinatura, loja ou serviço externo foi contratado.
