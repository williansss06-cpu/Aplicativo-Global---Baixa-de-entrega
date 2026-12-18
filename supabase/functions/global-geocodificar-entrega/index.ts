import { createClient } from "npm:@supabase/supabase-js@2.57.0";
const cors={"Access-Control-Allow-Origin":"https://williansss06-cpu.github.io","Access-Control-Allow-Headers":"authorization,apikey,content-type,x-client-info,x-supabase-api-version","Access-Control-Allow-Methods":"POST,OPTIONS","Content-Type":"application/json"};
const reply=(body:unknown,status=200)=>new Response(JSON.stringify(body),{status,headers:cors});
Deno.serve(async(req)=>{
 if(req.method==="OPTIONS")return new Response(null,{status:204,headers:cors});
 if(req.method!=="POST")return reply({error:"Método inválido"},405);
 try{
  const jwt=req.headers.get("Authorization")?.replace(/^Bearer\s+/i,"");
  if(!jwt)return reply({error:"Não autenticado"},401);
  const url=Deno.env.get("SUPABASE_URL")!;
  const anon=Deno.env.get("SUPABASE_ANON_KEY")||JSON.parse(Deno.env.get("SUPABASE_PUBLISHABLE_KEYS")||"{}").default;
  const sb=createClient(url,anon,{global:{headers:{Authorization:"Bearer "+jwt}}});
  const {data:{user},error:authError}=await sb.auth.getUser(jwt);
  if(authError||!user)return reply({error:"Sessão inválida"},401);
  const {data:profile,error:profileError}=await sb.from("global_entrega_usuarios").select("user_id,perfil,ativo").eq("user_id",user.id).single();
  if(profileError||!profile?.ativo||!["motorista","rastreamento","admin"].includes(profile.perfil))return reply({error:"Acesso negado"},403);
  // Motoristas geocodificam somente a entrega atribuída, com a permissão operacional de navegação.
  const permission=profile.perfil==="motorista"?"rotaIntegrada.navigate":"nova.geocode";
  const {data:allowed,error:grantError}=await sb.rpc("global_driver_has_permission",{p_permission_code:permission});
  if(grantError||allowed!==true)return reply({error:"Permissão de geocodificação não concedida"},403);
  const body=await req.json().catch(()=>({}));
  if(typeof body.entrega_id!=="string"||!/^[0-9a-f-]{36}$/i.test(body.entrega_id))return reply({error:"Identificador inválido"},400);
  const {data:entrega,error:dbError}=await sb.from("global_entregas").select("id,motorista_id,endereco_entrega,cidade,uf,numero_nf").eq("id",body.entrega_id).single();
  if(dbError||!entrega)return reply({error:"Entrega não encontrada"},404);
  if(profile.perfil==="motorista"&&entrega.motorista_id!==user.id)return reply({error:"Entrega não atribuída"},403);
  if(!entrega.endereco_entrega)return reply({error:"Endereço não cadastrado"},422);
  const key=Deno.env.get("GLOBAL_GOOGLE_MAPS_SERVER_KEY");
  if(!key)return reply({error:"Credencial do Google não configurada"},503);
  const full=[entrega.endereco_entrega,entrega.cidade,entrega.uf,"Brasil"].filter(Boolean).join(", ");
  const street=String(entrega.endereco_entrega).split(/\s+-\s+|,\s*(?:MODULO|MÓDULO|GLEBA|Empresarial)/i)[0];
  const candidates=[full,[street,entrega.cidade,entrega.uf,"Brasil"].filter(Boolean).join(", ")];
  let result:any={status:"ZERO_RESULTS"};
  for(const address of [...new Set(candidates)]){
   const controller=new AbortController();const timeout=setTimeout(()=>controller.abort(),8000);
   try{
    const response=await fetch("https://maps.googleapis.com/maps/api/geocode/json?address="+encodeURIComponent(address)+"&key="+encodeURIComponent(key),{signal:controller.signal});
    if(!response.ok)return reply({error:"Serviço de mapas indisponível"},502);
    result=await response.json();
   }finally{clearTimeout(timeout)}
   if(result.status==="OK"&&result.results?.length)break;
   if(result.status!=="ZERO_RESULTS")break;
  }
  if(result.status!=="OK"||!result.results?.length)return reply({error:result.status==="REQUEST_DENIED"?"Google recusou a chave ou a API Geocoding. Confira as restrições da chave de servidor.":result.status==="OVER_QUERY_LIMIT"?"Limite de consultas do Google atingido.":"Não foi possível localizar o endereço informado.",status:result.status},422);
  const point=result.results[0];
  return reply({latitude:point.geometry.location.lat,longitude:point.geometry.location.lng,endereco_formatado:point.formatted_address,precisao:point.geometry.location_type});
 }catch(e){return reply({error:"Falha ao consultar endereço"},500)}
});
