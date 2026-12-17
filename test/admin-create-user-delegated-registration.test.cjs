const test = require("node:test");
const assert = require("node:assert/strict");
const fs = require("node:fs");
const path = require("node:path");

let policy;
test.before(async () => {
  policy = await import("../supabase/functions/admin-create-user/permission-contract.mjs");
});

const delegatedGrants = ["motoristas.view", "motoristas.create"];
const adminGrants = [...delegatedGrants, "motoristas.manage_permissions"];

function denied(fn, expectedStatus = 403) {
  assert.throws(fn, (error) => error.status === expectedStatus);
}

test("Rastreamento ativo com os dois grants abre formulário e cria somente Motorista", () => {
  assert.equal(policy.canCreateMotoristForm("rastreamento", true, delegatedGrants), true);
  const result = policy.resolveCreateUserAccess("rastreamento", true, delegatedGrants, {});
  assert.equal(result.scope, "motorist_only");
  assert.equal(result.profile, "motorista");
  assert.deepEqual(result.permissionCodes, policy.DRIVER_DEFAULT_CODES);
});

test("Rastreamento sem grants de view/create não abre nem submete o formulário", () => {
  assert.equal(policy.canCreateMotoristForm("rastreamento", true, ["motoristas.create"]), false);
  assert.equal(policy.canCreateMotoristForm("rastreamento", true, ["motoristas.view"]), false);
  denied(() => policy.resolveCreateUserAccess("rastreamento", true, ["motoristas.create"], {}));
  denied(() => policy.resolveCreateUserAccess("rastreamento", true, ["motoristas.view"], {}));
});

test("Rastreamento inativo é negado mesmo com os grants", () => {
  assert.equal(policy.canCreateMotoristForm("rastreamento", false, delegatedGrants), false);
  denied(() => policy.resolveCreateUserAccess("rastreamento", false, delegatedGrants, {}));
});

test("outros perfis e Rastreamento não podem criar outros perfis nem escolher grants", () => {
  denied(() => policy.resolveCreateUserAccess("motorista", true, delegatedGrants, {}));
  denied(() => policy.resolveCreateUserAccess("rastreamento", true, delegatedGrants, { perfil: "rastreamento" }));
  denied(() => policy.resolveCreateUserAccess("rastreamento", true, delegatedGrants, { perfil: "admin" }));
  denied(() => policy.resolveCreateUserAccess("rastreamento", true, delegatedGrants, { screen_codes: ["monitoramento"] }));
  denied(() => policy.resolveCreateUserAccess("rastreamento", true, delegatedGrants, { permission_codes: ["config.edit"] }));
  denied(() => policy.resolveCreateUserAccess("rastreamento", true, delegatedGrants, { telas_acesso: ["monitoramento"] }));
});

test("Rastreamento não pode editar permissões ou status; ações sensíveis continuam exclusivas de admin", () => {
  assert.equal(policy.isAdminManagementActor("rastreamento", true), false);
  assert.equal(policy.isAdminManagementActor("rastreamento", false), false);
  assert.equal(policy.isAdminManagementActor("motorista", true), false);
  assert.equal(policy.isAdminManagementActor("admin", false), false);
  assert.equal(policy.isAdminManagementActor("admin", true), true);
});

test("Administrador mantém o contrato anterior de criação e pode continuar criando Rastreamento", () => {
  assert.equal(policy.canCreateMotoristForm("admin", true, adminGrants), true);
  assert.deepEqual(
    policy.resolveCreateUserAccess("admin", true, adminGrants, { perfil: "rastreamento", screen_codes: ["monitoramento"] }),
    { scope: "admin", profile: "rastreamento" },
  );
});

