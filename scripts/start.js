import { spawn } from 'node:child_process';
import { fileURLToPath } from 'node:url';
const root = fileURLToPath(new URL('../', import.meta.url));
const children = [];
let stopping = false;
function stop(code = 0) {
  if (stopping) return;
  stopping = true;
  for (const child of children) {
    if (child.exitCode !== null || child.signalCode !== null) continue;
    if (process.platform === 'win32' && child.pid) spawn('taskkill', ['/PID', String(child.pid), '/T', '/F'], { stdio: 'ignore', windowsHide: true });
    else child.kill('SIGTERM');
  }
  process.exitCode = code;
}
const watchedBackend = process.argv.includes('--no-watch')
  ? ['--env-file=../.env', 'src/server.js']
  : ['--watch', '--watch-path=.', '--watch-path=../.env', '--env-file=../.env', 'src/server.js'];
const processes = [
  { cwd: `${root}/inventory-be`, args: watchedBackend },
  { cwd: root, args: ['--env-file=.env', 'scripts/start-supplier.js', 'apex'], optional: true },
  { cwd: root, args: ['--env-file=.env', 'scripts/start-supplier.js', 'vanguard'], optional: true },
  { cwd: `${root}/inventory-manager`, args: watchedBackend },
  { cwd: `${root}/inventory-fe`, args: ['--env-file=../.env', '--run', 'dev'] }
];
for (const { cwd, args, optional } of processes) {
  const child = spawn(process.execPath, args, { cwd, stdio: 'inherit', windowsHide: true });
  children.push(child);
  child.on('error', (error) => { console.error(error.message); if (!optional) stop(1); });
  child.on('exit', (code) => {
    if (stopping) return;
    if (optional) console.warn('A supplier stopped. Other services remain available with partial supplier data.');
    else stop(code || 1);
  });
}
process.on('SIGINT', () => stop());
process.on('SIGTERM', () => stop());
