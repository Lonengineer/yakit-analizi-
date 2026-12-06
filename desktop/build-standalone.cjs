const esbuild = require('../frontend/node_modules/esbuild');
const fs = require('node:fs');
const path = require('node:path');

const desktopDir = __dirname;
const repoRoot = path.resolve(desktopDir, '..');
const outDir = path.join(desktopDir, 'dist-electron');
const backendExe = path.join(desktopDir, 'backend-dist', 'fuel-backend', 'fuel-backend.exe');
const frontendIndex = path.join(repoRoot, 'frontend', 'dist', 'index.html');

if (!fs.existsSync(backendExe)) {
  throw new Error(`Derlenmiş arka uç bulunamadı: ${backendExe}`);
}
if (!fs.existsSync(frontendIndex)) {
  throw new Error(`Derlenmiş frontend bulunamadı: ${frontendIndex}`);
}

fs.rmSync(outDir, { recursive: true, force: true });
fs.mkdirSync(outDir, { recursive: true });

for (const file of ['main.cjs', 'preload.cjs']) {
  esbuild.buildSync({
    entryPoints: [path.join(desktopDir, file)],
    outfile: path.join(outDir, file),
    bundle: false,
    minify: true,
    legalComments: 'none',
    platform: 'node',
    target: 'node20',
  });
}

fs.copyFileSync(path.join(desktopDir, 'splash.html'), path.join(outDir, 'splash.html'));

const assetsSrc = path.join(desktopDir, 'assets');
const assetsDest = path.join(outDir, 'assets');
fs.mkdirSync(assetsDest, { recursive: true });
for (const entry of fs.readdirSync(assetsSrc, { withFileTypes: true })) {
  if (entry.isFile()) {
    fs.copyFileSync(path.join(assetsSrc, entry.name), path.join(assetsDest, entry.name));
  }
}

console.log('Bağımsız masaüstü ön paketi hazırlandı:', outDir);
