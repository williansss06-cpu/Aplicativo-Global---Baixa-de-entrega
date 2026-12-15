import {createClient} from "npm:@supabase/supabase-js@2.57.0";
const h={"Access-Control-Allow-Origin":"https://williansss06-cpu.github.io","Access-Control-Allow-Headers":"authorization,apikey,content-type,x-client-info,x-supabase-api-version","Access-Control-Allow-Methods":"POST,OPTIONS","Content-Type":"application/json","Cache-Control":"no-store"};
const out=(x:unknown,status=200)=>new Response(JSON.stringify(x),{status,headers:h});
Deno.serve(async req=>{
 if(req.method==="OPTIONS")return new Response(null,{status:204,headers:h});
 if(req.method!=="POST")return out({},405);
 try{
  const jwt=req.headers.get("Authorization")?.replace(/^Bearer\s+/i,"");if(!jwt)return out({},401);
  const sb=createClient(Deno.env.get("SUPABASE_URL")!,Deno.env.get("SUPABASE_SERVICE_ROLE_KEY")!,{auth:{persistSession:false}});
  const {data:{user},error}=await sb.auth.getUser(jwt);if(error||!user)return out({},401);
  const {data:p}=await sb.from("global_entrega_usuarios").select("ativo").eq("user_id",user.id).maybeSingle();if(!p||p.ativo!==true)return out({},403);
  const {data:allowed,error:grantError}=await sb.rpc("global_driver_user_has_permission",{p_user_id:user.id,p_permission_code:"config.test_integrations"});
  if(grantError||allowed!==true)return out({error:"Permissão para testar integrações não concedida"},403);
  const key=Deno.env.get("GLOBAL_GOOGLE_MAPS_SERVER_KEY"),body=await req.json().catch(()=>({}));
  if(!key||body.test!==true)return out({configured:!!key});
  const r=await fetch("https://maps.googleapis.com/maps/api/geocode/json?address=Cajamar%2C%20SP%2C%20Brasil&key="+encodeURIComponent(key),{signal:AbortSignal.timeout(8000)}),d=await r.json();
  return out({configured:true,ok:r.ok&&d.status==="OK",status:String(d.status||r.status),detail:String(d.error_message||"").split(key).join("[oculto]").replace(/AIza[\w-]+/g,"[oculto]").slice(0,500)});
 }catch{return out({error:"Falha no teste de conexão"},502)}
});
