import http from 'node:http';
import net, { type AddressInfo } from 'node:net';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { startFilteringProxy } from './filtering-proxy.js';
import { generatePageObject } from './generator.js';
import { renderPage } from './render-page.js';

// The test server is on loopback, so only its own address is allowed here
const allowTestServer = (address: string) => address === '127.0.0.1';
const requests: string[] = [];
let server: http.Server;
let internal: http.Server;
let base: string;
let internalBase: string;

beforeAll(async () => {
  // Stands for a service in the internal network, on an address that is not allowed
  internal = http.createServer((req, res) => {
    requests.push(req.url!);
    res.setHeader('access-control-allow-origin', '*');
    res.end('<button>Secret</button>');
  });
  internal.on('upgrade', (req, socket) => {
    requests.push(req.url!);
    socket.destroy();
  });
  await new Promise<void>((resolve) => internal.listen(0, '127.0.0.2', resolve));
  internalBase = `127.0.0.2:${(internal.address() as AddressInfo).port}`;

  server = http.createServer((req, res) => {
    const page = (html: string) => res.writeHead(200, { 'content-type': 'text/html; charset=utf-8' }).end(html);
    switch (req.url) {
      case '/spa':
        return page(`<div id="root"></div><script>
          setTimeout(async () => { root.innerHTML = await (await fetch('/data')).text() }, 300)</script>`);
      case '/data':
        setTimeout(() => res.end('<button>Войти</button>'), 300);
        return;
      case '/states':
        return page(`<style>.menu { display: none } .top { position: fixed; inset: 0 0 50% 0; background: white }</style>
          <div class="menu"><button>Hidden</button></div>
          <div style="position: fixed; top: 0"><button>Covered</button></div><div class="top"></div>
          <div style="margin-top: 150vh"><button>Below</button></div>`);
      case '/frame':
        return page(`<iframe name="child" src="/child"></iframe><iframe src="http://${internalBase}/frame"></iframe>`);
      case '/child':
        return page('<button>"Quoted" &amp; safe</button>');
      case '/shadow':
        return page(`<div id="host"></div><script>host.attachShadow({ mode: 'open' }).innerHTML = '<button>In</button>'</script>`);
      case '/probe':
        return page(`<img src="http://${internalBase}/image"><script>
          const add = (name) => document.body.insertAdjacentHTML('beforeend', '<button>' + name + '</button>');
          fetch('http://${internalBase}/fetch').then(() => add('leaked'), () => add('refused'));
          fetch('/redirect').then(() => add('leaked'), () => add('refused'));
          new WebSocket('ws://${internalBase}/socket').onerror = () => add('refused');</script>`);
      case '/moving':
        return page(`<button>Old</button><script>setTimeout(() => (location = '/child'), 800)</script>`);
      case '/long-link':
        return page(`<a href="/go?to=${'x'.repeat(3000)}">Partner</a>`);
      case '/redirect':
        return res.writeHead(302, { location: `http://${internalBase}/redirect` }).end();
      case '/script-redirect':
        return page(`<script>location = 'http://${internalBase}/script'</script>`);
      default:
        return res.writeHead(404).end();
    }
  });
  await new Promise<void>((resolve) => server.listen(0, '127.0.0.1', resolve));
  base = `http://127.0.0.1:${(server.address() as AddressInfo).port}`;
});

afterAll(() => {
  server.close();
  internal.close();
});

const render = async (path: string) => {
  const { html, warnings } = await renderPage(base + path, allowTestServer);
  return { html, warnings, result: generatePageObject(html, 'SamplePage') };
};

