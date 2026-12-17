import { createClient } from "npm:@supabase/supabase-js@2.57.0";
// @ts-ignore O arquivo é compartilhado de forma idêntica com o núcleo usado no navegador.
import "./global-driver-core.js";

const CORE = (globalThis as any).GlobalDriverCore;
const MAX_PDF_BYTES = 20 * 1024 * 1024;
const DRIVER_DEFAULT_CODES = [
  "dashboard.view","entregas.view","entregas.complete","entregas.upload_proof","entregas.view_proof",
  "manifestos.view","rotaIntegrada.view","rotaIntegrada.start","rotaIntegrada.pause","rotaIntegrada.complete",
  "rotaIntegrada.reorder","rotaIntegrada.navigate","rotaIntegrada.delivery_attempt","rotaIntegrada.send_message",
  "rotaIntegrada.read_messages","rotaIntegrada.track","rotaIntegrada.receive_notifications",
];
const PROJECT_URL = Deno.env.get("SUPABASE_URL") || "";
const ALLOWED_ORIGINS = new Set([
  "https://williansss06-cpu.github.io",
  "http://127.0.0.1:5500",
  "http://localhost:4173",
  "http://127.0.0.1:4173",
  "capacitor://localhost",
  "ionic://localhost",
  "https://localhost",
  "http://localhost",
  "http://localhost:5500",
  "http://127.0.0.1:5500",
  "http://localhost:4173",
  "http://127.0.0.1:4173",
]);

function response(req: Request, body: unknown, status = 200) {
  const origin = req.headers.get("Origin") || "";
  const headers: Record<string, string> = {
    "Access-Control-Allow-Headers": "authorization,apikey,content-type,x-client-info,x-supabase-api-version",
    "Access-Control-Allow-Methods": "POST,OPTIONS",
    "Access-Control-Max-Age": "86400",
    "Content-Type": "application/json; charset=utf-8",
    "Cache-Control": "no-store",
    "Vary": "Origin",
  };
  if (ALLOWED_ORIGINS.has(origin)) headers["Access-Control-Allow-Origin"] = origin;
  return new Response(status === 204 ? null : JSON.stringify(body), { status, headers });
}

function fail(message: string, status = 400) {
  return { error: message, status };
}

