// Local stand-in for `netlify dev`: serves the built site and runs the signing relay on an in-memory store.
import { createServer } from 'node:http';
import { readFile, stat } from 'node:fs/promises';
import { extname, join, normalize } from 'node:path';
import { Readable } from 'node:stream';
import { handleSign, memoryStore } from '/home/user/formfilling/.claude/worktrees/agent-a69864f52ab7d87a9/netlify/lib/signServer.ts';

const ROOT = '/home/user/formfilling/.claude/worktrees/agent-a69864f52ab7d87a9/dist';
const PORT = Number(process.env.PORT ?? 8888);
const store = memoryStore();
const TYPES: Record<string, string> = { '.html': 'text/html', '.js': 'text/javascript', '.mjs': 'text/javascript', '.css': 'text/css', '.svg': 'image/svg+xml', '.woff2': 'font/woff2', '.woff': 'font/woff', '.wasm': 'application/wasm', '.json': 'application/json', '.png': 'image/png' };

createServer(async (req, res) => {
  const url = new URL(req.url ?? '/', `http://localhost:${PORT}`);
  if (url.pathname === '/__store') {
    res.writeHead(200, { 'Content-Type': 'application/json' });
    res.end(JSON.stringify(store.keys()));
    return;
  }
  if (url.pathname.startsWith('/api/sign')) {
    const body = req.method === 'GET' || req.method === 'HEAD' ? undefined : (Readable.toWeb(req) as ReadableStream);
    const request = new Request(url, { method: req.method, headers: req.headers as Record<string, string>, body, duplex: 'half' } as RequestInit);
    const response = await handleSign(request, { store, now: Date.now(), ip: '127.0.0.1' });
    console.log(req.method, url.pathname.replace(/[A-Za-z0-9_-]{22}/, ':id'), response.status);
    res.writeHead(response.status, Object.fromEntries(response.headers));
    res.end(Buffer.from(await response.arrayBuffer()));
    return;
  }
  let path = normalize(join(ROOT, decodeURIComponent(url.pathname)));
  if (!path.startsWith(ROOT)) return void res.writeHead(403).end();
  try {
    if ((await stat(path)).isDirectory()) path = join(path, 'index.html');
    res.writeHead(200, { 'Content-Type': TYPES[extname(path)] ?? 'application/octet-stream' });
    res.end(await readFile(path));
  } catch {
    res.writeHead(404).end();
  }
}).listen(PORT, () => console.log(`serving on ${PORT}`));
