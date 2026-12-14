'use strict';

const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');

const root = path.join(__dirname, '..');
const html = fs.readFileSync(path.join(root, 'index.html'), 'utf8');
const migration = fs.readFileSync(path.join(root, 'supabase/migrations/20261214193200_delivery_proof_signature_or_photo.sql'), 'utf8');

function section(source, start, end) {
  const from = source.indexOf(start);
  assert.notEqual(from, -1, `Trecho inicial ausente: ${start}`);
  const to = source.indexOf(end, from + start.length);
  assert.notEqual(to, -1, `Trecho final ausente: ${end}`);
  return source.slice(from, to);
}

test('baixa oferece foto do comprovante e mantém assinatura desenhada como alternativa', () => {
  assert.match(html, /Foto do comprovante \(alternativa à assinatura\)/);
  assert.match(html, /id="foto"[^>]*type="file"[^>]*accept="image\/\*"/);
  assert.match(html, /onclick="abrirAssinatura\(\)"[^>]*>✍️ Coletar assinatura/);
  assert.match(html, /Assinatura \(alternativa à foto\)/);
  assert.doesNotMatch(html, /id="foto"[^>]*required/);
});

test('motorista pode avançar sem foto na etapa de evidência se ainda puder assinar', () => {
  const next = section(html, 'function driverNext(){', '\nfunction renderEntregas()');
  assert.match(next, /driverStage===2&&!foto\.files\[0\]&&!assinou/);
  assert.doesNotMatch(next, /driverStage===1&&!foto\.files\[0\]/);
});

test('foto somente, assinatura somente e ambas passam; nenhuma evidência é bloqueada', () => {
  const save = section(html, 'async function salvarEntrega(){', '\nasync function carregarEntregas(){');
  const guard = save.match(/if\((!foto\.files\[0\]&&!assinou)\)\{/);
  assert.ok(guard, 'a baixa deve bloquear quando não há foto nem assinatura');
  const blockedForNoProof = new Function('foto', 'assinou', `return ${guard[1]};`);
  const scenario = (hasPhoto, hasSignature) => blockedForNoProof({ files: hasPhoto ? [{}] : [] }, hasSignature);
  assert.equal(scenario(true, false), false, 'foto somente deve ser aceita');
  assert.equal(scenario(false, true), false, 'assinatura somente deve ser aceita');
  assert.equal(scenario(true, true), false, 'foto e assinatura juntas devem ser aceitas');
  assert.equal(scenario(false, false), true, 'sem evidência deve ser bloqueado');
});

test('nome do recebedor e confirmação continuam obrigatórios; cada evidência é salva somente quando enviada', () => {
  const save = section(html, 'async function salvarEntrega(){', '\nasync function carregarEntregas(){');
  assert.match(save, /if\(!recNome\.value\.trim\(\)\)/);
  assert.match(save, /if\(!aceite\.checked\)/);
  assert.match(save, /const sigPath=assinou\?await up/);
  assert.match(save, /if\(foto\.files\[0\]\)fotoPath=await up/);
  assert.match(save, /assinatura_path:sigPath,foto_path:fotoPath/);
});

test('policy RLS aceita foto OU assinatura e mantém isolamento e demais invariantes', () => {
  assert.match(migration, /ALTER POLICY global_entregas_motorista_update ON public\.global_entregas/);
  assert.match(migration, /motorista_id\s*=\s*\(SELECT auth\.uid\(\)\)/i);
  assert.match(migration, /status\s*=\s*'entregue'/i);
  assert.match(migration, /confirmado\s*=\s*true/i);
  assert.match(migration, /recebedor_nome\s+IS NOT NULL/i);
  assert.match(migration, /assinatura_path\s+IS NOT NULL\s+OR\s+foto_path\s+IS NOT NULL/i);
});

test('consulta de comprovantes continua mostrando evidência atual ou histórica de foto e assinatura', () => {
  assert.match(html, /signedUrl\(x\.foto_path\)/);
  assert.match(html, /signedUrl\(x\.assinatura_path\)/);
  assert.match(html, /alt="Assinatura do recebedor"/);
});

test('foto somente, assinatura somente e ambas passam; nenhuma evidência é bloqueada', () => {
  const save = section(html, 'async function salvarEntrega(){', '\nasync function carregarEntregas(){');
  const guard = save.match(/if\((!foto\.files\[0\]&&!assinou)\)\{/);
  assert.ok(guard, 'a baixa deve bloquear quando não há foto nem assinatura');
  const blockedForNoProof = new Function('foto', 'assinou', `return ${guard[1]};`);
  const scenario = (hasPhoto, hasSignature) => blockedForNoProof({ files: hasPhoto ? [{}] : [] }, hasSignature);
  assert.equal(scenario(true, false), false, 'foto somente deve ser aceita');
  assert.equal(scenario(false, true), false, 'assinatura somente deve ser aceita');
  assert.equal(scenario(true, true), false, 'foto e assinatura juntas devem ser aceitas');
  assert.equal(scenario(false, false), true, 'sem evidência deve ser bloqueado');
});