test("UI revela cadastro delegado somente com view/create e envia sempre perfil Motorista sem screen_codes", () => {
  const html = fs.readFileSync(path.join(__dirname, "../index.html"), "utf8");
  assert.match(html, /function canCreateMotoristAccount\(\).*motoristas\.view.*motoristas\.create/s);
  assert.match(html, /delegated=perfil\?\.perfil==='rastreamento'&&canCreateMotoristAccount\(\)/);
  assert.match(html, /profileField\?\.classList\.toggle\('hidden',delegated\)/);
  assert.match(html, /const chosenPerfil=delegated\?'motorista':mPerfil\.value/);
  assert.match(html, /if\(admin\)request\.screen_codes=screens/);
});

test("migration registra as duas auditorias, cria grants padrão e só concede execução à service_role", () => {
  const sql = fs.readFileSync(path.join(__dirname, "../supabase/migrations/20261217002452_global_driver_scoped_motorist_registration.sql"), "utf8");
  assert.match(sql, /perfil = 'rastreamento'[\s\S]*?ativo IS TRUE/);
  assert.match(sql, /global_driver_user_has_permission\(p_actor, 'motoristas\.view'\)/);
  assert.match(sql, /global_driver_user_has_permission\(p_actor, 'motoristas\.create'\)/);
  assert.match(sql, /'motorista'/);
  assert.match(sql, /INSERT INTO public\.global_driver_user_permissions/);
  assert.match(sql, /INSERT INTO public\.global_usuario_acessos_auditoria/);
  assert.match(sql, /INSERT INTO public\.global_driver_permission_audit/);
  assert.match(sql, /REVOKE ALL ON FUNCTION[\s\S]*FROM PUBLIC, anon, authenticated/);
  assert.match(sql, /GRANT EXECUTE ON FUNCTION[\s\S]*TO service_role/);
  assert.doesNotMatch(sql, /CREATE OR REPLACE FUNCTION public\.global_driver_create_profile_with_permissions/);
});

test("Motorista não recebe Dashboard nem Manifestos e Rotas, mas mantém a rota atribuída", () => {
  assert.equal(policy.DRIVER_DEFAULT_CODES.includes("dashboard.view"), false);
  assert.equal(policy.DRIVER_DEFAULT_CODES.includes("manifestos.view"), false);
  assert.equal(policy.DRIVER_DEFAULT_CODES.includes("rotaIntegrada.view"), true);

  const html = fs.readFileSync(path.join(__dirname, "../index.html"), "utf8");
  const uiDefaults = html.match(/const DRIVER_OPERATIONAL_DEFAULTS=\[([^\]]+)\]/)?.[1] || "";
  assert.doesNotMatch(uiDefaults, /dashboard\.view|manifestos\.view/);
  assert.match(uiDefaults, /rotaIntegrada\.view/);

  const manifestos = fs.readFileSync(path.join(__dirname, "../supabase/functions/global-manifestos/index.ts"), "utf8");
  assert.match(manifestos, /if \(op === "list" \|\| op === "get"\) \{\s*requirePermission\(profile, profile\.perfil === "motorista" \? "rotaIntegrada\.view" : "manifestos\.view"\);/);
  assert.match(manifestos, /if \(profile\.perfil !== "admin" && manifest\.motorista_id !== profile\.user_id\)/);
  assert.match(manifestos, /!\["released", "in_progress", "completed"\]\.includes\(manifest\.status\)/);

  const migration = fs.readFileSync(path.join(__dirname, "../supabase/migrations/20261217005227_restrict_motorist_dashboard_manifestos_screens.sql"), "utf8");
  assert.match(migration, /CREATE OR REPLACE FUNCTION public\.global_driver_user_has_permission/);
  assert.match(migration, /u\.perfil = 'motorista' AND p_permission_code = ANY\(ARRAY\[[\s\S]*?'rotaIntegrada\.view'/);
  assert.doesNotMatch(migration, /'dashboard\.view'|'manifestos\.view'/);
  assert.match(migration, /CREATE OR REPLACE FUNCTION public\.global_driver_create_motorist_for_operator/);
  assert.match(migration, /global_driver_validate_permission_codes\(v_codes\)/);
  assert.doesNotMatch(migration, /DELETE FROM public\.global_driver_user_permissions/);
});
