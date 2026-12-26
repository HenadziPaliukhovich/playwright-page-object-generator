import dns from 'node:dns';
import http from 'node:http';
import https from 'node:https';
import { BlockList, isIP, type LookupFunction } from 'node:net';
import zlib from 'node:zlib';

const TIMEOUT_MS = 10_000;
const MAX_REDIRECTS = 5;
export const MAX_RESPONSE_BYTES = 5 * 1024 * 1024;

// IPv4 ranges that are not publicly routable
const NON_PUBLIC_IPV4 = new BlockList();
const IPV4_RANGES: [string, number][] = [
  ['0.0.0.0', 8],
  ['10.0.0.0', 8],
  ['100.64.0.0', 10],
  ['127.0.0.0', 8],
  ['169.254.0.0', 16],
  ['172.16.0.0', 12],
  ['192.0.0.0', 24],
  ['192.0.2.0', 24],
  ['192.88.99.0', 24],
  ['192.168.0.0', 16],
  ['198.18.0.0', 15],
  ['198.51.100.0', 24],
  ['203.0.113.0', 24],
  ['224.0.0.0', 3],
];
IPV4_RANGES.forEach(([net, prefix]) => NON_PUBLIC_IPV4.addSubnet(net, prefix, 'ipv4'));

// Public IPv6 is 2000::/3, except for special-purpose, documentation and 6to4 ranges
const GLOBAL_IPV6 = new BlockList();
GLOBAL_IPV6.addSubnet('2000::', 3, 'ipv6');
const NON_PUBLIC_IPV6 = new BlockList();
NON_PUBLIC_IPV6.addSubnet('2001::', 23, 'ipv6');
NON_PUBLIC_IPV6.addSubnet('2001:db8::', 32, 'ipv6');
NON_PUBLIC_IPV6.addSubnet('2002::', 16, 'ipv6');
NON_PUBLIC_IPV6.addSubnet('3fff::', 20, 'ipv6');

export function isPublicAddress(address: string): boolean {
  switch (isIP(address)) {
    case 4:
      return !NON_PUBLIC_IPV4.check(address, 'ipv4');
    case 6:
      return GLOBAL_IPV6.check(address, 'ipv6') && !NON_PUBLIC_IPV6.check(address, 'ipv6');
    default:
      return false;
  }
}

export type AddressCheck = (address: string) => boolean;

/** Also accepts this computer, for users who test an application that they run locally. */
export function isPublicOrLoopback(address: string): boolean {
  return isPublicAddress(address) || address === '::1' || (isIP(address) === 4 && address.startsWith('127.'));
}

const notAllowed = () => new Error(
  'This address is not allowed. Only public websites can be loaded, and pages on this computer if you allow localhost.'
);

export function parseUrl(url: string | URL, base?: URL, isAllowed: AddressCheck = isPublicAddress): URL {
  let parsed: URL;
  try {
    parsed = new URL(url, base);
  } catch {
    throw new Error('Invalid URL');
  }

  if (parsed.protocol !== 'http:' && parsed.protocol !== 'https:') {
    throw new Error('Only http and https URLs are supported');
  }

  // Literal addresses are never looked up, so they are checked here
  const host = parsed.hostname.replace(/^\[|\]$/g, '');
  if (isIP(host) && !isAllowed(host)) {
    throw notAllowed();
  }

  return parsed;
}

// Checks the addresses that the connection will actually use
export function createLookup(isAllowed: AddressCheck, resolve: typeof dns.lookup = dns.lookup): LookupFunction {
  return (hostname, options, callback) => {
    resolve(hostname, { ...options, all: true }, (err, addresses) => {
      if (err) return callback(err, '');
      if (addresses.length === 0 || !addresses.every(({ address }) => isAllowed(address))) {
        return callback(notAllowed(), '');
      }
      if (options.all) return callback(null, addresses);
      callback(null, addresses[0].address, addresses[0].family);
    });
  };
}

function request(url: URL, signal: AbortSignal, isAllowed: AddressCheck): Promise<http.IncomingMessage> {
  return new Promise((resolve, reject) => {
    const client = url.protocol === 'https:' ? https : http;
    client
      .get(url, {
        agent: false,
        signal,
        lookup: createLookup(isAllowed),
        headers: {
          'User-Agent': 'Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36',
          'Accept-Encoding': 'gzip, deflate, br',
        },
      })
      .on('response', resolve)
      .on('error', reject);
  });
}

async function readBody(response: http.IncomingMessage): Promise<string> {
  const encoding = response.headers['content-encoding']?.toLowerCase();
  let body: NodeJS.ReadableStream = response;
  if (encoding === 'br' || encoding === 'gzip' || encoding === 'deflate') {
    const decoder = encoding === 'br' ? zlib.createBrotliDecompress() : zlib.createUnzip();
    response.on('error', (err) => decoder.destroy(err));
    body = response.pipe(decoder);
  }

  const chunks: Buffer[] = [];
  let size = 0;
  for await (const chunk of body) {
    size += chunk.length;
    if (size > MAX_RESPONSE_BYTES) {
      throw new Error(`Page is too large (limit: ${MAX_RESPONSE_BYTES / 1024 / 1024} MB)`);
    }
    chunks.push(chunk as Buffer);
  }
  return new TextDecoder().decode(Buffer.concat(chunks));
}

export async function fetchHtml(url: string, isAllowed: AddressCheck = isPublicAddress): Promise<string> {
  const signal = AbortSignal.timeout(TIMEOUT_MS);

  try {
    let current = parseUrl(url, undefined, isAllowed);
    for (let redirects = 0; redirects <= MAX_REDIRECTS; redirects++) {
      const response = await request(current, signal, isAllowed);
      try {
        const { statusCode = 0, statusMessage, headers } = response;
        if ([301, 302, 303, 307, 308].includes(statusCode) && headers.location) {
          current = parseUrl(headers.location, current, isAllowed);
          continue;
        }
        if (statusCode < 200 || statusCode > 299) {
          throw new Error(`HTTP ${statusCode}: ${statusMessage}`);
        }

        const html = await readBody(response);
        if (!html) {
          throw new Error('Received empty HTML content');
        }
        return html;
      } finally {
        response.destroy();
      }
    }
    throw new Error('Too many redirects');
  } catch (error) {
    if (signal.aborted) {
      throw new Error('Request timeout (10 seconds). URL may be slow or unreachable.');
    }
    throw error;
  }
}
