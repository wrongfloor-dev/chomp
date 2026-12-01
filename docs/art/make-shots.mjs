// README screenshots for Chomp: the simple result (Chomp Trim) and the Studio, in real Chrome with a sound made here.
// Usage: node docs/art/make-shots.mjs   (CHROME=<path> for another browser). Writes docs/art/trim.png, studio.png and layers.png.
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { spawn } from 'node:child_process';
import { createRequire } from 'node:module';
import { serve, SITE } from '../../tests/serve.mjs';
const require = createRequire(import.meta.url);
const C = require(path.join(SITE, 'src/core.js'));
const OUT = path.join(SITE, '..', 'docs', 'art'), wait = ms => new Promise(r => setTimeout(r, ms));

// six coin pickups with pauses, a bit of room tone, the last one softer (so the labels have something to say)
const sr = 48000, ms = x => Math.round(sr * x / 1000);
let seed = 5; const rnd = () => { seed = (seed * 16807) % 2147483647; return seed / 2147483647 * 2 - 1 };
const room = n => Float32Array.from({ length: n }, () => rnd() * 0.0006);
const coin = (amp, n = ms(260)) => Float32Array.from({ length: n }, (_, i) => { const t = i / sr, f = t < 0.06 ? 988 : 1319; return amp * Math.sin(2 * Math.PI * f * t) * Math.min(1, i / ms(2)) * Math.exp(-t / 0.09) });
const parts = [room(ms(500))]; [0.5, 0.42, 0.55, 0.38, 0.47, 0.12].forEach((a, k) => parts.push(coin(a), room(ms(380 + 60 * k))));
const sig = (() => { const o = new Float32Array(parts.reduce((s, p) => s + p.length, 0)); let a = 0; for (const p of parts) { o.set(p, a); a += p.length } return o })();
const TMP = fs.mkdtempSync(path.join(os.tmpdir(), 'chomp-art-')), file = path.join(TMP, 'coin pickup.wav');
fs.writeFileSync(file, C.encodeWav([sig], sr));

