'use strict';
const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const vm = require('node:vm');
const {stripTypeScriptTypes}=require('node:module');
const source=fs.readFileSync(path.join(__dirname,'../supabase/functions/global-geocodificar-entrega/index.ts'),'utf8');
const js=stripTypeScriptTypes(source.replace(/^import .*;\r?\n/,''));
function setup({role='motorista',active=true,authenticated=true,permission=true,owns=true,queryError=false}={}){
 let handler;const calls={permissions:[],maps:0,deliveries:0};
 const user={id:'driver-id'};
 const sb={
  auth:{getUser:async()=>authenticated?{data:{user},error:null}:{data:{user:null},error:new Error('invalid')}},
  from(table){
   return {select(){return this},eq(){return this},async single(){
    if(table==='global_entrega_usuarios')return {data:{user_id:user.id,perfil:role,ativo:active},error:null};
    calls.deliveries++;
    return queryError?{data:null,error:new Error('RLS')}:{
      data:{id:'a'.repeat(8)+'-aaaa-aaaa-aaaa-'+'a'.repeat(12),motorista_id:owns?user.id:'other',endereco_entrega:'Rua de Teste, 10',cidade:'Cidade',uf:'SP',numero_nf:'1'},error:null};
   }};
  },
  rpc:async(name,params)=>{assert.equal(name,'global_driver_has_permission');calls.permissions.push(params.p_permission_code);return {data:permission,error:null}}
 };
 vm.runInNewContext(js,{Deno:{serve:f=>handler=f,env:{get:k=>k==='GLOBAL_GOOGLE_MAPS_SERVER_KEY'?'test-only':'mock'}},createClient:()=>sb,Response,Request,AbortController,setTimeout,clearTimeout,fetch:async()=>{
  calls.maps++;
  return {ok:true,json:async()=>({status:'OK',results:[{geometry:{location:{lat:-23.5,lng:-46.6},location_type:'ROOFTOP'},formatted_address:'Endereço sintético'}]})};
 }});
 const run=(token='Bearer mock')=>handler(new Request('https://example.test/function',{method:'POST',headers:{Authorization:token,'Content-Type':'application/json'},body:JSON.stringify({entrega_id:'aaaaaaaa-aaaa-aaaa-aaaa-aaaaaaaaaaaa'})}));
 return {run,calls};
}
test('motorista autenticado usa grant de navegação e geocodifica sua própria entrega',async()=>{
 const h=setup();const res=await h.run();assert.equal(res.status,200);assert.deepEqual(h.calls.permissions,['rotaIntegrada.navigate']);assert.equal(h.calls.maps,1);assert.equal((await res.json()).latitude,-23.5);
});
test('motorista sem grant não consulta entrega nem Google',async()=>{
 const h=setup({permission:false});assert.equal((await h.run()).status,403);assert.equal(h.calls.deliveries,0);assert.equal(h.calls.maps,0);
});
test('motorista não consulta rota de entrega atribuída a outro usuário',async()=>{
 for(const cfg of [{owns:false},{queryError:true}]){const h=setup(cfg);const res=await h.run();assert.ok([403,404].includes(res.status));assert.equal(h.calls.maps,0);}
});
test('sessão inválida, ausente ou conta inativa não consulta Google',async()=>{
 for(const [cfg,token] of [[{authenticated:false},'Bearer mock'],[{},''],[{active:false},'Bearer mock']]){const h=setup(cfg);const res=await h.run(token);assert.ok([401,403].includes(res.status));assert.equal(h.calls.maps,0);}
});
test('administrador e rastreamento mantêm autorização independente de geocodificação',async()=>{
 for(const role of ['admin','rastreamento']){const h=setup({role});assert.equal((await h.run()).status,200);assert.deepEqual(h.calls.permissions,['nova.geocode']);}
});
