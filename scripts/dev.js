import { spawn } from 'node:child_process';
import { existsSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import path from 'node:path';

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const projects = [
  {
    name: 'backend',
    directory: path.join(root, 'backend'),
    dependency: path.join(root, 'backend', 'node_modules', 'express', 'package.json'),
  },
  {
    name: 'frontend',
    directory: path.join(root, 'frontend'),
    dependency: path.join(root, 'frontend', 'node_modules', 'vite', 'package.json'),
  },
];

const npm = process.platform === 'win32' ? 'npm.cmd' : 'npm';
const npmOptions = process.platform === 'win32' ? { shell: true } : {};

if (!existsSync(path.join(root, 'backend', '.env'))) {
  console.error('Missing backend/.env. Copy backend/.env.example to backend/.env and configure your Supabase credentials first.');
  process.exit(1);
}

function runNpm(args, directory) {
  return new Promise((resolve, reject) => {
    const child = spawn(npm, args, {
      ...npmOptions,
      cwd: directory,
      stdio: 'inherit',
    });

    child.once('error', reject);
    child.once('exit', (code, signal) => {
      if (code === 0) {
        resolve();
      } else {
        reject(new Error(`npm ${args.join(' ')} failed${signal ? ` (${signal})` : ` with exit code ${code}`}.`));
      }
    });
  });
}

for (const project of projects) {
  if (!existsSync(project.dependency)) {
    console.log(`Installing ${project.name} dependencies...`);
    await runNpm(['install'], project.directory);
  }
}

const children = projects.map((project) => {
  console.log(`Starting ${project.name}...`);
  return spawn(npm, ['run', 'dev'], {
    ...npmOptions,
    cwd: project.directory,
    stdio: 'inherit',
  });
});

let stopping = false;
const stop = (code = 0) => {
  if (stopping) return;
  stopping = true;
  for (const child of children) {
    if (child.exitCode === null) child.kill();
  }
  process.exitCode = code;
};

for (const child of children) {
  child.once('error', (error) => {
    console.error(error);
    stop(1);
  });
  child.once('exit', (code) => {
    if (!stopping) stop(code || 0);
  });
}

process.once('SIGINT', () => stop(0));
process.once('SIGTERM', () => stop(0));
