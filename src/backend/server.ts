import { existsSync } from 'node:fs';
import type { Server } from 'node:http';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { createApp } from './app.js';
import { CONFIG_FILE } from './project-store.js';
import { STATE_FOLDER } from './project.js';

const DEFAULT_PORT = 3001;

// Files that show that a folder is a Playwright project
const PROJECT_SIGNS = [
  CONFIG_FILE, STATE_FOLDER, 'pytest.ini', 'conftest.py', 'playwright.config.ts', 'playwright.config.js', 'playwright.config.mjs',
];

export function isProject(dir: string): boolean {
  return PROJECT_SIGNS.some((name) => existsSync(path.join(dir, name)));
}

/** Starts the web app and keeps it running until the user stops it. */
export function startServer(projectDir?: string, port = Number(process.env.PORT ?? DEFAULT_PORT)): Promise<Server> {
  const host = process.env.HOST ?? '127.0.0.1';
  return new Promise((resolve, reject) => {
    const server = createApp(projectDir).listen(port, host, () => resolve(server));
    server.on('error', (error: NodeJS.ErrnoException) => {
      reject(
        error.code === 'EADDRINUSE'
          ? new Error(`Port ${port} is already in use. Stop the other program or choose another port, e.g. --port ${port + 1}`)
          : error
      );
    });
    const stop = () => {
      server.close(() => process.exit(0));
      server.closeIdleConnections();
      // Do not wait for pages that are still loading
      setTimeout(() => process.exit(0), 3_000).unref();
    };
    process.once('SIGINT', stop);
    process.once('SIGTERM', stop);
  });
}

// Started directly by "npm run dev"
if (process.argv[1] === fileURLToPath(import.meta.url)) {
  startServer(process.env.PROJECT_DIR).then(
    () => console.log('Backend server running'),
    (error) => {
      console.error(error.message);
      process.exit(1);
    }
  );
}
