# Homologação do Global Driver nativo

## Android — instalar o APK

O APK debug do run [GitHub Actions 47344986047](https://github.com/williansss06-cpu/Aplicativo-Global---Baixa-de-entrega/actions/runs/47344986047) foi compilado com sucesso e usa o projeto Supabase de produção já existente. O arquivo entregue diretamente é `app-debug.apk`; SHA-256: `51c8cd105ee6a0fdebf9be564a05c3b58e92d5d4e8b7a4dd1fbe9a062fc26a39`.

1. Baixe o arquivo APK no Android e abra-o. Se o sistema solicitar, permita temporariamente “Instalar apps desconhecidos” para o navegador ou gerenciador de arquivos utilizado.
2. Confirme a instalação e abra o Global Driver. O APK é de debug, não é uma versão Google Play.
3. Entre com a conta já existente do motorista. A versão web continua disponível para os demais motoristas; os novos recursos nativos permanecem restritos no servidor a Adriano Aparecido Melo.

Requisito mínimo do pacote: Android 7.0 (API 24). Em aparelhos recentes, o Android poderá exigir que a localização seja configurada como “Permitir sempre” nas configurações do app para funcionamento em segundo plano.

## Pré-condições e teste do piloto

A migration `global_driver_native_tracking` foi aplicada uma vez no projeto `gdlgceoliupjinkgunxe`; as funções `global-manifestos` v12 e `global-driver-location-ingest` v2 estão ativas. Adriano é o único motorista autorizado. Nenhuma sessão GPS está aberta no momento. Para iniciar um teste real, ele precisa estar ciente do monitoramento e ter um manifesto operacional liberado/em andamento atribuído à sua conta. Não iniciar, concluir ou alterar manifesto real apenas para homologar.

No login, confirme o aviso de monitoramento e conceda as permissões de localização solicitadas. Com o administrador observando a Torre de Controle, valide a posição e os horários. Para o teste de fundo, bloqueie a tela por 30 minutos e use Waze ou Google Maps sem encerrar o Global Driver; depois teste um trecho sem internet e aguarde sincronização quando a rede voltar. Confirme também que concluir uma entrega individual não encerra o rastreamento e que o encerramento ocorre somente com a operação integral concluída.

Registre um logout antecipado apenas em teste operacional previamente aprovado e confirme a auditoria/alerta na Torre. Não criar coordenadas, mensagens, entregas, baixas, fotos ou assinaturas fictícias em registros de produção. A suíte automatizada (80 testes) e a compilação do APK não substituem o teste físico. Este sandbox não possui ADB nem aparelhos Android ou iPhone conectados; ainda não foi possível comprovar a sessão de 30 minutos, GPS com tela bloqueada, uso de navegação externa, sincronização offline ou troca simultânea de mensagens entre dois dispositivos.

## Comunicação e notificações

O código mantém o módulo existente de mensagens e o registro de token nativo. A entrega push por APNs/FCM no servidor ainda não está configurada. Portanto, não considerar notificações push nativas validadas até haver configuração server-side e teste em aparelhos. Não foram inseridas credenciais Apple/FCM no repositório nem no aplicativo.

## iOS — compilação e TestFlight

O workflow [Global Driver iOS simulator build (unsigned)](https://github.com/williansss06-cpu/Aplicativo-Global---Baixa-de-entrega/actions/workflows/ios-simulator-build.yml) está na `main` pelo commit `d93ace280fd1173e90e87ba684db2122e1cac4de` e faz checkout explícito de `feature/global-driver-native` (correções nativas até `edb6c74`). O run [47385341024](https://github.com/williansss06-cpu/Aplicativo-Global---Baixa-de-entrega/actions/runs/47385341024) terminou com sucesso no runner `macos-15`; a suíte automatizada passou com 80/80 testes. O artefato [global-driver-ios-simulator-unsigned-4](https://github.com/williansss06-cpu/Aplicativo-Global---Baixa-de-entrega/actions/runs/47385341024/artifacts/15869385384) contém o bundle `br.com.globaldriver.app` universal arm64/x86_64. Ele serve apenas ao iOS Simulator em Mac com Xcode: não é IPA, não instala em iPhone e não pode ser enviado ao TestFlight. O artefato do Actions tem retenção de 14 dias.

O Bundle ID atual é `br.com.globaldriver.app`. Para TestFlight, será preciso uma associação ativa ao [Apple Developer Program](https://developer.apple.com/programs/whats-included/) (US$ 99 por ano, ou preço local conforme a Apple), um registro de app no App Store Connect com App ID explícito correspondente, certificado Apple de distribuição e perfil de provisionamento App Store Connect. Para automatizar o envio, a autenticação do App Store Connect deverá ser armazenada como segredo no GitHub Actions, sem envio de chaves pelo chat. A Apple descreve os passos para [criar o perfil de distribuição](https://developer.apple.com/help/account/provisioning-profiles/create-an-app-store-provisioning-profile/), [enviar builds](https://developer.apple.com/help/app-store-connect/manage-builds/upload-builds/) e [distribuir no TestFlight](https://developer.apple.com/help/app-store-connect/test-a-beta-version/testflight-overview/); o primeiro build para testers externos pode exigir revisão.

Nenhum custo Apple foi contratado, nenhum segredo Apple foi configurado e nenhum IPA de dispositivo ou upload TestFlight foi produzido.
