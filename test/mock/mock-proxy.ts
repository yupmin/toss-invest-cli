import { createServer, request as httpRequest, type Server } from 'node:http';
import { readFile } from 'node:fs/promises';
import { LIVE_SPEC_PATH } from '../../src/spec.js';

/**
 * Serves `GET LIVE_SPEC_PATH` from the committed spec file and proxies every other
 * request to Prism. Production exposes the OpenAPI document at this path; Prism
 * mocks only the trading paths in spec/openapi.json.
 */
export async function startMockProxy(
  prismPort: number,
  specFile: string,
): Promise<{ port: number; server: Server }> {
  const specBody = await readFile(specFile, 'utf8');
  const server = createServer((req, res) => {
    const path = (req.url ?? '/').split('?')[0] ?? '/';
    if (req.method === 'GET' && path === LIVE_SPEC_PATH) {
      res.writeHead(200, { 'Content-Type': 'application/json' });
      res.end(specBody);
      return;
    }
    const proxy = httpRequest(
      {
        hostname: '127.0.0.1',
        port: prismPort,
        path: req.url ?? '/',
        method: req.method,
        headers: req.headers,
      },
      (proxyRes) => {
        res.writeHead(proxyRes.statusCode ?? 502, proxyRes.headers);
        proxyRes.pipe(res);
      },
    );
    proxy.on('error', () => {
      res.writeHead(502);
      res.end();
    });
    req.pipe(proxy);
  });

  await new Promise<void>((resolve, reject) => {
    server.listen(0, '127.0.0.1', (error?: Error) => {
      if (error) {
        reject(error);
      } else {
        resolve();
      }
    });
  });

  const address = server.address();
  if (address === null || typeof address === 'string') {
    throw new Error('Mock proxy did not bind to a port');
  }
  return { port: address.port, server };
}