function uuid(value: unknown): value is string {
  return typeof value === "string" && /^[0-9a-f]{8}-[0-9a-f]{4}-[1-8][0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/i.test(value);
}

function hashHex(buffer: ArrayBuffer) {
  return [...new Uint8Array(buffer)].map((x) => x.toString(16).padStart(2, "0")).join("");
}


// Push is deliberately opt-in on the server. Never put a service account key in the app or repository.
// The notification payload has no message content, recipient name, address or fiscal data.
function pushBase64Url(bytes: Uint8Array) {
  return btoa(String.fromCharCode(...bytes)).replace(/=/g, "").replace(/\+/g, "-").replace(/\//g, "_");
}
let pushAccessCache: {project: string; client: string; access: string; expires: number} | null = null;
async function firebasePushCredential() {
  const raw = Deno.env.get("GLOBAL_DRIVER_FCM_SERVICE_ACCOUNT_JSON") || "";
  const account = JSON.parse(raw);
  const project = String(account.project_id || "");
  const client = String(account.client_email || "");
  if (!/^[a-z][a-z0-9-]{4,62}$/.test(project) || !client.endsWith(".gserviceaccount.com") || typeof account.private_key !== "string") {
    throw new Error("invalid FCM service account configuration");
  }
  const now = Math.floor(Date.now() / 1000);
  if (pushAccessCache?.project === project && pushAccessCache.client === client && pushAccessCache.expires > now + 60) {
    return {project, access:pushAccessCache.access};
  }
  const enc = new TextEncoder();
  const claims = {iss:client, scope:"https://www.googleapis.com/auth/firebase.messaging", aud:"https://oauth2.googleapis.com/token", iat:now, exp:now+300};
  const input = pushBase64Url(enc.encode(JSON.stringify({alg:"RS256",typ:"JWT"}))) + "." + pushBase64Url(enc.encode(JSON.stringify(claims)));
  const key = Uint8Array.from(atob(account.private_key.replace(/-----BEGIN PRIVATE KEY-----|-----END PRIVATE KEY-----|\s/g,"")), (c) => c.charCodeAt(0));
  const cryptoKey = await crypto.subtle.importKey("pkcs8", key, {name:"RSASSA-PKCS1-v1_5",hash:"SHA-256"}, false, ["sign"]);
  const signed = new Uint8Array(await crypto.subtle.sign("RSASSA-PKCS1-v1_5", cryptoKey, enc.encode(input)));
  const tokenResponse = await fetch("https://oauth2.googleapis.com/token", {
    method:"POST", headers:{"Content-Type":"application/x-www-form-urlencoded"},
    body:new URLSearchParams({grant_type:"urn:ietf:params:oauth:grant-type:jwt-bearer",assertion:input+"."+pushBase64Url(signed)}),
    signal:AbortSignal.timeout(7000),
  });
  if (!tokenResponse.ok) throw new Error("FCM authentication unavailable: "+tokenResponse.status);
  const result = await tokenResponse.json();
  if (typeof result.access_token !== "string" || !result.access_token) throw new Error("FCM authentication response invalid");
  pushAccessCache = {project, client, access:result.access_token, expires:now+Math.min(Number(result.expires_in)||300,3600)};
  return {project, access:result.access_token};
}
async function notifyAssignedDriver(db: any, manifestId: string, event: "message" | "released", messageId?: string) {
  if (!uuid(manifestId) || (event === "message" && !uuid(messageId))) return;
  // Recheck current assignment, active state and permission independently of the sender.
  const {data:manifest,error:manifestError}=await db.from("global_manifestos").select("id,motorista_id,status")
    .eq("id",manifestId).in("status",["released","in_progress"]).maybeSingle();
  if(manifestError || !manifest || !uuid(manifest.motorista_id)) return;
  const driverId=manifest.motorista_id;
  if(event==="message"){
    const {data:m,error}=await db.from("global_manifesto_mensagens").select("id,recipient_user_id,read_at")
      .eq("id",messageId).eq("manifesto_id",manifestId).maybeSingle();
    if(error || !m || m.recipient_user_id!==driverId || m.read_at) return;
  }
  const {data:profile,error:profileError}=await db.from("global_entrega_usuarios").select("ativo,perfil")
    .eq("user_id",driverId).maybeSingle();
  if(profileError || profile?.ativo!==true || profile.perfil!=="motorista") return;
  const {data:permitted,error:permissionError}=await db.rpc("global_driver_user_has_permission",{
    p_user_id:driverId,p_permission_code:"rotaIntegrada.receive_notifications",
  });
  if(permissionError || permitted!==true) return;
  const {data:tokens,error:tokenError}=await db.from("global_driver_push_tokens").select("id,token,device_id")
    .eq("user_id",driverId).eq("platform","android").is("revoked_at",null)
    .gte("updated_at",new Date(Date.now()-90*86400000).toISOString()).order("updated_at",{ascending:false}).limit(10);
  if(tokenError || !tokens?.length) return;
  const credential=await firebasePushCredential();
  const seen = new Set<string>();
  for (const row of tokens) {
    if (!row.token || seen.has(row.token)) continue; seen.add(row.token);
    // A shared device could have been rebound while the notification was queued.
    const {data:binding,error:bindingError}=await db.from("global_driver_push_tokens").select("id")
      .eq("id",row.id).eq("user_id",driverId).is("revoked_at",null).maybeSingle();
    if(bindingError || !binding) continue;
    const payload={message:{
      token:row.token,
      notification:{title:"Global Driver",body:event==="message"?"Nova mensagem da Central. Consulte quando estiver parado em local seguro.":"Nova viagem disponível. Abra o aplicativo quando estiver em local seguro."},
      data:{type:event==="message"?"manifest_message":"manifest_released",manifest_id:manifestId,...(messageId?{message_id:messageId}:{})},
      android:{priority:"HIGH",ttl:"900s",notification:{channel_id:"global_driver_operational",sound:"default",visibility:"PRIVATE"}},
    }};
    try{
      const res=await fetch("https://fcm.googleapis.com/v1/projects/"+credential.project+"/messages:send",{
        method:"POST",headers:{"Authorization":"Bearer "+credential.access,"Content-Type":"application/json"},
        body:JSON.stringify(payload),signal:AbortSignal.timeout(7000),
      });
      if(!res.ok){
        const errorBody=await res.json().catch(()=>null);
        const unregistered=Array.isArray(errorBody?.error?.details)&&errorBody.error.details.some((d:any)=>d?.errorCode==="UNREGISTERED");
        if(unregistered) await db.from("global_driver_push_tokens").update({revoked_at:new Date().toISOString()}).eq("id",row.id).eq("user_id",driverId).is("revoked_at",null);
        console.warn("[global-driver-push] provider status",res.status);
      }
    }catch(_){console.warn("[global-driver-push] provider unavailable");}
  }
}
function queueDriverPush(db: any, manifestId: string, event: "message" | "released", messageId?: string) {
  if(Deno.env.get("GLOBAL_DRIVER_FCM_ENABLED")!=="true" || !Deno.env.get("GLOBAL_DRIVER_FCM_SERVICE_ACCOUNT_JSON")) return;
  const runtime=(globalThis as any).EdgeRuntime;
  if(typeof runtime?.waitUntil!=="function") return;
  runtime.waitUntil(notifyAssignedDriver(db,manifestId,event,messageId).catch(()=>console.warn("[global-driver-push] notification not dispatched")));
}

async function getNativeSessionState(db: any, userId: string, deviceId: unknown, sessionId: unknown) {
  if (!uuid(deviceId) || !uuid(sessionId)) return null;
  const { data, error } = await db.from("global_driver_location_sessions").select("id,ended_at")
    .eq("id", sessionId).eq("user_id", userId).eq("device_id", deviceId).maybeSingle();
  if (error) throw Object.assign(new Error("Não foi possível verificar a sessão GPS ativa"), { status: 500 });
  if (!data) return null;
  return data.ended_at ? "ended" : "active";
}

async function authenticate(req: Request, adminRequired = false) {
  const jwt = req.headers.get("Authorization")?.replace(/^Bearer\s+/i, "");
  if (!jwt) throw Object.assign(new Error("Autenticação obrigatória"), { status: 401 });
  const serviceKey = Deno.env.get("SUPABASE_SERVICE_ROLE_KEY");
  if (!serviceKey) throw Object.assign(new Error("Backend não configurado"), { status: 503 });
  const db = createClient(PROJECT_URL, serviceKey, { auth: { persistSession: false, autoRefreshToken: false } });
  const { data: authData, error: authError } = await db.auth.getUser(jwt);
  if (authError || !authData.user) throw Object.assign(new Error("Sessão inválida"), { status: 401 });
  const { data: profile, error: profileError } = await db.from("global_entrega_usuarios")
    .select("user_id,nome,perfil,ativo,placa,native_tracking_test_enabled,telas_acesso").eq("user_id", authData.user.id).maybeSingle();
  if (profileError || !profile || profile.ativo !== true || !["admin", "motorista", "rastreamento"].includes(profile.perfil)) {
    throw Object.assign(new Error("Perfil inativo ou não autorizado"), { status: 403 });
  }
  if (adminRequired && profile.perfil !== "admin") throw Object.assign(new Error("Acesso administrativo necessário"), { status: 403 });
  const { data: grants, error: grantsError } = await db.from("global_driver_user_permissions")
    .select("permission_code").eq("user_id", authData.user.id);
  if (grantsError) throw Object.assign(new Error("Matriz de permissões indisponível"), { status: 503 });
  const grantCodes = (grants || []).map((row: any) => String(row.permission_code));
  const requestedCodes = profile.perfil === "admin" ? null : profile.perfil === "motorista" ? DRIVER_DEFAULT_CODES : grantCodes;
  let catalogQuery = db.from("global_driver_permission_catalog").select("permission_code").eq("enabled", true);
  if (requestedCodes !== null) catalogQuery = catalogQuery.in("permission_code", requestedCodes.length ? requestedCodes : ["__none__"]);
  const { data: enabledCatalog, error: catalogError } = await catalogQuery;
  if (catalogError) throw Object.assign(new Error("Catálogo ativo de permissões indisponível"), { status: 503 });
  const enabledCodes = new Set<string>((enabledCatalog || []).map((row: any) => String(row.permission_code)));
  profile.permission_codes = requestedCodes === null
    ? [...enabledCodes]
    : requestedCodes.filter((code: string) => enabledCodes.has(code));
  return { db, user: authData.user, profile };
}

function requirePermission(profile: any, permission: string) {
  if (!Array.isArray(profile?.permission_codes) || !profile.permission_codes.includes(permission)) {
    throw Object.assign(new Error(`Permissão necessária: ${permission}`), { status: 403 });
  }
}
function requireAnyPermission(profile: any, permissions: string[]) {
  if (!permissions.some((permission) => Array.isArray(profile?.permission_codes) && profile.permission_codes.includes(permission))) {
    throw Object.assign(new Error("Permissão operacional não concedida"), { status: 403 });
  }
}

async function loadActiveDriver(db: any, driverId: unknown) {
  if (!uuid(driverId)) throw Object.assign(new Error("Selecione um motorista cadastrado"), { status: 400 });
  const { data, error } = await db.from("global_entrega_usuarios")
    .select("user_id,nome,email,perfil,ativo").eq("user_id", driverId).maybeSingle();
  if (error) throw Object.assign(new Error("Falha ao validar o motorista selecionado"), { status: 500 });
  if (!data || data.ativo !== true || data.perfil !== "motorista") throw Object.assign(new Error("O motorista selecionado não está ativo ou não tem perfil autorizado"), { status: 400 });
  return data;
}

function validMonitorPosition(row: any) {
  const rawLat = row?.latitude, rawLng = row?.longitude;
  if ((typeof rawLat !== "number" && typeof rawLat !== "string") || (typeof rawLng !== "number" && typeof rawLng !== "string") ||
    (typeof rawLat === "string" && !rawLat.trim()) || (typeof rawLng === "string" && !rawLng.trim())) return false;
  const lat = Number(rawLat), lng = Number(rawLng);
  return Number.isFinite(lat) && lat >= -90 && lat <= 90 && Number.isFinite(lng) && lng >= -180 && lng <= 180 && !(lat === 0 && lng === 0);
}

async function monitorPositions(db: any, deliveryIds: string[]) {
  const ids = [...new Set(deliveryIds.map(String).filter((id) => uuid(id)))];
  const rows: any[] = [];
  for (let start = 0; start < ids.length; start += 400) {
    const { data, error } = await db.from("global_rota_monitoramento")
      .select("entrega_id,latitude,longitude,atualizado_em,destino_lat,destino_lng,restante_km,chegada")
      .in("entrega_id", ids.slice(start, start + 400));
    if (error) throw Object.assign(new Error("Falha ao consultar as posições registradas"), { status: 500 });
    rows.push(...(data || []).filter(validMonitorPosition));
  }
  return rows;
}

async function mapLimit<T, R>(items: T[], concurrency: number, mapper: (item: T, index: number) => Promise<R>): Promise<R[]> {
  const results = new Array<R>(items.length);
  let next = 0;
  await Promise.all(Array.from({ length: Math.min(concurrency, items.length) }, async () => {
    while (next < items.length) {
      const index = next++;
      results[index] = await mapper(items[index], index);
    }
  }));
  return results;
}

async function jsonBody(req: Request) {
  const length = Number(req.headers.get("Content-Length") || "0");
  if (length > 1_000_000) throw Object.assign(new Error("Solicitação excede o limite permitido"), { status: 413 });
  const bytes = await req.arrayBuffer();
  if (bytes.byteLength > 1_000_000) throw Object.assign(new Error("Solicitação excede o limite permitido"), { status: 413 });
  const body = await (async () => { try { return JSON.parse(new TextDecoder().decode(bytes)); } catch { return null; } })();
  if (!body || typeof body !== "object" || Array.isArray(body)) throw Object.assign(new Error("JSON inválido"), { status: 400 });
  return body as Record<string, any>;
}

async function loadManifest(db: any, id: string) {
  const { data, error } = await db.from("global_manifestos").select("*").eq("id", id).maybeSingle();
  if (error) throw Object.assign(new Error("Falha ao consultar manifesto"), { status: 500 });
  if (!data) throw Object.assign(new Error("Manifesto não encontrado"), { status: 404 });
  return data;
}

async function authorizeManifest(db: any, profile: any, id: string, operationalRead = false) {
  if (!uuid(id)) throw Object.assign(new Error("Identificador inválido"), { status: 400 });
  const manifest = await loadManifest(db, id);
  const planningStatus = ["draft", "planned"].includes(manifest.status);
  // The operations screen may read released/history manifests; write operations keep their existing scope.
  if (operationalRead && profile.perfil === "rastreamento" && ["released", "in_progress", "completed"].includes(manifest.status)) {
    requirePermission(profile, "manifestos.view");
    return manifest;
  }
  const collaborativePlanning = profile.perfil !== "admin" && profile.perfil !== "motorista" && planningStatus;
  const ownPlanning = planningStatus && String(manifest.criado_por || "") === String(profile.user_id || "");
  if (collaborativePlanning || (profile.perfil !== "admin" && ownPlanning)) {
    requirePermission(profile, "manifestos.view");
    return manifest;
  }
  if (profile.perfil !== "admin" && manifest.motorista_id !== profile.user_id) throw Object.assign(new Error("Manifesto não atribuído a este usuário"), { status: 404 });
  if (profile.perfil !== "admin" && !["released", "in_progress", "completed"].includes(manifest.status)) throw Object.assign(new Error("Manifesto indisponível"), { status: 404 });
  return manifest;
}

async function restrictionAudit(db: any, manifestId: string) {
  const pageSize = 500;
  const rows: any[] = [];
  for (let offset = 0; offset < 100_000; offset += pageSize) {
    const { data, error } = await db.from("global_manifesto_rota_auditoria").select("*")
      .eq("manifesto_id", manifestId).eq("evento", "restriction_association_confirmed")
      .order("registrado_em", { ascending: false }).order("id", { ascending: false })
      .range(offset, offset + pageSize - 1);
    if (error) return { data: null, error };
    const page = data || [];
    rows.push(...page);
    if (page.length < pageSize) return { data: rows, error: null };
  }
  return { data: null, error: new Error("HISTORICO_AUDITORIA_LIMITE_100000") };
}

async function detail(db: any, manifest: any, includePdf = false, adminView = false) {
  const auditQuery = adminView ? restrictionAudit(db, manifest.id) : Promise.resolve({ data: [], error: null });
  const [stops, invoices, restrictions, routes, changes, audit, attempts, timeline] = await Promise.all([
    db.from("global_manifesto_paradas").select("*").eq("manifesto_id", manifest.id).order("sequencia"),
    db.from("global_manifesto_entregas").select("*").eq("manifesto_id", manifest.id).order("criado_em"),
    db.from("global_manifesto_restricoes").select("*").eq("manifesto_id", manifest.id).order("criado_em"),
    db.from("global_manifesto_rotas").select("*").eq("manifesto_id", manifest.id).order("versao", { ascending: false }),
    db.from("global_manifesto_alteracoes").select("*").eq("manifesto_id", manifest.id).order("criado_em", { ascending: false }),
    auditQuery,
    db.from("global_manifesto_rota_auditoria").select("detalhes,registrado_em").eq("manifesto_id", manifest.id)
      .eq("evento", "delivery_attempt_failed").order("registrado_em", { ascending: false }).limit(5000),
    adminView ? db.from("global_manifesto_rota_auditoria").select("id,evento,detalhes,registrado_em").eq("manifesto_id",manifest.id).order("registrado_em",{ascending:false}).limit(2000) : Promise.resolve({data:[],error:null}),
  ]);
  if (audit.error?.message === "HISTORICO_AUDITORIA_LIMITE_100000") {
    console.error("[global-manifestos] restriction audit history reached safe read limit", JSON.stringify({ cap: 100000 }));
    throw Object.assign(new Error("O histórico de confirmações deste manifesto atingiu o limite seguro de leitura; a liberação foi bloqueada para preservar a auditoria."), { status: 503 });
  }
  for (const r of [stops, invoices, restrictions, routes, changes, audit, attempts, timeline]) if (r.error) throw Object.assign(new Error("Falha ao consultar dados do manifesto"), { status: 500 });
  const invoiceRows = invoices.data || [];
  const deliveryIds = invoiceRows.map((item: any) => item.entrega_id).filter(Boolean);
  let deliveryStatus: Record<string, { status: string; completed_at: string | null }> = {};
  if (deliveryIds.length) {
    const { data, error } = await db.from("global_entregas").select("id,status,confirmado,entregue_em").in("id", deliveryIds);
    if (error) throw Object.assign(new Error("Falha ao consultar o progresso das entregas"), { status: 500 });
    deliveryStatus = Object.fromEntries((data || []).map((row: any) => [row.id, { status: row.status, completed_at: row.entregue_em }]));
  }
      const safeManifest = { ...manifest };
      if (!includePdf) {
        delete safeManifest.caminho_pdf;
    delete safeManifest.hash_pdf;
    delete safeManifest.cabecalho_extraido;
    delete safeManifest.criado_por;
  }
  const stopRows = stops.data || [];
  const routeRows = routes.data || [];
  const changeRows = changes.data || [];
  const restrictionRows = restrictions.data || [];
  const latestAttemptByInvoice = new Map();
  for (const attempt of attempts.data || []) {
    const details = attempt.detalhes && typeof attempt.detalhes === "object" ? attempt.detalhes : {};
    const invoiceId = String(details.invoice_id || "");
    if (invoiceId && !latestAttemptByInvoice.has(invoiceId)) latestAttemptByInvoice.set(invoiceId, { ...details, attempted_at: attempt.registrado_em });
  }
  return {
    manifest: safeManifest,
    stops: adminView ? stopRows : stopRows.map((s: any) => ({ id: s.id, sequencia: s.sequencia, destinatario: s.destinatario, endereco: s.endereco, cidade: s.cidade, uf: s.uf, latitude: s.latitude, longitude: s.longitude, minutos_atendimento: s.minutos_atendimento, janela_inicio: s.janela_inicio, janela_fim: s.janela_fim, prazo_ate: s.prazo_ate, parada_descanso_permitida: s.parada_descanso_permitida })),
    invoices: invoiceRows.map((item: any) => {
      const progress = item.entrega_id ? deliveryStatus[item.entrega_id] : null;
      const attempt = latestAttemptByInvoice.get(String(item.id));
      const failed = !!attempt && String(attempt.delivery_id || "") === String(item.entrega_id || "") && progress?.status !== "entregue";
      return { ...(adminView ? item : { id: item.id, parada_id: item.parada_id, numero_nf: item.numero_nf, serie: item.serie, destinatario: item.destinatario, endereco: item.endereco, cidade: item.cidade, uf: item.uf, volumes: item.volumes, peso_real_kg: item.peso_real_kg, peso_taxado_kg: item.peso_taxado_kg, entrega_id: item.entrega_id }), delivery_status: progress?.status || (item.entrega_id ? "pendente" : "not_released"), delivery_completed_at: progress?.completed_at || null, attempt_failed: failed, attempt_failed_reason: failed ? String(attempt.reason || "") : null, attempt_failed_at: failed ? attempt.attempted_at : null };
    }),
    restrictions: adminView ? restrictionRows : restrictionRows.map((r: any) => ({ id: r.id, parada_id: r.parada_id, manifesto_entrega_id: r.manifesto_entrega_id, tipo: r.tipo, escopo: r.escopo, referencia_pedido: r.referencia_pedido, obrigatoria: r.obrigatoria, associacao_status: r.associacao_status, regra: r.regra, evidencia_original: r.evidencia_original })),
    routes: adminView ? routeRows : routeRows.map((r: any) => ({ id: r.id, versao: r.versao, status: r.status, sequencia: r.sequencia, chegadas: r.chegadas, metricas: r.metricas, fonte: r.fonte, trafego_considerado: r.trafego_considerado, calculada_em: r.calculada_em })),
    changes: adminView ? changeRows : changeRows.map((c: any) => ({ id: c.id, sequencia_original: c.sequencia_original, sequencia_proposta: c.sequencia_proposta, motivo: c.motivo, motivo_detalhe: c.motivo_detalhe, ciente: c.ciente, observacoes_apresentadas: c.observacoes_apresentadas, impacto_sla: c.impacto_sla, requer_aprovacao: c.requer_aprovacao, status: c.status, resultado: c.resultado, criado_em: c.criado_em, decidido_em: c.decidido_em })),
    audit: adminView ? audit.data || [] : [],
    timeline: adminView ? timeline.data || [] : [],
  };
}

function routeStops(detailData: any) {
  const byStop = new Map((detailData.stops || []).map((s: any) => [s.id, s]));
  return (detailData.invoices || []).map((invoice: any) => invoice);
}

function normalizeStops(detailData: any) {
  return (detailData.stops || []).map((s: any) => {
    const latitude = Number(s.latitude), longitude = Number(s.longitude);
    const location = s.latitude !== null && s.latitude !== undefined && s.longitude !== null && s.longitude !== undefined &&
      Number.isFinite(latitude) && latitude >= -90 && latitude <= 90 && Number.isFinite(longitude) && longitude >= -180 && longitude <= 180
      ? { latitude, longitude } : null;
    return {
      id: s.id,
      address: [s.endereco, s.cidade, s.uf, "Brasil"].filter(Boolean).join(", "),
      ...(location ? { location } : {}),
      service_minutes: s.minutos_atendimento,
      window_start: null,
      window_end: null,
      deadline_at: s.prazo_ate,
      rest_allowed: s.parada_descanso_permitida,
    };
  });
}

function restrictionsResolved(detailData: any) {
  const invoices = detailData.invoices || [];
  const stops = detailData.stops || [];
  const restrictions = detailData.restrictions || [];
  const flattenRule = (value: any) => {
    let node = value && typeof value === "object" && !Array.isArray(value) ? value : {};
    const merged = { ...node };
    for (let depth = 0; depth < 8 && node.rule && typeof node.rule === "object" && !Array.isArray(node.rule); depth++) {
      node = node.rule;
      Object.assign(merged, node);
    }
    return merged;
  };
  const localEpoch = (rule: any) => {
    const value = rule.at_local || (rule.date && rule.time ? `${rule.date}T${rule.time}` : null);
    const epoch = value ? CORE.businessEpoch(String(value)) : null;
    return Number.isFinite(epoch) ? epoch : null;
  };
  const auditConfirms = (restriction: any) => {
    return CORE.restrictionAssociationAudited(restriction, detailData.audit || []);
  };
  const documentAssociationMatches = (restriction: any, rule: any) => {
    const targetIndex = restriction.manifesto_entrega_id
      ? invoices.findIndex((invoice: any) => String(invoice.id) === String(restriction.manifesto_entrega_id))
      : null;
    return CORE.documentRestrictionEvidenceMatches({
      tipo: restriction.tipo,
      escopo: restriction.escopo,
      target_index: targetIndex,
      associacao_status: restriction.associacao_status,
      association_source: rule.association_source,
      association_basis: rule.association_basis,
    }, restriction.evidencia_original || rule.original_text || "", invoices.map((invoice: any) => ({
      invoice_number: invoice.numero_nf,
      order_number: invoice.numero_pedido,
      order_number_source: invoice.origem_pedido,
    }))) === true;
  };
  const sameEpoch = (value: any, expected: number) => Number.isFinite(Date.parse(value || "")) && Date.parse(value) === expected;

  return restrictions.every((r: any) => {
    if (r.tipo === "appointment") return true;
    if (!r.obrigatoria) return true;
    if (!CORE.restrictionAssociationShapeValid(r)) return false;
    if (!["confirmed", "matched_from_document", "not_applicable"].includes(r.associacao_status)) return false;
    const rule = flattenRule(r.regra);
    if (r.tipo === "deadline") {
      if (r.associacao_status === "matched_from_document" && !documentAssociationMatches(r, rule)) return false;
      if (r.associacao_status === "confirmed" && !auditConfirms(r)) return false;
    }
    if (r.tipo === "safety_equipment") {
      const restored = CORE.restoreSafetyEquipmentRule(
        { ...rule, kind: r.tipo, original_text: r.evidencia_original },
        detailData.manifest?.observacoes_originais || "",
      );
      if (!String(restored.original_text || "").trim() || !restored.items.length) return false;
    }
    if (["order", "all_except_order"].includes(r.escopo)) {
      const target = invoices.find((invoice: any) => String(invoice.id) === String(r.manifesto_entrega_id));
      if (!target || (r.associacao_status === "confirmed" && !auditConfirms(r))) return false;
      const reference = String(r.referencia_pedido || "").trim();
      const stop = stops.find((item: any) => String(item.id) === String(target.parada_id));
      if (!stop) return false;
      if (r.tipo === "deadline" && r.escopo === "all_except_order") {
        const expected = localEpoch(rule);
        if (expected === null) return false;
        for (const invoice of invoices.filter((item: any) => String(item.id) !== String(target.id))) {
          const otherStop = stops.find((item: any) => String(item.id) === String(invoice.parada_id));
          if (!otherStop || !sameEpoch(otherStop.prazo_ate, expected)) return false;
        }
      }
    }
    if (r.tipo === "deadline" && r.escopo === "manifesto") {
      const expected = localEpoch(rule);
      if (expected === null || invoices.length === 0) return false;
      for (const stop of stops) if (!sameEpoch(stop.prazo_ate, expected)) return false;
    }
    return true;
  });
}

function routeDocument(result: any, trafficAware = true, matrixDiagnostics: any = null) {
  const validationStatus = result.feasible === true ? "validated" : "not_feasible";
  return {
    feasible: result.feasible === true,
    source: "google_routes_api",
    validation_status: validationStatus,
    sequence: result.sequence || [],
    arrivals: result.arrivals || [],
    geometry: result.geometry || null,
    traffic_aware: trafficAware,
    metrics: {
      validation_status: validationStatus,
      distance_meters: result.distance_meters ?? null,
      estimated_completion_at: result.estimated_completion_at ?? null,
      legs: result.legs || [],
      pauses: result.pauses || [],
      violations: result.violations || [],
      blockers: result.blockers || [],
      map_warning: result.map_warning || null,
      geometry: result.geometry || null,
      exhaustive: result.exhaustive ?? null,
      optimality_guaranteed: result.optimality_guaranteed ?? null,
      matrix_diagnostics: matrixDiagnostics,
    },
  };
}

function provisionalRouteDocument(detailData: any, diagnostics: any) {
  const sequence = CORE.provisionalSequence(normalizeStops(detailData));
  const staleDeparture = diagnostics?.reason === "departure_time_elapsed";
  const warning = staleDeparture
    ? "A partida informada já passou. A sequência provisória preserva a ordem registrada e considera prazos cadastrados; atualize somente com o horário real para validar a viabilidade. Não há horários estimados."
    : "Rota ainda não validada. A sequência provisória preserva a ordem registrada e considera prazos cadastrados; não há horários estimados.";
  return {
    feasible: false,
    source: "manual_review",
    validation_status: "pending",
    provisional: true,
    sequence,
    arrivals: [],
    geometry: null,
    traffic_aware: false,
    metrics: {
      validation_status: "pending",
      provisional: true,
      validation_reason: staleDeparture ? "departure_time_elapsed" : "route_provider_unavailable",
      distance_meters: null,
      estimated_completion_at: null,
      legs: [],
      pauses: [],
      violations: [],
      blockers: [warning],
      map_warning: warning,
      geometry: null,
      matrix_diagnostics: diagnostics || null,
    },
  };
}

function storedRouteDocument(route: any) {
  const metrics = route?.metricas || {};
  const source = route?.fonte || "manual_review";
  const validationStatus = metrics.validation_status || (source === "manual_review" ? "pending" : "validated");
  return {
    feasible: source === "google_routes_api" && validationStatus === "validated",
    source,
    validation_status: validationStatus,
    provisional: validationStatus === "pending",
    sequence: route?.sequencia || [],
    arrivals: route?.chegadas || [],
    geometry: metrics.geometry || null,
    traffic_aware: route?.trafego_considerado === true,
    metrics,
  };
}

async function matrixFor(points: any[], departureAt: string) {
  const apiKey = Deno.env.get("GLOBAL_GOOGLE_MAPS_SERVER_KEY");
  const waypointCounts = {
    point_count: points.length,
    coordinate_points: points.filter((point) => !!point.location).length,
    address_points: points.filter((point) => !point.location && !!String(point.address || "").trim()).length,
    missing_points: points.filter((point) => !point.location && !String(point.address || "").trim()).length,
    departure_at: departureAt,
  };
  const unavailable = (diagnostics: any) => Object.assign(new Error("Serviço de roteirização indisponível"), { status: 502, routeProviderFailure: true, routeDiagnostics: { ...diagnostics, waypoint_counts: waypointCounts } });
  if (!apiKey) throw unavailable({ phase: "matrix", reason: "server_key_not_configured", http_status: null });
  const n = points.length;
  if (n < 2 || n > 25 || n * n > 625) throw Object.assign(new Error("A rota excede o limite operacional de 24 paradas"), { status: 400 });
  const waypoint = (point: any) => point.location
    ? { location: { latLng: { latitude: Number(point.location.latitude), longitude: Number(point.location.longitude) } } }
    : { address: point.address };
  const requestBody = {
    origins: points.map((point) => ({ waypoint: waypoint(point) })),
    destinations: points.map((point) => ({ waypoint: waypoint(point) })),
    travelMode: "DRIVE",
    routingPreference: "TRAFFIC_AWARE",
    departureTime: departureAt,
    languageCode: "pt-BR",
    units: "METRIC",
  };
  let resp: Response;
  try {
    resp = await fetch("https://routes.googleapis.com/distanceMatrix/v2:computeRouteMatrix", {
      method: "POST",
      headers: { "Content-Type": "application/json", "X-Goog-Api-Key": apiKey, "X-Goog-FieldMask": "originIndex,destinationIndex,status,condition,distanceMeters,duration,staticDuration" },
      body: JSON.stringify(requestBody),
      signal: AbortSignal.timeout(25_000),
    });
  } catch (error: any) {
    throw unavailable({ phase: "matrix", reason: error?.name === "TimeoutError" || error?.name === "AbortError" ? "timeout" : "network_error", http_status: null });
  }
  if (!resp.ok) {
    const payload = await resp.json().catch(() => null);
    const providerStatus = String(payload?.error?.status || "");
    const providerCode = Number(payload?.error?.code);
    throw unavailable({
      phase: "matrix",
      reason: "http_error",
      http_status: resp.status,
      provider_status: /^[A-Z_]{1,64}$/.test(providerStatus) ? providerStatus : "UNKNOWN",
      provider_code: Number.isInteger(providerCode) ? providerCode : null,
    });
  }
  const elements = await resp.json().catch(() => null);
  if (!Array.isArray(elements)) throw unavailable({ phase: "matrix", reason: "invalid_response", http_status: resp.status });
  const parsed = CORE.routeMatrixFromElements(n, elements);
  const diagnostics = { phase: "matrix", http_status: resp.status, ...parsed.diagnostics, waypoint_counts: waypointCounts };
  if (diagnostics.unavailable_pairs > 0) {
    console.warn("[global-manifestos] Google Routes matrix has unavailable elements", JSON.stringify(diagnostics));
  }
  return { matrix: parsed.matrix, diagnostics };
}

async function routeGeometry(origin: any, stops: any[], sequence: string[], departureAt: string) {
  const apiKey = Deno.env.get("GLOBAL_GOOGLE_MAPS_SERVER_KEY");
  if (!apiKey) throw new Error("Integração Google Routes não configurada no servidor");
  const byId = new Map(stops.map((stop: any) => [String(stop.id), stop]));
  const ordered = sequence.map((id) => byId.get(String(id)));
  if (ordered.some((stop) => !stop)) throw new Error("Sequência de paradas inválida para desenhar a rota");
  const waypoint = (point: any) => point.location
    ? { location: { latLng: { latitude: Number(point.location.latitude), longitude: Number(point.location.longitude) } } }
    : { address: point.address };
  const requestBody = {
    origin: waypoint(origin),
    destination: waypoint({ address: ordered[ordered.length - 1].address, location: ordered[ordered.length - 1].location }),
    intermediates: ordered.slice(0, -1).map((stop: any) => waypoint({ address: stop.address, location: stop.location })),
    travelMode: "DRIVE",
    routingPreference: "TRAFFIC_AWARE",
    departureTime: departureAt,
    polylineQuality: "HIGH_QUALITY",
    polylineEncoding: "ENCODED_POLYLINE",
    languageCode: "pt-BR",
    units: "METRIC",
  };
  const resp = await fetch("https://routes.googleapis.com/directions/v2:computeRoutes", {
    method: "POST",
    headers: { "Content-Type": "application/json", "X-Goog-Api-Key": apiKey, "X-Goog-FieldMask": "routes.distanceMeters,routes.duration,routes.polyline.encodedPolyline,routes.legs.endLocation" },
    body: JSON.stringify(requestBody),
    signal: AbortSignal.timeout(25_000),
  });
  if (!resp.ok) throw new Error("Google Routes não retornou geometria para o mapa");
  const payload = await resp.json().catch(() => null);
  const route = payload?.routes?.[0];
  if (!route?.polyline?.encodedPolyline) throw new Error("Google Routes retornou geometria vazia");
  const legPoints = (route.legs || []).map((leg: any) => leg.endLocation?.latLng).filter((point: any) =>
    Number.isFinite(Number(point?.latitude)) && Number.isFinite(Number(point?.longitude))
  ).map((point: any) => ({ latitude: Number(point.latitude), longitude: Number(point.longitude) }));
  return { encoded_polyline: route.polyline.encodedPolyline, leg_points: legPoints, distance_meters: route.distanceMeters ?? null, duration: route.duration ?? null };
}

function routePreflight(manifest: any, detailData: any, origin: any, departureAt: string | null) {
  const blockers: string[] = [];
  const duty = manifest.jornada || {};
  const stops = detailData.stops || [];
  const invoices = detailData.invoices || [];
  const isPlanning = ["draft", "planned", "released"].includes(manifest.status);
  const validInteger = (value: any, min: number, max = Number.MAX_SAFE_INTEGER) =>
    value !== null && value !== undefined && value !== "" && Number.isInteger(Number(value)) && Number(value) >= min && Number(value) <= max;

  if (isPlanning && !manifest.motorista_id) blockers.push("Selecione um motorista antes de calcular a rota.");
  if (isPlanning && (!String(manifest.placa || "").trim() || !String(manifest.tipo_veiculo || "").trim() || manifest.veiculo_confirmado !== true)) blockers.push("Confirme placa, tipo e veículo antes de calcular a rota.");
  if (isPlanning && (manifest.jornada_confirmada !== true || manifest.checklist_confirmado !== true || manifest.revisao_administrativa !== true)) blockers.push("Conclua a conferência administrativa, jornada e checklist antes de calcular a rota.");
  if (!origin || (!String(origin.address || "").trim() && !origin.location)) blockers.push("Confirme o endereço real de origem antes de calcular a rota.");
  if (!departureAt || !Number.isFinite(Date.parse(departureAt))) blockers.push("Informe data e hora de partida válidas antes de calcular a rota.");
  const bufferValid = !Object.prototype.hasOwnProperty.call(duty, "safety_buffer_minutes") || validInteger(duty.safety_buffer_minutes, 0, 1440);
  if (!validInteger(duty.max_shift_minutes, 1, 1440) || !validInteger(duty.max_continuous_drive_minutes, 0, 1440) || !validInteger(duty.break_minutes, 0, 1440) || !bufferValid) blockers.push("Informe e confirme jornada, direção contínua, pausas e margem; nenhum valor operacional é presumido.");
  if (!stops.length) blockers.push("Inclua ao menos uma parada antes de calcular a rota.");
  if (stops.length > 24) blockers.push("A rota excede o limite operacional de 24 paradas.");
  if (stops.some((stop: any) => (isPlanning && stop.dados_confirmados !== true) || !String(stop.destinatario || "").trim() || !String(stop.endereco || "").trim() || !String(stop.cidade || "").trim() || String(stop.uf || "").trim().length !== 2 || !validInteger(stop.minutos_atendimento, 0, 1440))) blockers.push("Confirme destinatário, endereço, cidade/UF e tempo de atendimento de todas as paradas.");
  if (!invoices.length || invoices.some((invoice: any) => !String(invoice.numero_nf || "").trim() || !String(invoice.destinatario || "").trim() || !String(invoice.endereco || "").trim() || !String(invoice.cidade || "").trim() || String(invoice.uf || "").trim().length !== 2)) blockers.push("Complete e confira número da NF, destinatário e endereço de cada nota antes de calcular a rota.");
  if (!restrictionsResolved(detailData)) blockers.push("Há restrições operacionais obrigatórias pendentes de confirmação.");
  return [...new Set(blockers)];
}

async function calculate(db: any, manifest: any, detailData: any, options: any = {}) {
  const stops = normalizeStops(detailData);
  const fixed = Array.isArray(options.sequence) ? options.sequence.map(String) : null;
  const requestedDeparture = options.departure_at || manifest.partida_em;
  let depart = requestedDeparture;
  const requestedEpoch = Date.parse(requestedDeparture || "");
  const calculationNow = Date.now();
  const departureElapsed = Number.isFinite(requestedEpoch) && requestedEpoch <= calculationNow;
  const liveManifest = ["released", "in_progress"].includes(manifest.status);
  // A brief delay between saving and releasing must not invalidate a route.
  // Calculate from a future driving-time reference, without changing recorded departure.
  const withinReleaseTolerance = departureElapsed && calculationNow - requestedEpoch <= 120_000;
  if (departureElapsed && (liveManifest || withinReleaseTolerance)) {
    depart = new Date(calculationNow + 60_000).toISOString();
  }
  const origin = options.origin || { address: manifest.endereco_origem };
  const orderedStops = fixed ? stops : stops;
  const preflight = routePreflight(manifest, detailData, origin, depart);
  if (preflight.length) return { result: { feasible: false, blocked: true, blockers: preflight, sequence: [], arrivals: [], source: "google_routes_api" }, trafficAware: false };
  if (departureElapsed && !liveManifest && !withinReleaseTolerance) {
    throw Object.assign(new Error("O horário de partida já passou; nenhuma ETA será calculada"), {
      status: 409,
      routeProvisionalRequired: true,
      routeDiagnostics: { phase: "preflight", reason: "departure_time_elapsed", departure_at: requestedDeparture },
    });
  }
  if (stops.length > 24) return { result: { feasible: false, blocked: true, blockers: ["A rota excede 24 paradas"], sequence: [], arrivals: [] }, trafficAware: false };
  const points = [origin, ...orderedStops.map((s: any) => ({ address: s.address, location: s.location }))];
  const { matrix, diagnostics: matrixDiagnostics } = await matrixFor(points, depart);
  const duty = { ...(manifest.jornada || {}), confirmed_by_admin: manifest.jornada_confirmada === true };
  const base = { origin, stops, matrix, departureAt: depart, duty, restrictionsResolved: restrictionsResolved(detailData) };
  const result = fixed ? CORE.evaluateSequence({ ...base, sequence: fixed }) : CORE.solveRoute(base);
  let geometry: any = null;
  if (result.feasible && result.sequence?.length) {
    try { geometry = await routeGeometry(origin, stops, result.sequence, depart); }
    catch { result.map_warning = "Não foi possível obter a geometria da rota; as previsões por matriz continuam identificadas como estimativas."; }
  }
  if (geometry) result.geometry = geometry;
  return { result, trafficAware: true, matrix, matrixDiagnostics };
}

function marginRisk(result: any, detailData: any, baseline: any) {
  if (result.blocked) return "unknown";
    if ((result.violations || []).some((v: any) => ["deadline_missed", "shift_exceeded", "rest_not_available"].includes(v.kind))) return "mandatory_violation";
  const prior = new Map((baseline?.chegadas || []).map((a: any) => [a.stop_id, Date.parse(a.completion_at || a.arrival_at)]));
  const byId = new Map((detailData.stops || []).map((s: any) => [s.id, s]));
  let atRisk = false;
  for (const eta of result.arrivals || []) {
    const previous = prior.get(eta.stop_id);
    const next = Date.parse(eta.completion_at);
    if (Number.isFinite(previous as number) && next - (previous as number) > 15 * 60_000) atRisk = true;
    const stop: any = byId.get(eta.stop_id);
    for (const boundary of [stop?.prazo_ate].filter(Boolean)) {
      const slack = Date.parse(boundary) - next;
      if (slack < 15 * 60_000) atRisk = true;
    }
  }
  return atRisk ? "at_risk" : "no_impact";
}

function requireParkedLocation(body: any) {
  const checked = CORE.validateParkedLocation(body?.location, body?.parked_confirmed, Date.now());
  if (!checked.ok) throw Object.assign(new Error(checked.reason), { status: checked.status });
  return checked.location;
}

async function uploadPdf(db: any, req: Request, user: any, profile: any) {
  const form = await req.formData();
  const file = form.get("file");
  const manifestoId = form.get("manifest_id");
  if (!(file instanceof File) || file.size < 5 || file.size > MAX_PDF_BYTES || !uuid(manifestoId)) throw Object.assign(new Error("PDF inválido ou maior que 20 MB"), { status: 400 });
      const { data: existingManifest, error: manifestLookupError } = await db.from("global_manifestos")
    .select("id,criado_por,status").eq("id", manifestoId).maybeSingle();
  if (manifestLookupError) throw Object.assign(new Error("Não foi possível validar o rascunho para importação"), { status: 500 });
  requirePermission(profile, "manifestos.import_pdf");
  requirePermission(profile, existingManifest ? "manifestos.edit" : "manifestos.create");
  if (existingManifest && profile.perfil !== "admin" && !["draft", "planned"].includes(existingManifest.status)) {
    throw Object.assign(new Error("Usuários operacionais só podem importar PDF em rascunhos ou manifestos planejados"), { status: 403 });
  }
  const bytes = await file.arrayBuffer();
  const signature = new TextDecoder().decode(bytes.slice(0, 5));
  if (signature !== "%PDF-") throw Object.assign(new Error("O arquivo enviado não é um PDF válido"), { status: 415 });
  const sha = hashHex(await crypto.subtle.digest("SHA-256", bytes));
  const { data: bucket, error: bucketError } = await db.storage.getBucket("global-entregas");
  if (bucketError || !bucket || bucket.public !== false) throw Object.assign(new Error("O Storage não está privado ou indisponível"), { status: 503 });
  const path = `manifestos/${manifestoId}/${sha}.pdf`;
  const { error } = await db.storage.from("global-entregas").upload(path, new Uint8Array(bytes), { contentType: "application/pdf", upsert: false, cacheControl: "0" });
  if (error) {
    const duplicate = /duplicate|already exists/i.test(error.message || "");
    if (duplicate) {
      const { data: existing, error: readError } = await db.storage.from("global-entregas").download(path);
      if (!readError && existing) {
        const existingBytes = await existing.arrayBuffer();
        if (existingBytes.byteLength === bytes.byteLength && hashHex(await crypto.subtle.digest("SHA-256", existingBytes)) === sha) {
          return { path, sha256: sha, manifest_id: manifestoId, uploaded_by: user.id };
        }
      }
    }
    throw Object.assign(new Error(duplicate ? "Documento já enviado" : "Não foi possível armazenar o manifesto"), { status: 409 });
  }
  return { path, sha256: sha, manifest_id: manifestoId, uploaded_by: user.id };
}

async function removeUploadedPdf(db: any, path: unknown) {
  if (typeof path === "string" && /^manifestos\/[0-9a-f-]{36}\/[a-f0-9]{64}\.pdf$/i.test(path)) {
    await db.storage.from("global-entregas").remove([path]).catch(() => null);
  }
}

Deno.serve(async (req: Request) => {
  if (req.method === "OPTIONS") return response(req, {} , 204);
  if (req.method !== "POST") return response(req, { error: "Método não permitido" }, 405);
  if (!ALLOWED_ORIGINS.has(req.headers.get("Origin") || "")) return response(req, { error: "Origem não autorizada" }, 403);
  let uploadedPath: string | null = null;
  try {
    const action = req.headers.get("Content-Type")?.toLowerCase().includes("multipart/form-data") ? "upload-pdf" : "";
    const { db, user, profile } = await authenticate(req);
    if (action === "upload-pdf") {
      const uploaded = await uploadPdf(db, req, user, profile);
      uploadedPath = uploaded.path;
      return response(req, { ok: true, ...uploaded });
    }
    const body = await jsonBody(req);
    const op = String(body.action || "");
    const requiredPermission: Record<string, string> = {
      "set-native-tracking-test-driver": "config.manage_pilot",
      "native-tracking-access": "rotaIntegrada.track",
      "open-location-session": "rotaIntegrada.track",
      "update-location-session": "rotaIntegrada.track",
      "resume-location-session": "rotaIntegrada.track",
      "close-location-session": "rotaIntegrada.track",
      "register-push-token": "rotaIntegrada.receive_notifications",
      "unregister-push-token": "rotaIntegrada.receive_notifications",
      "list-location-latest": "gdMonitor.view_gps",
      "list-unread-messages": profile.perfil === "motorista" ? "rotaIntegrada.read_messages" : "gdMonitor.read_messages",
      "create-draft": "manifestos.create",
      "start-manifest": "rotaIntegrada.start",
      "complete-manifest": "rotaIntegrada.complete",
      "delivery-attempt-failed": "rotaIntegrada.delivery_attempt",
      "calculate-route": "manifestos.edit",
      "save-route": "manifestos.edit",
      "release": "manifestos.release",
      "preview-reorder": "rotaIntegrada.reorder",
      "reorder": "rotaIntegrada.reorder",
      "decide-change": "manifestos.approve",
      "legacy-route-monitor": "monitoramento.view",
      "monitor-list": "gdMonitor.view",
      "monitor-gps": "gdMonitor.view_gps",
    };
    if (op === "create-draft" && uuid(body.manifest?.id)) {
      const { data: existingManifest, error: lookupError } = await db.from("global_manifestos")
        .select("id").eq("id", body.manifest.id).maybeSingle();
      if (lookupError) throw Object.assign(new Error("Não foi possível validar o manifesto para edição"), { status: 500 });
      requiredPermission[op] = existingManifest ? "manifestos.edit" : "manifestos.create";
    }
    if (op === "list" || op === "get") {
      requirePermission(profile, profile.perfil === "motorista" ? "rotaIntegrada.view" : "manifestos.view");
    } else if (op === "list-location-history") {
      requireAnyPermission(profile, ["gdMonitor.view_history", "monitoramento.view_history"]);
    } else if (op === "list-driver-logout-audit") {
      requirePermission(profile, "gdMonitor.view_history");
    } else if (op === "list-messages" || op === "receive-message" || op === "read-message") {
      requirePermission(profile, profile.perfil === "motorista" ? "rotaIntegrada.read_messages" : "gdMonitor.read_messages");
    } else if (op === "send-message") {
      requirePermission(profile, profile.perfil === "motorista" ? "rotaIntegrada.send_message" : "gdMonitor.send_message");
    } else if (requiredPermission[op]) {
      requirePermission(profile, requiredPermission[op]);
    }
    if (!op) throw Object.assign(new Error("Ação obrigatória"), { status: 400 });
    if (!requiredPermission[op] && !["list", "get", "list-location-history", "list-driver-logout-audit", "list-messages", "send-message", "receive-message", "read-message"].includes(op)) {
      throw Object.assign(new Error("Ação não reconhecida"), { status: 400 });
    }

    if (op === "set-native-tracking-test-driver") {
      if (profile.perfil !== "admin") throw Object.assign(new Error("Acesso administrativo necessário"), { status: 403 });
      if (!Object.prototype.hasOwnProperty.call(body, "driver_id")) throw Object.assign(new Error("Informe um motorista ou null para desativar o piloto"), { status: 400 });
      const driverId = body.driver_id === null ? null : String(body.driver_id);
      if (driverId !== null && !uuid(driverId)) throw Object.assign(new Error("Identificador de motorista inválido"), { status: 400 });
      const { error } = await db.rpc("global_driver_set_native_pilot_driver", {
        p_driver_user_id: driverId, p_actor_user_id: user.id,
      });
      if (error) throw Object.assign(new Error("Não foi possível registrar a autorização do piloto"), { status: 409 });
      return response(req, { ok: true, driver_id: driverId, enabled: driverId !== null });
    }

    if (op === "native-tracking-access") {
      if (profile.perfil !== "motorista") return response(req, { allowed: false });
      // Every active driver with rotaIntegrada.track may track their assigned trips.
      const sessionState = await getNativeSessionState(db, user.id, body.device_id, body.session_id);
      if (sessionState === "active") return response(req, { allowed: true, source: "existing-session", existing_session: true });
      return response(req, { allowed: true, source: "operational-permission", existing_session: sessionState !== null, session_ended: sessionState === "ended" });
    }

    if (op === "open-location-session") {
      if (profile.perfil !== "motorista") throw Object.assign(new Error("O rastreamento nativo é permitido somente a motoristas ativos autorizados"), { status: 403 });
      const deviceId = String(body.device_id || "");
      const disclosureVersion = String(body.disclosure_version || "");
      const manifestIds = [...new Set(Array.isArray(body.manifest_ids) ? body.manifest_ids.map(String) : [])];
      if (!uuid(deviceId) || manifestIds.length < 1 || manifestIds.length > 20 || manifestIds.some((id) => !uuid(id)) || !/^[\w.-]{1,80}$/.test(disclosureVersion)) {
        throw Object.assign(new Error("Dispositivo, ciência ou manifestos inválidos"), { status: 400 });
      }
      const { data: manifests, error: manifestsError } = await db.from("global_manifestos")
        .select("id,motorista_id,status").in("id", manifestIds);
      if (manifestsError) throw Object.assign(new Error("Não foi possível validar os manifestos operacionais"), { status: 500 });
      if ((manifests || []).length !== manifestIds.length || (manifests || []).some((m: any) => m.motorista_id !== user.id || !["released", "in_progress"].includes(m.status))) {
        throw Object.assign(new Error("Rastreamento autorizado somente para manifestos ativos atribuídos a este motorista"), { status: 403 });
      }
      const { data: existing, error: existingError } = await db.from("global_driver_location_sessions")
        .select("id,user_id").eq("device_id", deviceId).is("ended_at", null).maybeSingle();
      if (existingError) throw Object.assign(new Error("Não foi possível verificar a sessão GPS existente"), { status: 500 });
      if (existing) throw Object.assign(new Error(existing.user_id === user.id
        ? "Já existe uma sessão GPS aberta neste aparelho; retome a sessão nativa existente"
        : "Este aparelho ainda possui uma operação GPS aberta para outro motorista; conclua ou regularize essa operação antes de trocar de conta"), { status: 409 });
      const bytes = new Uint8Array(32);
      crypto.getRandomValues(bytes);
      const trackingToken = [...bytes].map((value) => value.toString(16).padStart(2, "0")).join("");
      const tokenHash = hashHex(await crypto.subtle.digest("SHA-256", new TextEncoder().encode(trackingToken)));
      const consentedAt = new Date().toISOString();
      const { data: created, error } = await db.from("global_driver_location_sessions").insert({
        user_id: user.id, device_id: deviceId, tracking_token_hash: tokenHash,
        manifest_ids: manifestIds, disclosure_version: disclosureVersion, consented_at: consentedAt,
      }).select("id,started_at").single();
      if (error || !created) throw Object.assign(new Error("Não foi possível abrir a sessão GPS"), { status: 409 });
      return response(req, { ok: true, session_id: created.id, tracking_token: trackingToken, started_at: created.started_at });
    }

    if (op === "update-location-session") {
      if (profile.perfil !== "motorista" || !uuid(body.session_id) || !uuid(body.device_id)) throw Object.assign(new Error("Sessão GPS inválida"), { status: 400 });
      const manifestIds = [...new Set(Array.isArray(body.manifest_ids) ? body.manifest_ids.map(String) : [])];
      if (manifestIds.length < 1 || manifestIds.length > 20 || manifestIds.some((id) => !uuid(id))) throw Object.assign(new Error("Lista de manifestos inválida"), { status: 400 });
      const { data: manifests, error: manifestsError } = await db.from("global_manifestos")
        .select("id,motorista_id,status").in("id", manifestIds);
      if (manifestsError || (manifests || []).length !== manifestIds.length || (manifests || []).some((m: any) => m.motorista_id !== user.id || !["released", "in_progress"].includes(m.status))) {
        throw Object.assign(new Error("Um ou mais manifestos não estão ativos ou atribuídos a este motorista"), { status: 403 });
      }
      const { data, error } = await db.from("global_driver_location_sessions")
        .update({ manifest_ids: manifestIds }).eq("id", body.session_id).eq("user_id", user.id)
        .eq("device_id", body.device_id).is("ended_at", null).select("id").maybeSingle();
      if (error || !data) throw Object.assign(new Error("Sessão GPS inexistente ou já encerrada"), { status: 404 });
      return response(req, { ok: true, session_id: data.id, manifest_ids: manifestIds });
    }

    if (op === "resume-location-session") {
      if (profile.perfil !== "motorista" || !uuid(body.session_id) || !uuid(body.device_id)) throw Object.assign(new Error("Sessão GPS inválida"), { status: 400 });
      const manifestIds = [...new Set(Array.isArray(body.manifest_ids) ? body.manifest_ids.map(String) : [])];
      if (manifestIds.length < 1 || manifestIds.length > 20 || manifestIds.some((id) => !uuid(id))) throw Object.assign(new Error("Lista de manifestos inválida"), { status: 400 });
      const { data: session, error: sessionError } = await db.from("global_driver_location_sessions")
        .select("id,ended_at").eq("id", body.session_id).eq("user_id", user.id)
        .eq("device_id", body.device_id).maybeSingle();
      if (sessionError || !session) throw Object.assign(new Error("Sessão GPS inexistente ou fora do escopo do motorista"), { status: 404 });
      if (session.ended_at) return response(req, { ok: true, resumed: false, ended: true });
      const { data: manifests, error: manifestsError } = await db.from("global_manifestos")
        .select("id,motorista_id,status").in("id", manifestIds);
      if (manifestsError || (manifests || []).length !== manifestIds.length || (manifests || []).some((m: any) => m.motorista_id !== user.id || !["released", "in_progress"].includes(m.status))) {
        throw Object.assign(new Error("Um ou mais manifestos não estão ativos ou atribuídos a este motorista"), { status: 403 });
      }
      const bytes = new Uint8Array(32);
      crypto.getRandomValues(bytes);
      const trackingToken = [...bytes].map((value) => value.toString(16).padStart(2, "0")).join("");
      const tokenHash = hashHex(await crypto.subtle.digest("SHA-256", new TextEncoder().encode(trackingToken)));
      const { error } = await db.from("global_driver_location_sessions").update({
        tracking_token_hash: tokenHash, manifest_ids: manifestIds,
      }).eq("id", session.id).eq("user_id", user.id).eq("device_id", body.device_id).is("ended_at", null);
      if (error) throw Object.assign(new Error("Não foi possível retomar a sessão GPS"), { status: 409 });
      return response(req, { ok: true, resumed: true, session_id: session.id, tracking_token: trackingToken, manifest_ids: manifestIds });
    }

    if (op === "close-location-session") {
      if (profile.perfil !== "motorista" || !uuid(body.session_id) || !uuid(body.device_id)) throw Object.assign(new Error("Sessão GPS inválida"), { status: 400 });
      const { data: session, error: sessionError } = await db.from("global_driver_location_sessions")
        .select("id,user_id,device_id,manifest_ids,ended_at").eq("id", body.session_id)
        .eq("user_id", user.id).eq("device_id", body.device_id).maybeSingle();
      if (sessionError || !session) throw Object.assign(new Error("Sessão GPS inexistente ou fora do escopo do motorista"), { status: 404 });
      if (session.ended_at) return response(req, { ok: true, closed: true, already_ended: true, stop_tracking: true });

      const { data: currentlyActive, error: activeError } = await db.from("global_manifestos")
        .select("id").eq("motorista_id", user.id).in("status", ["released", "in_progress"]).limit(21);
      if (activeError) throw Object.assign(new Error("Não foi possível confirmar a conclusão integral da operação"), { status: 503 });
      if ((currentlyActive || []).length) {
        return response(req, { ok: true, closed: false, active_manifest_ids: (currentlyActive || []).map((item: any) => item.id) });
      }

      const ids = Array.isArray(session.manifest_ids) ? session.manifest_ids : [];
      const { data: manifestRows, error: manifestError } = ids.length
        ? await db.from("global_manifestos").select("id,status").in("id", ids)
        : { data: [], error: null };
      if (manifestError) throw Object.assign(new Error("Não foi possível conferir o encerramento dos manifestos"), { status: 503 });
      const reason = (manifestRows || []).length && (manifestRows || []).every((item: any) => item.status === "completed")
        ? "all_manifests_completed"
        : (manifestRows || []).some((item: any) => item.status === "cancelled") ? "manifest_cancelled" : "revoked";
      const { data: closed, error: closeError } = await db.from("global_driver_location_sessions")
        .update({ ended_at: new Date().toISOString(), end_reason: reason }).eq("id", session.id)
        .eq("user_id", user.id).eq("device_id", body.device_id).is("ended_at", null).select("id").maybeSingle();
      if (closeError) throw Object.assign(new Error("A sessão GPS não pôde ser encerrada"), { status: 503 });
      return response(req, { ok: true, closed: !!closed, stop_tracking: !!closed, end_reason: reason });
    }

    if (op === "register-push-token") {
      if (!uuid(body.device_id) || !["admin", "motorista"].includes(profile.perfil)) throw Object.assign(new Error("Dispositivo não autorizado"), { status: 400 });
      const platform = String(body.platform || "");
      const token = String(body.token || "").trim();
      if (!["android", "ios"].includes(platform) || token.length < 20 || token.length > 4096) throw Object.assign(new Error("Plataforma ou token push inválido"), { status: 400 });
      const tokenHash = hashHex(await crypto.subtle.digest("SHA-256", new TextEncoder().encode(token)));
      const { error } = await db.rpc("global_driver_bind_push_device", {
        p_user_id:user.id, p_device_id:body.device_id, p_platform:platform, p_token:token, p_token_hash:tokenHash,
      });
      if (error) throw Object.assign(new Error("Não foi possível registrar o dispositivo para notificações"), { status: 409 });
      return response(req, { ok: true, registered: true });
    }

    if (op === "unregister-push-token") {
      if (!uuid(body.device_id)) throw Object.assign(new Error("Dispositivo inválido"), { status: 400 });
      const token = String(body.token || "").trim();
      if (token && token.length > 4096) throw Object.assign(new Error("Token push inválido"), { status: 400 });
      let query = db.from("global_driver_push_tokens").update({ revoked_at: new Date().toISOString(), updated_at: new Date().toISOString() })
        .eq("user_id", user.id).eq("device_id", body.device_id).is("revoked_at", null);
      if (token) {
        const tokenHash = hashHex(await crypto.subtle.digest("SHA-256", new TextEncoder().encode(token)));
        query = query.eq("token_hash", tokenHash);
      }
      const { error } = await query;
      if (error) throw Object.assign(new Error("Não foi possível revogar o token push"), { status: 409 });
      return response(req, { ok: true, revoked: true });
    }

    if (op === "list-location-latest") {
      if (body.user_id !== undefined && body.user_id !== null && !uuid(body.user_id)) throw Object.assign(new Error("Identificador de motorista inválido"), { status: 400 });
      let query = db.from("global_driver_location_latest")
        .select("user_id,session_id,device_id,manifest_ids,sample_id,latitude,longitude,accuracy_m,speed_mps,heading_deg,captured_at,received_at,updated_at");
      if (body.user_id) query = query.eq("user_id", body.user_id);
      const { data, error } = await query.order("received_at", { ascending: false }).limit(body.user_id ? 1 : 500);
      if (error) throw Object.assign(new Error("Não foi possível carregar as últimas posições nativas"), { status: 500 });
      return response(req, { locations: data || [], refreshed_at: new Date().toISOString() });
    }

    if (op === "list-location-history") {
      if (!uuid(body.user_id)) throw Object.assign(new Error("Identificador de motorista inválido"), { status: 400 });
      const limit = Math.min(1000, Math.max(1, Number.isInteger(Number(body.limit)) ? Number(body.limit) : 500));
      const before = body.before ? Date.parse(String(body.before)) : Date.now() + 60_000;
      if (!Number.isFinite(before)) throw Object.assign(new Error("Cursor de histórico inválido"), { status: 400 });
      const { data, error } = await db.from("global_driver_location_samples")
        .select("sample_id,session_id,user_id,device_id,manifest_ids,latitude,longitude,accuracy_m,speed_mps,heading_deg,captured_at,received_at")
        .eq("user_id", body.user_id).lt("captured_at", new Date(before).toISOString())
        .order("captured_at", { ascending: false }).order("id", { ascending: false }).limit(limit);
      if (error) throw Object.assign(new Error("Não foi possível carregar o histórico de deslocamento"), { status: 500 });
      return response(req, { samples: data || [], has_more: (data || []).length === limit, next_before: data?.at(-1)?.captured_at || null });
    }

    if (op === "list-driver-logout-audit") {
      const limit = Math.min(500, Math.max(1, Number.isInteger(Number(body.limit)) ? Number(body.limit) : 250));
      const { data, error } = await db.from("global_driver_logout_audit")
        .select("id,event_id,session_id,user_id,device_id,manifest_ids,logged_out_at,received_at")
        .order("received_at", { ascending: false }).limit(limit);
      if (error) throw Object.assign(new Error("Não foi possível carregar os eventos de logout"), { status: 500 });
      return response(req, { events: data || [] });
    }

    if (op === "list-unread-messages") {
      const isCentral = profile.perfil !== "motorista";
      const manifestRows: any[] = [];
      for (let offset = 0; offset < 100_000; ) {
        let query = db.from("global_manifestos").select("id,motorista_id,criado_por")
          .in("status", ["released", "in_progress", "completed"])
          .order("criado_em", { ascending: false }).range(offset, offset + 499);
        if (profile.perfil === "motorista") query = query.eq("motorista_id", user.id);
        const { data, error } = await query;
        if (error) throw Object.assign(new Error("Não foi possível recuperar as conversas pendentes"), { status: 500 });
        const batch = data || [];
        manifestRows.push(...batch);
        if (batch.length < 500) break;
        offset += batch.length;
      }
      const manifests = new Map(manifestRows.map((row: any) => [String(row.id), row]));
      const manifestIds = [...manifests.keys()];
      const pendingRows: any[] = [];
      for (let start = 0; start < manifestIds.length; start += 100) {
        const ids = manifestIds.slice(start, start + 100);
        for (let offset = 0; offset < 100_000; ) {
          const { data, error } = await db.from("global_manifesto_mensagens")
            .select("id,manifesto_id,sender_user_id,recipient_user_id,created_at,received_at,read_at")
            .in("manifesto_id", ids).is("read_at", null)
            .order("created_at", { ascending: true }).order("id", { ascending: true })
            .range(offset, offset + 499);
          if (error) throw Object.assign(new Error("Não foi possível recuperar as mensagens não lidas"), { status: 500 });
          const batch = data || [];
          pendingRows.push(...batch);
          if (batch.length < 500) break;
          offset += batch.length;
        }
      }
      const messages = pendingRows.filter((message: any) => {
        const manifest: any = manifests.get(String(message.manifesto_id));
        if (!manifest) return false;
        return isCentral
          ? message.recipient_user_id === user.id || message.sender_user_id === manifests.get(String(message.manifesto_id))?.motorista_id
          : message.recipient_user_id === user.id;
      });
      const receiptIds = messages.filter((message: any) => !message.received_at && (
        message.recipient_user_id === user.id || (isCentral && message.sender_user_id === manifests.get(String(message.manifesto_id))?.motorista_id)
      )).map((message: any) => message.id);
      const receivedAt = new Date().toISOString();
      for (let start = 0; start < receiptIds.length; start += 200) {
        const { error } = await db.from("global_manifesto_mensagens").update({ received_at: receivedAt })
          .in("id", receiptIds.slice(start, start + 200)).is("received_at", null);
        if (error) throw Object.assign(new Error("Não foi possível confirmar o recebimento das mensagens"), { status: 409 });
      }
      return response(req, { messages: messages.map((message: any) => receiptIds.includes(message.id) ? { ...message, received_at: receivedAt } : message) });
    }

    if (op === "list-messages" || op === "send-message" || op === "receive-message" || op === "read-message") {
      const manifest = await authorizeManifest(db, profile, String(body.manifest_id || ""));
      const assignedDriver = String(manifest.motorista_id || "");
      const isAssignedDriver = profile.perfil === "motorista" && user.id === assignedDriver;
      const isCentral = profile.perfil !== "motorista";
      if (!isCentral && !isAssignedDriver) throw Object.assign(new Error("Acesso à conversa não autorizado"), { status: 404 });
      if (op === "list-messages") {
        const limit = Math.min(500, Math.max(1, Number.isInteger(Number(body.limit)) ? Number(body.limit) : 500));
        const offset = Math.min(100_000, Math.max(0, Number.isInteger(Number(body.offset)) ? Number(body.offset) : 0));
        const { data, error } = await db.from("global_manifesto_mensagens")
          .select("id,manifesto_id,sender_user_id,recipient_user_id,body,created_at,received_at,read_at")
          .eq("manifesto_id", manifest.id).order("created_at", { ascending: true }).order("id", { ascending: true })
          .range(offset, offset + limit - 1);
        if (error) throw Object.assign(new Error("Não foi possível carregar as mensagens"),{status:500});
        return response(req,{messages:data||[],has_more:(data||[]).length===limit,next_offset:offset+limit});
      }
      if (op === "receive-message") {
        if (!uuid(body.message_id)) throw Object.assign(new Error("Mensagem inválida"), { status: 400 });
        const { data: message, error: lookupError } = await db.from("global_manifesto_mensagens")
          .select("id,sender_user_id,recipient_user_id,received_at").eq("id", body.message_id).eq("manifesto_id", manifest.id).maybeSingle();
        if (lookupError || !message) throw Object.assign(new Error("Mensagem não encontrada"), { status: 404 });
        const isCentralReceipt = isCentral && message.sender_user_id === assignedDriver && message.recipient_user_id === String(manifest.criado_por || "");
        if (message.recipient_user_id !== user.id && !isCentralReceipt) throw Object.assign(new Error("Acesso à mensagem não autorizado"), { status: 404 });
        if (message.received_at) return response(req, { ok: true, received: message });
        const receivedAt = new Date().toISOString();
        const { data, error } = await db.from("global_manifesto_mensagens").update({ received_at: receivedAt })
          .eq("id", message.id).eq("manifesto_id", manifest.id).is("received_at", null)
          .select("id,received_at").maybeSingle();
        if (error) throw Object.assign(new Error("Não foi possível confirmar o recebimento"), { status: 409 });
        return response(req, { ok: true, received: data || { id: message.id, received_at: receivedAt } });
      }
      if (op === "read-message") {
        if (!uuid(body.message_id)) throw Object.assign(new Error("Mensagem inválida"),{status:400});
        let query = db.from("global_manifesto_mensagens").update({ read_at: new Date().toISOString() })
          .eq("id", body.message_id).eq("manifesto_id", manifest.id).is("read_at", null);
        if (isAssignedDriver) query = query.eq("recipient_user_id", user.id);
        else query = query.eq("sender_user_id", assignedDriver).eq("recipient_user_id", String(manifest.criado_por || ""));
        const {data,error}=await query.select("id,read_at").maybeSingle();
        if(error)throw Object.assign(new Error("Não foi possível confirmar a leitura"),{status:409});
        return response(req,{ok:true,read:data||null});
      }
      const text=String(body.body||"").trim();
      if(text.length<1||text.length>1000)throw Object.assign(new Error("A mensagem deve ter de 1 a 1.000 caracteres"),{status:400});
      if (isAssignedDriver && body.safe_to_message !== true) throw Object.assign(new Error("Confirme que está parado em local seguro antes de enviar"), { status: 400 });
      if (isAssignedDriver && manifest.status !== "in_progress") throw Object.assign(new Error("O motorista só pode responder durante uma viagem ativa"), { status: 409 });
      let recipient: string;
      if(isAssignedDriver) recipient=String(manifest.criado_por||"");
      else recipient=assignedDriver;
      if(!uuid(recipient))throw Object.assign(new Error("Destinatário da conversa indisponível"),{status:409});
      const {data,error}=await db.from("global_manifesto_mensagens").insert({manifesto_id:manifest.id,sender_user_id:user.id,recipient_user_id:recipient,body:text}).select("id,manifesto_id,sender_user_id,recipient_user_id,body,created_at,received_at,read_at").single();
      if(error)throw Object.assign(new Error("A mensagem não pôde ser enviada"),{status:409});
      if(isCentral && data?.id) queueDriverPush(db,manifest.id,"message",data.id);
      return response(req,{ok:true,message:data});
    }

    if (op === "list") {
      const columns = "id,numero_manifesto,data_emissao,motorista_id,motorista_nome,placa,tipo_veiculo,numero_frete,status,versao_rota,criado_em,liberado_em,iniciado_em,observacoes_originais,totais,entregas_total,entregas_concluidas" + (profile.perfil === "admin" ? ",hash_pdf" : "");
      const pageLimit = Math.min(250, Math.max(1, Number.isInteger(Number(body.limit)) ? Number(body.limit) : 250));
      const offset = Math.min(100_000, Math.max(0, Number.isInteger(Number(body.offset)) ? Number(body.offset) : 0));
      let query = db.from("global_manifestos").select(columns).order("criado_em", { ascending: false }).range(offset, offset + pageLimit);
      if (profile.perfil === "motorista") {
        query = query.eq("motorista_id", user.id).in("status", ["released", "in_progress", "completed"]);
      } else if (profile.perfil === "rastreamento") query = query.in("status", ["draft", "planned", "released", "in_progress", "completed"]);
      const { data, error } = await query;
      if (error) throw Object.assign(new Error("Falha ao listar manifestos"), { status: 500 });
      const pendingLimit = Math.min(250, Math.max(1, Number.isInteger(Number(body.pending_limit)) ? Number(body.pending_limit) : 250));
      const pendingOffset = Math.min(100_000, Math.max(0, Number.isInteger(Number(body.pending_offset)) ? Number(body.pending_offset) : 0));
      const { data: pending, error: pendingError } = profile.perfil === "admin"
        ? await db.from("global_manifesto_alteracoes").select("id,manifesto_id,motorista_id,motivo,motivo_detalhe,impacto_sla,status,criado_em,sequencia_original,sequencia_proposta").in("status", ["pending_approval", "applied_with_warning"]).order("criado_em", { ascending: true }).range(pendingOffset, pendingOffset + pendingLimit)
        : { data: [], error: null };
      if (pendingError) throw Object.assign(new Error("Falha ao listar solicitações de alteração"), { status: 500 });
      const manifestRows = data || [];
      const pendingRows = pending || [];
      return response(req, { manifests: manifestRows.slice(0, pageLimit), manifests_has_more: manifestRows.length > pageLimit, manifests_next_offset: offset + pageLimit,
        pending_changes: pendingRows.slice(0, pendingLimit), pending_has_more: pendingRows.length > pendingLimit, pending_next_offset: pendingOffset + pendingLimit });
    }

    if (op === "create-draft") {
      const p = body.manifest;
      if (!p || typeof p !== "object" || Array.isArray(p) || !uuid(p.id) || !/^[a-f0-9]{64}$/.test(String(p.source_sha256 || "")) || p.source_pdf_path !== `manifestos/${p.id}/${p.source_sha256}.pdf`) throw Object.assign(new Error("Documento ou caminho de PDF inválido"), { status: 400 });
      const hasDriver = p.driver_id !== null && p.driver_id !== undefined && String(p.driver_id).trim() !== "";
      const selectedDriver = hasDriver ? await loadActiveDriver(db, p.driver_id) : null;
      p.driver_id = selectedDriver?.user_id || null;
      p.driver_name = selectedDriver ? String(selectedDriver.nome || selectedDriver.email || selectedDriver.user_id) : null;
      const { data: previousManifest, error: previousError } = await db.from("global_manifestos").select("hash_pdf,caminho_pdf").eq("id", p.id).maybeSingle();
      if (previousError) throw Object.assign(new Error("Não foi possível validar o PDF já associado ao rascunho"), { status: 500 });
      const cleanupCandidate = !(previousManifest?.hash_pdf === p.source_sha256 && previousManifest?.caminho_pdf === p.source_pdf_path);
      const { data: pdf, error: pdfError } = await db.storage.from("global-entregas").download(p.source_pdf_path);
      if (pdfError || !pdf) {
        if (cleanupCandidate) await removeUploadedPdf(db, p.source_pdf_path);
        throw Object.assign(new Error("O PDF original não foi localizado no Storage privado"), { status: 400 });
      }
      if (pdf.size < 5 || pdf.size > MAX_PDF_BYTES) {
        if (cleanupCandidate) await removeUploadedPdf(db, p.source_pdf_path);
        throw Object.assign(new Error("O PDF original excede o limite permitido"), { status: 413 });
      }
      const pdfBytes = await pdf.arrayBuffer();
      if (new TextDecoder().decode(pdfBytes.slice(0, 5)) !== "%PDF-" || hashHex(await crypto.subtle.digest("SHA-256", pdfBytes)) !== p.source_sha256) {
        if (cleanupCandidate) await removeUploadedPdf(db, p.source_pdf_path);
        throw Object.assign(new Error("A integridade do PDF original não corresponde ao hash informado"), { status: 409 });
      }
      const { data, error } = await db.rpc("global_manifesto_salvar_rascunho", { p_ator: user.id, p_payload: p });
      if (error) {
        if (cleanupCandidate) await removeUploadedPdf(db, p.source_pdf_path);
        throw Object.assign(new Error(error.message.includes("duplicate key") ? "Este documento já foi importado" : "Não foi possível salvar o rascunho; revise campos e duplicidade"), { status: 409 });
      }
      return response(req, { id: data, status: "draft" });
    }

    if (op === "get") {
      const manifest = await authorizeManifest(db, profile, String(body.id || ""), true);
      const isAdmin = profile.perfil === "admin";
      const result = await detail(db, manifest, isAdmin, isAdmin);
      const collaborativePlanning = !isAdmin && profile.perfil !== "motorista"
        && ["draft", "planned"].includes(manifest.status)
        && profile.permission_codes.includes("manifestos.view")
        && profile.permission_codes.includes("manifestos.edit");
      const ownPlanning = !isAdmin && ["draft", "planned"].includes(manifest.status)
        && String(manifest.criado_por || "") === String(user.id)
        && profile.permission_codes.includes("manifestos.edit");
      if (collaborativePlanning || ownPlanning) {
        result.manifest.hash_pdf = manifest.hash_pdf;
        result.manifest.caminho_pdf = manifest.caminho_pdf;
      }
      if ((isAdmin || collaborativePlanning || ownPlanning) && body.include_pdf === true && manifest.caminho_pdf) {
        const { data, error } = await db.storage.from("global-entregas").createSignedUrl(manifest.caminho_pdf, 300);
        if (error) throw Object.assign(new Error("Não foi possível emitir acesso temporário ao PDF"), { status: 500 });
        result.manifest.pdf_signed_url = data.signedUrl;
      }
      return response(req, result);
    }

    if (op === "start-manifest") {
      if (profile.perfil !== "motorista") throw Object.assign(new Error("Somente o motorista atribuído pode iniciar o manifesto"), { status: 403 });
      const manifest = await authorizeManifest(db, profile, String(body.id || ""));
      if (body.acknowledged !== true) throw Object.assign(new Error("Leia as observações operacionais e confirme ciência antes de iniciar a viagem"), { status: 400 });
      // The installed native app must establish tracking while the manifesto is still released.
      // Existing in-progress trips and the legacy browser workflow remain unaffected.
      const nativeOrigin = ["capacitor://localhost", "ionic://localhost", "https://localhost", "http://localhost"].includes(req.headers.get("Origin") || "");
      if (manifest.status === "released" && nativeOrigin) {
        requirePermission(profile, "rotaIntegrada.track");
        const { data: gps, error: gpsError } = await db.from("global_driver_location_latest")
          .select("session_id,device_id,manifest_ids,latitude,longitude,accuracy_m,captured_at,received_at")
          .eq("user_id", user.id).maybeSingle();
        if (gpsError) throw Object.assign(new Error("Não foi possível confirmar a localização. Tente novamente com internet antes de iniciar a viagem."), { status: 503 });
        const now = Date.now();
        const captured = Date.parse(gps?.captured_at || "");
        const received = Date.parse(gps?.received_at || "");
        const recentPosition = gps && validMonitorPosition(gps) && Number.isFinite(Number(gps.accuracy_m)) &&
          Number(gps.accuracy_m) >= 0 && Number(gps.accuracy_m) <= 500 &&
          Array.isArray(gps.manifest_ids) && gps.manifest_ids.includes(manifest.id) &&
          Number.isFinite(captured) && captured >= now - 120_000 && captured <= now + 60_000 &&
          Number.isFinite(received) && received >= now - 120_000 && received <= now + 60_000;
        let trackingActive = false;
        if (recentPosition) {
          const { data: gpsSession, error: gpsSessionError } = await db.from("global_driver_location_sessions")
            .select("id,manifest_ids,consented_at").eq("id", gps.session_id).eq("device_id", gps.device_id)
            .eq("user_id", user.id).is("ended_at", null).maybeSingle();
          if (gpsSessionError) throw Object.assign(new Error("Não foi possível confirmar a sessão GPS. Tente novamente antes de iniciar a viagem."), { status: 503 });
          trackingActive = !!gpsSession?.consented_at && Array.isArray(gpsSession.manifest_ids) && gpsSession.manifest_ids.includes(manifest.id);
        }
        if (!trackingActive) throw Object.assign(new Error("LOCALIZAÇÃO OBRIGATÓRIA: ative o GPS do celular e permita a localização do Global Driver o tempo todo nas configurações do aparelho. Retorne ao aplicativo, aguarde a sincronização da primeira posição e tente iniciar a viagem novamente."), { status: 409 });
      }
      const observations = String(manifest.observacoes_originais || "");
      const observationsHash = hashHex(await crypto.subtle.digest("SHA-256", new TextEncoder().encode(observations)));
      const { data, error } = await db.rpc("global_manifesto_iniciar_com_ciencia", {
        p_ator: user.id, p_manifesto: manifest.id, p_ciente: true, p_observacoes_sha256: observationsHash,
      });
      if (error) throw Object.assign(new Error("O manifesto não pôde ser iniciado"), { status: 409 });
      return response(req, { ok: true, started: data });
    }

    if (op === "delivery-attempt-failed") {
      if (profile.perfil !== "motorista") throw Object.assign(new Error("Somente o motorista atribuído pode registrar tentativa de entrega"), { status: 403 });
      const manifest = await authorizeManifest(db, profile, String(body.manifest_id || ""));
      if (manifest.status !== "in_progress") throw Object.assign(new Error("Inicie a viagem antes de registrar uma tentativa"), { status: 409 });
      if (!uuid(body.delivery_id) || !uuid(body.attempt_id)) throw Object.assign(new Error("Identificador de tentativa inválido"), { status: 400 });
      const reason = String(body.reason || "").trim();
      if (reason.length < 5 || reason.length > 500) throw Object.assign(new Error("Informe um motivo entre 5 e 500 caracteres"), { status: 400 });
      const { data: invoice, error: invoiceError } = await db.from("global_manifesto_entregas")
        .select("id,numero_nf,entrega_id").eq("manifesto_id", manifest.id).eq("entrega_id", body.delivery_id).maybeSingle();
      if (invoiceError || !invoice) throw Object.assign(new Error("NF não pertence a este manifesto"), { status: 404 });
      const { data: delivery, error: deliveryError } = await db.from("global_entregas")
        .select("id,status,motorista_id").eq("id", invoice.entrega_id).maybeSingle();
      if (deliveryError || !delivery || delivery.motorista_id !== user.id) throw Object.assign(new Error("Entrega não atribuída a este motorista"), { status: 404 });
      if (delivery.status === "entregue") throw Object.assign(new Error("A NF já foi baixada como entregue; não é possível registrar insucesso"), { status: 409 });
      const { data: duplicate, error: duplicateError } = await db.from("global_manifesto_rota_auditoria")
        .select("id").eq("manifesto_id", manifest.id).eq("evento", "delivery_attempt_failed")
        .contains("detalhes", { attempt_id: body.attempt_id }).maybeSingle();
      if (duplicateError) throw Object.assign(new Error("Não foi possível verificar a tentativa anterior"), { status: 500 });
      if (duplicate) return response(req, { ok: true, duplicate: true, attempt_id: body.attempt_id });
      const tripDetail = await detail(db, manifest, false, false);
      const activeTrip = CORE.buildDriverTripView([tripDetail], []).trips[0];
      if (!activeTrip?.currentInvoice || String(activeTrip.currentInvoice.id) !== String(invoice.id) || String(activeTrip.currentInvoice.entrega_id) !== String(delivery.id)) {
        throw Object.assign(new Error("Registre tentativa somente para a próxima NF da viagem"), { status: 409 });
      }
      const attemptedAt = new Date().toISOString();
      const { error: auditError } = await db.from("global_manifesto_rota_auditoria").insert({
        manifesto_id: manifest.id, ator_id: user.id, evento: "delivery_attempt_failed",
        detalhes: { attempt_id: body.attempt_id, invoice_id: invoice.id, delivery_id: delivery.id, invoice_number: invoice.numero_nf, reason, attempted_at: attemptedAt },
        registrado_em: attemptedAt,
      });
      if (auditError) throw Object.assign(new Error("A tentativa malsucedida não pôde ser registrada"), { status: 409 });
      return response(req, { ok: true, attempt_id: body.attempt_id, attempted_at: attemptedAt, delivery_status: delivery.status });
    }

    if (op === "complete-manifest") {
      if (profile.perfil !== "motorista") throw Object.assign(new Error("Somente o motorista atribuído pode concluir a viagem"), { status: 403 });
      const manifest = await authorizeManifest(db, profile, String(body.id || ""));
      const { data, error } = await db.rpc("global_manifesto_concluir_com_tentativas", { p_ator: user.id, p_manifesto: manifest.id });
      if (error) throw Object.assign(new Error("A viagem só pode ser concluída depois que todas as NFs forem entregues ou tiverem insucesso auditado"), { status: 409 });
      return response(req, { ok: true, completed: data });
    }

    if (op === "calculate-route" || op === "save-route") {
      const manifest = await authorizeManifest(db, profile, String(body.id || ""));
      if (!["draft", "planned", "released"].includes(manifest.status)) throw Object.assign(new Error("Este estado do manifesto não permite recalcular a rota"), { status: 409 });
      if (Object.prototype.hasOwnProperty.call(body, "departure_at") && op !== "calculate-route") {
        throw Object.assign(new Error("departure_at só é aceito na prévia administrativa somente leitura"), { status: 400 });
      }
      let diagnosticDepartureAt: string | undefined;
      if (Object.prototype.hasOwnProperty.call(body, "departure_at")) {
        const epoch = typeof body.departure_at === "string" ? Date.parse(body.departure_at) : NaN;
        if (!Number.isFinite(epoch) || epoch < Date.now() + 15_000 || epoch > Date.now() + 48 * 60 * 60_000) {
          throw Object.assign(new Error("A prévia somente leitura exige partida futura dentro de 48 horas"), { status: 400 });
        }
        diagnosticDepartureAt = new Date(epoch).toISOString();
      }
      if (manifest.status === "released" && (manifest.iniciado_em || Number(manifest.entregas_concluidas || 0) > 0)) {
        throw Object.assign(new Error("Após o início do manifesto, a rota deve ser recalculada pela posição atual do motorista"), { status: 409 });
      }
      const data = await detail(db, manifest, false, true);
      let calculated: any = null, providerFailure: any = null, provisionalRequired: any = null;
      try { calculated = await calculate(db, manifest, data, { sequence: body.sequence, departure_at: diagnosticDepartureAt }); }
      catch (error: any) {
        if (error?.routeProviderFailure === true) {
          providerFailure = error;
          console.warn("[global-manifestos] Google Routes request failed", JSON.stringify(error.routeDiagnostics || { phase: "matrix", reason: "provider_error" }));
        } else if (error?.routeProvisionalRequired === true) provisionalRequired = error;
        else throw error;
      }
      const providerUnavailable = !!providerFailure || (!!calculated && !calculated.result.feasible && Number(calculated.matrixDiagnostics?.unavailable_pairs || 0) > 0);
      if (providerUnavailable || provisionalRequired) {
        const diagnostics = providerFailure?.routeDiagnostics || provisionalRequired?.routeDiagnostics || calculated?.matrixDiagnostics || null;
        const route = provisionalRouteDocument(data, diagnostics);
        if (op === "calculate-route") return response(req, { route, blockers: route.metrics.blockers, provider_unavailable: providerUnavailable, warning: route.metrics.map_warning });
        const activeRoute = (data.routes || []).find((item: any) => item.status === "active");
        if (providerUnavailable && activeRoute) {
          return response(req, {
            route: storedRouteDocument(activeRoute), route_id: activeRoute.id, status: manifest.status,
            provider_unavailable: true, warning: "O serviço de roteirização continua indisponível; a rota ativa e seu histórico foram preservados."
          });
        }
        const { data: routeId, error } = await db.rpc("global_manifesto_planejar", { p_ator: user.id, p_manifesto: manifest.id, p_rota: route });
        if (error) throw Object.assign(new Error("A sequência provisória não pôde ser salva; revise os dados e restrições do manifesto"), { status: 409 });
        return response(req, { route, route_id: routeId, status: "planned", provider_unavailable: providerUnavailable, warning: route.metrics.map_warning });
      }
      const { result, trafficAware, matrixDiagnostics } = calculated;
      if (op === "calculate-route" || !result.feasible) {
        const blockers = result.blockers || [];
        return response(req, { route: routeDocument(result, trafficAware, matrixDiagnostics), blockers, ...(result.feasible ? {} : { error: blockers.join(" ") }) }, result.feasible ? 200 : 422);
      }
      const route = routeDocument(result, trafficAware, matrixDiagnostics);
      const { data: routeId, error } = await db.rpc("global_manifesto_planejar", { p_ator: user.id, p_manifesto: manifest.id, p_rota: route });
      if (error) throw Object.assign(new Error("A rota calculada não pôde ser salva; revise o checklist e as restrições"), { status: 409 });
      return response(req, { route, route_id: routeId, status: manifest.status === "released" ? "released" : "planned" });
    }

    if (op === "release") {
      const manifest = await authorizeManifest(db, profile, String(body.id || ""));
      if (!uuid(body.route_id)) throw Object.assign(new Error("Rota atual obrigatória"), { status: 400 });
      const detailData = await detail(db, manifest, false, true);
      if (!restrictionsResolved(detailData)) throw Object.assign(new Error("Há restrições obrigatórias sem associação confirmada, horário aplicado ou auditoria administrativa válida"), { status: 409 });
      const { data, error } = await db.rpc("global_manifesto_liberar", { p_ator: user.id, p_manifesto: manifest.id, p_rota: body.route_id });
      if (error) throw Object.assign(new Error("Liberação recusada; revise restrições, duplicidades e checklist"), { status: 409 });
      if (!["released","in_progress"].includes(manifest.status)) queueDriverPush(db,manifest.id,"released");
      return response(req, { ok: true, released_invoices: data });
    }

    if (op === "preview-reorder") {
      if (profile.perfil !== "motorista") throw Object.assign(new Error("A prévia de reordenação está disponível somente ao motorista atribuído"), { status: 403 });
      const manifest = await authorizeManifest(db, profile, String(body.id || ""));
      const data = await detail(db, manifest, false);
      const seq = Array.isArray(body.sequence) ? body.sequence.map(String) : [];
      const current = (data.stops || []).map((s: any) => String(s.id));
      const doneStops = data.invoices.filter((i: any) => i.delivery_status === "entregue").map((i: any) => String(i.parada_id));
      const validation = CORE.evaluateReorder(current, seq, doneStops);
      if (!validation.ok || !validation.changed) throw Object.assign(new Error(validation.reason || "A sequência proposta não mudou"), { status: 400 });
      const location = requireParkedLocation(body);
      const baseline = data.routes?.find((r: any) => r.status === "active") || data.routes?.[0];
      let calculated: any;
      try {
        calculated = await calculate(db, manifest, data, { sequence: seq, origin: { location: { latitude: location.latitude, longitude: location.longitude } }, departure_at: new Date().toISOString() });
      } catch {
        calculated = { result: { feasible: false, blocked: true, blockers: ["Não foi possível calcular impacto com a fonte de rotas"], sequence: seq }, trafficAware: false };
      }
      const impact = calculated.result.blocked ? "unknown" : marginRisk(calculated.result, data, baseline);
      return response(req, { impact, route: routeDocument(calculated.result, calculated.trafficAware), warnings: calculated.result.blockers || [] });
    }

    if (op === "reorder") {
      if (profile.perfil !== "motorista") throw Object.assign(new Error("Apenas o motorista atribuído pode solicitar reordenação"), { status: 403 });
      const manifest = await authorizeManifest(db, profile, String(body.id || ""));
      const data = await detail(db, manifest, false);
      const seq = Array.isArray(body.sequence) ? body.sequence.map(String) : [];
      const stops = normalizeStops(data);
      const current = (data.stops || []).map((s: any) => s.id);
      const doneStops = data.invoices.filter((i: any) => i.delivery_status === "entregue").map((i: any) => i.parada_id);
      const validation = CORE.evaluateReorder(current, seq, doneStops);
      if (!validation.ok || !validation.changed) throw Object.assign(new Error(validation.reason || "A sequência não mudou"), { status: 400 });
      const location = requireParkedLocation(body);
      const latestRoute = data.routes?.[0];
      const origin = { location: { latitude: location.latitude, longitude: location.longitude } };
      const departureAt = new Date().toISOString();
      let calculated: any;
      try { calculated = await calculate(db, { ...manifest, jornada_confirmada: manifest.jornada_confirmada }, data, { sequence: seq, origin, departure_at: departureAt }); }
      catch { calculated = { result: { feasible: false, blocked: true, blockers: ["Não foi possível calcular impacto com a fonte de rotas"], sequence: seq }, trafficAware: false }; }
      const impact = calculated.result.blocked ? "unknown" : marginRisk(calculated.result, data, latestRoute);
      const route = routeDocument(calculated.result, calculated.trafficAware);
      const reason = String(body.reason || "");
      const reasonDetail = String(body.reason_detail || "").trim();
      const observations = String(body.observations || "");
      const { data: result, error } = await db.rpc("global_manifesto_solicitar_reordenacao", {
        p_ator: user.id, p_manifesto: manifest.id, p_sequencia: seq, p_sequencia_original: current, p_motivo: reason, p_detalhe: reasonDetail,
        p_ciente: body.acknowledged === true, p_observacoes: observations, p_impacto: impact,
        p_localizacao: location, p_rota: calculated.result.blocked ? null : route, p_estacionado: body.parked_confirmed === true,
      });
      if (error) throw Object.assign(new Error("Solicitação recusada; faltam ciência, motivo ou validação da sequência"), { status: 409 });
      return response(req, { change: result, impact, route, warnings: calculated.result.blockers || [] });
    }

    if (op === "decide-change") {
      if (profile.perfil !== "admin") throw Object.assign(new Error("Acesso administrativo necessário"), { status: 403 });
      if (!uuid(body.change_id)) throw Object.assign(new Error("Solicitação inválida"), { status: 400 });
      const { data: change, error: changeError } = await db.from("global_manifesto_alteracoes").select("*").eq("id", body.change_id).maybeSingle();
      if (changeError || !change || change.status !== "pending_approval") throw Object.assign(new Error("Solicitação não encontrada ou já decidida"), { status: 404 });
      let route: any = null;
      let adminReason = String(body.admin_reason || "").trim();
      if (body.approve === true) {
        const manifest = await authorizeManifest(db, profile, change.manifesto_id);
        const data = await detail(db, manifest, false, true);
        const seq = (change.sequencia_proposta || []).map(String);
        const currentLocation = change.localizacao && Number.isFinite(Number(change.localizacao.latitude)) && Number.isFinite(Number(change.localizacao.longitude))
          ? { location: { latitude: Number(change.localizacao.latitude), longitude: Number(change.localizacao.longitude) } }
          : { address: manifest.endereco_origem };
        const { result, trafficAware } = await calculate(db, manifest, data, { sequence: seq, origin: currentLocation, departure_at: new Date().toISOString() });
        if (!result.feasible && !(change.impacto_sla === "mandatory_violation" && body.override_authorized === true && adminReason.length >= 10)) {
          return response(req, { error: "Rota não comprovada como viável. Para autorizar exceção a compromisso obrigatório, confirme a exceção e registre justificativa administrativa com pelo menos 10 caracteres.", route: routeDocument(result, trafficAware) }, 422);
        }
        route = routeDocument(result, trafficAware);
        if (!result.feasible) route = { ...route, admin_override: true, approval_reason: adminReason };
      }
      const { data, error } = await db.rpc("global_manifesto_decidir_reordenacao", {
        p_ator: user.id, p_solicitacao: body.change_id, p_aprovar: body.approve === true,
        p_rota: route, p_motivo_admin: adminReason,
      });
      if (error) throw Object.assign(new Error("A decisão não pôde ser registrada"), { status: 409 });
      return response(req, { decision: data, route });
    }

    if (op === "legacy-route-monitor") {
      const { data: deliveries, error } = await db.from("global_entregas")
        .select("id,numero_nf,destinatario,motorista_nome,endereco_entrega,cidade,uf,motorista_id,status,confirmado,entregue_em")
        .eq("status", "pendente").eq("confirmado", false).order("created_at", { ascending: false }).range(0, 4999);
      if (error) throw Object.assign(new Error("Falha ao listar as entregas em aberto"), { status: 500 });
      const positions = profile.permission_codes.includes("monitoramento.view_gps")
        ? await monitorPositions(db, (deliveries || []).map((row: any) => row.id)) : [];
      return response(req, { deliveries: deliveries || [], positions, has_more: (deliveries || []).length === 5000 });
    }

    if (op === "monitor-list") {
      const limit = Math.min(250, Math.max(1, Number.isInteger(Number(body.limit)) ? Number(body.limit) : 250));
      const offset = Math.min(100_000, Math.max(0, Number.isInteger(Number(body.offset)) ? Number(body.offset) : 0));
      const columns = "id,numero_manifesto,data_emissao,motorista_id,motorista_nome,placa,tipo_veiculo,numero_frete,status,versao_rota,criado_em,liberado_em,iniciado_em,observacoes_originais,totais,entregas_total,entregas_concluidas";
      const { data: rows, error } = await db.from("global_manifestos").select(columns)
        .in("status", ["planned", "released", "in_progress", "completed"])
        .order("criado_em", { ascending: false }).range(offset, offset + limit);
      if (error) throw Object.assign(new Error("Falha ao listar os manifestos da Torre de Controle"), { status: 500 });
      const page = (rows || []).slice(0, limit);
      const details = await mapLimit(page, 6, (manifest: any) => detail(db, manifest, false, false));
      const activeIds = details.filter((item: any) => ["released", "in_progress"].includes(item.manifest?.status))
        .flatMap((item: any) => (item.invoices || []).map((invoice: any) => invoice.entrega_id).filter(Boolean));
      const positions = profile.permission_codes.includes("gdMonitor.view_gps") ? await monitorPositions(db, activeIds) : [];
      return response(req, {
        manifests: details.map((item: any) => item.manifest), details, positions,
        has_more: (rows || []).length > limit, next_offset: offset + page.length,
      });
    }

    if (op === "monitor-gps") {
      const manifestId = String(body.id || "");
      if (!uuid(manifestId)) throw Object.assign(new Error("Identificador de manifesto inválido"), { status: 400 });
      const { data: manifest, error: manifestError } = await db.from("global_manifestos").select("id,status").eq("id", manifestId).maybeSingle();
      if (manifestError || !manifest) throw Object.assign(new Error("Manifesto não encontrado"), { status: 404 });
      if (!["released", "in_progress"].includes(manifest.status)) return response(req, { positions: [] });
      const { data: links, error: linksError } = await db.from("global_manifesto_entregas").select("entrega_id").eq("manifesto_id", manifestId);
      if (linksError) throw Object.assign(new Error("Falha ao consultar entregas do manifesto"), { status: 500 });
      const positions = await monitorPositions(db, (links || []).map((row: any) => row.entrega_id).filter(Boolean));
      return response(req, { positions });
    }

    throw Object.assign(new Error("Operação desconhecida"), { status: 400 });
  } catch (error: any) {
    if (uploadedPath) await removeUploadedPdf(createClient(PROJECT_URL, Deno.env.get("SUPABASE_SERVICE_ROLE_KEY") || "", { auth: { persistSession: false } }), uploadedPath);
    const status = Number(error?.status) || 500;
    const message = status >= 500 ? (status === 503 ? error.message : "Falha interna ao processar o manifesto") : error.message;
    return response(req, { error: message }, status);
  }
});
