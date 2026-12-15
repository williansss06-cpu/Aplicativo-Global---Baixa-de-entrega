import { createClient } from "npm:@supabase/supabase-js@2";

const ALLOWED_ORIGINS = new Set([
  "https://williansss06-cpu.github.io",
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

async function authenticateAdmin(req: Request) {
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
    .select("perfil,ativo").eq("user_id", user.id).maybeSingle();
  if (actorError || actor?.perfil !== "admin" || actor?.ativo !== true) {
    throw fail("Acesso exclusivo ao administrador ativo", 403);
  }
  const { data: rows, error: permissionsError } = await admin.from("global_driver_user_permissions")
    .select("permission_code").eq("user_id", user.id);
  if (permissionsError) throw fail("A matriz de permissões não está disponível", 503);
  const grantCodes = (rows || []).map((row: any) => String(row.permission_code));
  const { data: enabled, error: catalogError } = await admin.from("global_driver_permission_catalog")
    .select("permission_code").eq("enabled", true).in("permission_code", grantCodes.length ? grantCodes : ["__none__"]);
  if (catalogError) throw fail("Catálogo ativo de permissões indisponível", 503);
  return { admin, user, permissions: new Set<string>((enabled || []).map((row: any) => String(row.permission_code))) };
}
function requirePermission(permissions: Set<string>, code: string) {
  if (!permissions.has(code)) throw fail(`Permissão necessária: ${code}`, 403);
}
function parseCodes(value: unknown): string[] | null {
  if (!Array.isArray(value) || value.length > 200 || value.some((item) => typeof item !== "string" || item.length > 120)) return null;
  return [...new Set(value as string[])];
}
function legacyScreensToCodes(value: unknown): string[] | null {
  if (!Array.isArray(value) || value.some((item) => !["monitoramento", "gdMonitor"].includes(item))) return null;
  const permissions = new Set<string>();
  for (const screen of value as string[]) {
    if (screen === "monitoramento") ["monitoramento.view", "monitoramento.view_gps"].forEach((code) => permissions.add(code));
    if (screen === "gdMonitor") ["gdMonitor.view", "gdMonitor.view_gps", "gdMonitor.read_messages"].forEach((code) => permissions.add(code));
  }
  return [...permissions];
}

Deno.serve(async (req: Request) => {
  if (req.method === "OPTIONS") return new Response(null, { status: 204, headers: corsHeadersFor(req) });
  if (req.method !== "POST") return response(req, { error: "Método não permitido" }, 405);
  if (!ALLOWED_ORIGINS.has(req.headers.get("Origin") || "")) return response(req, { error: "Origem não autorizada" }, 403);

  try {
    const { admin, user, permissions } = await authenticateAdmin(req);
    const body = await req.json().catch(() => null);
    if (!body || typeof body !== "object" || Array.isArray(body)) return response(req, { error: "Solicitação inválida" }, 400);

    const action = String(body.action || "create");
    if (action === "update_permissions" || action === "update_screens") {
      requirePermission(permissions, "motoristas.view");
      requirePermission(permissions, "motoristas.manage_permissions");
      const targetId = String(body.user_id || "");
      if (!/^[0-9a-f]{8}-[0-9a-f]{4}-[1-8][0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/i.test(targetId)) {
        return response(req, { error: "Identificador de usuário inválido" }, 400);
      }
      const requested = action === "update_screens" ? legacyScreensToCodes(body.telas_acesso) : parseCodes(body.permission_codes);
      if (!requested) return response(req, { error: "Lista de permissões inválida" }, 400);
      const { error } = await admin.rpc("global_driver_replace_user_permissions", {
        p_actor: user.id, p_target: targetId, p_permission_codes: requested,
      });
      if (error) return response(req, { error: error.message || "Não foi possível atualizar as permissões" }, 409);
      return response(req, { success: true, user_id: targetId, permission_codes: requested });
    }

    if (action !== "create") return response(req, { error: "Ação inválida" }, 400);
    requirePermission(permissions, "motoristas.view");
    requirePermission(permissions, "motoristas.create");
    requirePermission(permissions, "motoristas.manage_permissions");
    const nome = String(body.nome ?? body.name ?? "").trim();
    const email = String(body.email ?? "").trim().toLowerCase();
    const senha = String(body.senha ?? body.password ?? body.senha_inicial ?? "");
    const placa = String(body.placa ?? body.placa_padrao ?? "").trim().toUpperCase();
    const perfil = String(body.perfil || "motorista");
    let permissionCodes = body.permission_codes === undefined
      ? legacyScreensToCodes(body.telas_acesso ?? [])
      : parseCodes(body.permission_codes);

    if (!nome || !/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(email) || senha.length < 8) {
      return response(req, { error: "Informe nome, e-mail válido e senha de pelo menos 8 caracteres" }, 400);
    }
    if (!( ["motorista", "rastreamento"] as string[]).includes(perfil)) {
      return response(req, { error: "Só é possível cadastrar perfil de motorista ou rastreamento" }, 400);
    }
    if (!permissionCodes) return response(req, { error: "Lista de permissões inválida" }, 400);

    const { data: created, error: createError } = await admin.auth.admin.createUser({
      email, password: senha, email_confirm: true, user_metadata: { nome, perfil },
    });
    if (createError || !created.user) return response(req, { error: createError?.message || "Não foi possível criar a conta" }, 400);

    const { error: profileError } = await admin.rpc("global_driver_create_profile_with_permissions", {
      p_actor: user.id,
      p_user: created.user.id,
      p_name: nome,
      p_email: email,
      p_profile: perfil,
      p_plate: perfil === "motorista" ? (placa || null) : null,
      p_permission_codes: permissionCodes,
    });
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
      success: true, ok: true, user_id: created.user.id,
      user: { id: created.user.id, email, nome, perfil, permission_codes: permissionCodes },
    }, 201);
  } catch (error) {
    const status = Number((error as any)?.status) || 500;
    const message = (error as Error)?.message || "Erro ao cadastrar usuário";
    return response(req, { error: status >= 500 && status !== 503 ? "Falha interna no gerenciamento de usuários" : message }, status);
  }
});
