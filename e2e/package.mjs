// Packs the npm package, installs it in an empty folder and uses it there like a new user
import { execFileSync, spawn } from 'node:child_process';
import { mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import path from 'node:path';

const root = path.resolve(import.meta.dirname, '..');
const dir = mkdtempSync(path.join(tmpdir(), 'package-'));
const port = 3179;
// npm sets variables for its scripts that a user does not have
const env = Object.fromEntries(Object.entries(process.env).filter(([name]) => !/^(npm_(?!config_)|INIT_CWD)/.test(name)));
const run = (command, args, cwd) => execFileSync(command, args, { cwd, env, encoding: 'utf8', stdio: ['ignore', 'pipe', 'inherit'] });

function assert(condition, message) {
  if (!condition) throw new Error(message);
  console.log(`ok - ${message}`);
}

try {
  const [{ filename, files, size }] = JSON.parse(run('npm', ['pack', '--json', '--pack-destination', dir], root).replace(/^[^[]*/, ''));
  const paths = files.map((file) => file.path);
  console.log(`${filename}: ${files.length} files, ${Math.round(size / 1024)} KB`);
  for (const file of ['LICENSE', 'README.md', 'CHANGELOG.md', 'dist/cli.js', 'dist/frontend/index.html']) {
    assert(paths.includes(file), `the package contains ${file}`);
  }
  assert(paths.every((file) => /^(dist\/|LICENSE|README\.md|CHANGELOG\.md|package\.json)/.test(file)), 'the package contains nothing else');
  assert(paths.every((file) => !file.includes('.test.')), 'the package contains no tests');

  const project = path.join(dir, 'project');
  mkdirSync(project);
  writeFileSync(path.join(project, 'package.json'), '{ "private": true }');
  run('npm', ['install', '--no-audit', '--no-fund', path.join(dir, filename)], project);
  const { version, dependencies } = JSON.parse(readFileSync(path.join(root, 'package.json'), 'utf8'));
  assert(run('npx', ['playwright-page-object-generator', '--version'], project).trim() === version, 'npx runs the installed version');
  assert(run('npx', ['page-objects', '--help'], project).includes('Usage:'), 'the short name works as well');

  const installed = JSON.parse(readFileSync(path.join(project, 'node_modules/playwright/package.json'), 'utf8')).version;
  const image = /playwright:v([\d.]+)-/.exec(readFileSync(path.join(root, 'Dockerfile'), 'utf8'))[1];
  assert(installed === image, `the Docker image has the browser for Playwright ${dependencies.playwright} (${image}, installed ${installed})`);

  writeFileSync(path.join(project, 'login.html'), '<label>Email <input></label><button>Go</button>');
  run('npx', ['page-objects', 'generate', 'login.html', '--name', 'LoginPage', '--project', '.'], project);
  assert(readFileSync(path.join(project, 'pages/LoginPage.ts'), 'utf8').includes(`getByLabel('Email')`), 'generate creates a class');

  const app = spawn(process.execPath, ['node_modules/playwright-page-object-generator/dist/cli.js', 'ui', '--port', String(port)], { cwd: project, env });
  try {
    await new Promise((resolve, reject) => {
      app.stdout.once('data', resolve);
      app.once('exit', () => reject(new Error('The app did not start')));
    });
    const html = await (await fetch(`http://localhost:${port}/`)).text();
    const script = /src="([^"]+\.js)"/.exec(html)[1];
    assert((await fetch(`http://localhost:${port}${script}`)).ok, 'the web app is served');
    const info = await (await fetch(`http://localhost:${port}/api/project`)).json();
    assert(info.pages[0].name === 'LoginPage', 'the web app knows the project');
  } finally {
    app.kill();
  }
} finally {
  rmSync(dir, { recursive: true, force: true });
}
