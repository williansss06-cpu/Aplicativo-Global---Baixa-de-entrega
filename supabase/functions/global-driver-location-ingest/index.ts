import { createClient } from "npm:@supabase/supabase-js@2.57.0";

const PROJECT_URL = Deno.env.get("SUPABASE_URL") || "https://gdlgceoliupjinkgunxe.supabase.co";
const SERVICE_KEY = Deno.env.get("SUPABASE_SERVICE_ROLE_KEY") || "";
const ALLOWED_ORIGINS = new Set([
  "https://williansss06-cpu.github.io",
  "capacitor://localhost",
  "https://localhost",
  "http://localhost",
  "ionic://localhost",
]);

function response(req: Request, body: unknown, status = 200) {
  const origin = req.headers.get("Origin") || "";
  const headers: Record<string, string> = {
    "Access-Control-Allow-Headers": "authorization,apikey,content-type,x-client-info",
    "Access-Control-Allow-Methods": "POST,OPTIONS",
    "Access-Control-Max-Age": "86400",
    "Content-Type": "application/json; charset=utf-8",
    "Cache-Control": "no-store",
    "Vary": "Origin",
  };
  if (origin && ALLOWED_ORIGINS.has(origin)) headers["Access-Control-Allow-Origin"] = origin;
  return new Response(status === 204 ? null : JSON.stringify(body), { status, headers });
}

function hex(buffer: ArrayBuffer) {
  return [...new Uint8Array(buffer)].map((value) => value.toString(16).padStart(2, "0")).join("");
}

