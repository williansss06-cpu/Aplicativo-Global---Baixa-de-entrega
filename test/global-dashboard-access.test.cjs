'use strict';
const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const vm = require('node:vm');
const {stripTypeScriptTypes} = require('node:module');
const root = path.join(__dirname,'..');
const source = fs.readFileSync(path.join(root,'supabase/functions/global-dashboard/index.ts'),'utf8');
const script = stripTypeScriptTypes(source.replace(/^import .*;\r?\n/,''));

function setup({role='rastreamento',active=true,authenticated=true,allowed=true,dbError=false}={}){
 let handler;
 const calls = {rpc: [], queries: []};
 const row = {id:'test-id', numero_nf:'747', destinatario:'Cliente Teste', motorista_nome:'Motorista Teste', created_at:'2026-12-18T00:00:00Z', entregue_em:'2026-12-18T12:00:00Z', status:'entregue', confirmado:true, foto_path:'private/local.png', foto_comprovante_path:'private/proof.png', assinatura_path:'private/signature.png', recebedor_nome:'Recebedor', cidade:'Guarulhos', uf:'SP', latitude:-23, endereco_entrega:'Rua Teste'};
 const db={
   from(table){
     const q={table,conditions:[]}; calls.queries.push(q);
     return {
       select(fields,options){q.fields=fields;q.options=options;return this},
       eq(...args){q.conditions.push(['eq',...args]);return this},
       gte(...args){q.conditions.push(['gte',...args]);return this},
       lt(...args){q.conditions.push(['lt',...args]);return this},
       not(...args){q.conditions.push(['not',...args]);return this},
       order(...args){(q.order??=[]).push(args);return this},
       limit(n){q.limit=n;return this},
       async single(){return {data:{perfil:role,ativo:active},error:null}},
       then(resolve){
         if(dbError)return resolve({error:new Error('sensitive database message')});
         if(q.options?.head)return resolve({count:table==='global_entrega_usuarios'?6:q.conditions.some(x=>x[0]==='gte')?1:q.conditions.some(x=>x[0]==='not')?8:11,error:null});
         return resolve({data:[Object.fromEntries(q.fields.split(',').map(f=>[f,row[f]]))],error:null});
       }
     }
   },
   rpc:async(name,params)=>{calls.rpc.push([name,params.p_permission_code,params.p_user_id]);return {data:allowed,error:null}}
 };
 const auth={auth:{getUser:async()=>authenticated?{data:{user:{id:'actor-id'}},error:null}:{data:{user:null},error:new Error('bad token')}}};
 vm.runInNewContext(script,{Deno:{serve:f=>handler=f,env:{get:k=>k}},createClient:(_url,key)=>key==='SUPABASE_SERVICE_ROLE_KEY'?db:auth,Response,Request});
 const run=(token='Bearer test-token',method='POST')=>handler(new Request('https://example.test/function',{method,headers:{Authorization:token},...(method==='POST'?{body:JSON.stringify({user_id:'spoofed',limit:99999,action:'delete'})}:{})}));
 return {run,calls};
}
test('rastreamento com Dashboard recebe todos os indicadores e somente campos recentes permitidos',async()=>{
 const h=setup();const res=await h.run();assert.equal(res.status,200);
 const data=await res.json();
 assert.deepEqual([data.entregas,data.motoristas,data.comprovantes_hoje,data.com_gps],[11,6,1,8]);
 assert.deepEqual(h.calls.rpc,[['global_driver_user_has_permission','dashboard.view','actor-id']]);
 assert.equal(data.recentes[0].numero_nf,'747');
 for(const field of ['foto_path','foto_comprovante_path','assinatura_path','latitude','endereco_entrega','recebedor_nome'])assert.ok(!(field in data.recentes[0]),field);
 const recent=h.calls.queries.find(q=>q.limit);assert.equal(recent.limit,8);
 assert.equal(h.calls.queries.filter(q=>q.options?.head).length,4);
 assert.equal(res.headers.get('cache-control'),'private, no-store');
});
test('admin mantém os campos necessários às ações de evidência',async()=>{
 const h=setup({role:'admin'});const res=await h.run();assert.equal(res.status,200);const data=await res.json();
 assert.equal(data.recentes[0].foto_comprovante_path,'private/proof.png');
 assert.equal(data.recentes[0].recebedor_nome,'Recebedor');
 assert.ok(!('latitude' in data.recentes[0]));
});
test('contas sem Dashboard, inativas, motoristas e sessões inválidas nunca consultam entregas',async()=>{
 for(const [config,token,status] of [[{allowed:false},'Bearer valid',403],[{active:false},'Bearer valid',403],[{role:'motorista'},'Bearer valid',403],[{authenticated:false},'Bearer invalid',401],[{},'',401],[{role:'unknown'},'Bearer valid',403]]){
  const h=setup(config);assert.equal((await h.run(token)).status,status);assert.equal(h.calls.queries.filter(q=>q.table==='global_entregas').length,0);
 }
});
test('erro no banco falha de forma fechada e não revela a mensagem interna',async()=>{
 const h=setup({dbError:true});const res=await h.run();assert.equal(res.status,503);assert.doesNotMatch(await res.text(),/sensitive database message/);
});
test('métodos não aceitos não consultam entregas',async()=>{
 const h=setup();assert.equal((await h.run('Bearer valid','GET')).status,405);assert.equal((await h.run('','OPTIONS')).status,204);assert.equal(h.calls.queries.length,0);
});
test('tela Dashboard consulta o endpoint sem a tela Entregas e mantém ações restritas',async()=>{
 const source=fs.readFileSync(path.join(root,'index.html'),'utf8');
 const code=source.slice(source.indexOf('async function carregarDashboard(){'),source.indexOf('async function carregarEntregas(){'));
 const elements=Object.fromEntries(['dashboardScopeNotice','kEnt','kMot','kHoje','kGps','recentes'].map(id=>[id,{}]));
 const ctx={perfil:{perfil:'rastreamento',user_id:'actor-id'},dashboardLoadId:0,dashboardRecentCache:[],document:{getElementById:id=>elements[id]},temAcessoTela:id=>id==='dashboard',
  sb:{functions:{invoke:async(name)=>{assert.equal(name,'global-dashboard');return {data:{entregas:11,motoristas:6,comprovantes_hoje:1,com_gps:8,recentes:[{numero_nf:'747',destinatario:'Cliente',status:'entregue'}]}}}}},
  esc:x=>String(x||''),nomeDestinatario:x=>x,statusAcao:x=>x.status,proofButton:()=>{throw Error('não deve exibir ação administrativa')}
 };
 vm.runInNewContext(code,ctx);await ctx.carregarDashboard();
 assert.deepEqual(['kEnt','kMot','kHoje','kGps'].map(id=>elements[id].textContent),[11,6,1,8]);
 assert.match(elements.recentes.innerHTML,/747.*Comprovante registrado/);assert.doesNotMatch(elements.recentes.innerHTML,/Limpar baixa|Baixar comprovante/);assert.equal(elements.dashboardScopeNotice.hidden,true);
});
