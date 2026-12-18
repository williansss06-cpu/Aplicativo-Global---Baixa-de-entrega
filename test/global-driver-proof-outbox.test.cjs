'use strict';
const test=require('node:test'),assert=require('node:assert/strict');
const {webcrypto}=require('node:crypto');
const {newJob,processJob,createController,duplicate,keyOf}=require('../global-driver-proof-outbox');
const uid='11111111-1111-4111-8111-111111111111',did='22222222-2222-4222-8222-222222222222',profile={user_id:uid,perfil:'motorista',ativo:true};
const delivery={id:did,motorista_id:uid,numero_nf:'007',status:'pendente',confirmado:false,entregue_em:null,created_at:'2026-12-18T00:00:00Z',foto_path:null,foto_comprovante_path:null};
const proof={name:'Pessoa teste',confirmed:true,sector:'Recepção',localPhoto:new File(['local'],'local.jpg',{type:'image/jpeg'}),proofPhoto:new File(['receipt'],'receipt.jpg',{type:'image/jpeg'}),coords:{lat:-23,lng:-46,acc:9}};
function fakeStore(){
 const rows=new Map();
 return {rows,async get(key){return rows.get(key)||null},async add(job){if(!rows.has(job.key))rows.set(job.key,job);return rows.get(job.key)},async list(user){return [...rows.values()].filter(r=>r.userId===user)},async patch(job,changes){const old=rows.get(job.key);if(!old||old.submissionId!==job.submissionId)return null;const next={...old,...changes};rows.set(job.key,next);return next},async remove(job){if(rows.get(job.key)?.submissionId!==job.submissionId)return false;return rows.delete(job.key)}};
}
async function sample(){const store=fakeStore(),job=await newJob({crypto:webcrypto},profile,delivery,proof);await store.add(job);return {store,job};}
function server(){
 let row={...delivery};const calls=[],objects=new Map();
 return {calls,objects,get row(){return row},set row(x){row=x},async read(){calls.push('read');return row},async upload(path,file){calls.push('upload');if(objects.has(path))throw {statusCode:'400',message:'The resource already exists'};objects.set(path,file);},async commit(job){calls.push('commit');row={...row,...job.payload};return {id:job.deliveryId};}};
}
test('manual receipt, two allowed photos and same owner are mandatory; fixed confirmation time and deterministic storage paths',async()=>{
 const {job}=await sample();
 assert.match(job.payload.foto_path,new RegExp('^'+uid+'/'+did+'/foto_local_[0-9a-f-]{36}_[0-9a-f]{64}\\.jpg$'));
 assert.match(job.payload.foto_comprovante_path,/\/foto_comprovante_[0-9a-f-]{36}_[0-9a-f]{64}\.jpg$/);
 assert.equal(job.nf,'007');assert.equal(job.payload.confirmado,true);assert.ok(Date.parse(job.payload.entregue_em));
 for(const p of [{...proof,confirmed:false},{...proof,proofPhoto:null}])await assert.rejects(newJob({crypto:webcrypto},profile,delivery,p));
 await assert.rejects(newJob({crypto:webcrypto},profile,{...delivery,motorista_id:'not-owner'},proof));
});
test('online synchronization uploads exactly two immutable photos and commits once',async()=>{
 const {store,job}=await sample(),api=server();
 const result=await processJob(job,store,api,()=>true);
 assert.equal(result.kind,'confirmed');assert.deepEqual(api.calls,['read','upload','upload','commit']);
 assert.equal(api.row.entregue_em,job.payload.entregue_em);assert.equal(api.row.status,'entregue');
});
test('connection loss after first upload skips that photo and keeps same original confirmation',async()=>{
 const {store,job}=await sample(),api=server();const original=api.upload.bind(api);let fail=true;
 api.upload=async(path,file)=>{if(path===job.payload.foto_comprovante_path&&fail){fail=false;throw Error('offline')}return original(path,file);};
 await assert.rejects(processJob(job,store,api,()=>true));
 let saved=await store.get(job.key);assert.equal(saved.localUploaded,true);assert.equal(saved.proofUploaded,false);assert.equal(saved.commitStarted,false);
 const result=await processJob(saved,store,api,()=>true);
 assert.equal(result.kind,'confirmed');assert.equal(api.objects.size,2);assert.equal(api.calls.filter(x=>x==='upload').length,2);
 assert.equal(api.row.entregue_em,job.payload.entregue_em);
});
test('lost upload response reconciles only the exact already-exists error, not arbitrary 409 or RLS failures',async()=>{
 const {store,job}=await sample(),api=server();const original=api.upload.bind(api);let fail=true;
 api.upload=async(path,file)=>{await original(path,file);if(fail){fail=false;throw Error('connection lost')}};
 await assert.rejects(processJob(job,store,api,()=>true));
 assert.equal((await store.get(job.key)).localUploaded,false);
 const result=await processJob(await store.get(job.key),store,api,()=>true);
 assert.equal(result.kind,'confirmed');assert.equal(api.objects.size,2);
 assert.equal(duplicate({statusCode:409,message:'conflict'}),false);assert.equal(duplicate({statusCode:403,message:'Asset Already Exists'}),false);
 assert.equal(duplicate({statusCode:400,message:'The resource already exists'}),true);
});
test('lost update response is reconciled by both paths; no second commit',async()=>{
 const {store,job}=await sample(),api=server(),original=api.commit.bind(api);
 api.commit=async j=>{await original(j);throw Error('connection lost')};
 await assert.rejects(processJob(job,store,api,()=>true));
 const saved=await store.get(job.key);assert.equal(saved.commitStarted,true);
 const result=await processJob(saved,store,api,()=>true);
 assert.equal(result.kind,'confirmed');assert.equal(api.calls.filter(x=>x==='commit').length,1);
});
test('uncertain commit with pending row cannot reapply automatically after possible administrative clearing',async()=>{
 const {store,job}=await sample(),api=server();
 api.commit=async()=>{api.calls.push('commit');throw Error('uncertain');};
 await assert.rejects(processJob(job,store,api,()=>true));
 const result=await processJob(await store.get(job.key),store,api,()=>true);
 assert.equal(result.kind,'blocked');assert.equal(result.job.blocked,'uncertain');assert.equal(api.calls.filter(x=>x==='commit').length,1);
});
test('changed ownership, proof, identity or status prevents upload and update',async()=>{
 for(const row of [{...delivery,motorista_id:'other'},{...delivery,status:'entregue',confirmado:true,foto_path:'other'},{...delivery,numero_nf:'changed'},null]){
  const {store,job}=await sample(),api=server();api.row=row;
  const result=await processJob(job,store,api,()=>true);assert.equal(result.kind,'blocked');assert.deepEqual(api.calls,['read']);
 }
});
test('access revocation pauses before mutation',async()=>{
 const {store,job}=await sample(),api=server();let valid=true;const read=api.read.bind(api);
 api.read=async()=>{const result=await read();valid=false;return result};
 const result=await processJob(job,store,api,()=>valid);
 assert.equal(result.kind,'paused');assert.deepEqual(api.calls,['read']);
});
test('offline enqueue persists without any server calls; foreground reconnect and reload sync exactly once',async()=>{
 const store=fakeStore(),api=server(),navigator={onLine:false,locks:{request:async(name,opts,fn)=>fn({name})}},doc={visibilityState:'visible',addEventListener(){}};
 const env={crypto:webcrypto,indexedDB:{},navigator,document:doc,addEventListener(){}};
 let notifications=0;
 const options={profile,eligible:async()=>true,authorized:()=>true,transport:api,status(){},confirmed:async()=>{notifications++;}};
 const a=createController(env,store);assert.equal(await a.start(options),true);
 await a.enqueue(delivery,proof);await a.enqueue(delivery,proof);
 assert.equal(store.rows.size,1);assert.equal(api.calls.length,0);
 let persisted=await store.get(keyOf(uid,did));assert.equal(persisted.payload.recebedor_nome,'Pessoa teste');
 a.stop();navigator.onLine=true;
 const b=createController(env,store);await b.start(options);
 for(let i=0;i<30&&store.rows.size;i++)await new Promise(r=>setImmediate(r));
 assert.equal(store.rows.size,0);assert.equal(notifications,1);assert.equal(api.calls.filter(x=>x==='commit').length,1);
 b.stop();
});
test('another driver or unsupported lock API never activates the pilot outbox',async()=>{
 const store=fakeStore(),api=server(),env={crypto:webcrypto,indexedDB:{},navigator:{onLine:true,locks:{request:async(n,o,f)=>f({})}}};
 const ctl=createController(env,store);
 const opts={profile,eligible:async()=>false,authorized:()=>true,transport:api,status(){},confirmed(){}};
 assert.equal(await ctl.start(opts),false);assert.equal(await ctl.enqueue(delivery,proof),false);assert.equal(api.calls.length,0);
 assert.equal(await createController({...env,navigator:{onLine:true}},store).start({...opts,eligible:async()=>true}),false);
});
test('real transport scopes read and conditional update to the authenticated owner and never overwrites Storage',async()=>{
 const fs=require('node:fs'),vm=require('node:vm'),html=fs.readFileSync(require('node:path').join(__dirname,'../index.html'),'utf8');
 const snippet=html.slice(html.indexOf('function pilotTransport(userId)'),html.indexOf('async function pilotProofConfirmed('));
 const calls=[];
 function query(){
  const q={};
  for(const name of ['select','update','eq','neq','is'])q[name]=(...args)=>{calls.push([name,...args]);return q};
  q.maybeSingle=async()=>({data:{id:did},error:null,status:200});return q;
 }
 const ctx=vm.createContext({perfil:profile,window:{GlobalProofOutbox:{enabled:()=>true}},sb:{auth:{getSession:async()=>({data:{session:{user:{id:uid}}}})},from(table){calls.push(['from',table]);return query()},storage:{from(bucket){calls.push(['bucket',bucket]);return {upload:async(...args)=>{calls.push(['upload',...args]);return {data:{},error:null}}}}}}});
 vm.runInContext(snippet,ctx);
 const {job}=await sample(),api=ctx.pilotTransport(uid);
 await api.read(job);await api.upload(job.payload.foto_path,job.localPhoto);await api.commit(job);
 assert.equal(calls.filter(x=>x[0]==='eq'&&x[1]==='motorista_id'&&x[2]===uid).length,2);
 assert.ok(calls.some(x=>x[0]==='neq'&&x[1]==='status'&&x[2]==='entregue'));
 assert.ok(calls.some(x=>x[0]==='is'&&x[1]==='entregue_em'&&x[2]===null));
 assert.ok(calls.some(x=>x[0]==='eq'&&x[1]==='numero_nf'&&x[2]==='007'));
 assert.equal(calls.find(x=>x[0]==='upload')[3].upsert,false);
 ctx.perfil={...profile,user_id:'different'};
 await assert.rejects(api.read(job),/Sessão alterada/);
});
test('production retains receipt validation, active-driver authorization and normal online fallback',()=>{
 const html=require('node:fs').readFileSync(require('node:path').join(__dirname,'../index.html'),'utf8');
 const fn=html.slice(html.indexOf('async function salvarEntrega(){'),html.indexOf('async function carregarDashboard(){'));
 assert.ok(fn.indexOf("if(!aceite.checked)")<fn.indexOf("window.GlobalProofOutbox.enqueue"));
 assert.doesNotMatch(fn,/get\('piloto'\)/);
 assert.match(fn,/if\(window\.GlobalProofOutbox\)/);
 const start=html.slice(html.indexOf('function iniciarPilotoEnvio(){'),html.indexOf('for(const field of [recNome'));
 assert.doesNotMatch(start,/get\('piloto'\)/);
 assert.match(start,/perfil\.ativo!==true/);
 assert.match(start,/perfil\?\.perfil!=='motorista'/);
 assert.match(start,/permissionCodes\.has\(code\)/);
 assert.match(fn,/if\(window\.GlobalProofOutbox\.enabled\(\)\)/);
 assert.match(fn,/const \{data,error\}=await sb\.from\('global_entregas'\)\.update\(payload\)/);
 assert.match(html,/if\(await window\.GlobalDriverManifestos\?\.onDeliverySaved\(job\.deliveryId\)\)/);
});
test('production starts the offline queue for different active drivers without opt-in, never for viewers, inactive accounts or missing grants',async()=>{
 const html=require('node:fs').readFileSync(require('node:path').join(__dirname,'../index.html'),'utf8');
 const vm=require('node:vm');
 const {eligible}=require('../global-driver-proof-drafts.js');
 const webcrypto=require('node:crypto').webcrypto;
 const driver={user_id:'driver-a',nome:'Outro Motorista',perfil:'motorista',ativo:true};
 const required=['entregas.view','entregas.complete','entregas.upload_proof'];
 const code=html.slice(html.indexOf('function iniciarPilotoEnvio(){'),html.indexOf('for(const field of [recNome'));
 for(const [profile,grants,expected] of [[driver,required,true],[{...driver,user_id:'driver-b',nome:'Segundo Motorista'},required,true],[{...driver,perfil:'rastreamento'},required,false],[{...driver,perfil:'admin'},required,false],[{...driver,ativo:false},required,false],[driver,required.slice(0,2),false]]){
  const env={location:{search:''},crypto:webcrypto,indexedDB:{}};
  const ctx=vm.createContext({perfil:profile,permissionCodes:new Set(grants),pilotOutboxStart:null,pilotTransport:()=>({}),renderPilotOutbox:()=>{},pilotProofConfirmed:()=>{},window:{crypto:webcrypto,GlobalProofDrafts:{isEligible:p=>eligible(p,env)},GlobalProofOutbox:{start:async options=>await options.eligible(options.profile)&&options.authorized()}}});
  vm.runInContext(code,ctx);
  assert.equal(await ctx.iniciarPilotoEnvio(),expected);
 }
});
