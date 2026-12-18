'use strict';

const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const vm = require('node:vm');
const html = fs.readFileSync(require('node:path').join(__dirname, '../index.html'), 'utf8');
const manifests = fs.readFileSync(require('node:path').join(__dirname, '../global-driver-manifests.js'), 'utf8');
const section = (src, from, to) => {
  const start=src.indexOf(from), end=src.indexOf(to,start+from.length);
  assert.ok(start>=0&&end>start, from);
  return src.slice(start,end);
};
function harness({grants, active=true, owner='driver', status='pendente', speed=null, gpsAge=null, confirm=true, role='motorista', wrapper=true, geolocation}={}){
  const classes = (...names) => {
    const set=new Set(names);
    return {contains:n=>set.has(n),add:n=>set.add(n),remove:n=>set.delete(n),toggle(n,on){if(on??!set.has(n))set.add(n);else set.delete(n);}};
  };
  const nodes = new Map();
  const elem = id => {
    if(!nodes.has(id)){
      const node={value:'',classList:classes(),style:{},removeAttribute(){},textContent:'',closest:()=>node,querySelector:()=>node};
      nodes.set(id,node);
    }
    return nodes.get(id);
  };
  elem('nova').classList.add('hidden');
  elem('entregas').classList.add('hidden');
  const delivery={id:'d1',motorista_id:owner,status,numero_nf:'42',endereco_entrega:'Rua A'};
  let stopped=0,stage=-1;
  const alerts=[], confirmations=[], checkpoints=[];
  const ctx=vm.createContext({
    perfil:{perfil:role,ativo:active,user_id:'driver'},entregasCache:[delivery],entregaEmBaixa:null,chegadaEmBaixa:null,
    permissionCodes:new Set(grants??['entregas.view','entregas.complete','entregas.upload_proof','rotaIntegrada.view','rotaIntegrada.complete']),
    rotaAtual:delivery,navSpeedKmh:speed,navGpsAt:gpsAge===null?null:Date.now()-gpsAge,navPos:null,navDestino:null,navDados:null,
    coords:null,monTimer:null,clearInterval(){},pararGPS(){stopped++;},driverStep(n){stage=n;},
    navigator:{geolocation},confirm(m){confirmations.push(m);return confirm;},alert(m){alerts.push(m);},
    document:{getElementById:elem,querySelectorAll(sel){return sel==='.page'?['nova','rotaIntegrada','entregas'].map(elem):[];}},
    nomeDestinatario:s=>s||'',statusEntrega:e=>e.status||(e.confirmado?'entregue':'pendente'),
    window:{GlobalDriverManifestos:{isCurrentManifestDelivery:()=>true}},
    openPageHandler(){},readActiveTrip:()=>({manifest_id:'m1',current_delivery_id:'d1',paused:false}),
    saveActiveTrip:c=>checkpoints.push(c)
  });
  for(const id of ['nf','serie','chave','dest','cidade','uf','enderecoEntrega','pdf','saveStatus','recNome','recDoc','recFunc','obs','foto','fotoComprovante','aceite','gpsStatus'])ctx[id]=elem(id);
  vm.runInContext([
    section(html,'function permissionForScreen(id)','function exigirPermissao'),
    section(html,'function show(id,btn)','\n async function carregarTudo'),
    section(html,'let proofGpsRequest=0;','\nlet now='),
    section(html,'function podeAbrirBaixa(entrega)','\nasync function salvarEntrega'),
    section(html,'function gpsRecente()','\nfunction interacaoParado'),
    section(html,'async function baixarEntregaDaRota()','\nfunction abrirNavegadorExterno'),
    section(html,'function coordenadaValida','\nasync function transmitirMonitor'),
  ].join('\n'),ctx);
  if(wrapper){
    ctx.window.show=ctx.show;
    ctx.legacy={get proofDeliveryId(){return ctx.entregaEmBaixa?.id},get arrivalNote(){return ctx.chegadaEmBaixa}};
    vm.runInContext(section(manifests,'    const originalShow=window.show;','    const originalLogout=window.sair;')+'\nshow=window.show;',ctx);
  }
  return {ctx,elem,alerts,confirmations,checkpoints,stopped:()=>stopped,stage:()=>stage};
}

test('sem nova.view, GPS ou rota calculada, chegada abre o formulário e preserva autorização administrativa',async()=>{
  const h=harness();
  assert.equal(h.ctx.temAcessoTela('nova'),false);
  assert.equal(h.ctx.show('nova'),false);
  assert.equal(await h.ctx.baixarEntregaDaRota(),true);
  assert.equal(h.elem('nova').classList.contains('hidden'),false);
  assert.equal(h.elem('rotaIntegrada').classList.contains('hidden'),true);
  assert.equal(h.stage(),0);
  assert.equal(h.stopped(),1);
  assert.match(h.ctx.chegadaEmBaixa,/GPS indisponível.*trajeto não calculado/);
  assert.match(h.ctx.gpsStatus.textContent,/GPS indisponível/);
  assert.equal(h.ctx.temAcessoTela('nova'),false);
  assert.equal(h.checkpoints[0].resume_proof,true);
  assert.equal(h.checkpoints[0].arrival_note,h.ctx.chegadaEmBaixa);
});

test('GPS com velocidade antiga não impede a confirmação em local seguro',async()=>{
  const h=harness({speed:60,gpsAge:31000});
  assert.equal(await h.ctx.baixarEntregaDaRota(),true);
  assert.equal(h.confirmations.length,1);
});

test('velocidade recente acima de 5 km/h continua bloqueando interação',async()=>{
  const h=harness({speed:20,gpsAge:1000});
  assert.equal(await h.ctx.baixarEntregaDaRota(),false);
  assert.equal(h.confirmations.length,0);
  assert.match(h.alerts[0],/segurança/);
  assert.equal(h.stopped(),0);
});

test('cancelamento não encerra a navegação nem modifica o checkpoint',async()=>{
  const h=harness({confirm:false});
  assert.equal(await h.ctx.baixarEntregaDaRota(),false);
  assert.equal(h.stopped(),0);
  assert.equal(h.checkpoints.length,0);
  assert.equal(h.elem('nova').classList.contains('hidden'),true);
});

test('não abre entrega de terceiro, concluída, conta inativa ou sem os grants necessários',async()=>{
  for(const opts of [{owner:'outro'},{status:'entregue'},{active:false},{role:'rastreamento'},{grants:['entregas.view','entregas.complete','rotaIntegrada.complete']}]){
    const h=harness(opts);
    assert.equal(await h.ctx.baixarEntregaDaRota(),false);
    assert.equal(await h.ctx.iniciarBaixa('d1'),false);
    assert.equal(h.stopped(),0);
    assert.equal(h.elem('nova').classList.contains('hidden'),true);
  }
});

test('GPS rejeitado por navegador não impede abertura, e reabrir a mesma baixa não apaga dados',async()=>{
  const h=harness({geolocation:{getCurrentPosition(ok,fail){fail({code:1});}}});
  assert.equal(await h.ctx.baixarEntregaDaRota(),true);
  h.ctx.recNome.value='Recebedor';
  assert.equal(await h.ctx.iniciarBaixa('d1'),true);
  assert.equal(h.ctx.recNome.value,'Recebedor');
  assert.equal(h.checkpoints.length,1);
  assert.match(h.ctx.gpsStatus.textContent,/Continue com as fotos/);
});