const CHROME = process.env.CHROME || ['C:/Program Files/Google/Chrome/Application/chrome.exe', '/Applications/Google Chrome.app/Contents/MacOS/Google Chrome', '/usr/bin/google-chrome'].find(p => fs.existsSync(p));
if (!CHROME) { console.log('No Chrome found: set CHROME'); process.exit(2) }
const { server, url: BASE } = await serve();
const port = 9800 + Math.floor(Math.random() * 100), profile = fs.mkdtempSync(path.join(os.tmpdir(), 'chomp-art-chrome-'));
const chrome = spawn(CHROME, ['--headless=new', `--remote-debugging-port=${port}`, `--user-data-dir=${profile}`, '--no-first-run', '--no-default-browser-check', '--hide-scrollbars', 'about:blank'], { stdio: 'ignore' });
let ver = null; for (let i = 0; i < 100 && !ver; i++) { try { ver = await (await fetch(`http://127.0.0.1:${port}/json/version`)).json() } catch { await wait(100) } }
const ws = new WebSocket(ver.webSocketDebuggerUrl); await new Promise(r => ws.addEventListener('open', r, { once: true }));
let id = 0; const pending = new Map();
ws.addEventListener('message', ev => { const m = JSON.parse(ev.data); if (m.id && pending.has(m.id)) { const { res, rej } = pending.get(m.id); pending.delete(m.id); m.error ? rej(new Error(m.error.message)) : res(m.result) } });
const send = (method, params = {}, sessionId) => new Promise((res, rej) => { const i = ++id; pending.set(i, { res, rej }); ws.send(JSON.stringify({ id: i, method, params, sessionId })) });
const { targetId } = await send('Target.createTarget', { url: 'about:blank' });
const { sessionId } = await send('Target.attachToTarget', { targetId, flatten: true });
const P = (m, p) => send(m, p, sessionId);
const js = async e => (await P('Runtime.evaluate', { expression: e, awaitPromise: true, returnByValue: true })).result.value;
const until = async (e, t = 8000) => { const t0 = Date.now(); while (Date.now() - t0 < t) { if (await js(e)) return true; await wait(50) } return false };
const shot = async (name, w, h) => { const { data } = await P('Page.captureScreenshot', { format: 'png', clip: { x: 0, y: 0, width: w, height: h, scale: 1 } }); fs.writeFileSync(path.join(OUT, name), Buffer.from(data, 'base64')); console.log(name) };
try {
  await P('Page.enable'); await P('Runtime.enable');
  await P('Emulation.setDeviceMetricsOverride', { width: 1280, height: 760, deviceScaleFactor: 1, mobile: false });
  await P('Emulation.setEmulatedMedia', { features: [{ name: 'prefers-color-scheme', value: 'light' }, { name: 'prefers-reduced-motion', value: 'reduce' }] });
  await P('Page.navigate', { url: BASE + '/' }); await until('document.readyState === "complete"'); await wait(300);
  const { root } = await P('DOM.getDocument'), { nodeId } = await P('DOM.querySelector', { nodeId: root.nodeId, selector: '#fileInput' });
  await P('DOM.setFileInputFiles', { nodeId, files: [file] });
  await until('document.querySelectorAll("#pieces .piece").length === 6');
  await js('document.querySelector("#toast").classList.remove("on"); document.activeElement && document.activeElement.blur()'); await wait(400);
  await shot('trim.png', 1280, 720);
  await js('document.querySelector("#toStudio").click()'); await until('!document.querySelector("#studio").hidden');
  // tracks: coin 1 and coin 3 one after another on track 1, then coin 3 moved to a new track 60 ms in, softer
  const mouse = (type, x, y) => P('Input.dispatchMouseEvent', { type, x, y, button: 'left', buttons: type === 'mouseReleased' ? 0 : 1, clickCount: 1 });
  await js('document.querySelectorAll("#layBin .bin-add")[0].click(); document.querySelectorAll("#layBin .bin-add")[2].click()'); await wait(200);
  { const g = await js(`(() => { const r = document.querySelector("#layCv").getBoundingClientRect(), L = [...document.querySelectorAll("#layBin .bin-len")].map(e => parseFloat(e.textContent));
      const tot = L[0] + L[2], X = s => r.left + s / (tot * 1.15) * r.width; return { x0: X(L[0] + L[2] / 2), x1: X(0.06 + L[2] / 2), y0: r.top + 22 + 32, y1: r.top + 22 + 64 + 32 } })()`);
    await mouse('mousePressed', g.x0, g.y0); for (let k = 1; k <= 8; k++) await mouse('mouseMoved', g.x0 + (g.x1 - g.x0) * k / 8, g.y0 + (g.y1 - g.y0) * k / 8); await mouse('mouseReleased', g.x1, g.y1) }
  await js(`(() => { const r = document.querySelectorAll("#layHeads input[type=range]")[1]; r.value = -6; r.dispatchEvent(new Event("input", { bubbles: true }));
    document.querySelectorAll("#layBin .bin-item")[2].click();
    document.body.dispatchEvent(new PointerEvent("pointerdown", { bubbles: true })); document.querySelector("#sDone").textContent = "";
    document.querySelector("#toast").classList.remove("on"); document.activeElement && document.activeElement.blur() })()`);
  await wait(500);
  await shot('studio.png', 1280, 760);
  { const r = await js('(() => { const b = document.querySelector("#layers").getBoundingClientRect(); return { y: b.top + scrollY, h: b.height } })()');
    const { data } = await P('Page.captureScreenshot', { format: 'png', captureBeyondViewport: true, clip: { x: 0, y: r.y, width: 1280, height: Math.ceil(r.h), scale: 1 } });
    fs.writeFileSync(path.join(OUT, 'layers.png'), Buffer.from(data, 'base64')); console.log('layers.png') }
} finally { chrome.kill(); server.close(); fs.rmSync(TMP, { recursive: true, force: true }); try { fs.rmSync(profile, { recursive: true, force: true }) } catch { } }
process.exit(0);
