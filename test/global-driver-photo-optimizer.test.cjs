'use strict';
const test=require('node:test'),assert=require('node:assert/strict'),fs=require('node:fs'),vm=require('node:vm');
const opt=require('../global-driver-photo-optimizer.js');
const KiB=1024;
function header(w,h){
 return Uint8Array.of(255,216,255,224,0,4,0,0,255,192,0,11,8,h>>8,h&255,w>>8,w&255,1,1,17,0,255,217);
}
function jpeg(w=4000,h=3000,size=2000*KiB,name='documento.jpeg'){return new File([header(w,h),new Uint8Array(size)],name,{type:'image/jpeg',lastModified:123456})}
function environment({size=300*KiB,decodeError=false,invalidOutput=false,decodeNever=false,rotated=false,encodeNever=false}={}){
 const calls=[],canvases=[];let active=0,peak=0;
 const env={File,createImageBitmap:async(file,options)=>{
  calls.push(['decode',file.name,options.imageOrientation]);if(decodeNever)return new Promise(()=>{});if(decodeError)throw Error('decode error');
  const {width,height}=opt.jpegDimensions(new Uint8Array(await file.slice(0,256*KiB).arrayBuffer()));
  active++;peak=Math.max(active,peak);
  return {width:rotated?height:width,height:rotated?width:height,close(){active--;calls.push(['close'])}};
 },document:{createElement(tag){
  assert.equal(tag,'canvas');const c={width:0,height:0,getContext(){return {drawImage(){calls.push(['draw',c.width,c.height])}}},toBlob(cb,type,q){calls.push(['encode',type,q]);if(encodeNever)return;cb(invalidOutput?new Blob(['bad'],{type}):new Blob([header(c.width,c.height),new Uint8Array(size)],{type}));}};
  canvases.push(c);return c;
 }}};
 return {env,calls,canvases,peak:()=>peak};
}
test('parse JPEG headers and reject malformed, unsupported or non-JPEG input',()=>{
 assert.deepEqual(opt.jpegDimensions(header(4000,3000)),{width:4000,height:3000});
 for(const i of [Uint8Array.of(),Uint8Array.of(1,2,3,4),header(0,4000),header(4000,3000).slice(0,15)])assert.equal(opt.jpegDimensions(i),null);
});
test('higher quality and dimensions for proof; protect narrow receipts and never upscale',()=>{
 assert.deepEqual(opt.targetDimensions(4000,3000,'local'),{width:1920,height:1440,quality:.83});
 assert.deepEqual(opt.targetDimensions(4000,3000,'proof'),{width:3600,height:2700,quality:.95});
 assert.deepEqual(opt.targetDimensions(1100,3900,'proof'),{width:1100,height:3900,quality:.95});
 assert.deepEqual(opt.targetDimensions(1000,750,'proof'),{width:1000,height:750,quality:.95});
 assert.equal(opt.targetDimensions(1000,6000,'proof'),null);
 assert.equal(opt.targetDimensions(8000,6000,'local'),null);
});
test('sequential JPEG encoding, real output header, names, type and original inputs preserved',async()=>{
 const h=environment(),local=jpeg(4000,3000,2000*KiB,'fachada.jpeg'),proof=jpeg(3000,4000,3000*KiB,'nota.JPG');
 const input={localPhoto:local,proofPhoto:proof,name:'Recebedor',confirmed:true,coords:{lat:1,lng:2}};
 const result=await opt.optimizePhotos(input,h.env);
 assert.equal(input.localPhoto,local);assert.equal(input.proofPhoto,proof);
 assert.notEqual(result.localPhoto,local);assert.notEqual(result.proofPhoto,proof);
 assert.equal(result.localPhoto.name,'fachada.jpg');assert.equal(result.proofPhoto.name,'nota.jpg');
 assert.equal(result.proofPhoto.type,'image/jpeg');assert.equal(result.proofPhoto.lastModified,123456);
 assert.equal(result.name,input.name);assert.equal(result.coords,input.coords);assert.equal(result.confirmed,true);
 assert.deepEqual(h.calls.filter(x=>x[0]==='draw'),[['draw',1920,1440],['draw',2700,3600]]);
 assert.deepEqual(h.calls.filter(x=>x[0]==='encode'),[['encode','image/jpeg',.83],['encode','image/jpeg',.95]]);
 assert.equal(h.peak(),1);assert.ok(h.canvases.every(c=>!c.width&&!c.height));
 assert.ok(result.localPhoto.size<local.size&&result.proofPhoto.size<proof.size);
});
test('EXIF-aware rotated bitmap preserves portrait orientation',async()=>{
 const h=environment({rotated:true}),file=jpeg();
 await opt.optimizePhotos({localPhoto:file,proofPhoto:file},h.env);
 assert.deepEqual(h.calls.filter(x=>x[0]==='draw'),[['draw',1440,1920],['draw',2700,3600]]);
 assert.ok(h.calls.filter(x=>x[0]==='decode').every(x=>x[2]==='from-image'));
});
test('keep small, already-efficient/non-JPEG, malformed and enormous source images without decoding',async()=>{
 for(const f of [jpeg(4000,3000,100*KiB),new File([new Uint8Array(2000*KiB)],'scan.png',{type:'image/png'}),new File([new Uint8Array(2000*KiB)],'camera.heic',{type:'image/heic'}),new File([new Uint8Array(2000*KiB)],'foto.webp',{type:'image/webp'}),new File([new Uint8Array(2000*KiB)],'corrupt.jpg',{type:'image/jpeg'}),jpeg(8000,6000),jpeg(4000,3000,25*1024*1024)]){
  const h=environment();const result=await opt.optimizePhotos({localPhoto:f,proofPhoto:f},h.env);
  assert.equal(result.localPhoto,f);assert.equal(result.proofPhoto,f);assert.equal(h.calls.length,0);
 }
});
test('no worthwhile savings, corrupt encoding, missing support or decoding failure fall back to original',async()=>{
 const f=jpeg();
 for(const env of [environment({size:1950*KiB}).env,environment({invalidOutput:true}).env,environment({decodeError:true}).env,{}]){
  const result=await opt.optimizePhotos({localPhoto:f,proofPhoto:f},env);assert.equal(result.localPhoto,f);assert.equal(result.proofPhoto,f);
 }
 assert.equal(opt.worthwhile(1000000,840000),true);assert.equal(opt.worthwhile(1000000,880000),false);assert.equal(opt.worthwhile(100000,50000),false);
});
test('deadline returns originals and does not start another decode after timeout',async()=>{
 const f=jpeg(),h=environment({decodeNever:true});const result=await opt.optimizePhotos({localPhoto:f,proofPhoto:f},h.env,20);
 assert.equal(result.localPhoto,f);assert.equal(result.proofPhoto,f);assert.equal(h.calls.filter(x=>x[0]==='decode').length,1);
});
test('output paths and SHA-256 match optimized JPEG bytes in the existing immutable queue job',async()=>{
 const outbox=require('../global-driver-proof-outbox.js'),crypto=require('node:crypto').webcrypto;
 const f=jpeg(),h=environment(),result=await opt.optimizePhotos({localPhoto:f,proofPhoto:f,name:'Pessoa',confirmed:true},h.env);
 const userid='11111111-1111-1111-1111-111111111111',id='22222222-2222-2222-2222-222222222222';
 const job=await outbox.newJob({crypto},{user_id:userid},{id,motorista_id:userid,status:'pendente',numero_nf:'10'},result);
 const hash=require('node:crypto').createHash('sha256').update(Buffer.from(await result.proofPhoto.arrayBuffer())).digest('hex');
 assert.ok(job.payload.foto_comprovante_path.endsWith(hash+'.jpg'));assert.equal(job.proofPhoto,result.proofPhoto);assert.equal(job.localPhoto,result.localPhoto);
});
const html=fs.readFileSync(require.resolve('../index.html'),'utf8');
function harness({enabled=true,pilot=true,changed=false,optimizerFails=false,switchDelivery=false}={}){
 const local=jpeg(),proof=jpeg(),queued=[],used=[],events=[],optimized={localPhoto:jpeg(1920,1440,300*KiB),proofPhoto:jpeg(3600,2700,800*KiB)};
 const delivery={id:'nf1',motorista_id:'joel',status:'pendente'};
 const ctx=vm.createContext({perfil:{user_id:'joel',perfil:'motorista'},entregaEmBaixa:delivery,chegadaEmBaixa:null,coords:null,recNome:{value:'Nome'},recFunc:{value:'Recepção'},obs:{value:''},foto:{files:[local]},fotoComprovante:{files:[proof]},aceite:{checked:true},salvarBtn:{disabled:false},saveStatus:{textContent:''},exigirPermissao(){},podeAbrirBaixa:()=>true,driverStep(){},navigator:{onLine:false},location:{search:pilot?'?piloto=global-driver-2':''},URLSearchParams,console,document:{getElementById:()=>({classList:{contains:()=>false}})},iniciarPilotoEnvio:async()=>enabled,lockPilotProof:id=>events.push(id),window:{GlobalProofDrafts:{flush:()=>events.push('draft')},GlobalProofOutbox:{enabled:()=>enabled,has:()=>false,enqueue:async(d,input)=>{queued.push({d,input});return true}},GlobalDriverPhotoOptimizer:{optimizePhotos:async input=>{used.push(input);if(changed)ctx.foto.files=[jpeg()];if(switchDelivery)ctx.entregaEmBaixa={...delivery,id:'nf2'};if(optimizerFails)throw Error('test');return {...input,...optimized}}}}});
 const fn=html.slice(html.indexOf('async function salvarEntrega(){'),html.indexOf('async function carregarDashboard(){'));
 vm.runInContext(fn,ctx);
 return {ctx,queued,used,events,optimized,local,proof};
}
test('pilot sends compressed snapshot while original form files remain untouched; fallback keeps originals',async()=>{
 for(const optimizerFails of [false,true]){
  const h=harness({optimizerFails});await h.ctx.salvarEntrega();
  assert.equal(h.used.length,1);assert.equal(h.queued.length,1);assert.equal(h.ctx.foto.files[0],h.local);assert.equal(h.ctx.fotoComprovante.files[0],h.proof);
  assert.equal(h.queued[0].input.proofPhoto,optimizerFails?h.proof:h.optimized.proofPhoto);
  assert.deepEqual(h.events,['draft','nf1']);
 }
});
test('nonpilot/disabled queue never optimizes, and changed delivery or photos are not enqueued',async()=>{
 for(const flags of [{enabled:false},{pilot:false},{changed:true},{switchDelivery:true}]){
  const h=harness(flags);await h.ctx.salvarEntrega();assert.equal(h.queued.length,0);
  if(flags.enabled===false||flags.pilot===false)assert.equal(h.used.length,0);
  if(flags.changed||flags.switchDelivery)assert.match(h.ctx.saveStatus.textContent,/alterad/);
 }
});