describe('renderPage', () => {
  it('includes elements that scripts add later', async () => {
    const { result } = await render('/spa');

    expect(result.locators.map(({ code }) => code)).toEqual([`getByRole('button', { name: 'Войти' })`]);
  });

  it('notes which elements the user cannot see or reach', async () => {
    const { result } = await render('/states');

    expect(result.elements.map(({ name, hidden }) => [name, hidden])).toEqual([['hidden', true], ['covered', false], ['below', false]]);
    expect(result.exampleTest).toContain('belowLocator');
    expect(result.exampleTest).not.toMatch(/(hidden|covered)Locator/);
  });

  it('waits for a page that moves on to another one by itself', async () => {
    expect((await render('/moving')).html).toContain('"Quoted" &amp; safe');
  });

  it('includes links with a very long address', async () => {
    const { html, result } = await render('/long-link');

    expect(result.locators.map(({ code }) => code)).toEqual([`getByRole('link', { name: 'Partner' })`]);
    expect(html).not.toContain('xxxxx');
  });

  it('includes the content of frames', async () => {
    const { result } = await render('/frame');

    expect(result.locators.map(({ code }) => code)).toEqual([
      `frameLocator('iframe[name="child"]').getByRole('button', { name: '"Quoted" & safe' })`,
    ]);
  });

  it('includes controls in open shadow roots', async () => {
    const { result } = await render('/shadow');

    expect(result.locators.map(({ code }) => code)).toEqual([`getByRole('button', { name: 'In' })`]);
  });

  it('blocks internal addresses for every request, redirect, frame and socket', async () => {
    const { html } = await render('/probe');

    expect(html.match(/refused<\/button>/g)).toHaveLength(3);
    await expect(render('/redirect')).rejects.toThrow('not allowed');
    await render('/script-redirect').catch(() => {});
    expect(requests).toEqual([]);
  });

  it.each(['http://localhost', 'http://127.0.0.1', 'http://[::1]'])('rejects %s by default', async (origin) => {
    await expect(renderPage(`${origin}:${(server.address() as AddressInfo).port}/spa`)).rejects.toThrow('not allowed');
  });

  it('explains why a page cannot be opened', async () => {
    await expect(render('/missing')).rejects.toThrow('HTTP 404');

    const unused = http.createServer().listen(0, '127.0.0.1');
    await new Promise((resolve) => unused.once('listening', resolve));
    const { port } = unused.address() as AddressInfo;
    await new Promise((resolve) => unused.close(resolve));
    await expect(renderPage(`http://127.0.0.1:${port}/`, allowTestServer)).rejects.toThrow('ECONNREFUSED');
  });
});

describe('startFilteringProxy', () => {
  /** Asks the proxy for a tunnel, as the browser does for https, and returns the status line or an empty text. */
  async function connect(target: string): Promise<string> {
    const proxy = await startFilteringProxy(allowTestServer);
    try {
      return await new Promise((resolve) => {
        const socket = net.connect(Number(new URL(proxy.url).port), '127.0.0.1', () => {
          socket.write(`CONNECT ${target} HTTP/1.1\r\nHost: ${target}\r\n\r\n`);
        });
        socket.on('data', (data) => resolve(String(data).split('\r\n')[0]));
        socket.on('close', () => resolve(''));
      });
    } finally {
      proxy.close();
    }
  }

  it('opens tunnels only to allowed addresses', async () => {
    expect(await connect(base.replace('http://', ''))).toBe('HTTP/1.1 200 Connection Established');
    expect(await connect(internalBase)).toBe('');
  });

  it('goes through the proxy of a company, except to this computer and to refused names', async () => {
    const seen: string[] = [];
    const company = http.createServer((req, res) => {
      seen.push(`${req.method} ${req.url} ${req.headers['proxy-authorization']}`);
      res.end('<button>Through the proxy</button>');
    });
    company.on('connect', (req, socket) => {
      seen.push(`CONNECT ${req.url}`);
      socket.end('HTTP/1.1 502 Bad Gateway\r\n\r\n');
    });
    await new Promise<void>((resolve) => company.listen(0, '127.0.0.1', resolve));
    process.env.PAGE_OBJECTS_PROXY = `http://me:pass@127.0.0.1:${(company.address() as AddressInfo).port}`;
    try {
      expect((await renderPage('http://shop.invalid/a?b=1', allowTestServer)).html).toContain('Through the proxy');
      await expect(renderPage('https://shop.invalid/', allowTestServer)).rejects.toThrow('The proxy refused the connection: HTTP 502');
      expect(seen).toContain(`GET http://shop.invalid/a?b=1 Basic ${Buffer.from('me:pass').toString('base64')}`);
      expect(seen).toContain('CONNECT shop.invalid:443');
      seen.length = 0;
      await render('/spa');
      await expect(renderPage(`http://${internalBase}/`, allowTestServer)).rejects.toThrow('not allowed');
      expect(seen).toEqual([]);
    } finally {
      delete process.env.PAGE_OBJECTS_PROXY;
      company.close();
    }
  });
});
