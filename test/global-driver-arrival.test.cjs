'use strict';
const test=require('node:test'),assert=require('node:assert/strict'),fs=require('node:fs'),vm=require('node:vm');
const arrival=require('../global-driver-arrival.js');
const epoch=1700000000000, dest=[-23.45,-46.6];
const fix=(t,{lat=dest[0],lng=dest[1],speed=0,accuracy=8}={})=>({timestamp:epoch+t,coords:{latitude:lat,longitude:lng,speed,accuracy}});
const detector=()=>arrival.createDetector(dest,'ROOFTOP');
const offer=(d,t,opts,now=t)=>d.observe(fix(t,opts),epoch+now);
test('near the destination and stopped for 20 seconds, with two different samples',()=>{
 const d=detector();assert.equal(offer(d,0),false);assert.equal(offer(d,19999),false);
 assert.equal(offer(d,20000),true);assert.equal(d.expiresAt(),epoch+50000);
});
test('one cached sample or duplicate timestamp cannot imply a stop',()=>{
 const d=detector();assert.equal(offer(d,0),false);assert.equal(offer(d,0,{},5000),false);
 assert.equal(offer(d,0,{},20000),false);assert.equal(offer(d,20000),false);
});
test('approximate, interpolated or missing address never qualifies',()=>{
 for(const precision of ['APPROXIMATE','GEOMETRIC_CENTER','RANGE_INTERPOLATED',null]){
  const d=arrival.createDetector(dest,precision);assert.equal(offer(d,0),false);assert.equal(offer(d,30000),false);
 }
 assert.equal(arrival.createDetector([0,0],'ROOFTOP').observe(fix(0),epoch),false);
});
test('uncertain accuracy, moving, unknown speed, invalid coordinates and outside radius cannot imply arrival',()=>{
 for(const opts of [{accuracy:40},{accuracy:0},{accuracy:null},{speed:1},{speed:null},{speed:-1},{lat:NaN},{lat:91},{lat:dest[0]+.002},{lat:dest[0]+.0008,accuracy:20}]){
  const d=detector();assert.equal(offer(d,0,opts),false);assert.equal(offer(d,30000,opts),false);
 }
});
test('restarts dwell after motion, displacement or a large gap',()=>{
 const d=detector();offer(d,0);assert.equal(offer(d,20000),true);
 assert.equal(offer(d,21000,{speed:2}),false);
 assert.equal(offer(d,22000),false);assert.equal(offer(d,42000),true);
 assert.equal(offer(d,43000,{lat:dest[0]+.00025}),false);assert.equal(offer(d,63000,{lat:dest[0]+.00025}),true);
 assert.equal(offer(d,124000,{lat:dest[0]+.00025}),false);
});
test('stale and future fixes clear suggestions; a new valid fix alone cannot restore it',()=>{
 const d=detector();offer(d,0);assert.equal(offer(d,20000),true);
 assert.equal(offer(d,30000,{},20001),false);assert.equal(offer(d,22000),false);
 assert.equal(offer(d,42000),true);assert.equal(offer(d,43000,{},55000),false);
 assert.equal(offer(d,56000),false);
});
test('suggestion expires after 30 seconds even without new callbacks',()=>{
 const d=detector();offer(d,0);offer(d,20000);
 assert.equal(d.isDetected(epoch+50000),true);assert.equal(d.isDetected(epoch+50001),false);
 // May reappear using another fresh sample within the permitted observation gap.
 assert.equal(offer(d,65000),true);
});
const html=fs.readFileSync(require.resolve('../index.html'),'utf8');
function harness(){
 let now=epoch, pilot=true, allowed=true, id=0,visible=false,button='CHEGUEI AO DESTINO';const timers=new Map(),events={};
 const context={window:{GlobalDriverArrival:arrival},document:{visibilityState:'visible',getElementById:n=>n==='gdArrivalPilotHint'?{classList:{toggle:(cls,hidden)=>visible=!hidden}}:{set textContent(v){button=v}},addEventListener:(n,fn)=>events[n]=fn},Date:class extends Date{static now(){return now}},console,clearTimeout:i=>timers.delete(i),setTimeout:(f,delay)=>{timers.set(++id,{f,due:now+delay});return id},perfil:{user_id:'joel'},rotaAtual:{id:'nf1',motorista_id:'joel'},navAtiva:true,navToken:1,navDestino:dest,mapaLeaflet:null,permissionCodes:new Set(['rotaIntegrada.complete']),podeAbrirBaixa:()=>allowed,gpsPilotoAutorizado:()=>pilot};
 vm.createContext(context);vm.runInContext(html.slice(html.indexOf('let navDestinoPrecisao='),html.indexOf('function pararGPS()')),context);vm.runInContext("navDestinoPrecisao='ROOFTOP'",context);
 return {context,timers,events,visible:()=>visible,button:()=>button,enable:b=>pilot=b,allow:b=>allowed=b,run:code=>vm.runInContext(code,context),offer:(t,opts)=>{now=epoch+t;context.position=fix(t,opts);vm.runInContext('observarChegadaPiloto(position)',context)},advance:t=>{now=epoch+t;for(const [i,v] of timers){if(v.due<=now){timers.delete(i);v.f()}}}};
}
test('UI highlights manual arrival only after detection and reverts when movement or loss of freshness occurs',()=>{
 const h=harness();h.offer(0);assert.equal(h.visible(),false);h.offer(20000);assert.equal(h.visible(),true);assert.equal(h.button(),'CONFIRMAR CHEGADA');
 h.offer(21000,{speed:20});assert.equal(h.visible(),false);assert.equal(h.button(),'CHEGUEI AO DESTINO');
 h.offer(22000);h.offer(42000);assert.equal(h.visible(),true);
 h.advance(72001);assert.equal(h.visible(),false);assert.equal(h.button(),'CHEGUEI AO DESTINO');
});
test('nonpilot, inactive navigation, foreign delivery, missing grant or failed proof authorization keep UI unchanged',()=>{
 for(const mutate of [h=>h.enable(false),h=>h.context.navAtiva=false,h=>h.context.rotaAtual.motorista_id='other',h=>h.context.permissionCodes.clear(),h=>h.allow(false),h=>h.run("navDestinoPrecisao='APPROXIMATE'"),h=>delete h.context.window.GlobalDriverArrival]){
  const h=harness();mutate(h);h.offer(0);h.offer(25000);assert.equal(h.visible(),false);assert.equal(h.button(),'CHEGUEI AO DESTINO');assert.equal(h.timers.size,0);
 }
});
test('route token, stop ID, hidden page and explicit reset cannot carry previous arrival forward',()=>{
 const h=harness();h.offer(0);h.offer(20000);assert.equal(h.visible(),true);
 h.context.navToken++;h.context.rotaAtual.id='nf2';h.offer(21000);assert.equal(h.visible(),false);
 h.offer(41000);assert.equal(h.visible(),true);h.context.document.visibilityState='hidden';h.events.visibilitychange();assert.equal(h.visible(),false);
 h.context.document.visibilityState='visible';h.offer(42000);assert.equal(h.visible(),false);h.offer(62000);assert.equal(h.visible(),true);
 h.run('limparChegadaPiloto()');assert.equal(h.visible(),false);assert.equal(h.timers.size,0);
});
test('only reuses existing GPS callbacks; manual confirmation and no-location fallback remain in place',()=>{
 const helpers=html.slice(html.indexOf('let navDestinoPrecisao='),html.indexOf('function pararGPS()'));
 assert.doesNotMatch(helpers,/\b(?:fetch|upsert|insert|invoke|iniciarBaixa|baixarEntregaDaRota|getCurrentPosition|watchPosition)\s*\(/);
 assert.match(html,/id="gdArrivedButton"[^>]*onclick="baixarEntregaDaRota\(\)"/);
 assert.match(html,/if\(!confirm\('Você chegou ao endereço da entrega e está estacionado em segurança\?'/);
 assert.match(html,/return await iniciarBaixa\(rotaAtual.id,arrivalNote\)/);
 assert.match(html,/navDestino=destino;navDestinoPrecisao=geo.precisao;/);
 assert.match(html,/if\(window.GlobalDriverArrival\)observarChegadaPiloto\(p\);\s*ctx.policy.offer/);
 assert.match(html,/if\(window.GlobalDriverArrival\)observarChegadaPiloto\(p\);\s*const origem=pontoCoordenadoValido/);
 assert.match(html,/function pararGPS\(\)\{encerrarGpsPiloto\(\);limparChegadaPiloto\(\);navDestinoPrecisao=null/);
});
