# Global Driver — preparação técnica para aplicativo nativo

**Estado:** proposta técnica; nenhum aplicativo nativo foi criado ou implantado.
**Data da revisão:** 4 de dezembro de 2026.

## Situação atual e decisão arquitetural

O checkout atual é uma aplicação web vanilla publicada via GitHub Pages. Não há `package.json`, projeto Capacitor, diretórios Android/iOS, configuração de push nativo nem endpoint autenticado de ingestão de lotes GPS. A versão web deve continuar em produção e servir como base funcional da interface, sem ser substituída durante a evolução móvel.

A Geolocation API padrão do Capacitor não é uma solução suficiente para rastreamento confiável em segundo plano: a própria documentação diz que ela não oferece diretamente esse comportamento. Para manter a coleta com a tela bloqueada e quando o motorista alternar para Waze, Google Maps ou outro app, a coleta e a persistência precisam ocorrer em componentes nativos, não depender somente do JavaScript da WebView. [1] [2]

A alternativa tecnicamente mais direta para avaliação é empacotar a interface existente com Capacitor e integrar um serviço nativo de background geolocation compatível com Android e iOS. O plugin Capawesome consultado oferece serviço foreground com notificação persistente no Android, modo de localização em background do iOS, fila SQLite e upload com repetição; a versão atual documentada requer Capacitor 8 ou superior e é um SDK Premium distribuído mediante plano Capawesome Cloud. [2] Essa é uma recomendação para prova técnica, não uma autorização para contratar. Antes de adotar o plugin, é necessário verificar a versão de Node/Capacitor suportada pela aplicação e avaliar as condições de tratamento de dados, licença e dependência do fornecedor.

## Ciclo operacional proposto

Após autenticação pelo fluxo existente, o app deve consultar o backend com a identidade do motorista autenticado. Se houver pelo menos um manifesto operacional atribuído e não concluído, deve iniciar o rastreamento nativo; não deve iniciar por mera presença de sessão ou por dados antigos em cache. Se houver mais de um manifesto ativo, manter um único rastreamento vinculado à lista de manifestos ativos. Parar a sessão somente quando o servidor confirmar que não resta manifesto operacional em andamento.

No Android, o rastreamento deve usar um foreground service com notificação visível e permissões solicitadas de forma gradual. No iOS, a configuração deve habilitar o modo de background de localização e explicar o uso na tela de permissão. O estado do serviço deve ser reconciliado no login, na retomada do app, na conclusão de entrega e após uma alteração de status recebida do backend. Uma entrega individual não encerra o rastreamento se ainda houver outras paradas pendentes.

A finalização normal de sessão deve desligar o serviço quando não houver manifesto ativo. Se o motorista fizer logout com manifesto aberto, registrar o evento por uma operação autenticada no backend e alertar a Torre; o código atual não oferece essa operação, então ela exige desenho, implementação e testes server-side em etapa própria. Não se deve simular uma auditoria local como se fosse registro recebido pela Torre.

## Fila offline, sincronização e integridade posicional

Cada amostra local deve conter, no mínimo, um identificador de instalação/dispositivo, identificador idempotente da amostra, motorista, identificadores dos manifestos ativos, latitude, longitude, precisão, velocidade/rumo quando disponíveis, `captured_at` (hora da captura no aparelho) e metadados de validade. O servidor deve acrescentar `received_at` no recebimento. O horário de captura não substitui o horário do servidor e deve ser validado contra relógio muito adiantado ou atrasado.

A fila deve persistir nativamente e transmitir em lotes quando a rede retornar. A documentação do plugin indica entrega *at-least-once*: um lote pode ser enviado novamente se a confirmação se perder. Portanto, a API de ingestão precisa impor unicidade por instalação e ID da amostra e responder sucesso somente após persistir ou reconhecer idempotentemente o lote. Respostas transitórias devem manter os dados na fila; erros permanentes precisam ser observáveis e não podem ser confundidos com sincronização concluída. [2] [3]

Para proteger a última posição válida da Torre, manter o histórico de amostras aceitas e atualizar a posição corrente somente quando a amostra for válida e seu `captured_at` for mais recente que a posição corrente do motorista. Uma amostra antiga que chegue depois deve ser armazenada no histórico, mas nunca mover o veículo para trás no tempo. Coordenadas fora de faixa, precisão excessivamente baixa, `0,0` e dados sem timestamp devem ser rejeitados para a posição corrente; não gerar posição substituta.

A fila deve ter limite documentado, métricas de tamanho/idade e política de retenção. A remoção de dados locais deve ocorrer somente depois de confirmação de persistência do servidor. Logout sem manifesto ativo pode limpar somente dados já sincronizados; amostras não confirmadas ligadas a uma viagem aberta não devem ser apagadas silenciosamente. O desenho final precisa definir o comportamento de troca de conta e de aparelho compartilhado.

A integração HTTP nativa não deve incluir chaves de serviço Supabase nem segredos fixos no bundle. A autenticação deve usar a identidade já existente e credencial de curta duração, com validação server-side de motorista, manifesto atribuído, escopo, tamanho do lote, idempotência e limites contra replay. A API e as políticas de retenção precisam ser projetadas antes da alteração de banco; nenhuma migration foi criada ou aplicada para esta proposta.

## Mensagens e notificações

