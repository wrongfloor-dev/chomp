// Browser test in real Chrome over the DevTools protocol (no dependencies: Node 22+ has WebSocket).
// Serves site/ with the headers from _headers (CSP enforced), loads test sounds made here, checks the start screen, the simple result and the Studio,
// download contents, keyboard, 360 px, and that no request leaves the page after it has loaded.
// Run: node tests/browser.mjs [--shots <dir>]    CHROME=<path to chrome> to use another browser.
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { spawn } from 'node:child_process';
import { createRequire } from 'node:module';
import { serve, SITE, counted } from './serve.mjs';
const require = createRequire(import.meta.url);
const C = require(path.join(SITE, 'src/core.js'));

const shotsAt = process.argv.indexOf('--shots'), SHOTS = shotsAt > 0 ? path.resolve(process.argv[shotsAt + 1]) : null;
if (SHOTS) fs.mkdirSync(SHOTS, { recursive: true });
let problems = 0;
const check = (what, ok, msg) => { if (!ok) { problems++; console.log(`FAIL [${what}] ${msg || ''}`) } else console.log(`ok   [${what}]`) };
const wait = ms => new Promise(r => setTimeout(r, ms));

// ---------- test sounds (made here) ----------
const TMP = fs.mkdtempSync(path.join(os.tmpdir(), 'chomp-test-'));
let seed = 3; const rnd = () => { seed = (seed * 16807) % 2147483647; return seed / 2147483647 * 2 - 1 };
const sr = 44100, ms = x => Math.round(sr * x / 1000);
const room = n => Float32Array.from({ length: n }, () => rnd() * 0.0004);
const zap = n => Float32Array.from({ length: n }, (_, i) => 0.5 * Math.sin(2 * Math.PI * (900 - 600 * i / n) * i / sr) * Math.exp(-i / (n / 3)));
const hit = n => Float32Array.from({ length: n }, (_, i) => rnd() * 0.6 * Math.exp(-i / ms(40)));
const cat = parts => { const o = new Float32Array(parts.reduce((s, p) => s + p.length, 0)); let a = 0; for (const p of parts) { o.set(p, a); a += p.length } return o };
const write = (name, chs, rate = sr) => { const f = path.join(TMP, name); fs.writeFileSync(f, C.encodeWav(chs, rate)); return f };
const oneFile = write('laser zap.wav', [cat([room(ms(700)), zap(ms(350)), room(ms(900))])]);
const takeParts = [room(ms(400))]; for (let k = 0; k < 5; k++) takeParts.push(hit(ms(200)), room(ms(450)));
const take = cat(takeParts), takeFile = write('footsteps.wav', [take, take.map(v => v * 0.8)], 48000);
const badFile = path.join(TMP, 'broken.wav'); fs.writeFileSync(badFile, Buffer.from('RIFF....WAVEfmt nothing useful here at all'));
const quietFile = write('quiet.wav', [room(sr)]);
const doorMono = cat([room(ms(300)), zap(ms(400)), room(ms(300))]), doorFile = write('door creak.wav', [doorMono, doorMono.slice()]);
const zipNames = async (ext = '.zip') => { const z = await lastDownload(ext); if (!z) return { z, files: null }; const files = C.readZip(new Uint8Array(fs.readFileSync(z))); fs.unlinkSync(z); return { z, files } };

// ---------- Chrome ----------
const CHROME = process.env.CHROME || ['C:/Program Files/Google/Chrome/Application/chrome.exe', '/Applications/Google Chrome.app/Contents/MacOS/Google Chrome', '/usr/bin/google-chrome'].find(p => fs.existsSync(p));
if (!CHROME) { console.log('No Chrome found: set CHROME'); process.exit(2) }
const { server, url: BASE } = await serve();
const profile = fs.mkdtempSync(path.join(os.tmpdir(), 'chomp-chrome-')), dl = path.join(TMP, 'downloads'); fs.mkdirSync(dl);
const port = 9300 + Math.floor(Math.random() * 500);
const chrome = spawn(CHROME, ['--headless=new', `--remote-debugging-port=${port}`, `--user-data-dir=${profile}`, '--no-first-run', '--no-default-browser-check', '--autoplay-policy=no-user-gesture-required', '--use-fake-device-for-media-stream', '--use-fake-ui-for-media-stream', 'about:blank'], { stdio: 'ignore' });
let ver = null; for (let i = 0; i < 100 && !ver; i++) { try { ver = await (await fetch(`http://127.0.0.1:${port}/json/version`)).json() } catch { await wait(100) } }
if (!ver) { console.log('Chrome did not start'); process.exit(2) }

// one websocket to the browser, sessions per page (flatten)
const ws = new WebSocket(ver.webSocketDebuggerUrl); await new Promise(r => ws.addEventListener('open', r, { once: true }));
let id = 0; const pending = new Map(), listeners = [];
ws.addEventListener('message', ev => { const m = JSON.parse(ev.data); if (m.id && pending.has(m.id)) { const { res, rej } = pending.get(m.id); pending.delete(m.id); m.error ? rej(new Error(m.error.message)) : res(m.result) } else listeners.forEach(f => f(m)) });
const send = (method, params = {}, sessionId) => new Promise((res, rej) => { const i = ++id; pending.set(i, { res, rej }); ws.send(JSON.stringify({ id: i, method, params, sessionId })) });
const { targetId } = await send('Target.createTarget', { url: 'about:blank' });
const { sessionId: S } = await send('Target.attachToTarget', { targetId, flatten: true });
const P = (m, p) => send(m, p, S);
const logs = [], requests = [], dialogs = [];
listeners.push(m => {
  if (m.sessionId !== S) return;
  if (m.method === 'Runtime.exceptionThrown') logs.push('exception: ' + (m.params.exceptionDetails.exception?.description || m.params.exceptionDetails.text));
  if (m.method === 'Runtime.consoleAPICalled' && ['error', 'warning'].includes(m.params.type)) logs.push(m.params.type + ': ' + m.params.args.map(a => a.value ?? a.description).join(' '));
  if (m.method === 'Log.entryAdded' && ['error', 'warning'].includes(m.params.entry.level)) logs.push('log: ' + m.params.entry.text);
  // the leave-page question: note it and leave, like a user who confirms
  if (m.method === 'Page.javascriptDialogOpening') { dialogs.push(m.params.type); P('Page.handleJavaScriptDialog', { accept: true }) }
  if (m.method === 'Network.requestWillBeSent') requests.push({ url: m.params.request.url, method: m.params.request.method, t: Date.now() });
});
await P('Page.enable'); await P('Runtime.enable'); await P('Log.enable'); await P('Network.enable'); await P('DOM.enable');
await send('Browser.setDownloadBehavior', { behavior: 'allow', downloadPath: dl, eventsEnabled: true });
const js = async (expr) => { const r = await P('Runtime.evaluate', { expression: expr, awaitPromise: true, returnByValue: true }); if (r.exceptionDetails) throw new Error(r.exceptionDetails.exception?.description || r.exceptionDetails.text); return r.result.value };
const until = async (expr, ms = 8000) => { const t0 = Date.now(); while (Date.now() - t0 < ms) { if (await js(expr)) return true; await wait(50) } return false };
const size = (w, h = 900) => P('Emulation.setDeviceMetricsOverride', { width: w, height: h, deviceScaleFactor: 1, mobile: w < 500 });
const shot = async name => { if (!SHOTS) return; const { data } = await P('Page.captureScreenshot', { format: 'png' }); fs.writeFileSync(path.join(SHOTS, name + '.png'), Buffer.from(data, 'base64')) };
const setFiles = async (sel, files) => { const { root } = await P('DOM.getDocument'); const { nodeId } = await P('DOM.querySelector', { nodeId: root.nodeId, selector: sel }); await P('DOM.setFileInputFiles', { nodeId, files }) };
const key = async (k, mods = 0) => { const code = { d: 'KeyD', g: 'KeyG', j: 'KeyJ', ' ': 'Space', ArrowRight: 'ArrowRight', ArrowLeft: 'ArrowLeft', Tab: 'Tab', Delete: 'Delete', Escape: 'Escape', s: 'KeyS', z: 'KeyZ' }[k] || k; const vk = { d: 68, g: 71, j: 74, ' ': 32, ArrowRight: 39, ArrowLeft: 37, Tab: 9, Delete: 46, Escape: 27, s: 83, z: 90 }[k];
  await P('Input.dispatchKeyEvent', { type: 'keyDown', key: k, code, modifiers: mods, windowsVirtualKeyCode: vk, text: k === ' ' ? ' ' : undefined }); await P('Input.dispatchKeyEvent', { type: 'keyUp', key: k, code, modifiers: mods, windowsVirtualKeyCode: vk }) };
