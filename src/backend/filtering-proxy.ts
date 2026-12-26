import http from 'node:http';
import net, { type AddressInfo, type LookupFunction } from 'node:net';
import { createLookup, parseUrl, type AddressCheck } from './fetch-html.js';

const CONNECT_TIMEOUT_MS = 10_000;

export interface FilteringProxy {
  url: string;
  // Reason why the last failed connection was refused or broken
  getLastError(): Error | undefined;
  close(): void;
}

/**
 * Starts a proxy on this computer that connects only to allowed addresses. The browser sends all its traffic through
 * it, so the check covers every request, redirect and frame, and uses the address of the actual connection.
 * With the proxy of a company, all connections except those to this computer go through that one.
 */
export async function startFilteringProxy(isAllowed: AddressCheck, companyProxy?: string): Promise<FilteringProxy> {
  const lookup = createLookup(isAllowed);
  const company = companyProxy ? parseCompanyProxy(companyProxy) : undefined;
  let lastError: Error | undefined;
  const sockets = new Set<net.Socket>();

  const server = http.createServer(async (req, res) => {
    const fail = (error: Error) => {
      lastError = error;
      req.socket.destroy();
    };
    try {
      const url = parseUrl(req.url!, undefined, isAllowed);
      const { 'proxy-connection': _, ...headers } = req.headers;
      const onResponse = (response: http.IncomingMessage) => {
        response.on('error', fail);
        res.writeHead(response.statusCode!, response.headers);
        response.pipe(res);
      };
      const options = { method: req.method, agent: false as const };
      let upstream: http.ClientRequest;
      if (company && !isLoopback(url.hostname)) {
        await refuseInternalName(url.hostname, lookup);
        const target = { ...company.address, path: url.href, headers: { ...headers, ...company.headers } };
        upstream = http.request({ ...options, ...target }, onResponse);
      } else {
        upstream = http.request(url, { ...options, headers, lookup }, onResponse);
      }
      upstream.on('error', fail);
      res.on('close', () => upstream.destroy());
      req.pipe(upstream);
    } catch (error) {
      fail(error as Error);
    }
  });

  // HTTPS and WebSocket connections
  server.on('connect', (req, client: net.Socket, head) => {
    const fail = (error: Error) => {
      lastError = error;
      client.destroy();
    };
    client.on('error', () => client.destroy());
    try {
      const { hostname, port } = parseUrl(`http://${req.url}`, undefined, isAllowed);
      if (company && !isLoopback(hostname)) {
        connectThrough(company, req.url!, lookup).then((upstream) => {
          upstream.on('error', fail);
          client.on('close', () => upstream.destroy());
          client.write('HTTP/1.1 200 Connection Established\r\n\r\n');
          upstream.write(head);
          upstream.pipe(client).pipe(upstream);
        }, fail);
        return;
      }
      const upstream = net.connect({ host: hostname.replace(/^\[|\]$/g, ''), port: Number(port || 80), lookup }, () => {
        upstream.setTimeout(0);
        client.write('HTTP/1.1 200 Connection Established\r\n\r\n');
        upstream.write(head);
        upstream.pipe(client).pipe(upstream);
      });
      upstream.setTimeout(CONNECT_TIMEOUT_MS, () => upstream.destroy(new Error('Connection timed out')));
      upstream.on('error', fail);
      client.on('close', () => upstream.destroy());
    } catch (error) {
      fail(error as Error);
    }
  });

  server.on('connection', (socket) => {
    sockets.add(socket);
    socket.on('close', () => sockets.delete(socket));
  });

  await new Promise<void>((resolve, reject) => {
    server.on('error', reject);
    server.listen(0, '127.0.0.1', resolve);
  });
  return {
    url: `http://127.0.0.1:${(server.address() as AddressInfo).port}`,
    getLastError: () => lastError,
    close: () => {
      server.close();
      sockets.forEach((socket) => socket.destroy());
    },
  };
}

interface CompanyProxy {
  address: { host: string; port: string | number };
  headers: Record<string, string>;
}

function parseCompanyProxy(value: string): CompanyProxy {
  let url: URL;
  try {
    url = new URL(value);
    if (url.protocol !== 'http:') throw new Error();
  } catch {
    throw new Error('PAGE_OBJECTS_PROXY must be an address like http://proxy.example.com:8080');
  }
  const login = `${decodeURIComponent(url.username)}:${decodeURIComponent(url.password)}`;
  return {
    address: { host: url.hostname, port: url.port || 80 },
    headers: url.username ? { 'proxy-authorization': `Basic ${Buffer.from(login).toString('base64')}` } : {},
  };
}

const isLoopback = (hostname: string) => /^(localhost|.*\.localhost|127\.[\d.]+|\[::1\])$/.test(hostname);

// Names of the internal network are refused as without a proxy. The company proxy looks up the names unknown here.
function refuseInternalName(hostname: string, lookup: LookupFunction): Promise<void> {
  return new Promise((resolve, reject) => {
    lookup(hostname.replace(/^\[|\]$/g, ''), {}, (error) => (error && !error.code ? reject(error) : resolve()));
  });
}

async function connectThrough(
  { address, headers }: CompanyProxy, target: string, lookup: LookupFunction
): Promise<net.Socket> {
  await refuseInternalName(new URL(`http://${target}`).hostname, lookup);
  return new Promise((resolve, reject) => {
    http.request({ ...address, method: 'CONNECT', path: target, headers: { host: target, ...headers }, timeout: CONNECT_TIMEOUT_MS })
      .on('connect', (response, socket) => {
        socket.setTimeout(0);
        if (response.statusCode === 200) return resolve(socket);
        socket.destroy();
        reject(new Error(`The proxy refused the connection: HTTP ${response.statusCode}`));
      })
      .on('timeout', function (this: http.ClientRequest) {
        this.destroy(new Error('Connection to the proxy timed out'));
      })
      .on('error', reject)
      .end();
  });
}