function uuid(value: unknown): value is string {
  return typeof value === "string" && /^[0-9a-f]{8}-[0-9a-f]{4}-[1-8][0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/i.test(value);
}

function validNumber(value: unknown, min: number, max: number): value is number {
  return typeof value === "number" && Number.isFinite(value) && value >= min && value <= max;
}

async function readBody(req: Request) {
  const declared = Number(req.headers.get("Content-Length") || "0");
  if (declared > 1_000_000) throw Object.assign(new Error("Lote excede o limite permitido"), { status: 413 });
  const raw = await req.arrayBuffer();
  if (raw.byteLength > 1_000_000) throw Object.assign(new Error("Lote excede o limite permitido"), { status: 413 });
  let body: any;
  try { body = JSON.parse(new TextDecoder().decode(raw)); } catch { body = null; }
  if (!body || typeof body !== "object" || Array.isArray(body)) throw Object.assign(new Error("JSON inválido"), { status: 400 });
  return body;
}

async function authorizeTrackingRequest(req: Request, db: any) {
  const token = req.headers.get("Authorization")?.replace(/^Bearer\s+/i, "") || "";
  if (!/^[a-f0-9]{64}$/.test(token)) throw Object.assign(new Error("Credencial GPS inválida"), { status: 401 });
  const tokenHash = hex(await crypto.subtle.digest("SHA-256", new TextEncoder().encode(token)));
  const { data: session, error } = await db.from("global_driver_location_sessions")
    .select("id,user_id,device_id,manifest_ids,started_at,last_logout_at,ended_at,end_reason")
    .eq("tracking_token_hash", tokenHash).maybeSingle();
  if (error || !session) throw Object.assign(new Error("Sessão GPS não autorizada"), { status: 401 });
  const { data: profile, error: profileError } = await db.from("global_entrega_usuarios")
    .select("user_id,perfil,ativo").eq("user_id", session.user_id).maybeSingle();
  if (profileError || !profile || profile.perfil !== "motorista" || profile.ativo !== true) {
    throw Object.assign(new Error("Motorista inativo ou não autorizado"), { status: 403 });
  }
  const { data: trackingAllowed, error: permissionError } = await db.rpc("global_driver_user_has_permission", {
    p_user_id: session.user_id, p_permission_code: "rotaIntegrada.track",
  });
  if (permissionError || trackingAllowed !== true) throw Object.assign(new Error("Permissão individual de rastreamento não concedida"), { status: 403 });
  return session;
}

function normalizeSample(sample: any, session: any, now: number) {
  if (!sample || typeof sample !== "object" || Array.isArray(sample) || !uuid(sample.sample_id)) return null;
  const latitude = sample.latitude, longitude = sample.longitude;
  const accuracy = sample.accuracy_m;
  const speed = sample.speed_mps === null || sample.speed_mps === undefined ? null : sample.speed_mps;
  const heading = sample.heading_deg === null || sample.heading_deg === undefined ? null : sample.heading_deg;
  const captured = Date.parse(String(sample.captured_at || ""));
  if (!validNumber(latitude, -90, 90) || !validNumber(longitude, -180, 180) || (latitude === 0 && longitude === 0)) return null;
  if (!validNumber(accuracy, 0, 5000) || (speed !== null && !validNumber(speed, 0, 120)) || (heading !== null && !validNumber(heading, 0, 360))) return null;
  if (!Number.isFinite(captured) || captured > now + 5 * 60_000 || captured < Date.parse(session.started_at) - 60 * 60_000) return null;
  if (session.ended_at && captured > Date.parse(session.ended_at)) return null;
  return {
    sample_id: sample.sample_id,
    session_id: session.id,
    user_id: session.user_id,
    device_id: session.device_id,
    manifest_ids: session.manifest_ids,
    latitude,
    longitude,
    accuracy_m: accuracy,
    speed_mps: speed,
    heading_deg: heading,
    captured_at: new Date(captured).toISOString(),
  };
}

async function activeManifestIds(db: any, session: any) {
  const { data, error } = await db.from("global_manifestos").select("id,motorista_id,status")
    .eq("motorista_id", session.user_id).in("status", ["released", "in_progress"]).limit(21);
  if (error) throw Object.assign(new Error("Não foi possível reconciliar o estado operacional"), { status: 503 });
  if ((data || []).length > 20) throw Object.assign(new Error("Há mais de 20 manifestos ativos atribuídos; a sessão GPS não pode ser ampliada com segurança"), { status: 409 });
  return (data || []).map((item: any) => item.id);
}

async function finishIfNoActiveManifests(db: any, session: any, activeIds: string[]) {
  if (activeIds.length) {
    if (activeIds.length !== session.manifest_ids.length) {
      await db.from("global_driver_location_sessions").update({ manifest_ids: activeIds }).eq("id", session.id).is("ended_at", null);
    }
    return false;
  }
  if (!session.ended_at) {
    const { data: manifests } = await db.from("global_manifestos").select("id,status").in("id", session.manifest_ids || []);
    const reason = (manifests || []).length && (manifests || []).every((item: any) => item.status === "completed")
      ? "all_manifests_completed"
      : (manifests || []).some((item: any) => item.status === "cancelled") ? "manifest_cancelled" : "revoked";
    const { error } = await db.from("global_driver_location_sessions").update({ ended_at: new Date().toISOString(), end_reason: reason })
      .eq("id", session.id).is("ended_at", null);
    if (error) throw Object.assign(new Error("Não foi possível encerrar a sessão GPS concluída"), { status: 503 });
  }
  return true;
}

Deno.serve(async (req: Request) => {
  if (req.method === "OPTIONS") return response(req, {}, 204);
  if (req.method !== "POST") return response(req, { error: "Método não permitido" }, 405);
  const origin = req.headers.get("Origin") || "";
  if (origin && !ALLOWED_ORIGINS.has(origin)) return response(req, { error: "Origem não autorizada" }, 403);
  if (!SERVICE_KEY) return response(req, { error: "Backend não configurado" }, 503);
  try {
    const body = await readBody(req);
    const db = createClient(PROJECT_URL, SERVICE_KEY, { auth: { persistSession: false, autoRefreshToken: false } });
    const session = await authorizeTrackingRequest(req, db);
    if (!uuid(body.device_id) || body.device_id !== session.device_id) throw Object.assign(new Error("Dispositivo fora do escopo desta sessão"), { status: 403 });
    const op = String(body.action || "batch");

    if (op === "logout") {
      if (!uuid(body.event_id) || !uuid(body.session_id) || body.session_id !== session.id) throw Object.assign(new Error("Evento de logout inválido"), { status: 400 });
      const loggedOutAt = Date.parse(String(body.occurred_at || ""));
      if (!Number.isFinite(loggedOutAt) || loggedOutAt > Date.now() + 5 * 60_000 || loggedOutAt < Date.parse(session.started_at)) {
        throw Object.assign(new Error("Horário do logout inválido"), { status: 400 });
      }
      const activeIds = await activeManifestIds(db, session);
      if (!activeIds.length || session.ended_at) return response(req, { ok: true, ignored: true, stop_tracking: true, reason: "no_active_manifests" });
      const { error } = await db.from("global_driver_logout_audit").upsert({
        event_id: body.event_id, session_id: session.id, user_id: session.user_id, device_id: session.device_id,
        manifest_ids: activeIds, logged_out_at: new Date(loggedOutAt).toISOString(),
      }, { onConflict: "session_id,event_id", ignoreDuplicates: true });
      if (error) throw Object.assign(new Error("O logout não pôde ser registrado no servidor"), { status: 503 });
      await db.from("global_driver_location_sessions").update({ last_logout_at: new Date(loggedOutAt).toISOString() }).eq("id", session.id).is("ended_at", null);
      return response(req, { ok: true, logout_recorded: true, stop_tracking: false });
    }

    if (op !== "batch") throw Object.assign(new Error("Ação de telemetria desconhecida"), { status: 400 });
    if (!Array.isArray(body.samples) || body.samples.length < 1 || body.samples.length > 100) throw Object.assign(new Error("O lote deve conter de 1 a 100 amostras"), { status: 400 });
    const now = Date.now();
    const seen = new Set<string>();
    const samples = body.samples.map((sample: any) => normalizeSample(sample, session, now)).filter((sample: any) => {
      if (!sample || seen.has(sample.sample_id)) return false;
      seen.add(sample.sample_id);
      return true;
    });
    if (!samples.length) throw Object.assign(new Error("O lote não contém coordenadas utilizáveis"), { status: 400 });

    const { error: insertError } = await db.from("global_driver_location_samples")
      .upsert(samples, { onConflict: "device_id,sample_id", ignoreDuplicates: true });
    if (insertError) throw Object.assign(new Error("As amostras GPS não foram persistidas"), { status: 503 });
    const sampleIds = samples.map((sample: any) => sample.sample_id);
    const { data: stored, error: storedError } = await db.from("global_driver_location_samples")
      .select("sample_id,session_id,user_id,device_id,manifest_ids,latitude,longitude,accuracy_m,speed_mps,heading_deg,captured_at,received_at")
      .eq("device_id", session.device_id).in("sample_id", sampleIds);
    if (storedError || (stored || []).length !== sampleIds.length || (stored || []).some((row: any) => row.session_id !== session.id || row.user_id !== session.user_id)) {
      throw Object.assign(new Error("A confirmação idempotente das amostras falhou"), { status: 503 });
    }

    const activeIds = session.ended_at ? [] : await activeManifestIds(db, session);
    for (const row of (stored || []).filter((item: any) => item.accuracy_m <= 500 && activeIds.length > 0)) {
      const { error } = await db.rpc("global_driver_update_location_latest", {
        p_user_id: row.user_id, p_session_id: row.session_id, p_device_id: row.device_id,
        p_manifest_ids: activeIds, p_sample_id: row.sample_id, p_latitude: row.latitude,
        p_longitude: row.longitude, p_accuracy_m: row.accuracy_m, p_speed_mps: row.speed_mps,
        p_heading_deg: row.heading_deg, p_captured_at: row.captured_at, p_received_at: row.received_at,
      });
      if (error) throw Object.assign(new Error("A última posição válida não pôde ser atualizada"), { status: 503 });
    }
    if (!session.ended_at) {
      const { error } = await db.from("global_driver_location_sessions").update({ last_received_at: new Date().toISOString() }).eq("id", session.id).is("ended_at", null);
      if (error) throw Object.assign(new Error("O recebimento GPS não pôde ser registrado"), { status: 503 });
    }
    const stop = session.ended_at ? true : await finishIfNoActiveManifests(db, session, activeIds);
    return response(req, {
      ok: true,
      acknowledged_sample_ids: sampleIds,
      received_at: new Date().toISOString(),
      stop_tracking: stop,
      active_manifest_ids: activeIds,
    });
  } catch (error: any) {
    const status = Number.isInteger(error?.status) ? error.status : 500;
    if (status >= 500) console.error("[global-driver-location-ingest] request failed", String(error?.message || error));
    return response(req, { error: String(error?.message || "Falha ao receber telemetria") }, status);
  }
});