const lastDownload = async (ext) => { for (let i = 0; i < 100; i++) { const f = fs.readdirSync(dl).filter(n => n.endsWith(ext)); if (f.length) { await wait(200); return path.join(dl, f[f.length - 1]) } await wait(100) } return null };

const q = s => `document.querySelector(${JSON.stringify(s)})`;
const val = id => js(`+${q('#' + id)}.value`);
const cards = () => js('document.querySelectorAll("#pieces .piece").length');
const studioOpen = () => js(`!${q('#studio')}.hidden && document.body.classList.contains("in-studio")`);
const setRange = (id, v) => js(`(() => { const r = ${q('#' + id)}; r.value = ${v}; r.dispatchEvent(new Event("input", { bubbles: true })); r.dispatchEvent(new Event("change", { bubbles: true })) })()`);
const setNum = (id, v) => js(`(() => { const r = ${q('#' + id)}; r.value = ${v}; r.dispatchEvent(new Event("change", { bubbles: true })) })()`);
// the timeline: a freshly opened Studio shows the whole file, so a time maps straight onto the width
const tlBox = () => js(`(() => { const r = ${q('#tl')}.getBoundingClientRect(); return { x: r.left, y: r.top, w: r.width, h: r.height } })()`);
const mouse = (type, x, y) => P('Input.dispatchMouseEvent', { type, x, y, button: 'left', buttons: type === 'mouseReleased' ? 0 : 1, clickCount: 1 });
const drag = async (x0, x1, y) => { await mouse('mousePressed', x0, y); for (let k = 1; k <= 6; k++) await mouse('mouseMoved', x0 + (x1 - x0) * k / 6, y); await mouse('mouseReleased', x1, y) };
const click = async (x, y) => { await mouse('mousePressed', x, y); await mouse('mouseReleased', x, y) };
const blurKey = async k => { await js('document.activeElement && document.activeElement.blur()'); await key(k) };

