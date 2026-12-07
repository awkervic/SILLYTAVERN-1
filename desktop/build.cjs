const fs = require('node:fs');
const path = require('node:path');
const { execFileSync } = require('node:child_process');

if (process.platform !== 'win32') throw Error('Run this build on Windows.');
const executable = execFileSync(process.execPath, ['-e', 'process.stdout.write(require("electron"))'], {
  cwd: __dirname, encoding: 'utf8'
}).trim();
const runtime = path.dirname(executable);
if (!fs.existsSync(executable)) throw Error('Run npx electron --version once to download Electron.');
const target = path.join(__dirname, 'dist', '酒馆管理');
fs.mkdirSync(target, { recursive: true });
fs.cpSync(runtime, target, { recursive: true });
const app = path.join(target, 'resources', 'app');
fs.mkdirSync(app, { recursive: true });
for (const name of ['package.json', 'main.cjs', 'preload.cjs', 'card.cjs', 'model.cjs', 'index.html', 'ui.js', 'style.css', 'icon.png', 'README.md']) {
  fs.copyFileSync(path.join(__dirname, name), path.join(app, name));
}
fs.copyFileSync(path.join(__dirname, '..', 'src-tauri', 'LICENSE.txt'), path.join(target, 'SOURCE-LICENSE.txt'));
fs.copyFileSync(path.join(app, 'README.md'), path.join(target, '使用说明.md'));
fs.renameSync(path.join(target, 'electron.exe'), path.join(target, '酒馆管理.exe'));
console.log(path.join(target, '酒馆管理.exe'));
