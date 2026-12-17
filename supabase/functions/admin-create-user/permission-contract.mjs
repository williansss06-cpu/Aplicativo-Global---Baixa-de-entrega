export const SCREEN_GRANTS = Object.freeze({
  dashboard: ["dashboard.view"],
  motoristas: ["motoristas.view"],
  nova: ["nova.view", "nova.create", "nova.geocode", "nova.import_pdf"],
  entregas: ["entregas.view", "entregas.complete", "entregas.upload_proof", "entregas.view_proof"],
  manifestos: ["manifestos.view", "manifestos.create", "manifestos.edit", "manifestos.import_pdf", "manifestos.release"],
  gdMonitor: ["gdMonitor.view", "gdMonitor.view_gps", "gdMonitor.view_history", "gdMonitor.send_message", "gdMonitor.read_messages"],
  monitoramento: ["monitoramento.view", "monitoramento.view_gps", "monitoramento.view_history"],
  config: ["config.view"],
});

export const MATRIX_MANAGED_CODES = new Set(Object.values(SCREEN_GRANTS).flat());

export const DRIVER_DEFAULT_CODES = Object.freeze([
  "dashboard.view",
  "entregas.view",
  "entregas.complete",
  "entregas.upload_proof",
  "entregas.view_proof",
  "manifestos.view",
  "rotaIntegrada.view",
  "rotaIntegrada.start",
  "rotaIntegrada.pause",
  "rotaIntegrada.complete",
  "rotaIntegrada.reorder",
  "rotaIntegrada.navigate",
  "rotaIntegrada.delivery_attempt",
  "rotaIntegrada.send_message",
  "rotaIntegrada.read_messages",
  "rotaIntegrada.track",
  "rotaIntegrada.receive_notifications",
]);

const LEGACY_SCREEN_GRANTS = Object.freeze({
  monitoramento: ["monitoramento.view", "monitoramento.view_gps"],
  gdMonitor: ["gdMonitor.view", "gdMonitor.view_gps", "gdMonitor.read_messages"],
});

export function parsePermissionCodes(value) {
  if (!Array.isArray(value) || value.length > 200 || value.some((item) => typeof item !== "string" || item.length > 120)) return null;
  return [...new Set(value)];
}

export function parseScreenCodes(value) {
  const screens = Object.keys(SCREEN_GRANTS);
  if (!Array.isArray(value) || value.length > screens.length || value.some((item) => typeof item !== "string" || !Object.hasOwn(SCREEN_GRANTS, item))) return null;
  return [...new Set(value)];
}

export function legacyScreensToPermissionCodes(value) {
  if (!Array.isArray(value) || value.length > Object.keys(LEGACY_SCREEN_GRANTS).length || value.some((item) => typeof item !== "string" || !Object.hasOwn(LEGACY_SCREEN_GRANTS, item))) return null;
  return [...new Set(value.flatMap((screen) => LEGACY_SCREEN_GRANTS[screen]))];
}

export function permissionCodesToScreenCodes(value) {
  const codes = parsePermissionCodes(value);
  if (!codes) return null;
  const grants = new Set(codes);
  return Object.keys(SCREEN_GRANTS).filter((screen) => SCREEN_GRANTS[screen].some((code) => grants.has(code)) && grants.has(`${screen}.view`));
}

export function expandScreenCodes(value) {
  const screens = parseScreenCodes(value);
  if (!screens) return null;
  return [...new Set(screens.flatMap((screen) => SCREEN_GRANTS[screen]))].sort();
}

export function legacyPermissionCodes(value, managedCodes = MATRIX_MANAGED_CODES) {
  const codes = parsePermissionCodes(value);
  if (!codes) return null;
  return codes.filter((code) => !managedCodes.has(code)).sort();
}

// Mirrors the DB RPC contract: matrix grants are replaced, existing grants outside
// the enabled matrix mapping remain untouched unless explicitly selected for revocation.
export function applyScreenMatrix(currentCodes, requestedScreenCodes, revokeLegacyCodes = null, managedCodes = MATRIX_MANAGED_CODES) {
  const current = parsePermissionCodes(currentCodes);
  const requested = expandScreenCodes(requestedScreenCodes);
  if (!current || !requested) throw new TypeError("Matriz ou permissões atuais inválidas");
  const currentSet = new Set(current);
  const legacy = current.filter((code) => !managedCodes.has(code));
  const revoked = revokeLegacyCodes === null ? [] : parsePermissionCodes(revokeLegacyCodes);
  if (!revoked) throw new TypeError("Lista de revogação legada inválida");
  const legacySet = new Set(legacy);
  if (revoked.some((code) => !legacySet.has(code))) throw new TypeError("Só grants legados atualmente existentes podem ser revogados");
  const revokedSet = new Set(revoked);
  return [...new Set([
    ...legacy.filter((code) => !revokedSet.has(code)),
    ...requested,
  ])].sort();
}

export function requestedActiveStatus(body) {
  if (typeof body?.ativo === "boolean") return body.ativo;
  if (typeof body?.active === "boolean") return body.active;
  if (body?.status === "active" || body?.status === "ativo") return true;
  if (body?.status === "inactive" || body?.status === "inativo") return false;
  return null;
}

export function isAdminManagementActor(profile, active) {
  return profile === "admin" && active === true;
}

export function canCreateMotoristForm(profile, active, permissions) {
  const grants = permissions instanceof Set ? permissions : new Set(permissions || []);
  return active === true && ["admin", "rastreamento"].includes(profile) &&
    grants.has("motoristas.view") && grants.has("motoristas.create") &&
    (profile !== "admin" || grants.has("motoristas.manage_permissions"));
}

export function resolveCreateUserAccess(profile, active, permissions, body) {
  const grants = permissions instanceof Set ? permissions : new Set(permissions || []);
  const deny = (message) => { throw Object.assign(new Error(message), { status: 403 }); };
  if (active !== true) deny("A conta não está ativa");

  if (profile === "admin") {
    for (const code of ["motoristas.view", "motoristas.create", "motoristas.manage_permissions"]) {
      if (!grants.has(code)) deny(`Permissão necessária: ${code}`);
    }
    const targetProfile = String(body?.perfil || "motorista");
    if (!["motorista", "rastreamento"].includes(targetProfile)) deny("Perfil de destino não autorizado");
    return { scope: "admin", profile: targetProfile };
  }

  if (profile !== "rastreamento") deny("Acesso exclusivo ao cadastro autorizado");
  for (const code of ["motoristas.view", "motoristas.create"]) {
    if (!grants.has(code)) deny(`Permissão necessária: ${code}`);
  }
  if (body?.perfil !== undefined && body.perfil !== "motorista") deny("Operador Rastreamento pode cadastrar somente Motoristas");
  for (const key of ["screen_codes", "permission_codes", "telas_acesso"]) {
    if (body?.[key] !== undefined && (!Array.isArray(body[key]) || body[key].length !== 0)) {
      deny("Operador Rastreamento não pode definir permissões para a conta criada");
    }
  }
  return { scope: "motorist_only", profile: "motorista", permissionCodes: [...DRIVER_DEFAULT_CODES] };
}
