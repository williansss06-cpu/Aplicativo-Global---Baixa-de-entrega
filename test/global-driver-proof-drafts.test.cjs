'use strict';
const test=require('node:test');
const assert=require('node:assert/strict');
const {webcrypto}=require('node:crypto');
const fs=require('node:fs');
const vm=require('node:vm');
const {createController,eligible,keyOf,TTL}=require('../global-driver-proof-drafts.js');
const profile={user_id:'pilot-user',perfil:'motorista',ativo:true,nome:'Joel Aguiar Pareira'};
const env={location:{search:''},crypto:webcrypto,indexedDB:{}};
const settle=()=>new Promise(r=>setImmediate(r));
function fakeRepo(seed=[]){
 const map=new Map(seed.map(r=>[r.key,r]));let writes=0;
 return {map,get writes(){return writes},async get(k){return map.get(k)||null},async put(row){writes++;map.set(row.key,row)},async remove(k){map.delete(k)},async purgeExpired(now){for(const [k,r] of map)if(now-r.savedAt>TTL||r.savedAt>now)map.delete(k)},async removeUser(u){for(const [k,r] of map)if(r.userId===String(u))map.delete(k)}};
}
function fixture(deliveryId='d1',p=profile){
 let form={name:'',stage:0},valid=true,restored=null;const notices=[];
 return {deliveryId,profile:p,current:()=>valid,capture:()=>({...form}),restore:draft=>{restored=draft;form={...draft};return true},status:s=>notices.push(s),notices,get restored(){return restored},setForm:next=>form=next,invalidate:()=>valid=false};
}
const file=(name)=>new File(['test data'],name,{type:'image/jpeg'});
test('production supports every active driver on the normal or old pilot URL, but never other roles, inactive accounts or unsupported browsers',async()=>{
 const other={...profile,user_id:'another-driver',nome:'Outro Motorista'};
 for(const p of [profile,other]) {
  assert.equal(await eligible(p,env),true);
  assert.equal(await eligible(p,{...env,location:{search:'?piloto=global-driver-2'}}),true);
 }
 for(const p of [{...profile,perfil:'admin'},{...profile,perfil:'rastreamento'},{...profile,ativo:false},{...profile,user_id:null}]) assert.equal(await eligible(p,env),false);
 for(const e of [{...env,indexedDB:null},{...env,crypto:null}])assert.equal(await eligible(profile,e),false);
 const store=fakeRepo(),ctl=createController(env,store);
 assert.equal(await ctl.open(fixture('d1',{...profile,ativo:false})),false);
 ctl.changed(true);await settle();assert.equal(store.writes,0);
 assert.equal(await ctl.open(fixture('d1',other)),true);
});
test('old pilot drafts are available on the regular production URL',async()=>{
 const store=fakeRepo(),legacy=createController({...env,location:{search:'?piloto=global-driver-2'}},store),f=fixture();
 await legacy.open(f);f.setForm({name:'Rascunho do piloto',stage:0});legacy.changed(true);await settle();
 const next=fixture();assert.equal(await createController(env,store).open(next),true);
 assert.equal(next.restored.name,'Rascunho do piloto');
});
test('draft saves fields and both original photos, restores after page reload without submitting',async()=>{
 const store=fakeRepo(),a=createController(env,store),first=fixture();
 assert.equal(await a.open(first),true);
 const evidence={name:'Recebedor',sector:'Expedição',notes:'Sem ressalvas',stage:3,localPhoto:file('local.jpg'),proofPhoto:file('canhoto.jpg'),coords:{lat:-23,lng:-46,acc:8}};
 first.setForm(evidence);a.changed(true);await settle();
 assert.equal(store.writes,1);assert.match(first.notices.at(-1),/Ainda não enviado/);
 const b=createController(env,store),next=fixture();
 assert.equal(await b.open(next),true);assert.deepEqual(next.restored,evidence);
 assert.equal(next.restored.localPhoto.name,'local.jpg');
 assert.equal(next.restored.proofPhoto.name,'canhoto.jpg');
 assert.match(next.notices.at(-1),/recuperado/);
 await b.completed(profile.user_id,'d1');
 assert.equal(store.map.size,0);
});
test('draft cannot leak to another delivery or another account',async()=>{
 const store=fakeRepo(),a=createController(env,store),original=fixture();
 await a.open(original);original.setForm({name:'Recebedor exclusivo',stage:0});a.changed(true);await settle();
 for(const next of [fixture('d2'),fixture('d1',{...profile,user_id:'another-account'})]){
  await createController(env,store).open(next);
  assert.equal(next.restored,null);
 }
 assert.equal(store.map.size,1);
});
test('expired drafts are removed rather than restored',async()=>{
 const key=keyOf(profile.user_id,'d1'),store=fakeRepo([{key,userId:profile.user_id,deliveryId:'d1',savedAt:Date.now()-TTL-1000,data:{name:'Antigo'}}]);
 const f=fixture();await createController(env,store).open(f);assert.equal(f.restored,null);assert.equal(store.map.size,0);
});
test('logout clears only the selected account and late writes cannot recreate the draft',async()=>{
 const other={key:keyOf('other','d1'),userId:'other',deliveryId:'d1',savedAt:Date.now(),data:{}};
 const store=fakeRepo([other]),ctl=createController(env,store),f=fixture();
 await ctl.open(f);f.setForm({name:'Recebedor'});ctl.changed(true);await ctl.logout(profile);await settle();
 assert.equal(store.map.size,1);assert.ok(store.map.has(other.key));
 ctl.changed(true);await settle();assert.equal(store.map.size,1);
});
test('failed local storage does not break the online wizard',async()=>{
 const store=fakeRepo();store.put=async()=>{throw Error('quota')};
 const f=fixture(),ctl=createController(env,store);assert.equal(await ctl.open(f),true);
 f.setForm({name:'Recebedor'});ctl.changed(true);await settle();
 assert.match(f.notices.at(-1),/Finalize pela conexão normal/);
});
test('invalid authorization or navigation cannot restore pending asynchronous reads',async()=>{
 const store=fakeRepo([{key:keyOf(profile.user_id,'d1'),userId:profile.user_id,deliveryId:'d1',savedAt:Date.now(),data:{name:'Não mostrar'}}]);
 let release;const get=store.get;store.get=async k=>{await new Promise(r=>release=r);return get(k)};
 const f=fixture(),ctl=createController(env,store);
 const work=ctl.open(f);while(!release)await settle();f.invalidate();release();assert.equal(await work,false);assert.equal(f.restored,null);
});
test('restoration in actual wizard keeps server confirmation manual, restores native file inputs, and uses original coordinates',()=>{
 const html=fs.readFileSync(require('node:path').join(__dirname,'../index.html'),'utf8');
 const code=html.slice(html.indexOf('function restorePilotProofDraft('),html.indexOf('async function salvarEntrega(){'));
 const input=id=>({id,value:'',files:[]});
 const preview={style:{}},stage=[];
 class Transfer{constructor(){this.files=[];this.items={add:f=>this.files.push(f)}}}
 const ctx=vm.createContext({recNome:input('recNome'),recFunc:input('recFunc'),obs:input('obs'),foto:input('foto'),fotoComprovante:input('fotoComprovante'),aceite:{checked:true},chegadaEmBaixa:null,proofGpsRequest:4,coords:null,gpsStatus:{},data:{},hora:{},File,DataTransfer:Transfer,URL:{createObjectURL:()=> 'blob:preview'},document:{getElementById:()=>preview},pontoCoordenadoValido:(a,b)=>[a,b],driverStep:(n,restore)=>stage.push([n,restore])});
 vm.runInContext(code,ctx);
 assert.equal(ctx.restorePilotProofDraft({name:'Pessoa',stage:3,localPhoto:file('local.jpg'),proofPhoto:file('proof.jpg'),coords:{lat:-23,lng:-46,acc:5},day:'2026-12-18',time:'12:00'}),true);
 assert.equal(ctx.aceite.checked,false);assert.equal(ctx.foto.files[0].name,'local.jpg');assert.equal(ctx.fotoComprovante.files[0].name,'proof.jpg');
 assert.deepEqual(stage,[[3,true]]);assert.equal(ctx.proofGpsRequest,5);assert.equal(ctx.coords.lat,-23);
 assert.match(html,/if\(error\)throw error;if\(!data\)throw Error\('Entrega não encontrada ou sem permissão\.'\);\s*await window\.GlobalProofDrafts\?\.completed/);
});
