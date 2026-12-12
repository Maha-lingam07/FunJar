// Small, dependency-free static server with byte-range support for CheerpJ.
const http = require('node:http');
const fs = require('node:fs');
const path = require('node:path');

const root = path.resolve(__dirname);
const port = Number(process.env.PORT || 4173);
const types = {
  '.html':'text/html; charset=utf-8', '.css':'text/css; charset=utf-8',
  '.js':'text/javascript; charset=utf-8', '.mjs':'text/javascript; charset=utf-8',
  '.json':'application/json; charset=utf-8', '.png':'image/png', '.jpg':'image/jpeg',
  '.jpeg':'image/jpeg', '.gif':'image/gif', '.svg':'image/svg+xml', '.wasm':'application/wasm',
  '.jar':'application/java-archive', '.zip':'application/zip', '.conf':'text/plain; charset=utf-8',
  '.woff2':'font/woff2', '.txt':'text/plain; charset=utf-8',
};

http.createServer((req, res) => {
  if (!['GET', 'HEAD'].includes(req.method)) {
    res.writeHead(405, { Allow: 'GET, HEAD' }).end();
    return;
  }

  let requestPath;
  try { requestPath = decodeURIComponent(new URL(req.url, 'http://localhost').pathname); }
  catch { res.writeHead(400).end('Bad request'); return; }
  if (requestPath === '/') requestPath = '/index.html';
  if (requestPath.split('/').some(part => part === '.git' || part.startsWith('.'))) {
    res.writeHead(404).end('Not found');
    return;
  }
  if (requestPath === '/emulator/web/run') requestPath = '/emulator/web/run.html';

  const filePath = path.resolve(root, `.${requestPath}`);
  if (filePath !== root && !filePath.startsWith(root + path.sep)) {
    res.writeHead(403).end('Forbidden');
    return;
  }

  fs.stat(filePath, (statError, stats) => {
    if (statError || !stats.isFile()) { res.writeHead(404).end('Not found'); return; }
    const etag = `W/"${stats.size.toString(16)}-${Math.trunc(stats.mtimeMs).toString(16)}"`;
    const lastModified = stats.mtime.toUTCString();
    if (req.headers['if-none-match'] === etag && !req.headers.range) {
      res.writeHead(304, { ETag:etag, 'Last-Modified':lastModified, 'Cache-Control':'public, max-age=86400, must-revalidate' }).end();
      return;
    }
    const headers = {
      'Accept-Ranges':'bytes',
      'Content-Type':types[path.extname(filePath).toLowerCase()] || 'application/octet-stream',
      'X-Content-Type-Options':'nosniff',
      ETag:etag,
      'Last-Modified':lastModified,
      // Keep mutable app files fresh; allow large JARs to be reused but revalidate daily.
      'Cache-Control':path.extname(filePath).toLowerCase() === '.jar' ? 'public, max-age=86400, must-revalidate' : 'no-cache',
    };
    let start = 0;
    let end = stats.size - 1;
    const range = req.headers.range;
    if (range) {
      const match = /^bytes=(\d*)-(\d*)$/.exec(range);
      if (!match || (!match[1] && !match[2])) { res.writeHead(416, { 'Content-Range':`bytes */${stats.size}` }).end(); return; }
      if (!match[1]) {
        const suffix = Number(match[2]);
        start = Math.max(0, stats.size - suffix);
      } else {
        start = Number(match[1]);
        if (match[2]) end = Number(match[2]);
      }
      if (start > end || start >= stats.size) { res.writeHead(416, { 'Content-Range':`bytes */${stats.size}` }).end(); return; }
      end = Math.min(end, stats.size - 1);
      headers['Content-Range'] = `bytes ${start}-${end}/${stats.size}`;
      res.writeHead(206, { ...headers, 'Content-Length':end - start + 1 });
    } else {
      res.writeHead(200, { ...headers, 'Content-Length':stats.size });
    }
    if (req.method === 'HEAD') { res.end(); return; }
    fs.createReadStream(filePath, { start, end }).pipe(res);
  });
}).listen(port, '127.0.0.1', () => {
  console.log(`Funjar is ready at http://localhost:${port}`);
});
