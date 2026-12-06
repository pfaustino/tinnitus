import { spawn } from 'node:child_process';

const children = [];

function run(command, args) {
  const child = spawn(command, args, { stdio: 'inherit', shell: true });
  children.push(child);
  child.on('exit', (code) => {
    console.log(`${command} exited ${code ?? 0}`);
  });
}

run('python', ['device/bridge.py']);
run('npx', ['vite']);

let stopping = false;

async function shutdown() {
  if (stopping) return;
  stopping = true;
  try {
    await fetch('http://127.0.0.1:8765/api/stop', { method: 'POST' });
  } catch {
    // The bridge is already gone, so there is nothing to restore.
  }
  for (const child of children) child.kill();
  process.exit(0);
}

process.on('SIGINT', () => {
  void shutdown();
});
process.on('SIGTERM', () => {
  void shutdown();
});
