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

const id='aaaaaaaa-aaaa-aaaa-aaaa-aaaaaaaaaaaa',owner='bbbbbbbb-bbbb-bbbb-bbbb-bbbbbbbbbbbb',nested=owner+'/'+id+'/';
function setup({role='rastreamento',active=true,authenticated=true,allowed=true,dbError=false,outside=false,unsafe=false,completed=true,conflict=false}={}){
 let handler;
 const calls = {rpc: [], queries: [], signed: [], removed: [], updates: []};
 const row = {id,motorista_id:owner, numero_nf:'747', destinatario:'Cliente Teste', motorista_nome:'Motorista Teste', created_at:'2026-12-18T00:00:00Z', entregue_em:'2026-12-18T12:00:00Z', status:completed?'entregue':'pendente', confirmado:completed, foto_path:nested+'local.png', foto_comprovante_path:unsafe?'other/private/proof.png':nested+'proof.png', assinatura_path:nested+'signature.png', recebedor_nome:'Recebedor', cidade:'Guarulhos', uf:'SP', latitude:-23, endereco_entrega:'Rua Teste'};
 const db={
   from(table){
     const q={table,conditions:[]}; calls.queries.push(q);
     return {
       update(values){q.update=values;calls.updates.push(q);return this},
       is(...args){q.conditions.push(['is',...args]);return this},
       select(fields,options){q.fields=fields;q.options=options;return this},
       eq(...args){q.conditions.push(['eq',...args]);return this},
       gte(...args){q.conditions.push(['gte',...args]);return this},
       lt(...args){q.conditions.push(['lt',...args]);return this},
       not(...args){q.conditions.push(['not',...args]);return this},
       order(...args){(q.order??=[]).push(args);return this},
       limit(n){q.limit=n;return this},
       async single(){return {data:{perfil:role,ativo:active},error:null}},
       async maybeSingle(){
        if(q.update)return {data:conflict?null:{id},error:null};
        return {data:Object.fromEntries(q.fields.split(',').map(f=>[f,row[f]])),error:null};
       },
       then(resolve){
         if(dbError)return resolve({error:new Error('sensitive database message')});
         if(q.options?.head)return resolve({count:table==='global_entrega_usuarios'?6:q.conditions.some(x=>x[0]==='gte')?1:q.conditions.some(x=>x[0]==='not')?8:11,error:null});
         return resolve({data:outside&&q.limit?[]:[Object.fromEntries(q.fields.split(',').map(f=>[f,row[f]]))],error:null});
       }
     }
   },
   storage:{from(bucket){assert.equal(bucket,'global-entregas');return {
    async createSignedUrl(path,seconds,options){calls.signed.push({path,seconds,options});return {data:{signedUrl:'https://test.local/signed/'+path},error:null}},
    async remove(paths){calls.removed.push(...paths);return {error:null}}
   }}},
   rpc:async(name,params)=>{calls.rpc.push([name,params.p_permission_code,params.p_user_id]);return {data:allowed,error:null}}
 };
 const auth={auth:{getUser:async()=>authenticated?{data:{user:{id:'actor-id'}},error:null}:{data:{user:null},error:new Error('bad token')}}};
 vm.runInNewContext(script,{Deno:{serve:f=>handler=f,env:{get:k=>k}},createClient:(_url,key)=>key==='SUPABASE_SERVICE_ROLE_KEY'?db:auth,Response,Request});
 const run=(token='Bearer test-token',method='POST',body={user_id:'spoofed',limit:99999})=>handler(new Request('https://example.test/function',{method,headers:{Authorization:token},...(method==='POST'?{body:JSON.stringify(body)}:{})}));
 return {run,calls};
}
test('rastreamento com Dashboard recebe todos os indicadores e somente campos recentes permitidos',async()=>{
 const h=setup();const res=await h.run();assert.equal(res.status,200);
 const data=await res.json();
 assert.deepEqual([data.entregas,data.motoristas,data.comprovantes_hoje,data.com_gps],[11,6,1,8]);
 assert.deepEqual(h.calls.rpc,[['global_driver_user_has_permission','dashboard.view','actor-id']]);
 assert.equal(data.recentes[0].numero_nf,'747');assert.equal(data.recentes[0].has_comprovante,true);assert.ok(!('motorista_id' in data.recentes[0]));assert.equal(h.calls.signed.length,0);
 for(const field of ['foto_path','foto_comprovante_path','assinatura_path','latitude','endereco_entrega','recebedor_nome'])assert.ok(!(field in data.recentes[0]),field);
 const recent=h.calls.queries.find(q=>q.limit);assert.equal(recent.limit,8);
 assert.equal(h.calls.queries.filter(q=>q.options?.head).length,4);
 assert.equal(res.headers.get('cache-control'),'private, no-store');
});
test('admin mantém os campos necessários às ações de evidência',async()=>{
 const h=setup({role:'admin'});const res=await h.run();assert.equal(res.status,200);const data=await res.json();
 assert.equal(data.recentes[0].foto_comprovante_path,nested+'proof.png');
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
 const code=source.slice(source.indexOf('async function carregarDashboard(){'),source.indexOf('async function limparBaixa(id){'));
 const elements=Object.fromEntries(['dashboardScopeNotice','kEnt','kMot','kHoje','kGps','recentes'].map(id=>[id,{}]));
 const ctx={perfil:{perfil:'rastreamento',user_id:'actor-id'},dashboardLoadId:0,dashboardRecentCache:[],delegatedClearEnabled:false,permissionCodes:new Set(),document:{getElementById:id=>elements[id]},temAcessoTela:id=>id==='dashboard',
  sb:{functions:{invoke:async(name)=>{assert.equal(name,'global-dashboard');return {data:{entregas:11,motoristas:6,comprovantes_hoje:1,com_gps:8,pode_limpar:true,recentes:[{numero_nf:'747',destinatario:'Cliente',status:'entregue',has_comprovante:true}]}}}}},
  esc:x=>String(x||''),nomeDestinatario:x=>x,statusAcao:x=>x.status
 };
 vm.runInNewContext(code,ctx);await ctx.carregarDashboard();
 assert.deepEqual(['kEnt','kMot','kHoje','kGps'].map(id=>elements[id].textContent),[11,6,1,8]);
 assert.match(elements.recentes.innerHTML,/747.*Ver evidências.*Baixar comprovante/);assert.match(elements.recentes.innerHTML,/Limpar baixa/);assert.equal(elements.dashboardScopeNotice.hidden,true);
});

