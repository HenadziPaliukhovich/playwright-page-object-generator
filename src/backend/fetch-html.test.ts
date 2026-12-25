import http from 'node:http';
import type { AddressInfo } from 'node:net';
import zlib from 'node:zlib';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { createLookup, fetchHtml, isPublicAddress, MAX_RESPONSE_BYTES, parseUrl } from './fetch-html.js';

describe('isPublicAddress', () => {
  it.each(['8.8.8.8', '172.15.0.1', '172.32.0.1', '100.63.0.1', '2606:4700:4700::1111'])('accepts %s', (address) => {
    expect(isPublicAddress(address)).toBe(true);
  });

  it.each([
    '0.0.0.0', '10.0.0.1', '100.64.0.1', '127.0.0.1', '169.254.1.1', '172.16.0.1', '172.31.255.255', '192.168.1.1',
    '224.0.0.1', '255.255.255.255', '::', '::1', 'fe80::1', 'fc00::1', 'fd12::1', 'ff02::1', '::ffff:127.0.0.1',
    '::ffff:8.8.8.8', '64:ff9b::7f00:1', '2002:7f00:1::', '2001:db8::1', 'localhost', '',
  ])('rejects "%s"', (address) => {
    expect(isPublicAddress(address)).toBe(false);
  });
});

describe('parseUrl', () => {
  it('accepts http and https', () => {
    expect(parseUrl('https://example.com/a').href).toBe('https://example.com/a');
    expect(parseUrl('/b', new URL('http://example.com/a')).href).toBe('http://example.com/b');
  });

  it.each(['file:///etc/hosts', 'ftp://example.com', 'data:text/html,hi'])('rejects the protocol of %s', (url) => {
    expect(() => parseUrl(url)).toThrow('Only http and https');
  });

  it.each(['http://127.0.0.1:3001', 'http://2130706433/', 'http://0x7f.1/', 'http://[::1]/', 'http://[::ffff:10.0.0.1]/'])(
    'rejects the address of %s',
    (url) => {
      expect(() => parseUrl(url)).toThrow('not allowed');
    }
  );

  it('rejects malformed URLs', () => {
    expect(() => parseUrl('example')).toThrow('Invalid URL');
  });
});

describe('createLookup', () => {
  const lookup = (addresses: string[], all: boolean) =>
    new Promise((resolve, reject) => {
      const resolver: any = (_host: string, _options: unknown, cb: any) =>
        cb(null, addresses.map((address) => ({ address, family: 4 })));
      createLookup(isPublicAddress, resolver)('example.com', { all }, (err, result) => (err ? reject(err) : resolve(result)));
    });

  it('returns public addresses', async () => {
    expect(await lookup(['8.8.8.8'], false)).toBe('8.8.8.8');
    expect(await lookup(['8.8.8.8'], true)).toEqual([{ address: '8.8.8.8', family: 4 }]);
  });

  it('rejects a host if any of its addresses is not public', async () => {
    await expect(lookup(['8.8.8.8', '10.0.0.1'], true)).rejects.toThrow('not allowed');
  });
});

describe('fetchHtml', () => {
  // The test server is on loopback, so only its own address is allowed here
  const allowTestServer = (address: string) => address === '127.0.0.1';
  let server: http.Server;
  let base: string;

  beforeAll(async () => {
    server = http.createServer((req, res) => {
      const redirect = (location: string) => res.writeHead(302, { location }).end();
      switch (req.url) {
        case '/page':
          return res.end('<button>Привет</button>');
        case '/gzip':
          return res.writeHead(200, { 'content-encoding': 'gzip' }).end(zlib.gzipSync('<p>zipped</p>'));
        case '/redirect':
          return redirect('/page');
        case '/redirect-internal':
          return redirect('http://127.0.0.2/');
        case '/redirect-file':
          return redirect('file:///etc/hosts');
        case '/loop':
          return redirect('/loop');
        case '/large':
          return res.end(Buffer.alloc(MAX_RESPONSE_BYTES + 1, 'a'));
        case '/large-gzip':
          return res.writeHead(200, { 'content-encoding': 'gzip' }).end(zlib.gzipSync(Buffer.alloc(MAX_RESPONSE_BYTES + 1, 'a')));
        case '/empty':
          return res.end();
        default:
          return res.writeHead(404).end();
      }
    });
    await new Promise<void>((resolve) => server.listen(0, '127.0.0.1', resolve));
    base = `http://127.0.0.1:${(server.address() as AddressInfo).port}`;
  });

  afterAll(() => {
    server.close();
  });

  it.each([
    ['/page', '<button>Привет</button>'],
    ['/gzip', '<p>zipped</p>'],
    ['/redirect', '<button>Привет</button>'],
  ])('returns the content of %s', async (path, html) => {
    expect(await fetchHtml(base + path, allowTestServer)).toBe(html);
  });

  it.each([
    ['/redirect-internal', 'not allowed'],
    ['/redirect-file', 'Only http and https'],
    ['/loop', 'Too many redirects'],
    ['/large', 'too large'],
    ['/large-gzip', 'too large'],
    ['/empty', 'empty HTML'],
    ['/missing', 'HTTP 404'],
  ])('rejects %s', async (path, message) => {
    await expect(fetchHtml(base + path, allowTestServer)).rejects.toThrow(message);
  });

  it('rejects local addresses and host names by default', async () => {
    await expect(fetchHtml(`${base}/page`)).rejects.toThrow('not allowed');
    await expect(fetchHtml(`${base.replace('127.0.0.1', 'localhost')}/page`)).rejects.toThrow('not allowed');
  });
});
