import { createClient } from "npm:@supabase/supabase-js@2.57.0";

const cors = {
  "Access-Control-Allow-Origin": "https://williansss06-cpu.github.io",
  "Access-Control-Allow-Headers": "authorization,apikey,content-type,x-client-info,x-supabase-api-version",
  "Access-Control-Allow-Methods": "POST,OPTIONS",
  "Content-Type": "application/json",
  "Cache-Control": "no-store",
};
const out = (body: unknown, status = 200) => new Response(JSON.stringify(body), { status, headers: cors });
const isUuid = (value: unknown): value is string => typeof value === "string" && /^[0-9a-f]{8}-[0-9a-f]{4}-[1-8][0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/i.test(value);

Deno.serve(async (req) => {
  if (req.method === "OPTIONS") return new Response(null, { status: 204, headers: cors });
  if (req.method !== "POST") return out({ error: "Método inválido" }, 405);
  try {
    const jwt = req.headers.get("Authorization")?.replace(/^Bearer\s+/i, "");
    if (!jwt) return out({ error: "Sessão necessária" }, 401);
    const url = Deno.env.get("SUPABASE_URL");
    const service = Deno.env.get("SUPABASE_SERVICE_ROLE_KEY");
    if (!url || !service) return out({ error: "Backend não configurado" }, 503);
    const admin = createClient(url, service, { auth: { persistSession: false, autoRefreshToken: false } });
    const { data: authData, error: authError } = await admin.auth.getUser(jwt);
    const user = authData.user;
    if (authError || !user) return out({ error: "Sessão inválida" }, 401);

    const { data: profile, error: profileError } = await admin.from("global_entrega_usuarios")
      .select("user_id,perfil,ativo").eq("user_id", user.id).maybeSingle();
    if (profileError || profile?.ativo !== true || profile.perfil !== "admin") {
      return out({ error: "Somente administrador ativo pode limpar uma baixa" }, 403);
    }
    const { data: allowed, error: grantError } = await admin.rpc("global_driver_user_has_permission", {
      p_user_id: user.id, p_permission_code: "entregas.delete",
    });
    if (grantError || allowed !== true) {
      return out({ error: "Permissão para excluir/limpar baixa não concedida" }, 403);
    }

    const body = await req.json().catch(() => ({}));
    if (!isUuid(body.entrega_id) || body.confirmacao !== "LIMPAR") return out({ error: "Confirmação inválida" }, 400);
    const { data: delivery, error: findError } = await admin.from("global_entregas")
      .select("id,motorista_id,numero_nf,status,confirmado,foto_path,foto_comprovante_path,assinatura_path")
      .eq("id", body.entrega_id).maybeSingle();
    if (findError || !delivery) return out({ error: "Entrega não encontrada" }, 404);
    if (delivery.status !== "entregue" && delivery.confirmado !== true) {
      return out({ error: "Esta entrega não possui baixa concluída" }, 409);
    }

    const { error: updateError } = await admin.from("global_entregas").update({
      recebedor_nome: null,
      recebedor_documento: null,
      recebedor_funcao: null,
      observacoes: null,
      latitude: null,
      longitude: null,
      precisao_gps: null,
      foto_path: null,
      foto_comprovante_path: null,
      assinatura_path: null,
      confirmado: false,
      entregue_em: null,
      status: "pendente",
    }).eq("id", delivery.id);
    if (updateError) return out({ error: "Não foi possível limpar a baixa" }, 500);

    const prefix = `${delivery.motorista_id}/${delivery.id}/`;
    const storedPaths = [delivery.foto_path, delivery.foto_comprovante_path, delivery.assinatura_path]
      .filter((path): path is string => typeof path === "string" && path.length > 0);
    const files = storedPaths.filter((path) => path.startsWith(prefix) && !path.slice(prefix.length).includes("/") && path.slice(prefix.length) !== "" && path.slice(prefix.length) !== "." && path.slice(prefix.length) !== "..");
    let aviso: string | null = storedPaths.length !== files.length
      ? "Dados da baixa removidos, mas um ou mais caminhos de arquivo estavam fora da pasta da entrega e não foram apagados automaticamente. Solicite revisão do Storage."
      : null;
    if (files.length) {
      const { error: removeError } = await admin.storage.from("global-entregas").remove(files);
      if (removeError) aviso = "Dados da baixa removidos, mas a exclusão dos arquivos falhou. Solicite revisão do Storage.";
    }
    return out({ ok: true, numero_nf: delivery.numero_nf, aviso });
  } catch {
    return out({ error: "Falha ao limpar baixa" }, 500);
  }
});
