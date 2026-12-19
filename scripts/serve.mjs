// Zero-dependency static server for DESKTOP BROWSER preview only.
// Lets you exercise the Phase 1 UI (D-pad arrows, Enter, mouse hover/
// click standing in for the Magic Remote) without a TV. The diagnostics
// view will report kind "browser-fallback" and Luna UNAVAILABLE here —
// that is expected off-TV behaviour, not a bug.
// NOT used on the TV and NOT included in the .ipk.
import { createServer } from 'node:http';
import { readFile } from 'node:fs/promises';
import { extname, join, normalize } from 'node:path';

const root = process.cwd();
const port = Number(process.env.PORT ?? 8000);

const types = {
  '.html': 'text/html; charset=utf-8',
  '.js': 'text/javascript; charset=utf-8',
  '.mjs': 'text/javascript; charset=utf-8',
  '.css': 'text/css; charset=utf-8',
  '.json': 'application/json',
  '.png': 'image/png',
  '.svg': 'image/svg+xml',
  '.txt': 'text/plain; charset=utf-8',
};

createServer(async (req, res) => {
  try {
    const urlPath = decodeURIComponent(new URL(req.url, 'http://localhost').pathname);
    const rel = urlPath === '/' ? 'index.html' : urlPath.replace(/^\/+/, '');
    const filePath = join(root, normalize(rel));
    if (!filePath.startsWith(root)) throw new Error('path escape');
    const data = await readFile(filePath);
    res.writeHead(200, { 'Content-Type': types[extname(filePath)] ?? 'application/octet-stream' });
    res.end(data);
  } catch {
    res.writeHead(404, { 'Content-Type': 'text/plain' });
    res.end('Not found');
  }
}).listen(port, () => console.log(`HOMAM IPTV preview: http://localhost:${port}`));
