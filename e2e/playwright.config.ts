import { tmpdir } from 'node:os';
import path from 'node:path';
import { defineConfig } from '@playwright/test';

export const APP_PORT = 3177;
export const PAGES_PORT = 4177;
// Another instance of the app that maintains the page objects of a project
export const PROJECT_PORT = 3178;
export const PROJECT_DIR = path.join(tmpdir(), 'page-objects-e2e');

export default defineConfig({
  testDir: '.',
  // Installs and runs a new Playwright project for every language
  timeout: 300_000,
  workers: 1,
  outputDir: '../test-results',
  use: {
    baseURL: `http://localhost:${APP_PORT}`,
    screenshot: 'only-on-failure',
  },
  webServer: [
    {
      command: 'npm start',
      cwd: '..',
      env: { PORT: String(APP_PORT) },
      url: `http://localhost:${APP_PORT}`,
    },
    {
      command: `npx tsx src/cli.ts ui --project "${PROJECT_DIR}" --port ${PROJECT_PORT}`,
      cwd: '..',
      url: `http://localhost:${PROJECT_PORT}/api/project`,
    },
    {
      command: 'node pages-server.mjs',
      env: { PAGES_PORT: String(PAGES_PORT) },
      url: `http://localhost:${PAGES_PORT}/login.html`,
    },
  ],
});
