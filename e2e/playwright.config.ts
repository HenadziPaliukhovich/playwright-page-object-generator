import { defineConfig } from '@playwright/test';

export const APP_PORT = 3177;
export const PAGES_PORT = 4177;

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
      command: 'node pages-server.mjs',
      env: { PAGES_PORT: String(PAGES_PORT) },
      url: `http://localhost:${PAGES_PORT}/login.html`,
    },
  ],
});
