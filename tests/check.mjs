// Build check: node tests/check.mjs. Exits 1 on any violation.
// Links, canonical, sitemap, strict-CSP readiness (nothing inline), required headers, no code that could send
// data (the claim "nothing is uploaded") and every STR key used.
import fs from 'node:fs';
import path from 'node:path';
import vm from 'node:vm';

const ROOT = path.resolve(path.dirname(new URL(import.meta.url).pathname.replace(/^\/([A-Z]:)/, '$1')), '..');
const SITE = path.join(ROOT, 'site'), ORIGIN = 'https://chomp.wrongfloor.studio';
const fails = [], fail = (area, msg) => fails.push(`[${area}] ${msg}`), read = p => fs.readFileSync(p, 'utf8');
const walk = d => fs.readdirSync(d, { withFileTypes: true }).flatMap(e => e.isDirectory() ? walk(path.join(d, e.name)) : [path.join(d, e.name)]);
const files = walk(SITE), rel = f => path.relative(SITE, f).replace(/\\/g, '/');

// ---------- only what belongs online ----------
for (const f of files) if (!/\.(html|js|css|woff2|txt|xml|svg|png)$|_headers$/.test(f)) fail('publish', `unexpected file in site/: ${rel(f)}`);
const wr = read(path.join(ROOT, 'wrangler.jsonc'));
if (!/"directory":\s*"\.\/site"/.test(wr)) fail('publish', 'wrangler.jsonc must publish ./site only');
if (!/"not_found_handling":\s*"404-page"/.test(wr)) fail('publish', 'wrangler.jsonc needs not_found_handling: 404-page');

