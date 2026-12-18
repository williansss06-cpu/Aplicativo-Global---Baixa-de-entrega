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
const delegatedClearEnabled = true; // Owner approved all three actions for authorized screens.
const adminProofFields = ",recebedor_nome,cidade,uf,foto_path,foto_comprovante_path,assinatura_path";

const validId = (x: unknown): x is string => typeof x === "string" && /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i.test(x);
function safePath(path: unknown, delivery: any): path is string {
  const prefix = `${delivery.motorista_id}/${delivery.id}/`;
  if (typeof path !== "string" || !path.startsWith(prefix)) return false;
  const filename = path.slice(prefix.length);
  return !!filename && filename !== "." && filename !== ".." && /^[a-zA-Z0-9._-]+$/.test(filename);
}
function filename(label: string, delivery: any, path: string) {
  const ext = path.split(".").pop() || "";
  const safeExt = /^(jpe?g|png|webp|heic)$/i.test(ext) ? ext : "jpg";
  return `${label}_NF_${String(delivery.numero_nf || delivery.id).replace(/[^a-zA-Z0-9._-]/g,"_")}.${safeExt}`;
}

async function authorizedAction(db: any, userId: string, profile: any, body: any) {
  const {action, screen, entrega_id: id} = body;
  if (!["evidence","download","clear"].includes(action) || !["dashboard","entregas"].includes(screen) || !validId(id))
    return reply({error: "Solicitação inválida"},400);
  if (profile.perfil !== "rastreamento") return reply({error:"Ação não autorizada"},403);
  if (action === "clear" && (!delegatedClearEnabled || body.confirmacao !== "LIMPAR"))
    return reply({error: "Limpeza não autorizada ou sem confirmação"},403);
  const permission = screen === "dashboard" ? "dashboard.view" : "entregas.view";
  const {data: allowed,error: grantError} = await db.rpc("global_driver_user_has_permission",{p_user_id:userId,p_permission_code:permission});
  if (grantError || allowed !== true) return reply({error: "Acesso não autorizado"},403);
  if (screen === "dashboard") {
    const recent = await db.from("global_entregas").select("id").order("created_at",{ascending:false}).order("id",{ascending:false}).limit(8);
    if (recent.error) return reply({error:"Consulta indisponível"},503);
    if (!recent.data?.some((row: any) => row.id === id)) return reply({error:"Entrega fora do Dashboard"},403);
  }
  const {data: delivery,error: findError} = await db.from("global_entregas")
    .select(recentFields + adminProofFields + ",motorista_id").eq("id",id).maybeSingle();
  if (findError || !delivery) return reply({error: "Entrega não encontrada"},404);
  if (delivery.status !== "entregue" && delivery.confirmado !== true) return reply({error:"Entrega ainda sem baixa"},409);

  if (action === "clear") {
    if (!Object.hasOwn(body,"expected_entregue_em") || body.expected_entregue_em !== delivery.entregue_em)
      return reply({error:"Baixa alterada; recarregue a tela antes de confirmar"},409);
    // Compare-and-set guards against clearing a different completion after a concurrent change.
    let q = db.from("global_entregas").update({
      recebedor_nome:null,recebedor_documento:null,recebedor_funcao:null,observacoes:null,
      latitude:null,longitude:null,precisao_gps:null,foto_path:null,foto_comprovante_path:null,
      assinatura_path:null,confirmado:false,entregue_em:null,status:"pendente"
    }).eq("id",id);
    for (const field of ["status","confirmado","entregue_em","motorista_id","foto_path","foto_comprovante_path","assinatura_path"])
      q = delivery[field] === null ? q.is(field,null) : q.eq(field,delivery[field]);
    const {data:updated,error:updateError} = await q.select("id").maybeSingle();
    if (updateError) return reply({error:"Não foi possível limpar a baixa"},500);
    if (!updated) return reply({error:"Entrega alterada; recarregue a tela antes de tentar novamente"},409);
    const paths = [delivery.foto_path,delivery.foto_comprovante_path,delivery.assinatura_path].filter(Boolean);
    const files = [...new Set(paths.filter(path => safePath(path,delivery)))];
    let aviso = files.length !== new Set(paths).size ? "Baixa limpa; arquivo fora da pasta da entrega exige revisão do Storage." : null;
    if (files.length) {
      const {error} = await db.storage.from("global-entregas").remove(files);
      if (error) aviso = "Baixa limpa; falha na exclusão dos arquivos. Solicite revisão do Storage.";
    }
    console.info(JSON.stringify({event:"delivery_clear",actor:userId,delivery:id,screen,at:new Date().toISOString(),storage_pending:!!aviso}));
    return reply({ok:true,aviso});
  }

  // Only database-linked files inside this delivery's private folder can be signed.
  // Never accept a path, role, user identifier or filename from the HTTP request.
  const storage = db.storage.from("global-entregas");
  const sign = async (path: unknown,label: string,downloadOnly=false) => {
    if (!safePath(path,delivery)) return null;
    const name = filename(label,delivery,path);
    const download = await storage.createSignedUrl(path,300,{download:name});
    if (downloadOnly) return {download_url:download.error?null:download.data?.signedUrl||null,filename:name};
    const view = await storage.createSignedUrl(path,300);
    return {view_url:view.error?null:view.data?.signedUrl||null,download_url:download.error?null:download.data?.signedUrl||null,filename:name};
  };
  if (action === "download") {
    const result = await sign(delivery.foto_comprovante_path,"comprovante",true);
    if (!result?.download_url) return reply({error:"Comprovante não disponível"},404);
    return reply(result);
  }
  const [foto,comprovante,assinatura] = await Promise.all([
    sign(delivery.foto_path,"foto_local"),sign(delivery.foto_comprovante_path,"comprovante"),sign(delivery.assinatura_path,"assinatura_historica")
  ]);
  const {foto_path,foto_comprovante_path,assinatura_path,motorista_id,...info} = delivery;
  return reply({info, evidencias:{foto,comprovante,assinatura}});
}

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
    const body = await req.json().catch(() => null);
    if (!body || typeof body !== "object" || Array.isArray(body)) return reply({error:"Solicitação inválida"},400);
    if (body.action && body.action !== "summary") return await authorizedAction(db,auth.user.id,profile,body);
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
      db.from("global_entregas").select(recentFields + (profile.perfil === "admin" ? adminProofFields : ",foto_comprovante_path,motorista_id"))
        .order("created_at",{ascending:false}).order("id",{ascending:false}).limit(8),
    ]);
    const counts = [total,activeDrivers,today,gps];
    if ([...counts,recent].some(result => result.error) || counts.some(result => !Number.isInteger(result.count)) || !Array.isArray(recent.data))
      return reply({error: "Não foi possível consultar o Dashboard"}, 503);
    return reply({
      entregas: total.count, motoristas: activeDrivers.count,
      comprovantes_hoje: today.count, com_gps: gps.count,
      recentes: profile.perfil === "admin" ? recent.data : recent.data.map((row: any) => {
        const {foto_comprovante_path,motorista_id,...info} = row;
        return {...info,has_comprovante:safePath(foto_comprovante_path,row)};
      }),
      pode_limpar: profile.perfil === "rastreamento" && delegatedClearEnabled
    });
  } catch {
    return reply({error: "Não foi possível consultar o Dashboard"}, 503);
  }
});
