const test=require('node:test');const assert=require('node:assert/strict');const fs=require('node:fs');const path=require('node:path');
test('aviso nativo de localização tem somente a ação de permitir e mantém informação de uso em segundo plano',()=>{
 const source=fs.readFileSync(path.resolve(__dirname,'../mobile/src/native-lifecycle.js'),'utf8');
 const block=source.slice(source.indexOf('const showDisclosure'),source.indexOf('const hasConsent'));
 assert.ok(block.includes('Localização obrigatória'));
 assert.ok(block.includes('segundo plano e com a tela bloqueada'));
 assert.ok(block.includes('Permitir localização'));
 assert.equal((block.match(/<button\b/g)||[]).length,1);
 assert.doesNotMatch(block,/Agora não|data-gd-native-decline|resolve\(false\)/);
 assert.match(block,/localStorage\.setItem[\s\S]*?resolve\(true\)/);
 assert.match(source,/tracker\.requestPermissions\(\)[\s\S]*?!permission\?\.foreground \|\| !permission\?\.background[\s\S]*?return;/);
});