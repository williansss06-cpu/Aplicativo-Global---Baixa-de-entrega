/* Pilot outbox. Existing server permissions and proof format remain authoritative. */
(function(root,factory){
 const api=factory();
 if(typeof module==='object'&&module.exports)module.exports=api;
 else if(root)root.GlobalProofOutbox=api.createController(root);
})(typeof window!=='undefined'?window:null,function(){
 'use strict';
 const DB='global-driver-proof-outbox-v1',STORE='outbox';
 const keyOf=(userId,id)=>JSON.stringify([String(userId),String(id)]);
 const ID=/^[0-9a-f-]{36}$/i;
 const FIELDS=['status','confirmado','entregue_em','created_at','numero_nf','serie','chave_acesso','destinatario','endereco_entrega','cidade','uf','pdf_path','foto_path','foto_comprovante_path'];
 const fingerprint=delivery=>Object.fromEntries(FIELDS.filter(key=>Object.hasOwn(delivery,key)).map(key=>[key,delivery[key]??null]));
 const same=(a,b)=>Object.entries(a).every(([key,value])=>(b[key]??null)===value);
 const delivered=row=>row?.status==='entregue'||row?.confirmado===true;
 const accepted=(row,job)=>delivered(row)&&row.foto_path===job.payload.foto_path&&row.foto_comprovante_path===job.payload.foto_comprovante_path;
 const duplicate=error=>{
  const status=String(error?.statusCode??error?.status??'');
  const code=String(error?.code??error?.error??'');
  const message=String(error?.message??'').trim();
  return code==='ResourceAlreadyExists'||(['400','409'].includes(status)&&/^(?:asset already exists|the resource already exists|resource already exists|duplicate)$/i.test(message));
 };
 const permanent=error=>{const status=Number(error?.statusCode??error?.status);return status>=400&&status<500&&![401,408,409,425,429].includes(status)||['42501','23514','23502'].includes(String(error?.code));};
 const extension=file=>{
  const ext=String(file?.name||'').split('.').pop().toLowerCase();
  if(/^(jpe?g|png|webp|heic)$/.test(ext))return ext;
  const type=String(file?.type||'').toLowerCase();
  return ({'image/jpeg':'jpg','image/png':'png','image/webp':'webp','image/heic':'heic','image/heif':'heic'})[type]||null;
 };
 function repository(indexedDB){
  let connection;
  function db(){
   if(!connection)connection=new Promise((resolve,reject)=>{
    const req=indexedDB.open(DB,1);
    req.onupgradeneeded=()=>req.result.createObjectStore(STORE,{keyPath:'key'});
    req.onsuccess=()=>{const c=req.result;c.onversionchange=()=>{c.close();connection=null;};resolve(c);};
    req.onerror=req.onblocked=()=>{connection=null;reject(req.error||Error('Fila local indisponível'));};
   });
   return connection;
  }
  async function tx(mode,op){
   const c=await db();
   return new Promise((resolve,reject)=>{
    const t=c.transaction(STORE,mode),store=t.objectStore(STORE);let result;
    t.oncomplete=()=>resolve(result);t.onabort=t.onerror=()=>reject(t.error||Error('Falha ao gravar fila local'));
    try{op(store,value=>{result=value;});}catch(e){try{t.abort();}catch{}reject(e);}
   });
  }
  const get=key=>tx('readonly',(s,done)=>{const r=s.get(key);r.onsuccess=()=>done(r.result||null);});
  const add=job=>tx('readwrite',(s,done)=>{const r=s.get(job.key);r.onsuccess=()=>{if(r.result)done(r.result);else{s.add(job);done(job);}};});
  const patch=(job,changes)=>tx('readwrite',(s,done)=>{const r=s.get(job.key);r.onsuccess=()=>{const old=r.result;if(!old||old.submissionId!==job.submissionId){done(null);return;}const next={...old,...changes};s.put(next);done(next);};});
  const remove=job=>tx('readwrite',(s,done)=>{const r=s.get(job.key);r.onsuccess=()=>{if(r.result?.submissionId===job.submissionId){s.delete(job.key);done(true);}else done(false);};});
  const list=userId=>tx('readonly',(s,done)=>{const rows=[],r=s.openCursor();r.onsuccess=()=>{const cursor=r.result;if(!cursor){done(rows);return;}if(cursor.value.userId===String(userId))rows.push(cursor.value);cursor.continue();};});
  return {get,add,patch,remove,list};
 }
 async function newJob(env,profile,delivery,input){
  const userId=String(profile.user_id),deliveryId=String(delivery.id);
  if(!ID.test(userId)||!ID.test(deliveryId)||String(delivery.motorista_id)!==userId||delivered(delivery))throw Error('Entrega indisponível.');
  const name=String(input.name||'').trim(),local=input.localPhoto,proof=input.proofPhoto;
  const extLocal=extension(local),extProof=extension(proof);
  if(!name||!input.confirmed||!local?.size||!proof?.size||!extLocal||!extProof)throw Error('Confira recebedor, confirmação e as duas fotos JPG, PNG, WEBP ou HEIC.');
  const submissionId=env.crypto.randomUUID(),now=new Date().toISOString();
  const sha=async file=>Array.from(new Uint8Array(await env.crypto.subtle.digest('SHA-256',await file.arrayBuffer())),b=>b.toString(16).padStart(2,'0')).join('');
  const localHash=await sha(local),proofHash=await sha(proof);
  const base=userId+'/'+deliveryId;
  const payload={recebedor_nome:name,recebedor_documento:null,recebedor_funcao:input.sector||null,observacoes:[String(input.notes||'').trim(),input.arrivalNote].filter(Boolean).join('\n')||null,latitude:input.coords?.lat??null,longitude:input.coords?.lng??null,precisao_gps:input.coords?.acc??null,foto_path:base+'/foto_local_'+submissionId+'_'+localHash+'.'+extLocal,foto_comprovante_path:base+'/foto_comprovante_'+submissionId+'_'+proofHash+'.'+extProof,confirmado:true,entregue_em:now,status:'entregue'};
  return {key:keyOf(userId,deliveryId),userId,deliveryId,submissionId,nf:String(delivery.numero_nf||''),createdAt:Date.now(),expected:fingerprint(delivery),localPhoto:local,proofPhoto:proof,payload,localUploaded:false,proofUploaded:false,commitStarted:false,blocked:null};
 }
 // Only the current authenticated account can drive the queue. Server RLS is still mandatory.
 async function processJob(job,store,transport,valid){
  const patch=async changes=>{const updated=await store.patch(job,changes);if(!updated)throw Error('Fila alterada em outra aba');job=updated;};
  const block=async code=>{await patch({blocked:code});return {kind:'blocked',job};};
  if(!valid())return {kind:'paused',job};
  let row;
  try{row=await transport.read(job);}catch(error){if(permanent(error))return block('access');throw error;}
  if(!valid())return {kind:'paused',job};
  // A lost response is reconciled by both immutable proof paths, not just status.
  if(String(row?.motorista_id)===job.userId&&accepted(row,job))return {kind:'confirmed',job};
  if(!row||String(row.motorista_id)!==job.userId||delivered(row)||!same(job.expected,row))return block('changed');
  // A pending row after an uncertain commit could have been deliberately cleared by the central.
  // Without a server-side idempotency ledger, require human review instead of reapplying it.
  if(job.commitStarted)return block('uncertain');
  if(job.blocked)return {kind:'blocked',job};
  if(Date.now()-job.createdAt>72*60*60*1000)return block('expired');
  for(const [flag,path,file] of [['localUploaded',job.payload.foto_path,job.localPhoto],['proofUploaded',job.payload.foto_comprovante_path,job.proofPhoto]]){
   if(job[flag])continue;
   if(!valid())return {kind:'paused',job};
   try{await transport.upload(path,file);}catch(error){
    if(!duplicate(error)){if(permanent(error))return block('upload');throw error;}
   }
   // The path is unique to this immutable submission and exact SHA-256 of the photo.
   await patch({[flag]:true});
  }
  if(!valid())return {kind:'paused',job};
  await patch({commitStarted:true});
  if(!valid()){await patch({commitStarted:false});return {kind:'paused',job};}
  try{
   const result=await transport.commit(job);
   if(!result||String(result.id)!==job.deliveryId)throw Error('Servidor não confirmou a baixa');
   return {kind:'confirmed',job};
  }catch(error){
   if(permanent(error))return block('access');
   throw error;
  }
 }
 function createController(env,injected=null){
  let storage=injected,context=null,busy=false,timer=null,attempts=0,rows=[],epoch=0,rerun=false;
  const store=()=>storage||(storage=repository(env.indexedDB));
  const enabled=()=>!!context;
  const alive=c=>{try{return context===c&&c.authorized();}catch{return false;}};
  const online=()=>env.navigator?.onLine!==false;
  const visible=()=>env.document?.visibilityState!=='hidden';
  const notify=c=>{try{if(alive(c))c.status(rows.map(j=>({deliveryId:j.deliveryId,nf:j.nf,blocked:j.blocked,commitStarted:j.commitStarted})),busy,online());}catch{}};
  async function refresh(c){const result=await store().list(c.userId);if(alive(c)){rows=result;notify(c);}return result;}
  const schedule=c=>{
   clearTimeout(timer);timer=null;
   if(!alive(c)||!online()||!visible()||attempts>=3||!rows.some(j=>!j.blocked))return;
   timer=setTimeout(()=>{void run();},[15000,45000,120000][Math.max(0,attempts-1)]);
  };
  async function run(reset=false){
   const c=context;if(!c||!alive(c))return;
   if(reset){attempts=0;clearTimeout(timer);timer=null;}
   if(busy){rerun=true;return;}
   if(!online()||!visible()){notify(c);return;}
   busy=true;notify(c);
   let failed=false,locked=false;
   try{
    const work=async()=>{
     locked=true;
     const pending=await refresh(c);
     for(const job of pending){
      if(!alive(c)||!online()||!visible())break;
      if(job.blocked)continue;
      try{
       const result=await processJob(job,store(),c.transport,()=>alive(c)&&online()&&visible());
       if(result.kind==='confirmed'){
        // Do not erase the job until the server confirmed this exact submission.
        const removed=await store().remove(result.job);
        if(removed&&alive(c)){try{await c.confirmed(result.job);}catch{/* server acknowledgement must not be retried due to UI errors */}}
       }
      }catch{failed=true;break;}
     }
    };
    await env.navigator.locks.request('global-proof-sync:'+c.userId,{ifAvailable:true},lock=>lock?work():undefined);
   }catch{failed=true;}
   finally{
    if(alive(c)){
     try{await refresh(c);}catch{failed=true;}
     busy=false;notify(c);
     if(failed||!locked){attempts++;schedule(c);}
     else attempts=0;
    }else busy=false;
    if(rerun&&context){rerun=false;void run();}
   }
  }
  async function start(options){
   const seq=++epoch;stop(false);
   try{if(!env.navigator?.locks?.request||!await options.eligible(options.profile)||seq!==epoch||!options.authorized())return false;
    const c={...options,userId:String(options.profile.user_id)};context=c;await refresh(c);
    if(!alive(c))return false;
    void run(true);return true;
   }catch{if(seq===epoch)stop();return false;}
  }
  function stop(increment=true){if(increment)epoch++;clearTimeout(timer);timer=null;context=null;rows=[];attempts=0;rerun=false;}
  async function enqueue(delivery,input){
   const c=context;if(!c||!alive(c))return false;
   const existing=await store().get(keyOf(c.userId,delivery.id));
   if(existing){await refresh(c);void run(true);return true;}
   const candidate=await newJob(env,c.profile,delivery,input);
   if(!alive(c))throw Error('Sessão alterada. Abra novamente a entrega.');
   const job=await store().add(candidate);
   if(!alive(c))throw Error('Sessão alterada. O comprovante permanece neste aparelho.');
   // Persistence is confirmed before reporting a queued proof.
   await refresh(c);void run(true);return !!job;
  }
  async function review(deliveryId){
   const c=context;if(!c||!alive(c))return;
   await env.navigator.locks.request('global-proof-sync:'+c.userId,{ifAvailable:true},async lock=>{
    if(!lock||!alive(c))return;const job=await store().get(keyOf(c.userId,deliveryId));
    if(!job||job.blocked!=='uncertain')return;
    await store().patch(job,{commitStarted:false,blocked:null});
   });
   await refresh(c);void run(true);
  }
  function event(){if(context)void run(true);}
  env.addEventListener?.('online',event);
  env.document?.addEventListener?.('visibilitychange',()=>{if(visible())event();});
  return {start,stop,enabled,enqueue,run,review,has:id=>rows.some(j=>j.deliveryId===String(id))};
 }
 return {createController,repository,newJob,processJob,keyOf,fingerprint,duplicate};
});
