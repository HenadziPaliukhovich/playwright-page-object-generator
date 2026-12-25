import http from 'node:http';
import net, { type AddressInfo } from 'node:net';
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
 */
export async function startFilteringProxy(isAllowed: AddressCheck): Promise<FilteringProxy> {
  const lookup = createLookup(isAllowed);
  let lastError: Error | undefined;
  const sockets = new Set<net.Socket>();

  const server = http.createServer((req, res) => {
    const fail = (error: Error) => {
      lastError = error;
      req.socket.destroy();
    };
    try {
      const url = parseUrl(req.url!, undefined, isAllowed);
      const { 'proxy-connection': _, ...headers } = req.headers;
      const upstream = http.request(url, { method: req.method, headers, lookup, agent: false }, (response) => {
        response.on('error', fail);
        res.writeHead(response.statusCode!, response.headers);
        response.pipe(res);
      });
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