O Supabase Realtime pode continuar atualizando a conversa quando o app está aberto. Para alertar em background, será necessário configurar push nativo (APNs para iOS e FCM para Android), registrar tokens por instalação e vinculá-los à identidade autenticada no backend. A notificação deve informar que há nova mensagem sem expor conteúdo sensível na tela bloqueada. Ao abrir o app, recuperar mensagens pendentes e atualizar os estados de envio, recebimento e leitura no fluxo existente. O motorista só deve responder depois de declarar que está parado em local seguro, preservando as validações atuais.

Credenciais APNs/FCM, política de rotação, exclusão de tokens no logout e operação do serviço de push ainda não estão configuradas neste checkout. Não há evidência de teste com dois dispositivos nativos.

## Permissões, divulgação e limites do sistema operacional

O uso de localização deve ser limitado ao período operacional, explicado ao motorista antes da solicitação e desativado quando não houver manifesto aberto. A Apple exige que a localização seja diretamente relevante para o recurso, com notificação e consentimento antes da coleta/transmissão. [4]

No Google Play, `ACCESS_BACKGROUND_LOCATION` requer justificativa ligada à função central, divulgação proeminente dentro do app, política de privacidade e formulário de declaração. A submissão também exige vídeo curto que mostre o recurso em uso, divulgação e prompt de permissão. A declaração deve demonstrar um único recurso central que necessita localização em background. [5]

A coleta em background não é uma garantia absoluta contra ações explícitas do usuário ou restrições do sistema. Para o plugin analisado, um force-quit interrompe o rastreamento; os pontos já enfileirados permanecem, mas o período até o próximo início não pode ser reconstruído. Assim, “rastrear com tela bloqueada e ao alternar apps” é o objetivo de funcionamento suportado após permissões e configuração, enquanto “continuar após encerramento forçado pelo usuário” não deve ser prometido. [3]

A autorização do sistema pode ser negada ou revogada, os serviços de localização podem ser desligados e fabricantes Android podem impor restrições de bateria. O app deve detectar essas condições, manter o último ponto válido na Torre com horário e estado de comunicação distintos, e alertar sem fabricar coordenadas. A validação de operação deve incluir teste de 30 minutos com tela bloqueada em aparelho Android e aparelho iOS reais, uso de outro app, perda de rede, retorno da rede, revogação de permissão, encerramento forçado e retomada; esses testes ainda não foram realizados.

## Distribuição e custos públicos consultados

Os valores abaixo são referências públicas em USD, consultadas em 4 de dezembro de 2026. Não representam contratação ou autorização de pagamento e podem variar por país, impostos, câmbio e mudanças de preço.

- Apple Developer Program: US$ 99 por ano; preço local pode variar. Para conta de organização, a Apple informa requisitos de entidade legal, autoridade para vincular a organização e número D‑U‑N‑S. [6]
- Google Play Console: US$ 25, pagamento único, sujeito à aceitação de meios de pagamento e à verificação da conta. Contas pessoais novas podem ter requisitos adicionais de teste e verificação de dispositivo. [7]
- Capawesome Cloud Standard: preço publicado de US$ 19/mês, faturado anualmente, inclui um Premium SDK; SDK Premium adicional custa US$ 20/mês nesse plano. A página menciona limites de uso e valores adicionais para uso excedente. O plugin de background geolocation é Premium e requer plano Capawesome Cloud. [2] [8]

Não foram contratados planos, licenças, contas ou serviços. Uma rota alternativa é construir e manter um plugin nativo próprio ou selecionar outra biblioteca comercial, mas isso requer comparação de compatibilidade, manutenção, segurança, comportamento em background e custo antes de decidir.

## Próximas etapas técnicas, sem interromper a web

1. Criar uma cópia de desenvolvimento da interface atual e avaliar empacotamento Capacitor, sem alterar a publicação web; fixar a versão-alvo depois de inventariar navegadores, APIs e dependências existentes.
2. Construir uma prova técnica mínima em Android e iOS com login existente, checagem do manifesto ativo, foreground/background, fila offline e retorno idempotente de lotes.
3. Projetar endpoint autenticado de ingestão, trilha de auditoria do logout, regra de ordenação por `captured_at`, tratamento de múltiplos manifestos e políticas de retenção. Submeter alterações de esquema para revisão separada; não reaplicar migrations de produção.
4. Integrar push de mensagens sem criar outro módulo de conversa; testar recebimento em foreground, background e reabertura, mantendo a exigência de parada segura para resposta.
5. Executar testes em dispositivos reais, incluindo tela bloqueada por pelo menos 30 minutos em cada plataforma, publicar primeiro em canais privados de teste e manter rollback da versão web independente.
6. Só então decidir fornecedor, licenças, contas e distribuição. Nenhuma dessas etapas está concluída nesta nota.

## Referências

[1]: https://capacitorjs.com/docs/apis/geolocation "Capacitor Geolocation"
[2]: https://capawesome.io/docs/sdks/capacitor/background-geolocation/ "Capawesome Background Geolocation Plugin"
[3]: https://capawesome.io/blog/announcing-the-capacitor-background-geolocation-plugin/ "Announcing the Capacitor Background Geolocation Plugin"
[4]: https://developer.apple.com/app-store/review/guidelines/ "Apple App Review Guidelines"
[5]: https://support.google.com/googleplay/android-developer/answer/9799150?hl=en "Google Play Background Location Policy"
[6]: https://developer.apple.com/programs/enroll/ "Apple Developer Program Enrollment"
[7]: https://support.google.com/googleplay/android-developer/answer/6112435?hl=en "Google Play Console Registration"
[8]: https://capawesome.io/pricing/ "Capawesome Pricing"
