import { readFile } from 'node:fs/promises';
import { createServer } from 'node:http';
import { extname, isAbsolute, relative, resolve, sep } from 'node:path';
import { fileURLToPath } from 'node:url';

const types = {
  '.html': 'text/html',
  '.js': 'text/javascript',
  '.css': 'text/css',
  '.jpg': 'image/jpeg',
  '.png': 'image/png',
};

export default async function serveMobileExport() {
  const root = resolve(process.env.SMARTQUEUE_MOBILE_EXPORT_DIRECTORY
    ?? fileURLToPath(new URL('../../.m1-local/phase1-group-mobile-export', import.meta.url)));
  await readFile(resolve(root, 'index.html'));
  const server = createServer(async (request, response) => {
    try {
      const pathname = decodeURIComponent(new URL(request.url, 'http://127.0.0.1:3197').pathname);
      const target = resolve(root, pathname === '/' ? 'index.html' : '.' + pathname);
      const location = relative(root, target);
      const type = types[extname(target)];
      if (!type || location === '..' || location.startsWith('..' + sep) || isAbsolute(location)) {
        response.writeHead(404).end();
        return;
      }
      const body = await readFile(target);
      response.writeHead(200, { 'content-type': type }).end(body);
    } catch {
      response.writeHead(404).end();
    }
  });
  await new Promise((ready, reject) => {
    server.once('error', reject);
    server.listen(3197, '127.0.0.1', ready);
  });
  return async () => {
    server.closeAllConnections();
    await new Promise((done, reject) => server.close(error => error ? reject(error) : done()));
  };
}
