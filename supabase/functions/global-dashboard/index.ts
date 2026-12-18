import { createClient } from "npm:@supabase/supabase-js@2.57.0";

const cors = {
  "Access-Control-Allow-Origin": "https://williansss06-cpu.github.io",
  "Access-Control-Allow-Headers": "authorization,apikey,content-type,x-client-info,x-supabase-api-version",
  "Access-Control-Allow-Methods": "POST,OPTIONS",
  "Content-Type": "application/json",
  "Cache-Control": "private, no-store",
};
const reply = (body: unknown, status = 200) => new Response(JSON.stringify(body), {status, headers: cors});
const recentFields = "id,numero_nf,destinatario,motorista_nome,created_at,entregue_em,status,confirmado";
const adminProofFields = ",recebedor_nome,cidade,uf,foto_path,foto_comprovante_path,assinatura_path";

Deno.serve(async (req: Request) => {
  if (req.method === "OPTIONS") return new Response(null, {status: 204, headers: cors});
  if (req.method !== "POST") return reply({error: "Método inválido"}, 405);
  try {
    const token = req.headers.get("Authorization")?.match(/^Bearer\s+(\S+)$/i)?.[1];
    if (!token) return reply({error: "Não autenticado"}, 401);
    const url = Deno.env.get("SUPABASE_URL");
    const key = Deno.env.get("SUPABASE_SERVICE_ROLE_KEY");
    const anon = Deno.env.get("SUPABASE_ANON_KEY");
    if (!url || !key || !anon) return reply({error: "Dashboard indisponível"}, 503);
    const db = createClient(url, key, {auth: {persistSession: false, autoRefreshToken: false}});
    const client = createClient(url, anon, {auth: {persistSession: false, autoRefreshToken: false}});
    const {data: auth, error: authError} = await client.auth.getUser(token);
    if (authError || !auth?.user) return reply({error: "Sessão inválida"}, 401);
    const {data: profile, error: profileError} = await db.from("global_entrega_usuarios")
      .select("perfil,ativo").eq("user_id", auth.user.id).single();
    if (profileError || profile?.ativo !== true || !["admin","rastreamento"].includes(profile.perfil))
      return reply({error: "Acesso negado"}, 403);
    const {data: allowed, error: permissionError} = await db.rpc("global_driver_user_has_permission", {
      p_user_id: auth.user.id, p_permission_code: "dashboard.view"
    });
    if (permissionError || allowed !== true) return reply({error: "Dashboard não autorizado"}, 403);

    // Contagens no banco e apenas os oito registros exibidos, sem consultar a tabela inteira.
    // Preserva a referência UTC da contagem anterior para todos os perfis.
    const start = new Date();
    start.setUTCHours(0,0,0,0);
    const end = new Date(start.getTime() + 86400000);
    const countDeliveries = () => db.from("global_entregas").select("id", {count: "exact", head: true});
    const [total, activeDrivers, today, gps, recent] = await Promise.all([
      countDeliveries(),
      db.from("global_entrega_usuarios").select("user_id", {count:"exact", head:true}).eq("perfil","motorista").eq("ativo",true),
      countDeliveries().gte("entregue_em", start.toISOString()).lt("entregue_em", end.toISOString()),
      countDeliveries().not("latitude","is",null),
      db.from("global_entregas").select(recentFields + (profile.perfil === "admin" ? adminProofFields : ""))
        .order("created_at",{ascending:false}).order("id",{ascending:false}).limit(8),
    ]);
    const counts = [total,activeDrivers,today,gps];
    if ([...counts,recent].some(result => result.error) || counts.some(result => !Number.isInteger(result.count)) || !Array.isArray(recent.data))
      return reply({error: "Não foi possível consultar o Dashboard"}, 503);
    return reply({
      entregas: total.count, motoristas: activeDrivers.count,
      comprovantes_hoje: today.count, com_gps: gps.count, recentes: recent.data
    });
  } catch {
    return reply({error: "Não foi possível consultar o Dashboard"}, 503);
  }
});