try {
  // ---------- empty screen ----------
  await size(1280);
  await P('Emulation.setEmulatedMedia', { features: [{ name: 'prefers-color-scheme', value: 'light' }] });
  await P('Page.navigate', { url: BASE + '/' }); await until('document.readyState === "complete"');
  await wait(300);
  check('empty: title and both buttons', await js(`!!document.querySelector("h1#tagline").textContent && !!${q('#fileInput')} && ${q('#openStudio')}.textContent.trim() === "Edit by hand in the Studio"`));
  check('empty: critter drawn', await js('document.querySelectorAll("[data-critter] .c-body").length >= 2'));
  check('empty: dashed drop box with drag line', await js('getComputedStyle(document.querySelector(".dropzone")).borderTopStyle === "dashed" && getComputedStyle(document.querySelector(".drop-or")).display !== "none"'));
  await shot('1-empty-1280');
  const loadedAt = Date.now();

  // ---------- the Studio on its own: no file first ----------
  await js(`${q('#openStudio')}.click()`);
  check('studio on its own: opens empty over the whole window', await until(`${q('#studio')}.classList.contains("is-empty") && ${q('#playBtn')}.disabled && ${q('#fadeIn')}.disabled && !${q('#sGrid')}.hidden`) && await studioOpen() && await js(`location.hash === "#studio" && ${q('#studio')}.getBoundingClientRect().width === document.documentElement.clientWidth && ${q('.top')}.offsetParent === null`));
  await shot('1a-studio-empty-1280');
  await key('Escape');
  check('empty studio: Escape goes back to the start', await until(`!${q('#empty')}.hidden`) && !(await studioOpen()) && await js('location.hash === ""'));
  await js('location.hash = "#studio"');
  check('the address #studio opens the Studio', await until(`${q('#studio')}.classList.contains("is-empty") && ${q('#playBtn')}.disabled && ${q('#fadeIn')}.disabled && !${q('#sGrid')}.hidden`) && await studioOpen());
  await setFiles('#fileInput3', [oneFile]);
  check('studio on its own: a file opens as one block over the whole file', await until(`${q('#sTitle')}.textContent === "laser zap.wav" && !${q('#playBtn')}.disabled`) && await val('clipStart') === 0 && Math.abs(await val('clipEnd') - 1.95) < 0.002, `${await val('clipStart')} → ${await val('clipEnd')}`);
  check('studio: overview bar shown without zoom', await js(`!${q('#overview')}.hidden && ${q('#overview')}.getBoundingClientRect().height > 20`));
  await shot('1b-studio-whole-1280');
  await js(`${q('#sBack')}.click()`);
  check('back: the simple result with 1 sound', await until(`!${q('#result')}.hidden`) && !(await studioOpen()) && await cards() === 1);

  // ---------- Chomp Trim: one sound, simple result ----------
  await setFiles('#fileInput2', [oneFile]);
  check('trim: one card, trimmed', await until(`${q('#resSub')}.textContent === "1 sound" && document.querySelectorAll("#pieces .piece").length === 1 && /0\\.[34]\\d\\d s/.test(${q('#pieces .dur')}.textContent)`));
  check('trim: title and download label', await js(`${q('#resTitle')}.textContent === "laser zap.wav" && ${q('#download')}.textContent === "Download WAV"`));
  await wait(200); await shot('2-one-1280');
  // a card plays
  await js(`${q('#pieces .pplay')}.click()`);
  check('card: plays', await until(`${q('#pieces .piece')}.classList.contains("playing")`, 2000));
  await js(`${q('#pieces .pplay')}.click()`);
  check('card: stops', await until(`!${q('#pieces .piece')}.classList.contains("playing")`, 2000));
  await js(`${q('#download')}.click()`);
  const w1 = await lastDownload('.wav');
  check('download: laser zap.wav', w1 && path.basename(w1) === 'laser zap.wav', w1);
  if (w1) {
    const r = C.readWav(new Uint8Array(fs.readFileSync(w1)));
    check('download: valid WAV, sample rate kept', r && r.sr === sr && r.chs.length === 1, r && `${r.sr} ${r.chs.length}`);
    if (r) {
      const dur = r.chs[0].length / sr; check('download: trimmed (about 0.35–0.45 s of 1.95 s)', dur > 0.3 && dur < 0.5, dur.toFixed(3));
      const lufs = C.levelOf(r.chs, sr, 'fx'), pk = 20 * Math.log10(C.peakOf(r.chs));
      check('download: effects at -20 LUFS (loudest 400 ms) or peak-limited, peak ≤ -1 dBFS', pk <= -0.99 && (Math.abs(lufs + 20) < 0.6 || lufs < -20), `${lufs.toFixed(2)} LUFS, ${pk.toFixed(2)} dBFS`);
      check('download: starts and ends silent (fades)', Math.abs(r.chs[0][0]) < 1e-3 && Math.abs(r.chs[0][r.chs[0].length - 1]) < 1e-3);
    }
  }
  check('download: done message', await js(`${q('#done')}.textContent.startsWith("Downloaded laser zap.wav")`));

  // ---------- Open in Studio from the result ----------
  await js(`${q('#toStudio')}.click()`);
  check('studio: opens at the sound with the defaults', await until(`${q('#clipPos')}.textContent === "Sound 1 of 1"`) && await studioOpen() && await js(`${q('#fadeInV')}.textContent === "${C.FADE_IN_MS} ms" && ${q('#fadeOutV')}.textContent === "${C.FADE_OUT_MS} ms" && ${q('#levelMatch')}.checked && ${q('#clipName')}.value === "laser zap"`));
  check('studio: panel right of the timeline', await js(`${q('#insp')}.getBoundingClientRect().left >= ${q('#tl')}.getBoundingClientRect().right - 2`));
  const s0 = await val('clipStart');
  await setNum('clipStart', (s0 + 0.05).toFixed(3));
  check('start: a typed value moves the edge', Math.abs(await val('clipStart') - s0 - 0.05) < 0.0015, `${s0} → ${await val('clipStart')}`);
  await js(`${q('#undoBtn')}.click()`);
  check('undo: start back', Math.abs(await val('clipStart') - s0) < 0.0015);
  await blurKey(' ');
  check('space: plays', await until(`${q('#playBtn')}.classList.contains("on")`, 2000));
  await key(' ');
  check('space: stops', await until(`!${q('#playBtn')}.classList.contains("on")`, 2000));
  await key('Escape');
  check('Escape: first clears the selection', await js(`!${q('#inspEmpty')}.hidden`) && await studioOpen());
  await key('Escape');
  check('Escape: then back to the result', await until(`!${q('#result')}.hidden`) && !(await studioOpen()));

  // ---------- a broken file keeps the result ----------
  await setFiles('#fileInput2', [badFile]);
  check('error: message', await until(`${q('#done')}.classList.contains("err") && /can.t read broken.wav/.test(${q('#done')}.textContent)`));
  check('error: previous result stays', await js(`${q('#resTitle')}.textContent === "laser zap.wav" && !${q('#result')}.hidden`));
  await setFiles('#fileInput2', [quietFile]);
  check('error: silent file', await until(`/quiet.wav is silent all the way through/.test(${q('#done')}.textContent)`));

  // ---------- a take with pauses: five cards ----------
  await setFiles('#fileInput2', [takeFile]);
  check('take: 5 cards', await until(`${q('#resSub')}.textContent === "5 sounds" && document.querySelectorAll("#pieces .piece").length === 5`));
  check('take: label', await js(`${q('#download')}.textContent === "Download all 5 WAVs (.zip)"`));
  await wait(200); await shot('3-list-1280');
  // remove the third card with the keyboard, then undo from the toast
  await js('document.querySelectorAll("#pieces .open")[2].focus()'); await key('Delete');
  check('remove: 4 left', await until('document.querySelectorAll("#pieces .piece").length === 4'));
  check('remove: toast with undo', await js(`${q('#toast')}.classList.contains("on") && !${q('#toastBtn')}.hidden`));
  await js(`${q('#toastBtn')}.click()`);
  check('undo: 5 again', await until('document.querySelectorAll("#pieces .piece").length === 5'));

  // ---------- the card opens the Studio at that sound ----------
  await js('document.querySelectorAll("#pieces .open")[2].click()');
  check('card → studio: sound 3 of 5', await until(`${q('#clipPos')}.textContent === "Sound 3 of 5"`) && await studioOpen());
  await wait(300); await shot('3b-studio-take-1280');
  const len = take.length / 48000, B = await tlBox(), X = s => B.x + s / len * B.w, midY = B.y + B.h * 0.6;
  const c3 = [await val('clipStart'), await val('clipEnd')];
  await js(`${q('#prevBtn')}.click()`);
  await click(X((c3[0] + c3[1]) / 2), midY);
  check('select: clicking a block selects it', await until(`${q('#clipPos')}.textContent === "Sound 3 of 5"`, 1000));
  await drag(X(c3[1]), X(c3[1] + 0.05), midY);
  check('drag: end edge moves', Math.abs(await val('clipEnd') - c3[1] - 0.05) < 0.01, `${c3[1]} → ${await val('clipEnd')}`);
  // the playhead line can be dragged, also across a block
  const ph = await js(`(() => { const [m, s] = ${q('#clock')}.textContent.split(':'); return +m * 60 + +s })()`);
  await drag(X(ph), X(ph + 0.4), B.y + B.h * 0.35);
  const ph2 = await js(`(() => { const [m, s] = ${q('#clock')}.textContent.split(':'); return +m * 60 + +s })()`);
  check('playhead: the line can be dragged', Math.abs(ph2 - ph - 0.4) < 0.02, `${ph} → ${ph2}`);
  // drag the block itself: it moves and keeps its length
  const m0 = [await val('clipStart'), await val('clipEnd')], mid = (m0[0] + m0[1]) / 2;
  await drag(X(mid), X(mid + 0.03), midY);
  const m1 = [await val('clipStart'), await val('clipEnd')];
  check('move: the block moves, length kept', Math.abs(m1[0] - m0[0] - 0.03) < 0.01 && Math.abs((m1[1] - m1[0]) - (m0[1] - m0[0])) < 0.002, `${m0.join('–')} → ${m1.join('–')}`);
  await setRange('fadeIn', 40); await setRange('fadeOut', 120);
  check('fades: panel shows 40 and 120 ms', await js(`${q('#fadeInV')}.textContent === "40 ms" && ${q('#fadeOutV')}.textContent === "120 ms"`));
  await js(`(() => { const n = ${q('#clipName')}; n.value = "step heavy"; n.dispatchEvent(new Event("change", { bubbles: true })) })()`);
  await wait(200); await shot('4-edited-1280');
  // remove sound 2 with Delete, undo from the toast
  await js(`${q('#prevBtn')}.click()`); await blurKey('Delete');
  check('studio remove: 4 left', await until(`${q('#sSub')}.textContent === "4 sounds"`));
  await js(`${q('#toastBtn')}.click()`);
  check('studio undo: 5 again', await until(`${q('#sSub')}.textContent === "5 sounds"`));
  // split sound 1 in the middle
  await js(`${q('#prevBtn')}.click()`);
  const c1 = [await val('clipStart'), await val('clipEnd')], cutAt = (c1[0] + c1[1]) / 2;
  await click(X(cutAt), midY);
  await key('s');
  check('split: 6 sounds', await until(`${q('#sSub')}.textContent === "6 sounds"`, 1000));
  check('split: first part ends at the playhead', Math.abs(await val('clipEnd') - cutAt) < 0.01, `${await val('clipEnd')} vs ${cutAt}`);
  await js(`${q('#undoBtn')}.click()`);
  check('split: undo gives 5', await until(`${q('#sSub')}.textContent === "5 sounds"`));
  // split again, then join the two halves back into one
  await key('s'); await until(`${q('#sSub')}.textContent === "6 sounds"`, 1000);
  await blurKey('j');
  check('join: 5 sounds, one block over both halves', await until(`${q('#sSub')}.textContent === "5 sounds"`, 1000) && Math.abs(await val('clipStart') - c1[0]) < 0.002 && Math.abs(await val('clipEnd') - c1[1]) < 0.002, `${await val('clipStart')}–${await val('clipEnd')}`);
  await js(`${q('#undoBtn')}.click()`);
  check('join: undo splits again', await until(`${q('#sSub')}.textContent === "6 sounds"`));
  await js(`${q('#undoBtn')}.click()`); await until(`${q('#sSub')}.textContent === "5 sounds"`);
  // drag across the silence after the last sound: a new block
  for (let k = 0; k < 5; k++) await js(`${q('#nextBtn')}.click()`);
  const last = await val('clipEnd');
  await drag(X(last + 0.05), X(Math.min(len - 0.01, last + 0.2)), midY);
  check('new: dragging across silence adds a sound', await until(`${q('#sSub')}.textContent === "6 sounds"`, 1000) && await js(`${q('#clipPos')}.textContent === "Sound 6 of 6"`));
  await blurKey('Delete'); await until(`${q('#sSub')}.textContent === "5 sounds"`);
  // zoom: the layout stays put, the overview shows the part you see
  await js(`${q('#prevBtn')}.click()`);
  const tlTop = await js(`${q('#tl')}.getBoundingClientRect().top`);
  await blurKey('z');
  check('zoom: zoomed in, timeline does not move', await until(`${q('#tl')}.dataset.zoomed === "true"`, 1000) && await js(`${q('#tl')}.getBoundingClientRect().top`) === tlTop);
  await wait(200); await shot('5-zoomed-1280');
  await wait(500);   // the cuts so far are remembered (0.4 s after a change)
  { const b = await tlBox(), x = b.x + b.w / 2, y = b.y + 5;
    await click(x, y); const t1 = await (async () => js(`(() => { const [m, s] = ${q('#clock')}.textContent.split(':'); return +m * 60 + +s })()`))();
    await mouse('mousePressed', x, y); for (let k = 1; k <= 6; k++) await mouse('mouseMoved', x - k * 20, y); await mouse('mouseReleased', x - 120, y);
    await click(x, y); const t2 = await (async () => js(`(() => { const [m, s] = ${q('#clock')}.textContent.split(':'); return +m * 60 + +s })()`))();
    check('pan: zoomed in, dragging the ruler moves along', t2 > t1 + 0.01, `${t1} → ${t2}`) }
  await key('z');
  check('zoom: back to the whole file', await until(`${q('#tl')}.dataset.zoomed === "false"`, 1000));
  // download from the Studio
  await js(`${q('#sDownload')}.click()`);
  const z = await lastDownload('.zip');
  check('zip: footsteps.zip', z && path.basename(z) === 'footsteps.zip', z);
  if (z) {
    const files = C.readZip(new Uint8Array(fs.readFileSync(z))), names = files ? Object.keys(files) : [];
    check('zip: names (a typed name wins)', names.join(',') === 'footsteps_01.wav,footsteps_02.wav,step heavy.wav,footsteps_04.wav,footsteps_05.wav', names.join(','));
    const w = files && C.readWav(files['step heavy.wav']);
    check('zip: stereo 48 kHz kept', w && w.sr === 48000 && w.chs.length === 2, w && `${w.sr} ${w.chs.length}`);
    if (w) check('zip: sound 3 has the dragged length', Math.abs(w.chs[0].length / 48000 - (c3[1] + 0.05 - c3[0])) < 0.012, (w.chs[0].length / 48000).toFixed(3));
  }
  // snap: an end edge dragged near the playhead lands on it
  { const e0 = await val('clipEnd'); await click(X(e0 + 0.03), B.y + 5); const p = await (async () => js(`(() => { const [m, s] = ${q('#clock')}.textContent.split(':'); return +m * 60 + +s })()`))();
    await drag(X(e0), X(p) + 5, midY);
    check('snap: an edge dragged near the playhead lands on it', Math.abs(await val('clipEnd') - p) < 0.0015, `${p} vs ${await val('clipEnd')}`); }
  await js(`${q('#levelOriginal')}.click()`);
  check('level: original chosen', await js(`${q('#levelOriginal')}.checked && /Measured/.test(${q('#loudNow')}.textContent)`));
  // Space with the focus on a slider still plays, from the playhead
  await js(`${q('#prevBtn')}.click()`); await js(`${q('#prevBtn')}.click()`);
  const p1 = [await val('clipStart'), await val('clipEnd')], at = p1[0] + (p1[1] - p1[0]) * 0.6;
  await click(X(at), midY);
  await js(`${q('#fadeIn')}.focus()`); await key(' ');
  check('space on a slider: plays', await until(`${q('#playBtn')}.classList.contains("on")`, 2000));
  const clock = await js(`(() => { const [m, s] = ${q('#clock')}.textContent.split(':'); return +m * 60 + +s })()`);
  check('space: plays from the playhead', clock >= at - 0.01 && clock < p1[1] + 0.01, `${clock} vs ${at.toFixed(3)}`);
  await key(' ');
  check('space on a slider: stops', await until(`!${q('#playBtn')}.classList.contains("on")`, 2000));
  check('shortcut row shown', await js(`getComputedStyle(${q('.keys')}).display !== "none" && /Space/.test(${q('.keys')}.textContent)`));
  // back: the result shows the changes
  await js(`${q('#sBack')}.click()`);
  check('back: result shows the edits', await until(`!${q('#result')}.hidden`) && await js('[...document.querySelectorAll("#pieces .name")].some(n => n.textContent === "step heavy.wav")'));
  // ---------- the sound type sets the loudness ----------
  const pick = (name, v) => js(`(() => { const s = document.querySelector("select[name=${name}]"); s.value = "${v}"; s.dispatchEvent(new Event("change", { bubbles: true })) })()`);
  check('kind: effects by default, five types', await js('document.querySelector("select[name=kindR]").value === "fx" && document.querySelector("select[name=kindR]").options.length === 5'));
  await pick('kindR', 'voice');
  await js(`${q('#toStudio')}.click()`);
  check('kind: voice carries into the Studio at -16', await until('document.querySelector("select[name=kindS]").value === "voice"') && await js(`${q('#levelMatchL')}.textContent === "Match −16 LUFS"`), await js(`${q('#levelMatchL')}.textContent`));
  await pick('kindS', 'music');
  check('kind: music at -20', await js(`${q('#levelMatchL')}.textContent === "Match −20 LUFS"`));
  await pick('kindS', 'custom');
  check('kind: custom shows its field', await js('!document.querySelector("input[name=kindSLufs]").closest("label").hidden'));
  await js('(() => { const i = document.querySelector("input[name=kindSLufs]"); i.value = "-28"; i.dispatchEvent(new Event("change", { bubbles: true })) })()');
  check('kind: custom -28 used and shown on both screens', await js(`${q('#levelMatchL')}.textContent === "Match −28 LUFS" && document.querySelector("input[name=kindRLufs]").value === "-28"`));
  await js('(() => { const i = document.querySelector("input[name=kindSLufs]"); i.value = "5"; i.dispatchEvent(new Event("change", { bubbles: true })) })()');
  check('kind: custom kept at -6 or lower', await js(`${q('#levelMatchL')}.textContent === "Match −6 LUFS"`));
  await wait(200); await shot('13-kind-custom-1280');
  await pick('kindS', 'fx');
  check('kind: back to effects at -20, field hidden', await js(`${q('#levelMatchL')}.textContent === "Match −20 LUFS" && document.querySelector("input[name=kindSLufs]").closest("label").hidden`));
  await js(`${q('#sBack')}.click()`); await until(`!${q('#result')}.hidden`);

  // ---------- the same file again: Chomp remembers the cuts ----------
  for (const n of fs.readdirSync(dl)) fs.unlinkSync(path.join(dl, n));
  await setFiles('#fileInput2', [takeFile]);
  check('remember: same file opens the way you left it', await until(`/the way you left it/.test(${q('#toastMsg')}.textContent)`) && await js('[...document.querySelectorAll("#pieces .name")].some(n => n.textContent === "step heavy.wav")') && await js('document.querySelector("#toastMsg b") && document.querySelector("#toastMsg b").textContent === "footsteps.wav"'));
  await js(`${q('#toastClose')}.click()`);
  check('toast: the close button hides it', await until(`!${q('#toast')}.classList.contains('on')`, 1000));
  await js(`${q('#pieces .piece .x')}.click()`);
  check('toast: shows again after a removal', await until(`${q('#toast')}.classList.contains('on')`, 1000));
  await js('document.activeElement && document.activeElement.blur()'); await key('Escape');
  check('toast: Esc hides it', await until(`!${q('#toast')}.classList.contains('on')`, 1000));
  await js(`${q('#undoBtn')}.click()`); // undo the removal
  check('remember: card labels render', await js('document.querySelectorAll("#pieces .piece .labels").length === document.querySelectorAll("#pieces .piece").length'));

  // ---------- more ways to save: Godot set and audio sprite ----------
  await js(`${q('#moreBtn')}.click()`);
  check('menu: opens', await until(`${q('#exportMenu')}.matches(":popover-open")`));
  await js(`${q('#optGodot')}.click()`);
  await js(`${q('#exportMenu')}.hidePopover()`); await js(`${q('#download')}.click()`);
  { const { files } = await zipNames(); const names = files ? Object.keys(files) : [];
    check('godot: footsteps.tres in the zip', names.includes('footsteps.tres') && /streams_count = 5/.test(new TextDecoder().decode(files['footsteps.tres'])) && /path="step heavy.wav"/.test(new TextDecoder().decode(files['footsteps.tres'])), names.join(',')) }
  await js(`${q('#moreBtn')}.click()`); await js(`${q('#spriteBtn')}.click()`);
  { const { z, files } = await zipNames(); const names = files ? Object.keys(files) : [];
    const map = files && files['footsteps-sprite.json'] && JSON.parse(new TextDecoder().decode(files['footsteps-sprite.json']));
    const w = files && files['footsteps-sprite.wav'] && C.readWav(files['footsteps-sprite.wav']);
    check('sprite: wav plus json with 5 sounds', z && path.basename(z) === 'footsteps-sprite.zip' && map && Object.keys(map.sprite).length === 5 && map.src[0] === 'footsteps-sprite.wav' && map.resources[0] === 'footsteps-sprite.wav' && Object.values(map.spritemap).every((m, i) => Math.abs(m.end - m.start - Object.values(map.sprite)[i][1] / 1000) < 1e-9) && w && w.sr === 48000, names.join(',')) }
  await js(`${q('#moreBtn')}.click()`); await js(`${q('#mp3Btn')}.click()`);
  { const zf = await lastDownload('-mp3.zip'), files = zf && C.readZip(new Uint8Array(fs.readFileSync(zf))), names = files ? Object.keys(files) : [];
    check('mp3: a zip with 5 MP3s', names.length === 5 && names.every(n => n.endsWith('.mp3')) && names.every(n => files[n][0] === 0xff && (files[n][1] & 0xe0) === 0xe0), names.join(','));
    for (let i = 0; i < 30 && !counted.some(d => d.blobs[0] === 'mp3'); i++) await wait(100);
    check('mp3: counted', counted.some(d => d.blobs[0] === 'mp3' && d.doubles[0] === 5), JSON.stringify(counted.slice(-2)));
    if (zf) fs.unlinkSync(zf) }
  await js(`${q('#moreBtn')}.click()`); await js(`${q('#optGodot')}.click()`); await js(`${q('#exportMenu')}.hidePopover()`);

  // ---------- Studio: play as in the game, names from a script, loop, rumble ----------
  await js(`${q('#toStudio')}.click()`); await until(`!${q('#studio')}.hidden`);
  await js('document.activeElement && document.activeElement.blur()'); await key('g');
  check('game: plays at random', await until(`${q('#gameBtn')}.getAttribute("aria-pressed") === "true" && ${q('#playBtn')}.classList.contains("on")`, 2000));
  await key('g');
  check('game: G stops it', await until(`${q('#gameBtn')}.getAttribute("aria-pressed") === "false"`, 2000));
  await js(`${q('#linesBtn')}.click()`);
  await js(`(() => { const t = ${q('#linesText')}; t.value = "Hey, you there!\\nOver here.\\nRun!\\nGot it.\\nBye now.\\nOne too many."; t.dispatchEvent(new Event("input", { bubbles: true })) })()`);
  check('lines: counts lines against sounds', await js(`/6 lines, 5 sounds: the last 1 lines have no sound/.test(${q('#linesCount')}.textContent)`), await js(`${q('#linesCount')}.textContent`));
  await js(`${q('#linesApply')}.click()`);
  check('lines: sound 1 is named from line 1', await until(`${q('#clipName')}.value === "hey_you_there"`, 1000), await js(`${q('#clipName')}.value`));
  await js(`${q('#optLoop')}.click()`);
  check('loop: fades off while looping', await js(`${q('#optLoop')}.checked && ${q('#fadeIn')}.disabled`));
  await js(`${q('#optRumble')}.click()`);
  await wait(200); await shot('12-options-1280');
  await js(`${q('#sDownload')}.click()`);
  { const { files } = await zipNames(); const names = files ? Object.keys(files) : [];
    const csv = files && files['lines.csv'] && new TextDecoder().decode(files['lines.csv']), w = files && files['hey_you_there.wav'];
    check('lines: names and lines.csv in the zip', names.slice(0, 5).join(',') === 'hey_you_there.wav,over_here.wav,run.wav,got_it.wav,bye_now.wav' && /"hey_you_there.wav","Hey, you there!"/.test(csv || ''), names.join(','));
    check('loop: loop points in the WAV', w && new TextDecoder('latin1').decode(w.slice(-68, -64)) === 'smpl' && C.readWav(w)) }
  await key('z', 2); // undo the rumble (Ctrl+Z)
  check('undo: rumble off again', await until(`!${q('#optRumble')}.checked`, 1000));
  await js(`${q('#sBack')}.click()`); await until(`!${q('#result')}.hidden`);

  // ---------- a stereo file with the same left and right: saved as mono ----------
  await setFiles('#fileInput2', [doorFile]);
  check('mono: noticed and said', await until(`/as mono/.test(${q('#done')}.textContent)`), await js(`${q('#done')}.textContent`));
  await js(`${q('#download')}.click()`);
  { const z = await lastDownload('.wav'); const w = z && C.readWav(new Uint8Array(fs.readFileSync(z))); if (z) fs.unlinkSync(z);
    check('mono: the WAV has one channel', w && w.chs.length === 1, w && w.chs.length) }

  // ---------- recording, with Chrome's fake microphone ----------
  await js(`${q('#toStudio')}.click()`); await until(`!${q('#studio')}.hidden`);
  await js(`${q('#recBtn')}.click()`);
  check('record: starts', await until(`${q('#recBtn')}.classList.contains("rec-on") && /Recording/.test(${q('#sDone')}.textContent)`, 4000), await js(`${q('#sDone')}.textContent`));
  await wait(2500);
  await js(`${q('#recBtn')}.click()`);
  check('record: opens as sounds in the Studio', await until(`/^recording /.test(${q('#sTitle')}.textContent) && !${q('#recBtn')}.classList.contains("rec-on")`, 5000) && await studioOpen(), await js(`${q('#sTitle')}.textContent + " / " + ${q('#sDone')}.textContent`));
  await js(`${q('#sBack')}.click()`); await until(`!${q('#result')}.hidden`);

  // ---------- several files at once ----------
  await setFiles('#fileInput2', [oneFile, takeFile]);
  check('multi: one card per file', await until(`${q('#resTitle')}.textContent === "2 files" && document.querySelectorAll("#pieces .piece").length === 2`));
  await js(`${q('#toStudio')}.click()`);
  check('multi: studio has a chip per file', await until('document.querySelectorAll(".chip").length === 2'));
  await js('document.querySelectorAll(".chip")[1].click()');
  check('multi: the chip shows the other file', await js('document.querySelectorAll(".chip")[1].getAttribute("aria-pressed") === "true"'));

  // ---------- Media and tracks: drag sounds from Media onto a track ----------
  const sub = () => js(`${q('#laySub')}.textContent`);
  const binN = () => js('document.querySelectorAll("#layBin .bin-item").length');
  const tracksN = () => js('document.querySelectorAll("#layHeads .lay-hd:not(.lay-hd-new)").length');
  const box = sel => js(`(() => { const r = ${sel}.getBoundingClientRect(); return { x: r.left + r.width / 2, y: r.top + r.height / 2, l: r.left, t: r.top, w: r.width, h: r.height } })()`);
  await js(`${q('#layers')}.scrollIntoView({ block: 'center' })`); await wait(150);
  const clipsN = await js('document.querySelectorAll("#pieces .piece").length');
  check('media: left of the editor, with every sound of the open files', await js(`${q('#media')}.getBoundingClientRect().right <= ${q('#tl')}.getBoundingClientRect().left + 1`) && await js(`${q('#layPlay')}.disabled && ${q('#layDownload')}.disabled && ${q('#layDup')}.disabled`) && await binN() === clipsN && await tracksN() === 0 && await js('!document.querySelector("#layBin .bin-file")'), `${await binN()} vs ${clipsN}`);
  const firstName = await js('document.querySelector("#layBin .bin-name").textContent');
  { const p = await box('document.querySelectorAll("#layBin .bin-item")[1]'); await click(p.x - 20, p.y) }
  check('media: a click opens the sound in the editor', await until(`${q('#sTitle')}.textContent === "2 files" && document.querySelectorAll("#layBin .bin-item")[1].classList.contains("on")`) && await js(`${q('#laySub')}.textContent === ""`));
  await js('document.querySelectorAll("#layBin .bin-add")[0].click()');
  check('media: + puts the sound on track 1', await until(`${q('#laySub')}.textContent.startsWith("1 sound on 1 track, ")`) && await tracksN() === 1 && !await js(`${q('#layDup')}.disabled`), await sub());
  await js('document.querySelectorAll("#layBin .bin-add")[1].click()');
  check('media: + adds the next one at the end of the track', await until(`${q('#laySub')}.textContent.startsWith("2 sounds on 1 track, ")`), await sub());
  await js(`${q('#layCv')}.focus()`); await key('d');
  check('layers: D on the tracks duplicates the sound right after itself', await until(`${q('#laySub')}.textContent.startsWith("3 sounds on 1 track, ")`), await sub());
  await key('Delete');
  check('layers: Delete on the tracks removes it from the track, not from the timeline', await until(`${q('#laySub')}.textContent.startsWith("2 sounds on 1 track, ")`) && await binN() === clipsN, await sub());
  // drag a sound from the list onto the empty lane: a second track
  await js(`${q('#layers')}.scrollIntoView({ block: 'center' })`); await wait(150);
  { const p = await box('document.querySelectorAll("#layBin .bin-item")[0]'), c = await box(q('#layCv'));
    const to = { x: c.l + 40, y: c.t + 22 + 52 + 26 };
    await mouse('mousePressed', p.x, p.y); for (let k = 1; k <= 8; k++) await mouse('mouseMoved', p.x + (to.x - p.x) * k / 8, p.y + (to.y - p.y) * k / 8); await mouse('mouseReleased', to.x, to.y) }
  check('layers: dragged onto the empty lane, it gets a track of its own', await until(`${q('#laySub')}.textContent.startsWith("3 sounds on 2 tracks, ")`) && await tracksN() === 2, await sub());
  // click a sound on a track: its block opens above; edit it there and the track follows
  { const c = await box(q('#layCv')); await click(c.l + 70, c.t + 22 + 52 + 30) }
  const nameNow = () => js(`${q('#clipName')}.value || ${q('#clipName')}.placeholder`);
  check("layers: clicking a sound on a track opens its block above", await until(`(${q("#clipName")}.value || ${q("#clipName")}.placeholder).startsWith(${JSON.stringify(firstName)})`), (await nameNow()) + " vs " + firstName + " bin: " + await js(`[...document.querySelectorAll("#layBin li")].map(x => x.textContent).join(" | ")`));
  { const c = await box(q('#layCv')); await click(c.l + c.w * 0.5, c.t + 22 + 26) }   // the long sound at the end of track 1
  { const before = await sub(), end = await val('clipStart') + 0.05; await setNum('clipEnd', end);
    check('layers: a shorter block makes the track shorter at once', await until(`${q('#laySub')}.textContent !== ${JSON.stringify(before)}`), before + ' → ' + await sub()) }
  await js('document.querySelector("#undoBtn").click()');
  await setFiles('#layFiles', [doorFile]);
  check('media: Import adds the file to Media only, and it lights up', await until(`${q('#sTitle')}.textContent === "3 files" && !!document.querySelector("#layBin .bin-item.fresh") && ${q('#laySub')}.textContent.startsWith("3 sounds on 2 tracks, ")`), await js(`${q('#sTitle')}.textContent + " | " + ${q('#laySub')}.textContent`));
  await js('(() => { const r = document.querySelectorAll("#layHeads input")[1]; r.value = -6; r.dispatchEvent(new Event("input", { bubbles: true })) })()');
  check('layers: track volume shows in dB', await js('document.querySelectorAll("#layHeads output")[1].textContent === "−6 dB"'));
  // Space plays the tracks when you last worked in them, the sound in the editor when you last worked there
  { const c = await box(q('#layCv')); await click(c.l + c.w - 20, c.t + 10) }
  await key(' ');
  check('layers: Space after a click in the tracks plays the tracks', await until(`${q('#layPlay')}.classList.contains('on') && !${q('#playBtn')}.classList.contains('on')`));
  await key(' '); await until(`!${q('#layPlay')}.classList.contains('on')`);
  { const b = await tlBox(); await click(b.x + b.w * 0.5, b.y + 10) }
  await key(' ');
  check('layers: Space after a click in the editor plays the sound', await until(`${q('#playBtn')}.classList.contains('on') && !${q('#layPlay')}.classList.contains('on')`));
  await key(' ');
  await js(`${q('#layZoomIn')}.click(); ${q('#layZoomOut')}.click(); ${q('#layZoomFit')}.click()`);
  await js(`${q('#layPlay')}.click()`);
  check('layers: plays, the button says Stop', await until(`${q('#layPlay')}.classList.contains("on") && ${q('#layPlayL')}.textContent === "Stop" && !${q('#playBtn')}.classList.contains("on")`));
  await js(`${q('#layPlay')}.click()`);
  await shot('10a-layers-1280');
  const subLen = parseFloat((await sub()).split(', ').pop());   // '3.010 s total'
  await js(`${q('#layDownload')}.click()`);
  { const f = await lastDownload('_layered.wav'), w = f && C.readWav(new Uint8Array(fs.readFileSync(f)));
    check('layers: one WAV, stereo, as long as shown', !!w && path.basename(f) === firstName + '_layered.wav' && w.chs.length === 2 && Math.abs(w.chs[0].length / w.sr - subLen) < 0.002, f + ' ' + (w && [w.sr, w.chs.length, w.chs[0].length / w.sr, subLen]));
    check('layers: peak at or below -1 dBFS', !!w && C.peakOf(w.chs) <= C.PEAK + 1e-3);
    if (f) fs.unlinkSync(f) }
  check('layers: counted', counted.some(d => d.blobs[0] === 'layers' && d.doubles[0] === 3), JSON.stringify(counted.slice(-2)));
  await js(`${q('#layMp3')}.click()`);
  { const f = await lastDownload('_layered.mp3'), b = f && fs.readFileSync(f);
    check('layers: one MP3', !!b && b.length > 1000 && b[0] === 0xff && (b[1] & 0xe0) === 0xe0, f);
    if (f) fs.unlinkSync(f) }
  { const c = await box(q('#layCv')); await click(c.l + c.w * 0.5, c.t + 22 + 28) }   // pick the long sound on track 1
  await js(`${q('#layDel')}.click()`);
  check('layers: Remove takes the selected one off', await until(`${q('#laySub')}.textContent.startsWith("2 sounds on ")`), await sub());
  await js('scrollTo(0, 0)');

  // ---------- dropping a file while in the Studio: it stays in the Studio ----------
  await js(`(() => { const C = window.ChompCore, sr = 44100, x = new Float32Array(sr * 2); for (let i = sr * 0.5; i < sr; i++) x[i] = 0.4 * Math.sin(i / 6);
    const f = new File([C.encodeWav([x], sr)], 'dropped beep.wav', { type: 'audio/wav' }), dt = new DataTransfer(); dt.items.add(f);
    window.dispatchEvent(new DragEvent('dragenter', { dataTransfer: dt, bubbles: true, cancelable: true })); })()`);
  check('drop: overlay shows while dragging', await js('document.querySelector("#drop").classList.contains("on")'));
  await shot('10-drop-1280');
  await js(`(() => { const C = window.ChompCore, sr = 44100, x = new Float32Array(sr * 2); for (let i = sr * 0.5; i < sr; i++) x[i] = 0.4 * Math.sin(i / 6);
    const f = new File([C.encodeWav([x], sr)], 'dropped beep.wav', { type: 'audio/wav' }), dt = new DataTransfer(); dt.items.add(f);
    window.dispatchEvent(new DragEvent('drop', { dataTransfer: dt, bubbles: true, cancelable: true })); })()`);
  check('drop: joins the open files in the Studio', await until(`${q('#sTitle')}.textContent === "4 files" && document.querySelectorAll(".chip").length === 4 && document.querySelectorAll(".chip")[3].getAttribute("aria-pressed") === "true" && ${q('#sDone')}.textContent === "Added dropped beep.wav." && !document.querySelector("#drop").classList.contains("on")`) && await studioOpen(), await js(`${q('#sTitle')}.textContent + " | " + ${q('#sDone')}.textContent`));
  check('layers: stay when another file opens', (await sub()).startsWith("2 sounds on "), await sub());
  // one after another, and onto the tracks: a file dropped there goes on a track where it lands
  const dropOn = (sel, name) => js(`(() => { const C = window.ChompCore, sr = 44100, x = new Float32Array(sr); for (let i = sr * 0.2; i < sr * 0.6; i++) x[i] = 0.3 * Math.sin(i / 9);
    const dt = new DataTransfer(); dt.items.add(new File([C.encodeWav([x], sr)], ${JSON.stringify(name)}, { type: 'audio/wav' }));
    const el = ${sel}; el.dispatchEvent(new DragEvent('dragover', { dataTransfer: dt, bubbles: true, cancelable: true }));
    const zone = document.querySelector('#drop').dataset.zone, text = document.querySelector('#dropText').textContent;
    el.dispatchEvent(new DragEvent('drop', { dataTransfer: dt, bubbles: true, cancelable: true })); return zone + '|' + text })()`);
  const z1 = await dropOn(q('#tl'), 'second beep.wav');
  check('drop: one after another adds a fifth file', z1 === 'add|Drop to import into Media' && await until(`${q('#sTitle')}.textContent === "5 files"`), z1);
  const z2 = await dropOn(q('#layCv'), 'boom.wav');
  check('drop: on the tracks it goes on a track and joins the open files', z2 === 'layers|Drop to import and add the sounds where you let go' && await until(`${q('#laySub')}.textContent.startsWith("3 sounds on ") && ${q('#sTitle')}.textContent === "6 files"`) && await js(`!${q('#layers')}.classList.contains("drop-on")`), z2 + ' ' + await sub());

  // ---------- 1024: the panel moves under the timeline ----------
  await size(1024, 768); await wait(300);
  check('1024: panel under the timeline', await js(`${q('#insp')}.getBoundingClientRect().top >= ${q('#tl')}.getBoundingClientRect().bottom`));
  await shot('5b-studio-1024');
  await size(1280); await wait(200);
  await js(`${q('#sBack')}.click()`); await until(`!${q('#result')}.hidden`);

  // ---------- the info panel ----------
  await js('document.querySelector("#infoBtn").click()');
  check('info: opens with the defaults', await until('document.querySelector("#info").matches(":popover-open") && /effects −20 .{0,40}voice −16, music −20, ambience −24 LUFS/.test(document.querySelector("#info").textContent)'));
  await shot('11-info-1280');
  await key('Escape');
  check('info: Escape closes', await until('!document.querySelector("#info").matches(":popover-open")'));

  // ---------- a long file: 5 minutes, stereo, 48 kHz ----------
  {
    const n = 48000 * 300, L = new Float32Array(n), R = new Float32Array(n);
    for (let s = 1; s < 290; s += 3) for (let i = 0; i < 48000; i++) { const v = rnd() * 0.3 * Math.exp(-i / 9600); L[s * 48000 + i] = v; R[s * 48000 + i] = v * 0.7 }
    const long = write('long session.wav', [L, R], 48000), t0 = Date.now();
    await setFiles('#fileInput2', [long]);
    const ok = await until('document.querySelector("#resTitle").textContent === "long session.wav"', 30000), took = Date.now() - t0;
    check(`long: 5 min stereo opens (${took} ms)`, ok && took < 15000, `${took} ms`);
    check('long: 97 sounds found', await cards() === 97, String(await cards()));
    const t1 = Date.now(); await js('document.querySelector("#download").click()'); const zl = await lastDownload('long session.zip');
    check(`long: zip written (${Date.now() - t1} ms)`, !!zl);
    const t2 = Date.now(); await js(`${q('#toStudio')}.click()`); await until(`${q('#sSub')}.textContent === "97 sounds"`); await wait(100);
    check(`long: studio opens (${Date.now() - t2} ms)`, Date.now() - t2 < 3000);
    await js(`${q('#sBack')}.click()`);
  }

  // ---------- 360 px ----------
  await size(360, 740);
  const asked = dialogs.length;
  await P('Page.navigate', { url: BASE + '/' }); await until('document.readyState === "complete"'); await wait(300);
  check('leaving with open files: the browser asks first', dialogs.slice(asked).includes('beforeunload'), dialogs.join());
  check('360: no horizontal scroll (empty)', await js('document.documentElement.scrollWidth <= 360'), String(await js('document.documentElement.scrollWidth')));
  await shot('6-empty-360');
  await setFiles('#fileInput', [takeFile]); await until(`${q('#resSub')}.textContent === "5 sounds"`); await wait(300);
  check('360: no horizontal scroll (result)', await js('document.documentElement.scrollWidth <= 360'), String(await js('document.documentElement.scrollWidth')));
  await shot('7-list-360');
  await js(`${q('#toStudio')}.click()`); await wait(300);
  check('360: no horizontal scroll (studio)', await js('document.documentElement.scrollWidth <= 360'), String(await js('document.documentElement.scrollWidth')));
  await shot('8-studio-360');
  await js(`${q('#layers')}.scrollIntoView()`); await wait(200); await shot('8b-layers-360'); await js('scrollTo(0, 0)');
  const small = await js('[...document.querySelectorAll("button, label.btn, .seg span, input")].filter(b => b.offsetParent && b.type !== "file" && b.type !== "radio").filter(b => { const r = b.getBoundingClientRect(); return r.width < 24 || r.height < 24 }).map(b => b.id || b.className || b.tagName).join(" ")');
  check('360: targets at least 24 px', !small, small);

  // ---------- dark ----------
  await P('Emulation.setEmulatedMedia', { features: [{ name: 'prefers-color-scheme', value: 'dark' }] }); await size(1440); await wait(400);
  await shot('9-studio-dark-1440');
  await js(`${q('#layers')}.scrollIntoView()`); await wait(200); await shot('9a-layers-dark-1440'); await js('scrollTo(0, 0)');
  await js(`${q('#sBack')}.click()`); await wait(300);
  await shot('9b-list-dark-1440');

  // ---------- 404 ----------
  const r404 = await fetch(BASE + '/nope'); check('404: status', r404.status === 404, String(r404.status));

  // ---------- nothing sent ----------
  const late = requests.filter(q => q.t > loadedAt + 50 && !q.url.startsWith('blob:') && !q.url.startsWith('data:') && q.url.startsWith(BASE) === false);
  check('network: no requests to other hosts', late.length === 0, late.map(q => q.method + ' ' + q.url).join(', '));
  const posts = requests.filter(q => q.method !== 'GET');
  check('network: the only POST is the download counter', posts.length > 0 && posts.every(q => q.method === 'POST' && q.url === BASE + '/count'), posts.map(q => q.method + ' ' + q.url).join(', '));
  const how = new Set(counted.map(d => d.blobs[0]));
  check('counter: wav, zip, sprite counted with type and number', ['wav', 'zip', 'sprite'].every(h => how.has(h)) && counted.every(d => d.blobs.length === 2 && d.doubles[0] >= 1), JSON.stringify(counted.slice(0, 4)));
  check('counter: no file names sent', !JSON.stringify(counted).includes('footsteps') && !JSON.stringify(counted).includes('.wav'));
  const bad = logs.filter(l => !/favicon/.test(l));
  check('console: no errors or CSP violations', bad.length === 0, bad.join(' | '));
} catch (e) { problems++; console.log('FAIL [run] ' + e.stack) }
finally { ws.close(); chrome.kill(); server.closeAllConnections(); server.close(); setTimeout(() => process.exit(process.exitCode), 300).unref() }
console.log(problems ? `\n${problems} failed` : '\nall browser tests passed');
process.exitCode = problems ? 1 : 0;