const act=(action,screen='dashboard',extra={})=>({action,screen,entrega_id:id,...extra});
test('Dashboard concede visualização e download somente para registros recentes e caminhos da entrega',async()=>{
 const h=setup();const res=await h.run('Bearer mock','POST',act('evidence','dashboard',{path:'other/private',user_id:'spoofed'}));
 assert.equal(res.status,200);const body=await res.json();assert.ok(body.evidencias.comprovante.view_url);assert.ok(body.evidencias.comprovante.download_url);
 assert.ok(!('foto_comprovante_path' in body.info));assert.equal(h.calls.signed.length,6);
 assert.ok(h.calls.signed.every(x=>x.path.startsWith(nested)&&x.seconds===300));
 assert.equal(h.calls.rpc[0][1],'dashboard.view');
});
test('Entregas permite download sem conceder Dashboard; autorização conferida no backend',async()=>{
 const h=setup();const res=await h.run('Bearer mock','POST',act('download','entregas'));assert.equal(res.status,200);assert.equal(h.calls.rpc[0][1],'entregas.view');assert.equal(h.calls.signed.length,1);
});
test('imagem de outra entrega jamais é assinada, mesmo se o caminho estiver no registro',async()=>{
 const h=setup({unsafe:true});const res=await h.run('Bearer mock','POST',act('evidence'));assert.equal(res.status,200);assert.equal((await res.json()).evidencias.comprovante,null);assert.ok(h.calls.signed.every(x=>x.path.startsWith(nested)));
});
test('usuário sem permissão, inativo, motorista, fora do Dashboard ou pendente não recebe links',async()=>{
 for(const cfg of [{allowed:false},{active:false},{role:'motorista'},{outside:true},{completed:false}]){
 const h=setup(cfg);const res=await h.run('Bearer mock','POST',act('evidence'));assert.ok([403,409].includes(res.status));assert.equal(h.calls.signed.length,0);assert.equal(h.calls.updates.length,0);
 }
});
test('limpeza delegada sem confirmação não altera banco nem arquivos',async()=>{
 const h=setup();const res=await h.run('Bearer mock','POST',act('clear'));assert.equal(res.status,403);assert.equal(h.calls.updates.length,0);assert.equal(h.calls.removed.length,0);
});
test('ação arbitrária não é aceita',async()=>{
 const h=setup();const res=await h.run('Bearer mock','POST',act('delete'));assert.equal(res.status,400);assert.equal(h.calls.updates.length,0);
});

const clearBody = (screen='dashboard',extra={})=>act('clear',screen,{confirmacao:'LIMPAR',expected_entregue_em:'2026-12-18T12:00:00Z',...extra});
test('limpeza confirmada e autorizada retorna somente a baixa para pendente e remove arquivos vinculados',async()=>{
 for(const screen of ['dashboard','entregas']){
  const h=setup();const res=await h.run('Bearer mock','POST',clearBody(screen));
  assert.equal(res.status,200);assert.equal((await res.json()).ok,true);
  assert.equal(h.calls.updates.length,1);assert.equal(h.calls.updates[0].update.status,'pendente');assert.equal(h.calls.updates[0].update.confirmado,false);
  assert.ok(!('motorista_id' in h.calls.updates[0].update));assert.ok(!('numero_nf' in h.calls.updates[0].update));
  assert.equal(h.calls.removed.length,3);assert.ok(h.calls.removed.every(path=>path.startsWith(nested)));
  assert.equal(h.calls.rpc[0][1],screen==='dashboard'?'dashboard.view':'entregas.view');
 }
});
test('limpeza de outro escopo, motorista, inativo, sem grant ou baixa pendente é bloqueada',async()=>{
 for(const cfg of [{allowed:false},{outside:true},{role:'motorista'},{active:false},{completed:false}]){
  const h=setup(cfg);const res=await h.run('Bearer mock','POST',clearBody());assert.ok([403,409].includes(res.status));assert.equal(h.calls.updates.length,0);assert.equal(h.calls.removed.length,0);
 }
});
test('confirmação vencida não limpa uma nova baixa e conflito de atualização não apaga arquivos',async()=>{
 const stale=setup();assert.equal((await stale.run('Bearer mock','POST',clearBody('dashboard',{expected_entregue_em:'2026-12-17T12:00:00Z'}))).status,409);assert.equal(stale.calls.updates.length,0);
 const conflict=setup({conflict:true});assert.equal((await conflict.run('Bearer mock','POST',clearBody())).status,409);assert.equal(conflict.calls.removed.length,0);
});
test('caminho de outro registro não é apagado',async()=>{
 const h=setup({unsafe:true});const res=await h.run('Bearer mock','POST',clearBody());assert.equal(res.status,200);assert.ok((await res.json()).aviso);assert.equal(h.calls.removed.length,2);assert.ok(h.calls.removed.every(path=>path.startsWith(nested)));
});
