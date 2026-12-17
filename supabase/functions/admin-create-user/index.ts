import { createClient } from "npm:@supabase/supabase-js@2";
import {
  DRIVER_DEFAULT_CODES,
  expandScreenCodes,
  legacyPermissionCodes,
  legacyScreensToPermissionCodes,
  isAdminManagementActor,
  parsePermissionCodes,
  parseScreenCodes,
  permissionCodesToScreenCodes,
  requestedActiveStatus,
  resolveCreateUserAccess,
} from "./permission-contract.mjs";

const ALLOWED_ORIGINS = new Set([
  "https://williansss06-cpu.github.io",
  "http://127.0.0.1:5500",
  "capacitor://localhost",
  "ionic://localhost",
  "https://localhost",
  "http://localhost",
  "http://localhost:5500",
  "http://127.0.0.1:5500",
]);
const corsHeaders = {
  "Access-Control-Allow-Headers": "authorization, x-client-info, apikey, content-type, x-supabase-api-version",
  "Access-Control-Allow-Methods": "POST, OPTIONS",
  "Access-Control-Max-Age": "86400",
  "Vary": "Origin",
};

function corsHeadersFor(req: Request) {
  const headers: Record<string, string> = { ...corsHeaders };
  const origin = req.headers.get("Origin") || "";
  if (ALLOWED_ORIGINS.has(origin)) headers["Access-Control-Allow-Origin"] = origin;
  return headers;
}
function response(req: Request, body: unknown, status = 200) {
  return new Response(JSON.stringify(body), {
    status,
    headers: { ...corsHeadersFor(req), "Content-Type": "application/json; charset=utf-8", "Cache-Control": "no-store" },
  });
}
function fail(message: string, status = 400) { return Object.assign(new Error(message), { status }); }
function uuid(value: unknown): value is string {
  return typeof value === "string" && /^[0-9a-f]{8}-[0-9a-f]{4}-[1-8][0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/i.test(value);
}

async function authenticateActor(req: Request) {
  const url = Deno.env.get("SUPABASE_URL");
  const serviceKey = Deno.env.get("SUPABASE_SERVICE_ROLE_KEY");
  const publishableKey = Deno.env.get("SUPABASE_ANON_KEY");
  if (!url || !serviceKey || !publishableKey) throw fail("Configuração indisponível", 503);
  const token = req.headers.get("Authorization")?.replace(/^Bearer\s+/i, "");
  if (!token) throw fail("Sessão obrigatória", 401);

  const admin = createClient(url, serviceKey, { auth: { autoRefreshToken: false, persistSession: false } });
  const client = createClient(url, publishableKey, { auth: { autoRefreshToken: false, persistSession: false } });
  const { data: { user }, error: authError } = await client.auth.getUser(token);
  if (authError || !user) throw fail("Sessão inválida", 401);
  const { data: actor, error: actorError } = await admin.from("global_entrega_usuarios")
    .select("user_id,perfil,ativo").eq("user_id", user.id).maybeSingle();
  if (actorError || !actor || actor.ativo !== true || !["admin", "rastreamento"].includes(actor.perfil)) {
    throw fail("Perfil ativo não autorizado", 403);
  }
  const { data: enabled, error: catalogError } = await admin.from("global_driver_permission_catalog")
    .select("permission_code").eq("enabled", true);
  if (catalogError) throw fail("Catálogo ativo de permissões indisponível", 503);
  const activeCatalogCodes = new Set<string>((enabled || []).map((row: any) => String(row.permission_code)));
  let permissions = activeCatalogCodes;
  if (actor.perfil !== "admin") {
    const { data: grants, error: grantsError } = await admin.from("global_driver_user_permissions")
      .select("permission_code").eq("user_id", user.id);
    if (grantsError) throw fail("Matriz de permissões indisponível", 503);
    permissions = new Set<string>((grants || []).map((row: any) => String(row.permission_code))
      .filter((code: string) => activeCatalogCodes.has(code)));
  }
  return { admin, user, actor, permissions, activeCatalogCodes };
}
function requirePermission(permissions: Set<string>, code: string) {
  if (!permissions.has(code)) throw fail(`Permissão necessária: ${code}`, 403);
}
function requireAdmin(actor: any) {
  if (!isAdminManagementActor(actor?.perfil, actor?.ativo)) throw fail("Ação exclusiva ao administrador ativo", 403);
}

async function readEffectivePermissions(admin: any, targetId: string) {
  const { data, error } = await admin.from("global_driver_user_permissions")
    .select("permission_code").eq("user_id", targetId);
  if (error) throw fail("Não foi possível confirmar os acessos salvos", 503);
  return [...new Set((data || []).map((row: any) => String(row.permission_code)))].sort();
}

Deno.serve(async (req: Request) => {
  if (req.method === "OPTIONS") return new Response(null, { status: 204, headers: corsHeadersFor(req) });
  if (req.method !== "POST") return response(req, { error: "Método não permitido" }, 405);
  if (!ALLOWED_ORIGINS.has(req.headers.get("Origin") || "")) return response(req, { error: "Origem não autorizada" }, 403);

  try {
    const { admin, user, actor, permissions, activeCatalogCodes } = await authenticateActor(req);
    const body = await req.json().catch(() => null);
    if (!body || typeof body !== "object" || Array.isArray(body)) return response(req, { error: "Solicitação inválida" }, 400);

    const action = String(body.action || "create");
    if (action === "update_permissions" || action === "update_screens") {
      requireAdmin(actor);
      requirePermission(permissions, "motoristas.view");
      requirePermission(permissions, "motoristas.manage_permissions");
      const targetId = String(body.user_id || "");
      if (!uuid(targetId)) return response(req, { error: "Identificador de usuário inválido" }, 400);

      let requestedScreens: string[] | null = null;
      let requestedPermissions: string[] | null = null;
      if (body.screen_codes !== undefined) {
        requestedScreens = parseScreenCodes(body.screen_codes);
        requestedPermissions = requestedScreens ? expandScreenCodes(requestedScreens) : null;
      } else if (action === "update_screens") {
        requestedPermissions = legacyScreensToPermissionCodes(body.telas_acesso);
        requestedScreens = requestedPermissions ? permissionCodesToScreenCodes(requestedPermissions) : null;
      } else {
        // v6/legacy clients send exact permission_codes; do not convert them to a broader screen grant.
        requestedPermissions = parsePermissionCodes(body.permission_codes);
        requestedScreens = requestedPermissions ? permissionCodesToScreenCodes(requestedPermissions) : null;
      }
      if (!requestedPermissions) return response(req, { error: "Lista de telas ou permissões inválida" }, 400);

      const { data: target, error: targetError } = await admin.from("global_entrega_usuarios")
        .select("perfil").eq("user_id", targetId).maybeSingle();
      if (targetError) throw fail("Não foi possível consultar o perfil de destino", 503);
      if (!target) return response(req, { error: "Usuário de destino não encontrado" }, 404);
      if (target.perfil === "admin") return response(req, { error: "O acesso do administrador é automático e não pode ser editado por tela" }, 409);
      if (target.perfil === "motorista") return response(req, { error: "O acesso do Motorista é automático e não pode ser editado por tela" }, 409);

      const revokeLegacyCodes = body.revoke_legacy_codes === undefined
        ? null
        : parsePermissionCodes(body.revoke_legacy_codes);
      if (body.revoke_legacy_codes !== undefined && (!revokeLegacyCodes || body.screen_codes === undefined)) {
        return response(req, { error: "A revogação explícita de grants legados exige a nova matriz por tela" }, 400);
      }
      const rpcArgs: Record<string, unknown> = {
        p_actor: user.id,
        p_target: targetId,
        p_permission_codes: requestedPermissions,
      };
      if (revokeLegacyCodes !== null) rpcArgs.p_revoke_legacy_codes = revokeLegacyCodes;
      const { error } = await admin.rpc("global_driver_replace_user_permissions", rpcArgs);
      if (error) return response(req, { error: error.message || "Não foi possível atualizar os acessos" }, 409);
      const effectivePermissions = await readEffectivePermissions(admin, targetId);
      return response(req, {
        success: true,
        user_id: targetId,
        screen_codes: requestedScreens || permissionCodesToScreenCodes(effectivePermissions) || [],
        permission_codes: effectivePermissions,
        legacy_permission_codes: legacyPermissionCodes(effectivePermissions),
      });
    }

    if (action === "set_status") {
      requireAdmin(actor);
      requirePermission(permissions, "motoristas.view");
      requirePermission(permissions, "motoristas.manage_permissions");
      const targetId = String(body.user_id || "");
      if (!uuid(targetId)) return response(req, { error: "Identificador de usuário inválido" }, 400);
      const active = requestedActiveStatus(body);
      if (active === null) return response(req, { error: "Status inválido" }, 400);
      const { data, error } = await admin.rpc("global_driver_set_user_status", {
        p_actor: user.id, p_target: targetId, p_active: active,
      });
      if (error) return response(req, { error: error.message || "Não foi possível alterar o status da conta" }, 409);
      return response(req, { success: true, user_id: targetId, ativo: data === true });
    }

    if (action !== "create") return response(req, { error: "Ação inválida" }, 400);
    const createAccess = resolveCreateUserAccess(actor.perfil, actor.ativo, permissions, body);
    const nome = String(body.nome ?? body.name ?? "").trim();
    const email = String(body.email ?? "").trim().toLowerCase();
    const senha = String(body.senha ?? body.password ?? body.senha_inicial ?? "");
    const placa = String(body.placa ?? body.placa_padrao ?? "").trim().toUpperCase();
    const perfil = createAccess.profile;
    if (!nome || !/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(email) || senha.length < 8) {
      return response(req, { error: "Informe nome, e-mail válido e senha de pelo menos 8 caracteres" }, 400);
    }
    if (!( ["motorista", "rastreamento"] as string[]).includes(perfil)) {
      return response(req, { error: "Só é possível cadastrar perfil de motorista ou rastreamento" }, 400);
    }

    let requestedScreens: string[] = [];
    let permissionCodes: string[];
    if (perfil === "motorista") {
      if (body.screen_codes !== undefined && (!parseScreenCodes(body.screen_codes) || body.screen_codes.length !== 0)) {
        return response(req, { error: "Motorista recebe permissões operacionais automáticas; não envie matriz de telas" }, 400);
      }
      if (DRIVER_DEFAULT_CODES.some((code) => !activeCatalogCodes.has(code))) {
        return response(req, { error: "O catálogo ativo não contém todos os acessos operacionais do Motorista" }, 503);
      }
      permissionCodes = createAccess.scope === "motorist_only"
        ? [...(createAccess.permissionCodes || DRIVER_DEFAULT_CODES)]
        : [...DRIVER_DEFAULT_CODES];
    } else if (body.screen_codes !== undefined) {
      const screens = parseScreenCodes(body.screen_codes);
      const expanded = screens ? expandScreenCodes(screens) : null;
      if (!screens || !expanded) return response(req, { error: "Lista de telas inválida" }, 400);
      requestedScreens = screens;
      permissionCodes = expanded;
    } else if (body.permission_codes !== undefined) {
      // Preserve the exact legacy creation contract; only the new screen_codes contract expands a screen.
      const legacyCodes = parsePermissionCodes(body.permission_codes);
      if (!legacyCodes) return response(req, { error: "Lista de permissões inválida" }, 400);
      permissionCodes = legacyCodes;
      requestedScreens = permissionCodesToScreenCodes(legacyCodes) || [];
    } else {
      const legacyCodes = legacyScreensToPermissionCodes(body.telas_acesso ?? []);
      if (!legacyCodes) return response(req, { error: "Lista de telas legadas inválida" }, 400);
      permissionCodes = legacyCodes;
      requestedScreens = permissionCodesToScreenCodes(legacyCodes) || [];
    }

    const { data: created, error: createError } = await admin.auth.admin.createUser({
      email, password: senha, email_confirm: true, user_metadata: { nome, perfil },
    });
    if (createError || !created.user) return response(req, { error: createError?.message || "Não foi possível criar a conta" }, 400);

    const rpcName = createAccess.scope === "motorist_only"
      ? "global_driver_create_motorist_for_operator"
      : "global_driver_create_profile_with_permissions";
    const rpcArgs = createAccess.scope === "motorist_only"
      ? { p_actor: user.id, p_user: created.user.id, p_name: nome, p_email: email, p_plate: placa || null }
      : { p_actor: user.id, p_user: created.user.id, p_name: nome, p_email: email, p_profile: perfil,
        p_plate: perfil === "motorista" ? (placa || null) : null, p_permission_codes: permissionCodes };
    const { error: profileError } = await admin.rpc(rpcName, rpcArgs);
    if (profileError) {
      const { error: cleanupError } = await admin.auth.admin.deleteUser(created.user.id);
      if (cleanupError) {
        console.error("[admin-create-user] profile rollback failed", { userId: created.user.id, error: cleanupError.message });
        return response(req, {
          error: "O perfil não foi gravado e a conta Auth não pôde ser removida automaticamente. Não repita com o mesmo e-mail até a reconciliação administrativa.",
          recovery_required: true,
        }, 500);
      }
      return response(req, { error: profileError.message || "Não foi possível vincular o perfil. O cadastro foi revertido." }, 409);
    }

    return response(req, {
      success: true,
      ok: true,
      user_id: created.user.id,
      user: { id: created.user.id, email, nome, perfil, permission_codes: permissionCodes,
        screen_codes: perfil === "motorista" ? [] : requestedScreens },
    }, 201);
  } catch (error) {
    const status = Number((error as any)?.status) || 500;
    const message = (error as Error)?.message || "Erro ao cadastrar usuário";
    return response(req, { error: status >= 500 && status !== 503 ? "Falha interna no gerenciamento de usuários" : message }, status);
  }
});
