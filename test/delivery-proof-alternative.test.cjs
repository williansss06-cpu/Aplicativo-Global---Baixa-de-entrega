'use strict';

const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');

const root = path.join(__dirname, '..');
const html = fs.readFileSync(path.join(root, 'index.html'), 'utf8');
const migrationPath = path.join(root, 'supabase/migrations/20261214195000_delivery_location_and_receipt_photo.sql');
const migration = fs.readFileSync(migrationPath, 'utf8');

function section(source, start, end) {
  const from = source.indexOf(start);
  assert.notEqual(from, -1, `Trecho inicial ausente: ${start}`);
  const to = source.indexOf(end, from + start.length);
  assert.notEqual(to, -1, `Trecho final ausente: ${end}`);
  return source.slice(from, to);
}

test('baixa mantém foto obrigatória do local e acrescenta um campo independente para o comprovante', () => {
  assert.match(html, /Foto do local da entrega \*/);
  assert.match(html, /id="foto"[^>]*type="file"[^>]*accept="image\/\*"/);
  assert.match(html, /id="fotoComprovante"[^>]*type="file"[^>]*accept="image\/\*"/);
  assert.match(html, /Foto do comprovante \*/);
  assert.match(html, /id="fotoPreview"/);
  assert.match(html, /id="fotoComprovantePreview"/);
  assert.doesNotMatch(html, /onclick="abrirAssinatura\(/);
  assert.doesNotMatch(html, /id="sigModal"/);
  assert.doesNotMatch(html, /Assinatura \(alternativa/);
});

test('etapas distintas exigem primeiro foto do local e depois foto do comprovante', () => {
  const next = section(html, 'function driverNext(){', '\nfunction renderEntregas()');
  assert.match(next, /driverStage===1&&!foto\.files\[0\]/);
  assert.match(next, /driverStage===2&&!fotoComprovante\.files\[0\]/);
  assert.match(html, /'Foto do local da entrega','Foto do comprovante'/);
});

test('baixa mantém recebedor e confirmação, faz upload separado e grava os dois caminhos', () => {
  const save = section(html, 'async function salvarEntrega(){', '\nasync function carregarEntregas(){');
  assert.match(save, /if\(!recNome\.value\.trim\(\)\)/);
  assert.match(save, /if\(!foto\.files\[0\]\)/);
  assert.match(save, /if\(!fotoComprovante\.files\[0\]\)/);
  assert.match(save, /if\(!aceite\.checked\)/);
  assert.match(save, /foto_local_\$\{clean\(foto\.files\[0\]\.name\)\}/);
  assert.match(save, /foto_comprovante_\$\{clean\(fotoComprovante\.files\[0\]\.name\)\}/);
  assert.match(save, /foto_path:fotoPath,foto_comprovante_path:fotoComprovantePath/);
  assert.doesNotMatch(save, /assinatura_path\s*:/);
});

test('migration adiciona a coluna e exige as duas fotos sem alterar USING ou dados existentes', () => {
  assert.match(migration, /ADD COLUMN IF NOT EXISTS foto_comprovante_path text/i);
  assert.match(migration, /ALTER POLICY global_entregas_motorista_update ON public\.global_entregas/i);
  assert.match(migration, /WITH CHECK\s*\(/i);
  assert.match(migration, /motorista_id\s*=\s*\(SELECT auth\.uid\(\)\)/i);
  assert.match(migration, /status\s*=\s*'entregue'/i);
  assert.match(migration, /confirmado\s*=\s*true/i);
  assert.match(migration, /recebedor_nome\s+IS NOT NULL/i);
  assert.match(migration, /foto_path\s+IS NOT NULL/i);
  assert.match(migration, /foto_comprovante_path\s+IS NOT NULL/i);
  assert.doesNotMatch(migration, /\bUSING\s*\(/i);
  assert.doesNotMatch(migration, /\bUPDATE\s+public\.global_entregas\b/i);
  assert.doesNotMatch(migration, /assinatura_path\s+IS NOT NULL/i);
});

test('admin pode baixar comprovante por URL assinada e consultar as três evidências, incluindo assinatura histórica', () => {
  assert.match(html, /id="downloadFotoComprovante"/);
  assert.match(html, /Baixar comprovante/);
  assert.match(html, /perfil\?\.perfil!=='admin'\|\|!permissionCodes\.has\('entregas\.view_proof'\)\|\|!permissionCodes\.has\('entregas\.export'\)/);
  assert.match(html, /permissionCodes\.has\('entregas\.export'\)\?signedDownloadUrl/);
  assert.match(html, /createSignedUrl\(path,3600,\{download:filename\}\)/);
  assert.match(html, /x\.foto_path/);
  assert.match(html, /x\.foto_comprovante_path/);
  assert.match(html, /x\.assinatura_path/);
  assert.match(html, /Assinatura histórica/);
});

test('foto local, comprovantes e assinaturas históricas não são apagados pelo fluxo nem pela migration', () => {
  assert.match(html, /foto_path:fotoPath/);
  assert.match(html, /foto_comprovante_path:fotoComprovantePath/);
  assert.match(html, /assinatura_path,'assinatura_historica'/);
  assert.doesNotMatch(migration, /\bDELETE\b|\bTRUNCATE\b|\bDROP\s+COLUMN\b/i);
});
