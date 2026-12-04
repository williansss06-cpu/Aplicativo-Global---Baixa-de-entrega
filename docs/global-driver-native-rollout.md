# Global Driver native rollout — controle de implantação

Atualizado em 2026-12-04. Projeto Supabase existente `gdlgceoliupjinkgunxe`, região `us-east-1`, estado `ACTIVE_HEALTHY`. A interface web e a Torre de Controle continuam no projeto existente; nenhum projeto novo foi criado.

## Ponto de restauração e alterações de produção

- O Dashboard confirmou backup físico restaurável do projeto, criado em 2026-12-04 às 08:32:10 UTC. PITR não foi habilitado. A confirmação foi feita por captura fornecida pelo administrador.
- Migration `global_driver_native_tracking`, versão registrada `20261204145906`, foi aplicada uma única vez. Ela cria seis tabelas nativas com RLS, acrescenta a flag de piloto com `false` por padrão e não altera linhas operacionais existentes.
- `global-manifestos` está `ACTIVE`, versão 12, `verify_jwt=true`, SHA-256 do bundle `b76ec8be5fae817281c91242055b27603db70f0c3d8e4b390d2b38c83d55ebad`.
- `global-driver-location-ingest` está `ACTIVE`, versão 2, `verify_jwt=false`; a função valida internamente o token opaco e o hash da sessão. SHA-256 `5ae453d55d23f1b526ca82a3d843f0091e956fed97c298349a63512be12c5bb9`.
- Testes sem token, sem payload operacional, responderam `401`: `global-manifestos` com `UNAUTHORIZED_NO_AUTH_HEADER`; ingestão com `Credencial GPS inválida`. Nenhuma sessão, coordenada ou manifesto foi criada por essas verificações.
- Adriano Aparecido Melo está ativo e é o único motorista com `native_tracking_test_enabled=true`. A auditoria registra `enabled=true`, ator Willian Soares e `changed_at=2026-12-04 15:03:00.93638+00 UTC` (12:03:00 no fuso UTC−03). Nenhuma sessão GPS foi aberta.

## Código e builds

- Branch publicada `feature/global-driver-native`: commit base Android `6333dcbc602b5806acafa0e23d16540251e0bdc1`; correções iOS posteriores `70034bf` (nome do produto Swift) e `ac4e218` (override do método de permissões). A alteração de `Package.swift` alinha o produto exportado ao nome gerado pelo Capacitor. A alteração no plugin declara `override` para o hook de `CAPPlugin`.
- Workflow Android Actions run `47344986047`, concluído com sucesso. APK debug integrado ao projeto Supabase existente: artefato local `work-output/global-driver-apk/global-driver-android-debug-6333dcb/app-debug.apk`, tamanho 5.909.605 bytes, SHA-256 `51c8cd105ee6a0fdebf9be564a05c3b58e92d5d4e8b7a4dd1fbe9a062fc26a39`.
- A `main` remota recebeu somente `.github/workflows/ios-simulator-build.yml`, commit `d93ace280fd1173e90e87ba684db2122e1cac4de`, baseado em `a5e6cbe9ac1ea7653bf01506d6afe2af5a9b45bf`. O workflow faz checkout explícito de `feature/global-driver-native`; nenhum outro arquivo da web foi alterado em `main`.
- As correções iOS finais estão na branch nativa até `edb6c74` (inclui acesso explícito ao `LocationQueueStore`). O run final [47385341024](https://github.com/williansss06-cpu/Aplicativo-Global---Baixa-de-entrega/actions/runs/47385341024) terminou com sucesso em runner `macos-15`; o artifact [global-driver-ios-simulator-unsigned-4](https://github.com/williansss06-cpu/Aplicativo-Global---Baixa-de-entrega/actions/runs/47385341024/artifacts/15869385384) foi baixado e conferido. Bundle ID `br.com.globaldriver.app`; binário universal de simulador arm64/x86_64. É `.app` unsigned para simulador, não IPA.
- O GitHub Pages responde HTTP 200 em `https://williansss06-cpu.github.io/Aplicativo-Global---Baixa-de-entrega/`. Usar o caminho com o nome do repositório; a raiz do domínio sem esse caminho responde 404.

## Validação e limites

- Suíte Node.js após as correções iOS: 80 testes passaram, 0 falharam. O workflow iOS também executa essa suíte.
- A autenticação das duas funções foi validada por request sem credenciais; não foi executado teste autenticado de rastreamento, porque isso abriria sessão ou exigiria aparelho e token real.
- O sandbox não tem ADB nem aparelho Android/iPhone conectado. Portanto, não foi realizado o teste físico de 30 minutos com tela bloqueada, troca para Waze/Google Maps, sincronização offline, nem teste em dois dispositivos para mensagens.
- Push nativo/APNs/FCM segue sem credenciais e configuração server-side; o registro do token no app não comprova o envio de notificações push. O fluxo web/realtime permanece no sistema existente.
- Não criar entregas, baixas, amostras GPS ou manifestos fictícios em produção. Para teste real, usar manifesto operacional atribuído ao piloto e obter a ciência/permissões do motorista no próprio app.

## Rollback e restauração de código

Tags existentes: `global-driver-prod-web-20261204` (web `a5e6cbe`) e `global-driver-prod-global-manifestos-v11-20261204` (função anterior `541a892`). Para rollback nativo, desativar o piloto pela ação administrativa já implementada, interromper a adoção do APK e manter a migration aditiva no banco. Não remover tabelas se houver qualquer sessão ou amostra; dados operacionais não são alterados por esse procedimento.

## TestFlight: requisitos e custos

A build atual do workflow iOS é apenas para simulador e sem assinatura; não instala em iPhone físico nem pode ser enviada ao TestFlight. O projeto usa Bundle ID `br.com.globaldriver.app`. Para distribuição, é preciso um registro de app no App Store Connect com App ID explícito correspondente, certificado de distribuição Apple e perfil de provisionamento App Store Connect. Para upload automatizado também será necessário configurar autenticação do App Store Connect de forma segura no GitHub Actions; não incluir chaves no repositório nem enviá-las pelo chat. O primeiro build destinado a testers externos pode passar por revisão do TestFlight.

A página oficial da Apple informa o Apple Developer Program por US$ 99 por ano, ou preço local conforme a região. Nenhuma assinatura, credencial Apple, certificado, perfil, upload ao App Store Connect ou serviço pago foi contratado/configurado nesta implantação. Fontes: [detalhes e preço da associação Apple Developer](https://developer.apple.com/programs/whats-included/), [perfil App Store Connect](https://developer.apple.com/help/account/provisioning-profiles/create-an-app-store-provisioning-profile/), [visão geral do TestFlight](https://developer.apple.com/help/app-store-connect/test-a-beta-version/testflight-overview/) e [envio de builds](https://developer.apple.com/help/app-store-connect/manage-builds/upload-builds/).
