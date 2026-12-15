import { createClient } from "npm:@supabase/supabase-js@2";

const ALLOWED_ORIGINS = new Set([
  "https://williansss06-cpu.github.io",
  "http://localhost:5500",
  "http://127.0.0.1:5500",
]);
const ALLOWED_SCREENS = new Set(["monitoramento", "gdMonitor"]);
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
  const headers: Record<string, string> = { ...corsHeadersFor(req), "Content-Type": "application/json; charset=utf-8", "Cache-Control": "no-store" };
  return new Response(JSON.stringify(body), { status, headers });
}

function normalizeScreens(value: unknown): string[] | null {
  if (!Array.isArray(value) || value.some((item) => typeof item !== "string" || !ALLOWED_SCREENS.has(item))) return null;
  return [...new Set(value)];
}

async function authenticateAdmin(req: Request) {
  const url = Deno.env.get("SUPABASE_URL");
  const serviceKey = Deno.env.get("SUPABASE_SERVICE_ROLE_KEY");
  const publishableKey = Deno.env.get("SUPABASE_ANON_KEY");
  if (!url || !serviceKey || !publishableKey) throw Object.assign(new Error("Configuração indisponível"), { status: 503 });

  const token = req.headers.get("Authorization")?.replace(/^Bearer\s+/i, "");
  if (!token) throw Object.assign(new Error("Sessão obrigatória"), { status: 401 });

  const admin = createClient(url, serviceKey, { auth: { autoRefreshToken: false, persistSession: false } });
  const client = createClient(url, publishableKey, { auth: { autoRefreshToken: false, persistSession: false } });
  const { data: { user }, error: authError } = await client.auth.getUser(token);
  if (authError || !user) throw Object.assign(new Error("Sessão inválida"), { status: 401 });

  const { data: actor, error: actorError } = await admin.from("global_entrega_usuarios")
    .select("perfil,ativo").eq("user_id", user.id).maybeSingle();
  if (actorError || actor?.perfil !== "admin" || actor?.ativo !== true) {
    throw Object.assign(new Error("Acesso exclusivo ao administrador ativo"), { status: 403 });
  }
  return { admin, user };
}

Deno.serve(async (req: Request) => {
  if (req.method === "OPTIONS") return new Response(null, { status: 204, headers: corsHeadersFor(req) });
  if (req.method !== "POST") return response(req, { error: "Método não permitido" }, 405);
  if (!ALLOWED_ORIGINS.has(req.headers.get("Origin") || "")) return response(req, { error: "Origem não autorizada" }, 403);

  try {
    const { admin, user } = await authenticateAdmin(req);
    const body = await req.json();
    if (!body || typeof body !== "object" || Array.isArray(body)) return response(req, { error: "Solicitação inválida" }, 400);

    if (body.action === "update_screens") {
      const targetId = String(body.user_id || "");
      const screens = normalizeScreens(body.telas_acesso);
      if (!/^[0-9a-f]{8}-[0-9a-f]{4}-[1-8][0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/i.test(targetId) || !screens) {
        return response(req, { error: "Usuário ou permissões inválidos" }, 400);
      }
      const { error } = await admin.rpc("global_usuario_atualizar_telas_app", {
        p_ator: user.id,
        p_usuario: targetId,
        p_telas: screens,
      });
      if (error) return response(req, { error: error.message || "Não foi possível atualizar os acessos" }, 409);
      return response(req, { success: true, user_id: targetId, telas_acesso: screens });
    }

    if (body.action && body.action !== "create") return response(req, { error: "Ação inválida" }, 400);
    const nome = String(body.nome ?? body.name ?? "").trim();
    const email = String(body.email ?? "").trim().toLowerCase();
    const senha = String(body.senha ?? body.password ?? body.senha_inicial ?? "");
    const placa = String(body.placa ?? body.placa_padrao ?? "").trim().toUpperCase();
    const perfil = String(body.perfil || "motorista");
    const requestedScreens = normalizeScreens(body.telas_acesso ?? []);

    if (!nome || !email || !email.includes("@") || senha.length < 8) {
      return response(req, { error: "Informe nome, e-mail e senha de pelo menos 8 caracteres" }, 400);
    }
    if (!(["motorista", "rastreamento"] as string[]).includes(perfil)) {
      return response(req, { error: "Só é possível cadastrar perfil de motorista ou rastreamento" }, 400);
    }
    if (!requestedScreens) return response(req, { error: "Selecione apenas telas disponíveis" }, 400);
    const screens = perfil === "rastreamento" ? requestedScreens : [];
    if (perfil === "rastreamento" && screens.length === 0) {
      return response(req, { error: "Libere ao menos uma tela para o usuário de rastreamento" }, 400);
    }

    const { data: created, error: createError } = await admin.auth.admin.createUser({
      email,
      password: senha,
      email_confirm: true,
      user_metadata: { nome, perfil },
    });
    if (createError || !created.user) return response(req, { error: createError?.message || "Não foi possível criar a conta" }, 400);

    const { error: profileError } = await admin.rpc("global_usuario_criar_perfil_app", {
      p_ator: user.id,
      p_usuario: created.user.id,
      p_nome: nome,
      p_email: email,
      p_perfil: perfil,
      p_placa: perfil === "motorista" ? (placa || null) : null,
      p_telas: screens,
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
      success: true,
      ok: true,
      user_id: created.user.id,
      user: { id: created.user.id, email, nome, perfil, telas_acesso: screens },
    }, 201);
  } catch (error) {
    const status = Number((error as any)?.status) || 500;
    return response(req, { error: (error as Error)?.message || "Erro ao cadastrar usuário" }, status);
  }
});
