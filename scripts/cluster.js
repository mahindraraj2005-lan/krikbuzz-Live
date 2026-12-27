import { spawn } from 'node:child_process';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const rootDir = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const entry = path.join(rootDir, 'src', 'server.js');

const instance1 = spawn('node', [entry], {
  cwd: rootDir,
  stdio: 'inherit',
  env: { ...process.env, PORT: process.env.PORT_1 || '4001', INSTANCE_ID: 'hub-1' },
});

const instance2 = spawn('node', [entry], {
  cwd: rootDir,
  stdio: 'inherit',
  env: { ...process.env, PORT: process.env.PORT_2 || '4002', INSTANCE_ID: 'hub-2' },
});

function shutdown() {
  instance1.kill('SIGTERM');
  instance2.kill('SIGTERM');
  process.exit(0);
}

process.on('SIGINT', shutdown);
process.on('SIGTERM', shutdown);
