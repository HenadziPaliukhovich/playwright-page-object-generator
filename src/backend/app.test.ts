import type { Server } from 'node:http';
import type { AddressInfo } from 'node:net';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { app } from './app.js';

let server: Server;

beforeAll(async () => {
  server = app.listen(0, '127.0.0.1');
  await new Promise((resolve) => server.once('listening', resolve));
});

afterAll(() => {
  server.close();
});

async function post(path: string, body: object) {
  const response = await fetch(`http://127.0.0.1:${(server.address() as AddressInfo).port}${path}`, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify(body),
  });
  return { status: response.status, body: await response.json() };
}

describe.each(['/generate', '/check-locators'])('%s', (path) => {
  it.each([
    [{ className: 'LoginPage' }, 'HTML and className are required'],
    [{ html: ['<p>'], className: 'LoginPage' }, 'HTML and className are required'],
    [{ html: '<p>', className: 'loginPage' }, 'must start with a capital letter'],
    [{ html: '<p>', className: 'Page' }, 'reserved keyword'],
    [{ html: '<p>', className: 'LoginPage', language: 'ruby' }, 'not supported'],
  ])('rejects %j', async (body, error) => {
    const response = await post(path, body);

    expect(response.status).toBe(400);
    expect(response.body.error).toContain(error);
  });
});

describe('/check-locators', () => {
  it('counts the matches of the generated locators and ignores locators from the client', async () => {
    const response = await post('/check-locators', {
      html: '<button>Go</button><button aria-hidden="true">Skip</button>',
      className: 'LoginPage',
      locators: [{ name: 'evil', code: 'process.exit()', locator: { method: 'locator', value: '*' } }],
    });

    expect(response).toEqual({
      status: 200,
      body: {
        results: [
          { name: 'goLocator', code: `getByRole('button', { name: 'Go' })`, count: 1 },
          { name: 'skipLocator', code: `getByRole('button', { name: 'Skip' })`, count: 0 },
        ],
      },
    });
  });
});
