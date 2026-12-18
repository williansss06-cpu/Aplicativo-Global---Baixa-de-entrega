'use strict';

const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');

const root = path.join(__dirname, '..');
const manifests = fs.readFileSync(path.join(root, 'global-driver-manifests.js'), 'utf8');
const html = fs.readFileSync(path.join(root, 'index.html'), 'utf8');

function section(source, start, end) {
  const from = source.indexOf(start);
  assert.notEqual(from, -1, `Trecho inicial ausente: ${start}`);
  const to = source.indexOf(end, from + start.length);
  assert.notEqual(to, -1, `Trecho final ausente: ${end}`);
  return source.slice(from, to);
}

test('refresh concorrente do motorista agenda uma atualização e não descarta a retomada', () => {
  const refresh = section(manifests, '  const refreshDriver = async () => {', '  const openTripNavigation = async');
  assert.match(refresh, /if\(state\.driverBusy\)\{state\.driverRefreshPending=true;return;\}/);
  assert.match(refresh, /const requestedVersion=state\.resumeRequestVersion;await resumeSavedActiveTrip\(\);if\(requestedVersion===state\.resumeRequestVersion\)state\.resumeAfterForeground=false/);
  assert.match(refresh, /finally\{state\.driverBusy=false;if\(state\.driverRefreshPending\)\{state\.driverRefreshPending=false;setTimeout\(\(\)=>refreshDriver\(\),0\);\}\}/);
  assert.match(manifests, /resumeRequestVersion\+\+/);
});

test('retomada automática só abre manifesto ativo e checkpoint não pausado', () => {
  const resume = section(manifests, '  const resumeSavedActiveTrip = async () => {', '  const pauseDriverTrip =');
  assert.match(resume, /if\(!saved\|\|saved\.paused!==false\)return false/);
  assert.match(resume, /detail\.manifest\?\.status!=='in_progress'/);
  assert.match(resume, /await resumeDriverTrip\(saved\.manifest_id\)/);
  const install = section(manifests, '  const install = () => {', '  if(document.readyState===');
  assert.match(install, /window\.show=function\(id,button\)\{\s*const routePage=document\.getElementById\('rotaIntegrada'\),leftRoute=id!=='rotaIntegrada'&&routePage&&!routePage\.classList\.contains\('hidden'\)/);
  assert.match(install, /const result=originalShow\(id,button\);\s*if\(!result\)return false/);
  assert.match(install, /resume_proof:true,arrival_note:legacy\.arrivalNote\|\|null/);
  assert.match(install, /window\.renderEntregas=function\(\)\{originalRender\(\);if\(legacy\.perfil\?\.perfil==='motorista'\)\{state\.resumeAfterForeground=true;state\.resumeRequestVersion\+\+/);
});

test('alerta de mensagem é deduplicado antes de efeitos sonoros/visuais e pendentes recuperadas são alertadas', () => {
  const notify = section(manifests, '  const notifyIncomingMessage=', '  const acknowledgeMessageReceived=');
  assert.match(notify, /const alertKey=`\$\{row\.manifesto_id\}:\$\{row\.id\}`/);
  assert.match(notify, /if\(state\.alertedMessageIds\.has\(alertKey\)\)return/);
  assert.ok(notify.indexOf('state.alertedMessageIds.add(alertKey)') < notify.indexOf('playMessageAlert()'));
  assert.match(manifests, /for\(const message of pending\)notifyIncomingMessage\(message\)/);
});

test('menu de navegação oferece Waze e Google Maps separados sem encerrar a viagem web', () => {
  const menu = section(html, '<div id="navMenu"', '</div></div></div>');
  assert.match(menu, /menuNavAcao\('waze'\)/);
  assert.match(menu, /menuNavAcao\('google_maps'\)/);
  assert.match(html, /else if\(acao==='waze'\|\|acao==='google_maps'\)abrirNavegadorExterno\(acao\)/);
  assert.match(html, /externalNavigationUrl\(provider,destino,navDestino\)/);
  assert.doesNotMatch(html, /function abrirNavegadorExterno\([^)]*\)[\s\S]{0,500}pararGPS\(\)/);
});
