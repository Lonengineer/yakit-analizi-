const fs = require('node:fs');
const path = require('node:path');

const workspaceRoot = path.resolve(__dirname, '..');
const config = {
  workspaceRoot,
  backendDir: path.join(workspaceRoot, 'backend'),
  pythonExe: path.join(workspaceRoot, 'backend', '.venv', 'Scripts', 'python.exe'),
  testStudioDir: path.join(workspaceRoot, 'test-studio'),
  frontendDistDir: path.join(workspaceRoot, 'frontend', 'dist'),
};

fs.writeFileSync(
  path.join(__dirname, 'workspace-paths.json'),
  JSON.stringify(config, null, 2),
  'utf-8'
);
console.log('Masaüstü çalışma yolları doğrulandı:', config.pythonExe);
