const test=require('node:test'),assert=require('node:assert/strict'),fs=require('node:fs'),vm=require('node:vm');
const {createPolicy,normalize}=require('../global-driver-gps-policy.js');
const epoch=1700000000000;
const fix=(t,speed=0,accuracy=8,lat=-23.45,lng=-46.6)=>({timestamp:epoch+t,coords:{latitude:lat,longitude:lng,speed,accuracy}});
function run(policy,t,speed=0,accuracy=8,lat=-23.45,lng=-46.6){
 policy.offer(fix(t,speed,accuracy,lat,lng),epoch+t);const sample=policy.begin(epoch+t);
 if(sample)policy.complete(sample,true,epoch+t);return !!sample;
}
test('first real fix, then one update each 30 seconds in motion',()=>{
 const p=createPolicy(),writes=[];
 for(let t=0;t<3600000;t+=1000)if(run(p,t,12))writes.push(t);
 assert.equal(writes.length,120);assert.deepEqual(writes.slice(0,4),[0,30000,60000,90000]);
});
test('stationary only after a minute of reliable samples; 45 second heartbeat',()=>{
 const p=createPolicy(),writes=[];
 for(let t=0;t<3600000;t+=1000)if(run(p,t,0))writes.push(t);
 assert.deepEqual(writes.slice(0,5),[0,30000,75000,120000,165000]);assert.equal(writes.length,81);
 assert.equal(p.isStationary(),true);
});
test('leaving a stop returns promptly to 30 second tracking without burst',()=>{
 const p=createPolicy();
 for(let t=0;t<=75000;t+=1000)run(p,t);
 assert.equal(p.isStationary(),true);
 assert.equal(run(p,76000,12),false);
 assert.equal(run(p,80000,12),true);
 assert.equal(p.isStationary(),false);
 assert.equal(run(p,109000,12),false);assert.equal(run(p,110000,12),true);
});
test('unknown speed or low accuracy never classifies stationarity',()=>{
 for(const [speed,accuracy] of [[null,8],[0,80]]){
  const p=createPolicy();let n=0;
  for(let t=0;t<120000;t+=1000)if(run(p,t,speed,accuracy))n++;
  assert.equal(n,4);assert.equal(p.isStationary(),false);
 }
});
test('displacement or a long signal gap resets stationary classification',()=>{
 const p=createPolicy();for(let t=0;t<=75000;t+=1000)run(p,t);
 assert.equal(p.isStationary(),true);
 assert.equal(run(p,85000,0,8,-23.451),true);assert.equal(p.isStationary(),false);
 for(let t=86000;t<=146000;t+=1000)run(p,t,0,8,-23.451);
 assert.equal(p.isStationary(),true);
 run(p,220000,0,8,-23.451);assert.equal(p.isStationary(),false);
});
test('reject stale, missing, invalid, future and duplicate fixes',()=>{
 const p=createPolicy();
 for(const v of [null,{},fix(0,0,8,0,0),fix(0,0,8,91),fix(0,0,8,-23,181),fix(0,0,8,NaN),fix(2000)])assert.equal(normalize(v,epoch+1000),null);
 assert.equal(p.offer(fix(0),epoch+11000),false);
 assert.equal(p.offer(fix(12000),epoch+12000),true);assert.equal(p.offer(fix(12000),epoch+12000),false);
 const s=p.begin(epoch+12000);assert.ok(s);assert.equal(p.begin(epoch+12000),null);
 p.complete(s,true,epoch+12000);
 assert.equal(p.begin(epoch+42000),null);assert.equal(p.requestDue(epoch+42000),true);
});
test('failed writes back off and retry with fresh position',()=>{
 const p=createPolicy();p.offer(fix(0),epoch);
 const first=p.begin(epoch);p.complete(first,false,epoch+100);
 p.offer(fix(29000),epoch+29000);assert.equal(p.begin(epoch+29000),null);
 assert.equal(p.requestDue(epoch+30100),true);
 assert.equal(p.begin(epoch+30100),null);
 assert.equal(run(p,31000),true);
 assert.equal(run(p,60000),false);
});
test('cached sample earlier than due is never written just to refresh timestamp',()=>{
 const p=createPolicy();run(p,0,10);
 p.offer(fix(29000,10),epoch+29000);assert.equal(p.begin(epoch+30000),null);
 assert.equal(p.requestDue(epoch+30000),true);assert.equal(run(p,30000,10),true);
});
const html=fs.readFileSync(require.resolve('../index.html'),'utf8');
function harness(){
 let now=epoch, writes=[],timers=new Map(),id=0,requested=[],online=true;
 const profile={user_id:'joel',perfil:'motorista',ativo:true};
 const context={window:{GlobalDriverGpsPolicy:require('../global-driver-gps-policy.js'),GlobalProofDrafts:{isEligible:async p=>p===profile},addEventListener(){}},document:{visibilityState:'visible',addEventListener(){}},navigator:{get onLine(){return online},geolocation:{getCurrentPosition:(success,error)=>requested.push({success,error})}},console,Date:class extends Date{static now(){return now}},setInterval:(f)=>{timers.set(++id,f);return id},clearInterval:x=>timers.delete(x),perfil:profile,rotaAtual:{id:'nf1',motorista_id:'joel'},navAtiva:true,gpsWatch:1,navToken:1,permissionCodes:new Set(['rotaIntegrada.track']),navDestino:[-24,-46],monMetrics:null,monBusy:false,sb:{from:t=>({upsert:async d=>{writes.push({table:t,...d});return {error:null}}})}};
 vm.createContext(context);
 vm.runInContext(html.slice(html.indexOf('let gpsPilotoUsuario='),html.indexOf('async function atualizarMonitor()')),context);
 return {context,profile,writes,timers,requested,setNow:t=>now=epoch+t,setOnline:b=>online=b,async run(code){return vm.runInContext(code,context)}};
}
test('integration: only authorized active pilot, actual GPS timestamp, no writes offline, cancellation',async()=>{
 const h=harness();await h.run('configurarGpsPiloto(perfil)');assert.equal(h.timers.size,1);
 h.context.position=fix(0,10);await h.run('transmitirMonitorPiloto(position)');
 assert.equal(h.writes.length,1);assert.equal(h.writes[0].atualizado_em,new Date(epoch).toISOString());assert.equal(h.writes[0].entrega_id,'nf1');
 h.setOnline(false);h.setNow(30000);h.context.position=fix(30000,10);await h.run('transmitirMonitorPiloto(position)');assert.equal(h.writes.length,1);
 h.setOnline(true);await h.run('pulsoGpsPiloto(gpsPilotoCtx)');assert.equal(h.writes.length,2);
 h.setNow(60000);await h.run('pulsoGpsPiloto(gpsPilotoCtx)');assert.equal(h.requested.length,1);
 await h.run('encerrarGpsPiloto();navAtiva=false');assert.equal(h.timers.size,0);
 h.requested[0].success(fix(60000));await Promise.resolve();assert.equal(h.writes.length,2);
});
test('integration: other profile and unassigned delivery cannot start pilot tracking',async()=>{
 const h=harness();h.context.perfil={...h.profile,user_id:'other'};await h.run('configurarGpsPiloto(perfil)');assert.equal(h.timers.size,0);
 h.context.perfil=h.profile;h.context.rotaAtual={id:'nf2',motorista_id:'other'};await h.run('configurarGpsPiloto(perfil)');assert.equal(h.timers.size,0);
 h.context.rotaAtual={id:'nf1',motorista_id:'joel'};h.context.permissionCodes.clear();await h.run('configurarGpsPiloto(perfil)');assert.equal(h.timers.size,0);
});
test('integration: fresh fix requested only when due; permission denial stops supplemental requests',async()=>{
 const h=harness();await h.run('configurarGpsPiloto(perfil)');h.context.position=fix(0,10);await h.run('transmitirMonitorPiloto(position)');
 h.setNow(5000);await h.run('pulsoGpsPiloto(gpsPilotoCtx)');assert.equal(h.requested.length,0);
 h.setNow(30000);await h.run('pulsoGpsPiloto(gpsPilotoCtx)');assert.equal(h.requested.length,1);
 h.requested[0].error({code:1});h.setNow(60000);await h.run('pulsoGpsPiloto(gpsPilotoCtx)');assert.equal(h.requested.length,1);
 assert.equal(h.writes.length,1);
});
test('integration: background watch events remain usable without supplemental background requests',async()=>{
 const h=harness();await h.run('configurarGpsPiloto(perfil)');h.context.position=fix(0,10);await h.run('transmitirMonitorPiloto(position)');
 h.setNow(30000);h.context.document.visibilityState='hidden';await h.run('pulsoGpsPiloto(gpsPilotoCtx)');assert.equal(h.requested.length,0);
 h.context.position=fix(30000,10);await h.run('transmitirMonitorPiloto(position)');assert.equal(h.writes.length,2);
});
test('existing fallback path, route navigation and pilot shutdown remain wired',()=>{
 assert.match(html,/if\(gpsPilotoAutorizado\(\)\)return transmitirMonitorPiloto\(p\);if\(!ponto\|\|!navAtiva/);
 assert.match(html,/Date\.now\(\)-monUltimo<30000/);
 assert.match(html,/function pararGPS\(\)\{encerrarGpsPiloto\(\)/);
 assert.match(html,/navAtiva=!navAtiva;monUltimo=0;encerrarGpsPiloto\(\);if\(navAtiva\)iniciarGpsPiloto\(\)/);
 assert.match(html,/global-driver-gps-policy\.js\?v=pilot-20261218-3/);
});
