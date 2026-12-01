// Chomp Studio, Layers: stack several sounds into one bigger sound (a hit, some debris, a low boom).
// A layer is a copy of a sound at the moment you add it: from the timeline (any file you opened) or from a file you add
// here. Each layer is made like a download (fades, the loudness of the sound type), so 0 dB means "as loud as the others";
// you set its volume and when it starts. The sum is set to the loudness of the sound type again. Layers stay when you open
// another file, so sounds from different recordings can be stacked. app.js calls ChompLayers(A) once.
window.ChompLayers = function (A) {
  'use strict';
  const { C, $, t, stop, note, fmtLen, minus, autoNames, sizeCanvas, decode, whyText, save, count, playChs } = A;
  const L = [];   // { name, f, start, end, fadeIn, fadeOut, rumble, mono, at (ms), db, pc }
  let busy = false, axis = 0, dragging = false;

  // a layer as it sounds: made like a download, at the loudness of the current sound type (cached per type)
  function pieceOf(l) {
    const key = A.kind + ':' + A.lufs;
    if (!l.pc || l.pc.key !== key) l.pc = { key, v: C.makePiece(l.f.chs, l.f.sr, l.start, l.end, { kind: A.kind, lufs: A.lufs, fadeIn: l.fadeIn, fadeOut: l.fadeOut, level: true, loop: false, rumble: l.rumble, mono: l.mono }) };
    return l.pc.v;
  }
  const lenOf = l => pieceOf(l).chs[0].length / l.f.sr;
  const total = () => L.reduce((m, l) => Math.max(m, l.at / 1000 + lenOf(l)), 0);
  function mix() {
    if (!L.length) return null;
    const sr = L[0].f.sr;
    return C.mixLayers(L.map(l => ({ chs: pieceOf(l).chs, sr: l.f.sr, at: l.at / 1000, db: l.db })), sr, { kind: A.kind, lufs: A.lufs });
  }
  function add(l) { stop(); L.push(Object.assign({ at: 0, db: 0, pc: null }, l)); render(); note(t('layAdded', { name: l.name })) }

  // ---------- adding ----------
  $('layAdd').addEventListener('click', () => {
    const S = A.S, c = S && S.sel; if (!c) return;
    add({ name: autoNames().get(c), f: c.f, start: c.start, end: c.end, fadeIn: c.fadeIn, fadeOut: c.fadeOut, rumble: c.rumble, mono: !!c.f.monoOut });
  });
  // a file added here: its silence bitten off before the first and after the last sound, as one layer
  $('layFiles').addEventListener('change', e => { const f = [...e.target.files]; e.target.value = ''; addFiles(f) });
  // also for files dropped on the Layers section (app.js)
  async function addFiles(list) {
    const files = [...list].filter(f => f && f.size > 0);
    if (!files.length || busy) return;
    busy = true; stop(); const errs = [], added = [];
    for (const file of files) {
      try {
        const d = await decode(file), found = C.findPieces(d.chs, d.sr);
        if (!found.length) throw Object.assign(new Error('silent'), { why: 'silent' });
        L.push({ name: C.baseName(file.name), f: d, start: found[0].start, end: found[found.length - 1].end, fadeIn: C.FADE_IN_MS, fadeOut: C.FADE_OUT_MS, rumble: false, mono: C.sameChannels(d.chs), at: 0, db: 0, pc: null }); added.push(C.baseName(file.name));
      } catch (x) { errs.push(whyText(x, file.name)) }
      await new Promise(r => setTimeout(r, 0));
    }
    busy = false; render();
    note([...errs, added.length === 1 ? t('layAdded', { name: added[0] }) : added.length ? t('layAddedN', { n: added.length }) : ''].filter(Boolean).join(' '), !!errs.length);
  }

  // ---------- playing and saving ----------
  $('layPlay').addEventListener('click', () => {
    if (A.cur && A.cur.mix) { stop(); return }
    const m = mix(); if (m) playChs(m.chs, m.sr);
  });
  $('layDownload').addEventListener('click', () => {
    const m = mix(); if (!m) return;
    stop();
    const name = C.baseName(L[0].name + '_layered') + '.wav';
    try { save(C.encodeWav(m.chs, m.sr), name, 'audio/wav'); note(t(L.length === 1 ? 'layDownloadedOne' : 'layDownloaded', { file: name, n: L.length })); count('layers', L.length) }
    catch (e) { note(t('errMemory', { name }), true) }
  });

  // ---------- the list: one row per layer, its wave on a shared time axis ----------
  const mk = (tag, cls) => { const e = document.createElement(tag); if (cls) e.className = cls; return e };
  function render() {
    const n = L.length;
    $('layEmpty').hidden = !!n;
    $('laySub').textContent = n ? t(n === 1 ? 'layOne' : 'layN', { n, len: fmtLen(total()) }) : '';
    $('layPlay').disabled = $('layDownload').disabled = !n;
    $('layList').replaceChildren(...L.map((l, i) => {
      const li = mk('li', 'lay'), nm = mk('span', 'lay-name'), cv = mk('canvas', 'lay-wave');
      nm.textContent = l.name; nm.title = l.name;
      cv.title = t('layDrag', { name: l.name });
      const st = mk('label', 'lay-at'), stIn = mk('input'), stI = mk('i');
      st.append(t('layStart') + ' '); stIn.type = 'number'; stIn.min = '0'; stIn.max = '10000'; stIn.step = '5'; stIn.inputMode = 'numeric'; stIn.value = String(l.at);
      stIn.setAttribute('aria-label', t('layStartOf', { name: l.name })); stI.textContent = 'ms'; stI.setAttribute('aria-hidden', 'true'); st.append(stIn, stI);
      stIn.addEventListener('change', () => { const v = parseFloat(stIn.value); l.at = isFinite(v) ? Math.max(0, Math.min(10000, Math.round(v / 5) * 5)) : l.at; stop(); render() });
      const vo = mk('label', 'lay-vol'), voIn = mk('input'), voOut = mk('output');
      vo.append(t('layVol') + ' '); voIn.type = 'range'; voIn.min = '-24'; voIn.max = '6'; voIn.step = '1'; voIn.value = String(l.db);
      voIn.setAttribute('aria-label', t('layVolOf', { name: l.name }));
      const dbText = () => (l.db > 0 ? '+' : '') + minus(l.db) + ' dB';
      voOut.textContent = dbText(); vo.append(voIn, voOut);
      voIn.addEventListener('input', () => { l.db = +voIn.value; voOut.textContent = dbText(); stop(); drawAll() });
      const x = mk('button', 'btn ghost icon x'); x.type = 'button'; x.setAttribute('aria-label', t('layRemove', { name: l.name })); x.innerHTML = '<span aria-hidden="true">×</span>';
      x.addEventListener('click', () => { stop(); L.splice(L.indexOf(l), 1); render(); const b = document.querySelectorAll('#layList .x')[Math.min(i, L.length - 1)]; (b || $('layAdd')).focus() });
      dragOn(cv, l, stIn);
      li.append(nm, cv, st, vo, x);
      return li;
    }));
    if (!dragging) axis = Math.max(1, total() * 1.25);
    drawAll(); playUi();
  }
  // drag a wave left or right to change when that layer starts (in 5 ms steps)
  function dragOn(cv, l, input) {
    cv.addEventListener('pointerdown', e => {
      if (e.button !== 0) return;
      e.preventDefault(); cv.setPointerCapture(e.pointerId); stop();
      const x0 = e.clientX, at0 = l.at, w = cv.getBoundingClientRect().width; dragging = true;
      const mv = ev => { l.at = Math.max(0, Math.min(10000, Math.round((at0 + (ev.clientX - x0) / w * axis * 1000) / 5) * 5)); input.value = String(l.at); drawAll() };
      const up = () => { dragging = false; cv.removeEventListener('pointermove', mv); cv.removeEventListener('pointerup', up); cv.removeEventListener('pointercancel', up); render() };
      cv.addEventListener('pointermove', mv); cv.addEventListener('pointerup', up); cv.addEventListener('pointercancel', up);
    });
  }
  function drawAll() {
    const cvs = document.querySelectorAll('#layList .lay-wave');
    if (!cvs.length) return;
    const cs = getComputedStyle(cvs[0]), v = k => cs.getPropertyValue(k).trim();
    cvs.forEach((cv, i) => {
      const l = L[i]; if (!l) return;
      const { W, H, d } = sizeCanvas(cv), g = cv.getContext('2d'), p = pieceOf(l), m = p.chs.length > 1 ? C.mixMono(p.chs) : p.chs[0];
      const k = Math.pow(10, l.db / 20), x0 = l.at / 1000 / axis * W, x1 = (l.at / 1000 + m.length / l.f.sr) / axis * W, mid = H / 2, per = m.length / Math.max(1, x1 - x0);
      g.clearRect(0, 0, W, H); g.fillStyle = v('--l-bg'); g.fillRect(0, 0, W, H);
      g.fillStyle = v('--l-grid'); for (let s = 0.1; s < axis; s += 0.1) { const x = Math.round(s / axis * W); g.fillRect(x, 0, d, Math.abs(s - Math.round(s)) < 1e-6 ? H : H * 0.2) }
      g.fillStyle = v('--l-block'); g.fillRect(x0, 0, x1 - x0, H);
      g.fillStyle = v('--l-wave');
      for (let x = Math.max(0, Math.floor(x0)); x < Math.min(W, x1); x++) {
        const a = Math.floor((x - x0) * per), b = Math.max(a + 1, Math.floor((x + 1 - x0) * per)); let lo = 0, hi = 0;
        for (let j = Math.max(0, a); j < b && j < m.length; j++) { const s = m[j]; if (s < lo) lo = s; if (s > hi) hi = s }
        const y0 = mid - Math.min(1, hi * k) * mid * 0.95, y1 = mid - Math.max(-1, lo * k) * mid * 0.95; g.fillRect(x, y0, 1, Math.max(d, y1 - y0));
      }
      g.strokeStyle = v('--l-ink'); g.lineWidth = 1.5 * d; g.strokeRect(x0 + d * 0.75, d * 0.75, Math.max(2 * d, x1 - x0 - 1.5 * d), H - 1.5 * d);
    });
  }
  function playUi() {
    const on = !!(A.cur && A.cur.mix);
    $('layPlay').classList.toggle('on', on); $('layPlayL').textContent = on ? t('stop') : t('layPlay');
    $('layAdd').disabled = !(A.S && A.S.sel);
  }
  new ResizeObserver(() => drawAll()).observe($('layList'));
  render();
  return { render, playUi, addFiles };
};