// ---------- pages ----------
const pages = files.filter(f => f.endsWith('.html'));
for (const f of pages) {
  const r = rel(f), h = read(f);
  if (/\sstyle\s*=/.test(h)) fail('csp', `${r}: inline style attribute`);
  if (/\son[a-z]+\s*=\s*["']/i.test(h)) fail('csp', `${r}: inline event handler`);
  if (/<style[\s>]/.test(h)) fail('csp', `${r}: <style> block`);
  for (const m of h.matchAll(/<script([^>]*)>([\s\S]*?)<\/script>/g)) if (m[2].trim() && !/type="application\/ld\+json"/.test(m[1])) fail('csp', `${r}: inline script`);
  for (const m of h.matchAll(/<(script|link|img|audio|video|source|iframe)\b[^>]*\b(?:src|href)="(?:https?:)?\/\/[^"]*"/g)) if (!/rel="canonical"/.test(m[0])) fail('csp', `${r}: loads from another host: ${m[0]}`);
  for (const m of h.matchAll(/\b(?:src|href)="(\/[^"#?]*)"/g)) {
    let t = m[1]; if (t.endsWith('/')) t += 'index.html';
    if (!fs.existsSync(path.join(SITE, t)) && !fs.existsSync(path.join(SITE, t + '.html'))) fail('links', `${r}: ${m[1]} does not exist`);
  }
  if (!/<html lang="en">/.test(h)) fail('seo', `${r}: <html lang="en"> missing`);
  if (r === '404.html') { if (!/name="robots" content="noindex"/.test(h)) fail('seo', '404.html must be noindex'); continue }
  const can = h.match(/<link rel="canonical" href="([^"]+)">/);
  if (!can) fail('seo', `${r}: no canonical`);
  const title = (h.match(/<title>([^<]*)<\/title>/) || [])[1] || '', desc = (h.match(/<meta name="description" content="([^"]*)">/) || [])[1] || '';
  if (title.length < 50 || title.length > 60) fail('seo', `${r}: title is ${title.length} characters (50–60)`);
  if (desc.length < 140 || desc.length > 155) fail('seo', `${r}: description is ${desc.length} characters (140–155)`);
  if (!/trim audio|split audio|split sound/i.test(title + ' ' + desc)) fail('seo', `${r}: "trim audio" or "split audio" not in title or description`);
  for (const m of h.matchAll(/<script type="application\/ld\+json">([\s\S]*?)<\/script>/g)) { try { JSON.parse(m[1]) } catch (e) { fail('seo', `${r}: JSON-LD does not parse`) } }
  if (can) {
    const sm = read(path.join(SITE, 'sitemap.xml')), locs = [...sm.matchAll(/<loc>([^<]+)<\/loc>/g)].map(x => x[1]);
    if (!locs.includes(can[1])) fail('seo', `sitemap.xml misses ${can[1]}`);
    if (locs.some(l => !l.startsWith(ORIGIN))) fail('seo', 'sitemap.xml has a URL outside ' + ORIGIN);
  }
}
const robots = read(path.join(SITE, 'robots.txt'));
for (const bot of ['GPTBot', 'ClaudeBot', 'PerplexityBot', 'Google-Extended', 'CCBot']) if (!new RegExp(`User-agent: ${bot}\\s+Allow: /`).test(robots)) fail('seo', `robots.txt: ${bot} not allowed`);
if (!robots.includes(`Sitemap: ${ORIGIN}/sitemap.xml`)) fail('seo', 'robots.txt: sitemap line');
if (!fs.existsSync(path.join(SITE, 'llms.txt'))) fail('seo', 'llms.txt missing');

// ---------- headers ----------
const hd = read(path.join(SITE, '_headers'));
for (const need of ['Strict-Transport-Security', 'X-Content-Type-Options: nosniff', 'Referrer-Policy', 'X-Frame-Options: DENY', 'Content-Security-Policy:', "connect-src 'self'", "script-src 'self'", "frame-ancestors 'none'"]) if (!hd.includes(need)) fail('headers', `_headers: ${need} missing`);
if (/unsafe-inline|unsafe-eval/.test(hd)) fail('headers', '_headers: unsafe-inline or unsafe-eval');
if (!/workers\.dev\/\*\s+X-Robots-Tag: noindex/.test(hd)) fail('headers', '_headers: noindex on workers.dev missing');

// ---------- nothing is uploaded: no code that sends data ----------
const code = files.filter(f => f.endsWith('.js'));
for (const f of code) {
  let src = read(f).replace(/\/\/.*$/gm, '').replace(/\/\*[\s\S]*?\*\//g, '');
  // the one allowed send: the download counter, a fixed line to our own /count, only in app.js
  const beacon = "navigator.sendBeacon('/count', how + ' ' + kind + ' ' + n)";
  if (f.endsWith(path.join('src', 'app.js'))) { if (src.split(beacon).length !== 2) fail('upload', 'app.js: the counter beacon is missing or there is more than one'); src = src.replace(beacon, '') }
  for (const [re, what] of [[/\bfetch\s*\(/, 'fetch'], [/XMLHttpRequest/, 'XMLHttpRequest'], [/sendBeacon/, 'sendBeacon'], [/WebSocket/, 'WebSocket'], [/EventSource/, 'EventSource'], [/new\s+Image\s*\(/, 'image beacon'], [/\.submit\s*\(/, 'form submit'], [/importScripts|new\s+Worker/, 'worker loading code'], [/\beval\s*\(|new\s+Function\s*\(/, 'eval']])
    if (re.test(src)) fail('upload', `${rel(f)}: ${what}`);
}

// ---------- the version in the footer is the version in package.json ----------
{ const v = JSON.parse(read(path.join(SITE, '..', 'package.json'))).version, idx = read(path.join(SITE, 'index.html'));
  if (!idx.includes('>Chomp ' + v + '</a>') || !idx.includes('/releases/tag/v' + v + '"')) fail('version', 'index.html footer does not show ' + v) }

// ---------- strings: one source, every key used ----------
const strSrc = read(path.join(SITE, 'src/strings.js'));
const STR = vm.runInNewContext(strSrc + ';STR');
const app = read(path.join(SITE, 'src/app.js')) + read(path.join(SITE, 'src/studio.js')) + read(path.join(SITE, 'src/layers.js')), index = read(path.join(SITE, 'index.html'));
for (const k of Object.keys(STR)) if (!new RegExp(`['"]${k}['"]|data-str="${k}"|STR\\.${k}\\b`).test(app + index)) fail('strings', `STR.${k} is never used`);
for (const m of app.matchAll(/\bt\('(\w+)'/g)) if (!(m[1] in STR)) fail('strings', `t('${m[1]}') has no STR entry`);
for (const m of index.matchAll(/data-str="(\w+)"/g)) if (!(m[1] in STR)) fail('strings', `data-str="${m[1]}" has no STR entry`);
const allText = JSON.stringify(STR) + pages.map(read).join('') + read(path.join(SITE, 'llms.txt'));
if (/[—–]/.test(allText)) fail('copy', 'em dash or en dash in copy');

if (fails.length) { console.log(fails.join('\n')); console.log(`\n${fails.length} problem(s)`); process.exit(1) }
console.log('check: all good');
