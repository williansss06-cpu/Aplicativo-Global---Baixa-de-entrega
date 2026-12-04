# Homologação do Global Driver nativo

## Baixar e instalar o APK Android

1. Abra a branch `feature/global-driver-native` no GitHub e acesse **Actions → Global Driver Android debug APK**.
2. Aguarde uma execução verde e baixe o artefato `global-driver-android-debug-<número da execução>`. O artefato contém `app-debug.apk` e fica disponível por 14 dias.
3. Extraia o ZIP e instale `app-debug.apk` em um aparelho de teste Android 7.0 (API 24) ou superior. Pode-se usar `adb install -r app-debug.apk` ou copiar o APK para o aparelho e abri-lo. Se o Android pedir, permita a instalação de aplicativos para o navegador/gerenciador de arquivos usado. O APK é assinado com a chave de debug do Gradle, não é uma versão Google Play e não deve ser distribuído publicamente.
4. Confirme que o nome exibido é Global Driver, abra o app e use somente uma conta de homologação e um manifesto de teste. Não use manifesto ou dados de entrega em operação real neste primeiro teste.

## Teste operacional de localização

Antes do teste, o ambiente de homologação precisa ter a migration `20261204050000_global_driver_native_tracking.sql` aplicada e as funções `global-manifestos` e `global-driver-location-ingest` compatíveis implantadas. O endpoint de ingestão precisa de `verify_jwt = false` porque recebe o token opaco da sessão; esse token é validado pelo código da função. `SUPABASE_SERVICE_ROLE_KEY` é segredo server-side da Edge Function e nunca deve ser definido no workflow de APK nem embutido no app.

Com uma conta de motorista de teste e um manifesto ativo atribuído:

1. Entre no app, leia a informação de monitoramento e conceda localização precisa e em segundo plano; permita notificações para a notificação persistente do serviço.
2. Confirme na Torre de Controle que o motorista aparece e que captura, recebimento e atualização da central têm horários distintos.
3. Bloqueie a tela por pelo menos 30 minutos e faça uma entrega simulada. Durante o período, abra Waze, Google Maps ou Radarbot sem encerrar o Global Driver. Verifique que o serviço continua ativo e que novas amostras chegam.
4. Repita um trecho sem internet: confirme a fila local, restabeleça a rede e verifique que as amostras pendentes são sincronizadas e removidas somente após ACK.
5. Conclua uma parada sem concluir o manifesto: o GPS deve continuar. Após concluir todos os manifestos ativos do motorista, o serviço deve encerrar. Faça também um logout antecipado de teste e confirme o evento na auditoria da Torre.
6. Valide que permissões negadas, GPS desligado ou perda de sinal são apresentados sem inventar coordenadas. Registre modelo do aparelho, versão Android, horários e resultado.

O teste físico ainda deve ser realizado em aparelho Android real. Testes automatizados e build de CI não comprovam comportamento do sistema operacional com tela bloqueada.

## Backend e isolamento

No checkout atual, a migration e a Edge Function de ingestão estão apenas preparados; nada foi aplicado ou publicado em produção. A validação desta branch inclui testes de contrato estáticos para sessão, token, auditoria, RLS e escopo do motorista. Para homologação real, use um projeto Supabase de staging separado, com contas e manifestos de teste. Até aqui não foi identificado um projeto Global Driver explicitamente designado para staging. Os projetos disponíveis não foram alterados.

A interface reaproveitada mantém a configuração Supabase já existente. Portanto, não autentique nem faça mutações com dados reais para tentar validar GPS. Não implante esta migration ou estas funções no projeto de produção como substituto de staging.

## iOS, assinatura e TestFlight

O workflow `Global Driver iOS simulator build (unsigned)` é manual e compila apenas para simulador, sem assinatura. Um build para iPhone/TestFlight requer uma conta Apple Developer Program, um identificador de app/bundle ID, certificados e provisioning profiles válidos, acesso ao App Store Connect e armazenamento das credenciais em secrets protegidos do GitHub. Este repositório não configura nem executa assinatura, envio ao TestFlight ou contratação de serviço; não há credenciais de assinatura incluídas.
