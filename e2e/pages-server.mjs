// Serves the sample pages, including an API with a delay for the single-page application
import { readFile } from 'node:fs/promises';
import http from 'node:http';
import { text } from 'node:stream/consumers';

// Pages that a test puts here and changes
const changing = new Map();

const server = http.createServer(async (req, res) => {
  const { pathname } = new URL(req.url, 'http://localhost');
  if (req.method === 'PUT') {
    changing.set(pathname, await text(req));
    res.end();
    return;
  }
  if (changing.has(pathname)) {
    res.writeHead(200, { 'content-type': 'text/html; charset=utf-8' }).end(changing.get(pathname));
    return;
  }
  if (pathname === '/api/products') {
    setTimeout(() => res.end(JSON.stringify({ products: ['Apple', 'Pineapple', 'Pear'] })), 300);
    return;
  }
  try {
    const page = await readFile(new URL(`./pages/${pathname.replace(/[^\w.-]/g, '')}`, import.meta.url));
    res.writeHead(200, { 'content-type': 'text/html; charset=utf-8' }).end(page);
  } catch {
    res.writeHead(404).end();
  }
});
server.listen(Number(process.env.PAGES_PORT ?? 4174), '127.0.0.1');
