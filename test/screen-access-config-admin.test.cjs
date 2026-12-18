'use strict';
const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const vm = require('node:vm');
const path = require('node:path');
const html = fs.readFileSync(path.join(__dirname,'../index.html'),'utf8');
const line = prefix => html.split('\n').find(s=>s.startsWith(prefix));
const ctx = vm.createContext({perfil:{perfil:'rastreamento'},permissionCodes:new Set(['dashboard.view','config.view']),esc:String});
vm.runInContext([
  line('const ACCESS_SCREEN_OPTIONS='),
  line('function permissionForScreen('),
  line('function renderScreenChoices('),
  line('function readScreenChoices('),
  line('function screenChoicesFromPermissions(')
].join('\n'),ctx);
test('matriz de cadastro e edição tem somente sete telas operacionais',()=>{
  const target={innerHTML:''};
  ctx.renderScreenChoices(target,['dashboard','config']);
  assert.deepEqual([...target.innerHTML.matchAll(/data-screen-code="([^"]+)"/g)].map(m=>m[1]),['dashboard','motoristas','nova','entregas','manifestos','gdMonitor','monitoramento']);
  assert.doesNotMatch(target.innerHTML,/Configurações|data-screen-code="config"/);
  assert.deepEqual(Array.from(ctx.screenChoicesFromPermissions(['dashboard.view','config.view'])),['dashboard']);
});
test('Configurações permanece visível ao administrador e não aos demais perfis',()=>{
  for(const perfil of ['rastreamento','motorista','admin']){
    ctx.perfil={perfil};
    assert.equal(ctx.permissionForScreen('config'),perfil==='admin');
    assert.equal(ctx.permissionForScreen('dashboard'),true);
  }
});
test('somente telas permitidas são enviadas e acessos especiais anteriores não são revogados em massa',()=>{
  const choices={querySelectorAll:()=>['dashboard','config','dashboard','nova','desconhecida'].map(screenCode=>({dataset:{screenCode}}))};
  assert.deepEqual(Array.from(ctx.readScreenChoices(choices)),['dashboard','nova']);
  assert.doesNotMatch(html,/id="userLegacyPermissionSection"|data-legacy-code=/);
  assert.match(html,/action:'update_screens',user_id:accessModalTarget.user_id,screen_codes:screens,revoke_legacy_codes:\[\]/);
  assert.match(html,/storedCodes\.filter\(code=>!code\.startsWith\('config\.'\)\)/);
});
