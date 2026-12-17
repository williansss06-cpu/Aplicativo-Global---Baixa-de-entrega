# Global Driver — notificações Android (preparação)
Status: código preparado; não ativado em produção. Não há credenciais Firebase neste repositório.
## Escopo
- Mensagens da Central e manifesto recém-liberado para o motorista ativo atribuído, incluindo após logout com vínculo de instalação válido.
- Alerta genérico sem dados fiscais, destinatário, mensagem, endereço ou informações pessoais na tela bloqueada. Ao tocar, autenticação e confirmação de acesso ao manifesto; segurança de parada e leitura mantida.
- Registro do dispositivo independente do GPS; um único vínculo ativo por instalação e token. Novo usuário motorista registra o mesmo aparelho e substitui o vínculo prévio. Após o logout, o servidor consulta o manifesto ativo antes de enviar. Identificadores FCM antigos são revogados após resposta UNREGISTERED; validade de registro de 90 dias. Suporte Android nesta etapa; iOS não foi ativado.
- Envio FCM em background após persistir a mensagem/liberar o manifesto; falha de push não reverte operação nem altera received_at/read_at. TTL 15 minutos; avisos são best-effort, mensagens permanecem no histórico.
## Ativação, após aprovação
1. Usar Firebase Spark/FCM, Android package br.com.globaldriver.app. Verificar projeto e permissões. Nenhum plano pago necessário para FCM.
2. Registrar o Android no projeto escolhido; disponibilizar arquivo de configuração oficial no build (o workflow lê GLOBAL_DRIVER_FIREBASE_ANDROID_CONFIG_JSON). Não inserir chaves de conta de serviço no APK ou repositório. O JSON de configuração Android é distinto da credencial servidor.
3. Configurar a credencial de conta de serviço apropriada somente em Supabase Edge Function Secrets com nome GLOBAL_DRIVER_FCM_SERVICE_ACCOUNT_JSON. Manter GLOBAL_DRIVER_FCM_ENABLED desativado até o recebimento ser verificado.
4. Aplicar uma única vez docs/global-driver-push-device-binding.sql como migration no projeto gdlgceoliupjinkgunxe, com ACL restrita ao service_role; publicar backend conservando verify_jwt=true. O código da branch é derivado da versão 20, não substituir por uma versão anterior. Verificar o head e comparar mudanças de produção antes de publicar.
5. Disparar build Android com a configuração Firebase. Confirmar assinatura compatível com o APK anterior antes de distribuir; o APK piloto original foi debug assinado em runner efêmero e pode exigir reinstalação. Não desinstalar se houver amostras GPS pendentes. Atualizar distribuição somente após validar o APK e os eventos.
6. Validar 1 aparelho com login, notificação em background e após logout, clique e login, troca de motorista, manifesto concluído e nenhuma exposição de dados na tela bloqueada. Abrir um manifesto real somente com o motorista autorizado. Não fabricar registros de entrega/localização nem marcar leitura automaticamente.
7. Habilitar GLOBAL_DRIVER_FCM_ENABLED=true no Supabase. Se necessário, reverter apenas o flag; não interrompe chat ou rastreamento.
## Testes
node --test test/push-notifications.test.mjs cobre 12 cenários de dispatch com OAuth/FCM simulados, além de verificações de fluxo cliente/SQL. Não substitui teste no dispositivo real.
