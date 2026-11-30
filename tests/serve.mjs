// Local server for site/ that behaves like the Cloudflare setup: the headers from site/_headers (so the CSP is
// enforced while testing), index.html for /, and 404.html with status 404 for anything else.
// Run: node tests/serve.mjs [port]   or import { serve } from './serve.mjs'
import http from 'node:http';
import fs from 'node:fs';
import path from 'node:path';
import { handleCount } from '../worker/index.js';

const ROOT = path.resolve(path.dirname(new URL(import.meta.url).pathname.replace(/^\/([A-Z]:)/, '$1')), '..');
export const SITE = path.join(ROOT, 'site');
const TYPES = { '.html': 'text/html; charset=utf-8', '.js': 'text/javascript; charset=utf-8', '.css': 'text/css; charset=utf-8', '.woff2': 'font/woff2', '.txt': 'text/plain; charset=utf-8', '.svg': 'image/svg+xml', '.png': 'image/png', '.xml': 'application/xml' };

// _headers: a path line, then indented "Name: value" lines; :placeholders and * as in Cloudflare's format
export function readHeaders() {
  const rules = []; let cur = null;
  for (const line of fs.readFileSync(path.join(SITE, '_headers'), 'utf8').split(/\r?\n/)) {
    if (!line.trim() || line.trim().startsWith('#')) continue;
    if (!/^\s/.test(line)) { cur = { pattern: line.trim(), headers: {} }; rules.push(cur) }
    else if (cur) { const i = line.indexOf(':'); cur.headers[line.slice(0, i).trim()] = line.slice(i + 1).trim() }
  }
  return rules;
}
const matches = (pattern, url) => {
  if (/^https?:/.test(pattern)) return false; // host rules (workers.dev) do not apply to localhost
  const re = new RegExp('^' + pattern.split('*').map(s => s.replace(/[.+?^${}()|[\]\\]/g, '\\$&')).join('.*') + '$');
  return re.test(url);
};

// what the Worker wrote to Analytics Engine while serving (the browser tests read it)
export const counted = [];
const env = { COUNTS: { writeDataPoint: d => counted.push(d) } };

export function serve(port = 0) {
  const rules = readHeaders();
  const server = http.createServer(async (q, r) => {
    let p = decodeURIComponent(q.url.split('?')[0]);
    if (p === '/count') {
      let body = ''; for await (const c of q) body += c;
      const res = await handleCount(new Request('http://local/count', { method: q.method, body: q.method === 'POST' ? body : undefined }), env);
      r.writeHead(res.status, Object.fromEntries(res.headers)); return r.end();
    }
    const headers = {}; for (const rule of rules) if (matches(rule.pattern, p)) Object.assign(headers, rule.headers);
    if (p.endsWith('/')) p += 'index.html';
    let f = path.join(SITE, p), status = 200;
    if (!f.startsWith(SITE) || path.basename(f) === '_headers' || !fs.existsSync(f) || fs.statSync(f).isDirectory()) {
      if (fs.existsSync(f + '.html')) f += '.html'; else { f = path.join(SITE, '404.html'); status = 404 }
    }
    r.writeHead(status, { ...headers, 'Content-Type': TYPES[path.extname(f)] || 'application/octet-stream', 'Cache-Control': 'no-store' });
    fs.createReadStream(f).pipe(r);
  });
  return new Promise(res => server.listen(port, '127.0.0.1', () => res({ server, url: `http://127.0.0.1:${server.address().port}` })));
}

if (process.argv[1] && path.resolve(process.argv[1]) === path.resolve(new URL(import.meta.url).pathname.replace(/^\/([A-Z]:)/, '$1'))) {
  const { url } = await serve(+process.argv[2] || 8787);
  console.log(`Chomp on ${url}`);
}
