# Global Driver native rollout — controle de implantação

Data da inspeção: 2026-12-04. Projeto Supabase existente: `gdlgceoliupjinkgunxe` (organização `dzuzlmjxhpyiquuusmok`, região `us-east-1`, estado `ACTIVE_HEALTHY`, plano Pro).

## Estado antes de qualquer mutação

- A branch nativa está em `feature/global-driver-native`, commit `46d8456`; `main` continua no commit `a5e6cbe`.
- A migration `20261204050000_global_driver_native_tracking` não consta em `supabase_migrations.schema_migrations`; as seis tabelas de rastreamento, auditoria do piloto e push e as funções SQL do pacote nativo ainda não existem no schema público.
- `global-driver-location-ingest` ainda não está implantada.
- `global-manifestos` está ativa na versão 11, com `verify_jwt=true`. O bundle implantado foi comparado byte a byte ao arquivo `index.js` do commit `541a89259492a0c7134198cb0184ff0239e193f8`; o SHA-256 é `a6caf0f75b08490f73a1e888c3c921adc7ecb0fab4decd8c29fd8d6d28af9e65`.
- A comparação confirma que todas as ações web existentes da branch estão presentes no bundle v11. A branch adiciona as ações nativas sem remover ações web. A única diferença no core são helpers aditivos; o solver de rotas não foi alterado.
- A migration preparada é aditiva. Ela cria as tabelas e funções nativas e adiciona `native_tracking_test_enabled NOT NULL DEFAULT false` aos perfis; um índice parcial garante no máximo um motorista de teste. Um trigger bloqueia autoativação, e uma RPC acessível somente por `service_role` registra a troca de autorização em auditoria. A migration não executa alterações de dados operacionais.
- A trava server-side está implementada na branch. O app consulta a autorização antes de mostrar ciência, pedir permissões ou registrar push; a Edge Function só abre nova sessão para o motorista autorizado. Uma sessão previamente autorizada permanece até o servidor confirmar seu encerramento.
- Suíte completa local em 2026-12-04: 80 testes passaram, 0 falharam. A migration ainda não foi aplicada e nenhuma Edge Function foi alterada em produção.
- O projeto está no plano Pro. A documentação oficial informa backups diários e retenção de sete dias. O Dashboard de backups redirecionou para login; não foi possível confirmar a hora/ID do backup mais recente nem criar snapshot sob demanda. O conector existente `My Browser` está cadastrado, mas desativado nesta sessão.
- PITR é um add-on pago. Não habilitar sem autorização específica de custo.
- Um dump lógico oficial via CLI exige a connection string e a senha do banco; nenhuma senha de banco foi fornecida nesta sessão. Não solicitar nem expor senha/token no chat.

## Controle de versão e restauração

O ponto de código para a Edge Function atual é o commit GitHub `541a89259492a0c7134198cb0184ff0239e193f8`, referenciado pelo entrypoint v11. O pacote novo está em `46d8456` (ou commit posterior após a trava de motorista). Antes do deploy, preservar ambos os entrypoints e o registro de migrações. Como a alteração SQL é aditiva e não modifica dados operacionais, a restauração segura de banco é manter as novas tabelas e função, interromper sessões/uso nativo e restaurar o entrypoint anterior; remover tabelas só seria apropriado se estiverem comprovadamente sem dados.

## Fontes oficiais

- Backups do Supabase: https://supabase.com/docs/guides/platform/backups — backups diários por plano, retenção Pro de 7 dias, PITR e limites de restauração.
- Backup/restore via CLI: https://supabase.com/docs/guides/platform/migrating-within-supabase/backup-restore — `supabase db dump` e conexão/senha necessários para dump lógico.
- Segredos das Edge Functions: https://supabase.com/docs/guides/functions/secrets — gestão via Dashboard ou CLI, permissões de Owner/Administrator, e variáveis disponíveis no runtime.

## Pendências de rollout

1. O usuário precisa escolher um dos dois motoristas ativos; nenhum está habilitado. A seleção também requer um manifesto de teste que não altere dados operacionais reais.
2. Confirmar um snapshot restaurável do projeto antes da mutação. O backup diário Pro está descrito pelo provedor, mas o snapshot atual ainda não foi confirmado por falta de Dashboard autenticado/Management API.
3. A compatibilidade do código foi revisada. Depois de preservar v11 e confirmar backup/seleção, aplicar a migration uma única vez; manter `global-manifestos` com `verify_jwt=true` e implantar `global-driver-location-ingest` com `verify_jwt=false`, pois a ingestão valida internamente o token opaco.
4. Recompilar e disponibilizar APK atualizado após a trava de motorista. Não publicar em Google Play.
5. Validar iOS apenas em runner macOS sem assinatura; TestFlight exige ativos de assinatura Apple e App Store Connect e não será configurado nesta etapa.
6. Realizar teste real de 30 minutos em aparelho e com dados de teste. Este sandbox não tem ADB/dispositivo; a UI de backup do Supabase também não tem sessão autenticada.
