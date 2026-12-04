const fs = require('node:fs');
const path = require('node:path');

const mobileRoot = path.resolve(__dirname, '..');
const repositoryRoot = path.resolve(mobileRoot, '..');
const webDir = path.join(mobileRoot, 'www');
const webFiles = [
  'index.html',
  'global-driver-core.js',
  'global-driver-manifests.js',
  'global-driver-manifests.css',
];

fs.rmSync(webDir, { recursive: true, force: true });
fs.mkdirSync(webDir, { recursive: true });
for (const relative of webFiles) {
  const from = path.join(repositoryRoot, relative);
  if (!fs.existsSync(from)) throw new Error(`Asset web necessário não encontrado: ${relative}`);
  fs.copyFileSync(from, path.join(webDir, relative));
}

const htmlPath = path.join(webDir, 'index.html');
let html = fs.readFileSync(htmlPath, 'utf8');
if (!html.includes('native-lifecycle.js')) {
  const script = '\n<script src="native-lifecycle.js"></script>\n';
  if (!html.includes('</body>')) throw new Error('index.html sem fechamento </body>');
  html = html.replace('</body>', `${script}</body>`);
  fs.writeFileSync(htmlPath, html);
}
fs.copyFileSync(path.join(mobileRoot, 'src', 'native-lifecycle.js'), path.join(webDir, 'native-lifecycle.js'));
console.log(`Capacitor web bundle sincronizado (${webFiles.length} arquivos + ponte nativa).`);
