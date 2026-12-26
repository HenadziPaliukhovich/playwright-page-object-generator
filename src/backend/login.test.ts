import http, { type Server } from 'node:http';
import type { AddressInfo } from 'node:net';
import { chromium, type Browser } from 'playwright';
import { afterAll, beforeAll, expect, it, vi } from 'vitest';
import { startLogin } from './login.js';

let browser: Browser;
let server: Server;

// There may be no screen for the window that the user sees
vi.mock('./browser.js', () => ({ launchBrowser: async () => (browser = await chromium.launch()) }));
vi.stubEnv('DISPLAY', ':0');

beforeAll(async () => {
  server = http.createServer((_, res) => res.writeHead(200, { 'content-type': 'text/html' }).end('<p>Log in</p>')).listen(0, '127.0.0.1');
  await new Promise((resolve) => server.once('listening', resolve));
});

afterAll(() => {
  server.close();
});

it('ends the browser when the user closes the last window, also one that the site opened', async () => {
  const login = await startLogin(`http://localhost:${(server.address() as AddressInfo).port}/`);
  let isClosed = false;
  login.closed.then(() => (isClosed = true));
  const [context] = browser.contexts();
  const popup = await context.newPage();

  await context.pages()[0].close();
  expect(isClosed).toBe(false);
  expect(await login.read()).toMatchObject({ cookies: [] });
  await popup.close();
  await login.closed;
  await vi.waitFor(() => expect(browser.isConnected()).toBe(false));
  await login.close();
}, 15_000);
