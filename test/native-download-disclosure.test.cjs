'use strict';
const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const html = fs.readFileSync(path.join(__dirname,'../index.html'),'utf8');
const card = html.slice(html.indexOf('<section id="nativeDownloadCard"'),html.indexOf('</section>',html.indexOf('<section id="nativeDownloadCard"')));

test('download de Android e iPhone fica dentro do painel recolhido por padrão',()=>{
 assert.match(card,/<details id="nativeDownloadDisclosure" class="download-disclosure">\s*<summary id="nativeDownloadTitle">Baixar aplicativo Global Driver<\/summary>/);
 assert.ok(!/<details[^>]*\bopen\b/.test(card));
 assert.ok(card.indexOf('id="androidDownload"')>card.indexOf('id="nativeDownloadDisclosure"'));
 assert.ok(card.indexOf('id="iphoneDownload"')>card.indexOf('id="nativeDownloadDisclosure"'));
 assert.match(card,/<details>\s*<summary>Instalação Android<\/summary>/);
 assert.match(card,/<\/details>\s*<\/div>\s*<\/details>\s*<p id="nativeAppVersionStatus"/);
});
test('link do APK, botão iPhone indisponível e versão continuam preservados',()=>{
 assert.match(card,/id="androidDownload" href="https:\/\/github\.com\/williansss06-cpu\/Aplicativo-Global---Baixa-de-entrega\/releases\/latest\/download\/global-driver-android\.apk"/);
 assert.match(card,/id="iphoneDownload" type="button" disabled aria-disabled="true"/);
 for(const id of ['nativeDownloadVersion','nativeDownloadDate','nativeDownloadDetected','nativeAppVersionStatus'])assert.match(card,new RegExp('id="'+id+'"'));
 assert.match(html,/\.download-disclosure>summary:focus-visible/);
});
