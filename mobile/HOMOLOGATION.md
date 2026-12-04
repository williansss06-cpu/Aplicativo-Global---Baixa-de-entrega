# Homologação do Global Driver nativo

## Baixar e instalar o APK Android

1. Abra a branch `feature/global-driver-native` no GitHub e acesse **Actions → Global Driver Android debug APK**.
2. Aguarde uma execução verde e baixe o artefato `global-driver-android-debug-<número da execução>`. O artefato contém `app-debug.apk` e fica disponível por 14 dias.
3. Extraia o ZIP e instale `app-debug.apk` em aparelho Android 7.0 (API 24) ou superior. Pode-se usar `adb install -r app-debug.apk` ou copiar o APK para o aparelho e abri-lo. Se solicitado, permita a instalação de aplicativos para o navegador/gerenciador de arquivos usado. É APK debug, não é versão Google Play e não deve ser distribuído publicamente.
4. O APK mantém a versão web de produção e usa o projeto Supabase existente. Até a migração e as funções nativas serem implantadas, ou até um piloto ser habilitado, o código nativo deve permanecer inativo; os demais recursos web continuam disponíveis.

## Pré-condições do piloto

- A migration `20261204050000_global_driver_native_tracking.sql` e a Edge Function atualizada `global-manifestos` precisam ser aplicadas ao projeto existente `gdlgceoliupjinkgunxe`. Não criar outro projeto.
- `global-manifestos` deve manter `verify_jwt=true`. A função separada `global-driver-location-ingest` deve usar `verify_jwt=false` porque recebe um token opaco, validado internamente pelo código.
- A allowlist começa fechada para todos. A migration só permite no máximo um motorista ativo de cada vez; a alteração é auditada e só pode ser feita por administrador via ação `set-native-tracking-test-driver`. Não selecionar um motorista por ordem ou conveniência.
- O teste precisa de um manifesto de teste atribuído ao motorista escolhido. Não iniciar, concluir ou alterar manifesto operacional real para homologar. Se não houver um manifesto de teste já disponível, interromper a validação física até que o administrador prepare dados de teste apropriados.
- `SUPABASE_SERVICE_ROLE_KEY` é segredo server-side das Edge Functions; nunca definir no workflow do APK, no repositório, no dispositivo ou no app.

## Teste de localização no Android

Com o piloto habilitado para o motorista escolhido e um manifesto de teste ativo atribuído:

1. Entre no app. O servidor é consultado antes de pedir consentimento, localização ou registrar token push; motoristas fora da allowlist não recebem o fluxo nativo.
2. Leia o aviso de monitoramento e conceda localização precisa/em segundo plano e notificações, conforme o sistema solicitar.
3. Confirme na Torre que a última posição recebida aparece e que os horários de captura, recebimento e atualização da central não são confundidos.
4. Bloqueie a tela por pelo menos 30 minutos. Durante o período, abra Waze, Google Maps ou Radarbot sem encerrar o Global Driver. Verifique que o serviço continua ativo e que chegam amostras recentes.
5. Faça um trecho de teste sem internet. Confirme a fila local e, ao restabelecer a rede, a sincronização. As amostras só devem ser removidas após confirmação do servidor (ACK).
6. Resolva uma parada no manifesto de teste sem concluir o manifesto; o GPS deve continuar. Conclua a operação de teste integralmente e confirme o encerramento automático, sem encerrar enquanto houver outro manifesto ativo.
7. Faça um logout antecipado de teste e confirme a auditoria e o alerta na Torre. Registre modelo do aparelho, versão Android, horários e resultados.

Não registrar entregas, baixas, pagamentos, fotos ou assinaturas fictícias em dados operacionais reais. Testes automatizados e build de CI não comprovam comportamento do sistema com a tela bloqueada.

## Comunicação e limites

As conversas existentes continuam usando o módulo de mensagens já presente. O app nativo pode registrar o token push do motorista autorizado, mas o envio operacional de notificações APNs/FCM pelo backend ainda não está configurado; não considerar push nativo validado até que o envio server-side seja implementado e confirmado. O recebimento de GPS depende também de permissões do aparelho e do sistema operacional.

## iOS, assinatura e TestFlight

O workflow `Global Driver iOS simulator build (unsigned)` é manual e compila apenas para simulador, sem assinatura. Isso não instala em iPhone físico nem permite TestFlight. Distribuição em dispositivo exige ativos válidos de assinatura Apple, provisioning profiles, acesso ao App Store Connect e armazenamento seguro dos segredos no GitHub. Nenhuma assinatura, serviço pago ou publicação em loja foi contratada ou configurada.
