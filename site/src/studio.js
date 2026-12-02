// Chomp Studio: the full-window editor. Every sound is a block on a timeline; the panel on the right holds the
// selected sound. Shares the state, playback and saving with Chomp Trim (app.js), which calls ChompStudio(A) once.
window.ChompStudio = function (A) {
  'use strict';
  const { C, $, t, autoNames, fmtLen, minus, labelsAll, labelEls, pushHist, stop, render, kindUi, select, beginEdit, commit, removeClip, fileClips, note, newClip, sortClips, curFile, fmtClock, inStudio, sizeCanvas, peaks, gainAt, loopTail, closeStudio, undo, play, gamePlay, load } = A;

  // the panel on the right: everything about the selected sound
  const loudCache = new WeakMap();
  function loudOf(c) {
    const key = c.start + ':' + c.end + ':' + A.kind, hit = loudCache.get(c);
    if (hit && hit.key === key) return hit.v;
    let v = NaN;
    if ((c.end - c.start) / c.f.sr <= 120) { try { v = C.levelOf(c.f.chs.map(ch => ch.subarray(c.start, c.end)), c.f.sr, A.kind) } catch (e) { v = NaN } }
    loudCache.set(c, { key, v }); return v;
  }
  function renderInsp() {
    const c = A.S.sel, i = A.S.clips.indexOf(c), n = A.S.clips.length;
    $('clipPos').textContent = c ? t('soundOf', { i: i + 1, n }) : (n === 1 ? t('oneSound') : t('nSounds', { n }));
    $('inspEmpty').hidden = !!c; $('inspBody').hidden = !c;
    $('prevBtn').disabled = !n || i === 0; $('nextBtn').disabled = !n || i === n - 1;
    if (!c) return;
    const sr = c.f.sr, act = document.activeElement;
    if (act !== $('clipName')) $('clipName').value = autoNames().get(c);
    if (act !== $('clipStart')) $('clipStart').value = (c.start / sr).toFixed(3);
    if (act !== $('clipEnd')) $('clipEnd').value = (c.end / sr).toFixed(3);
    $('clipStart').max = (c.f.len / sr).toFixed(3); $('clipEnd').max = (c.f.len / sr).toFixed(3);
    $('clipLen').textContent = fmtLen((c.end - c.start) / sr);
    $('fadeIn').value = c.fadeIn; $('fadeOut').value = c.fadeOut;
    $('fadeInV').textContent = c.fadeIn + ' ms'; $('fadeOutV').textContent = c.fadeOut + ' ms';
    $(c.level ? 'levelMatch' : 'levelOriginal').checked = true;
    const l = loudOf(c); $('loudNow').textContent = isFinite(l) ? t('loudNow', { lufs: minus(l.toFixed(1)) }) : '';
    const labs = labelsAll().get(c) || []; $('clipLabels').hidden = !labs.length; $('clipLabels').replaceChildren(...labelEls(labs));
    $('optLoop').checked = c.loop; $('optRumble').checked = c.rumble;
    $('optMonoRow').hidden = c.f.chs.length < 2; $('optMono').checked = !!c.f.monoOut;
    $('optMonoHint').textContent = c.f.monoSame ? t('optMonoSame') : t('optMonoDiff');
    $('fadeIn').disabled = $('fadeOut').disabled = c.loop;
  }
  for (const [id, k] of [['optLoop', 'loop'], ['optRumble', 'rumble']]) $(id).addEventListener('change', e => { pushHist(); stop(); A.S.sel[k] = e.target.checked; render() });
  $('optMono').addEventListener('change', e => { pushHist(); stop(); A.S.sel.f.monoOut = e.target.checked; render() });
  kindUi();
  $('prevBtn').addEventListener('click', () => { const i = A.S.clips.indexOf(A.S.sel); select(A.S.clips[Math.max(0, i - 1)]) });
  $('nextBtn').addEventListener('click', () => { const i = A.S.clips.indexOf(A.S.sel); select(A.S.clips[Math.min(A.S.clips.length - 1, i + 1)]) });
  $('clipName').addEventListener('change', e => { const v = C.baseName(e.target.value.trim() ? e.target.value : ''); pushHist(); A.S.sel.name = e.target.value.trim() ? v : null; render() });
  $('clipName').addEventListener('keydown', e => { if (e.key === 'Enter') e.target.blur() });
  for (const [id, which] of [['clipStart', 'start'], ['clipEnd', 'end']]) {
    $(id).addEventListener('change', e => { const v = parseFloat(e.target.value); if (!isFinite(v)) { renderInsp(); return } pushHist(); setEdge(A.S.sel, which, v * A.S.sel.f.sr); stop(); render() });
  }
  for (const [id, k] of [['fadeIn', 'fadeIn'], ['fadeOut', 'fadeOut']]) {
    $(id).addEventListener('input', e => { beginEdit(); stop(); A.S.sel[k] = +e.target.value; renderInsp(); draw() });
    $(id).addEventListener('change', commit);
  }
  $('insp').addEventListener('change', e => { if (e.target.name === 'level') { pushHist(); stop(); A.S.sel.level = e.target.value === 'match'; render() } });
  $('removeBtn').addEventListener('click', () => removeClip(A.S.sel));

  // ---------- editing ----------
  const gapOf = c => Math.round(c.f.sr * 0.01);
  // move one edge, never past the neighbours or the file, never shorter than 10 ms
  function setEdge(c, which, s) {
    const list = A.S.clips.filter(x => x.fi === c.fi), i = list.indexOf(c), gap = gapOf(c);
    const lo = i > 0 ? list[i - 1].end : 0, hi = i < list.length - 1 ? list[i + 1].start : c.f.len;
    s = Math.round(s);
    if (which === 'start') c.start = Math.max(lo, Math.min(c.end - gap, s));
    else c.end = Math.min(hi, Math.max(c.start + gap, s));
  }
  function split() {
    if (!A.S) return;
    const c = (A.S.sel && A.S.sel.fi === A.S.cur && A.S.play > A.S.sel.start && A.S.play < A.S.sel.end) ? A.S.sel : fileClips().find(x => A.S.play > x.start && A.S.play < x.end);
    const gap = c ? gapOf(c) : 0;
    if (!c || A.S.play - c.start < gap || c.end - A.S.play < gap) { note(t('splitHow')); return }
    stop(); pushHist();
    const b = { ...newClip(c.f, c.fi, Math.round(A.S.play), c.end), fadeOut: c.fadeOut, level: c.level };
    c.end = Math.round(A.S.play); c.fadeOut = C.FADE_OUT_MS;
    A.S.clips.push(b); sortClips(); A.S.sel = c;
    note(''); render();
  }
  $('splitBtn').addEventListener('click', split);
  // join the selected sound with the next one in the same file: one block from the first start to the second end.
  // The first keeps its name, fade in and loudness; the fade out comes from the second.
  function join() {
    if (!A.S || !A.S.sel) { note(t('joinHow')); return }
    const c = A.S.sel, list = A.S.clips.filter(x => x.fi === c.fi), nx = list[list.indexOf(c) + 1];
    if (!nx) { note(t('joinHow')); return }
    stop(); pushHist();
    c.end = nx.end; c.fadeOut = nx.fadeOut;
    A.S.clips.splice(A.S.clips.indexOf(nx), 1);
    note(''); render();
  }
  $('joinBtn').addEventListener('click', join);
  $('joinBtn').title = t('joinTitle');

  // ---------- zoom ----------
  function setView(a, b) {
    const len = curFile().len, min = Math.min(len, Math.round(curFile().sr * 0.05)), span = Math.max(min, Math.min(len, b - a));
    a = Math.max(0, Math.min(len - span, a)); A.S.view = [Math.round(a), Math.round(a + span)]; draw();
  }
  function zoomBy(k, at) {
    const [a, b] = A.S.view, c = at != null ? at : (A.S.sel && A.S.sel.fi === A.S.cur ? (A.S.sel.start + A.S.sel.end) / 2 : A.S.play), span = (b - a) * k;
    setView(c - (c - a) * k, c - (c - a) * k + span);
  }
  const zoomed = () => A.S.view[0] > 0 || A.S.view[1] < curFile().len;
  function zoomFit() {
    const c = A.S.sel && A.S.sel.fi === A.S.cur ? A.S.sel : null;
    if (!c || zoomed()) { setView(0, curFile().len); return }
    const pad = Math.max((c.end - c.start) * 0.1, c.f.sr * 0.05);
    setView(c.start - pad, c.end + pad);
  }
  $('zoomInBtn').addEventListener('click', () => zoomBy(0.5));
  $('zoomOutBtn').addEventListener('click', () => zoomBy(2));
  $('zoomFitBtn').addEventListener('click', zoomFit);

  const PX = { ruler: 24, tab: 22 }; // CSS pixels
  const tickStep = span => [0.001, 0.002, 0.005, 0.01, 0.02, 0.05, 0.1, 0.2, 0.5, 1, 2, 5, 10, 15, 30, 60, 120].find(s => span / s <= 12) || 300;
  const tickLabel = (t, step) => t >= 60 ? fmtClock(t).replace(/\.?0+$/, '') : (step >= 1 ? t.toFixed(0) : t.toFixed(Math.max(0, -Math.floor(Math.log10(step) + 1e-9)))) + ' s';
  function playPos() { return A.cur && A.cur.pos != null ? A.cur.pos : A.S.play }
  function drawEmpty() {
    if (A.S || !inStudio()) return;
    for (const id of ['tl', 'overview']) {
      const cv = $(id), { W, H, d } = sizeCanvas(cv), g = cv.getContext('2d'), cs = getComputedStyle(cv), v = n => cs.getPropertyValue(n).trim();
      g.clearRect(0, 0, W, H); g.fillStyle = v('--t-ruler'); g.fillRect(0, 0, W, H);
      if (id === 'overview') continue;
      const R = PX.ruler * d, span = 10, X = t => t / span * W;
      g.fillStyle = v('--t-bg'); g.fillRect(0, R, W, H - R);
      g.font = `600 ${11 * d}px Figtree, system-ui, sans-serif`; g.textBaseline = 'middle';
      for (let k = 0; k <= span * 5; k++) {
        const x = Math.round(X(k / 5)) + 0.5, major = k % 5 === 0;
        g.fillStyle = v('--t-tick'); g.fillRect(x, R - (major ? 9 : 4) * d, d, (major ? 9 : 4) * d);
        if (major) { g.fillStyle = v('--t-grid'); g.fillRect(x, R, d, H - R); g.fillStyle = v('--t-text'); g.fillText(k / 5 + ' s', x + 4 * d, R / 2 - d) }
      }
      g.fillStyle = v('--t-line'); g.fillRect(0, R - 2 * d, W, 2 * d);
      const mid = R + (H - R) / 2; g.fillStyle = v('--t-centre'); g.fillRect(0, Math.round(mid), W, d);
      g.textAlign = 'center'; g.fillStyle = v('--t-text');
      g.font = `750 ${18 * d}px Figtree, system-ui, sans-serif`; g.fillText(t('studioDrop'), W / 2, mid - 22 * d);
      g.font = `500 ${13.5 * d}px Figtree, system-ui, sans-serif`; g.fillText(t('studioNote'), W / 2, mid + 22 * d);
      g.textAlign = 'start';
    }
  }
  function draw() {
    if (!A.S) { drawEmpty(); return }
    if (!inStudio()) return;
    const cv = $('tl'), f = curFile(), [a, b] = A.S.view, { W, H, d } = sizeCanvas(cv), g = cv.getContext('2d');
    const cs = getComputedStyle(cv), v = n => cs.getPropertyValue(n).trim();
    const R = PX.ruler * d, LB = PX.tab * d, top = R, h = H - R, wTop = top + LB, wh = h - LB, mid = wTop + wh / 2;
    const X = s => (s - a) / (b - a) * W, sr = f.sr, list = fileClips();
    g.clearRect(0, 0, W, H);
    g.fillStyle = v('--t-bg'); g.fillRect(0, 0, W, H);
    // ruler and grid
    g.fillStyle = v('--t-ruler'); g.fillRect(0, 0, W, R);
    const span = (b - a) / sr, step = tickStep(span), minor = step / 5;
    g.font = `600 ${11 * d}px Figtree, system-ui, sans-serif`; g.textBaseline = 'middle';
    for (let k = Math.ceil(a / sr / minor); k * minor <= b / sr; k++) {
      const tt = k * minor, x = Math.round(X(tt * sr)) + 0.5, major = Math.abs(tt / step - Math.round(tt / step)) < 1e-6;
      g.fillStyle = v('--t-tick'); g.fillRect(x, R - (major ? 9 : 4) * d, d, (major ? 9 : 4) * d);
      if (major) { g.fillStyle = v('--t-grid'); g.fillRect(x, top, d, h); g.fillStyle = v('--t-text'); g.fillText(tickLabel(tt, step), x + 4 * d, R / 2 - d) }
    }
    g.fillStyle = v('--t-line'); g.fillRect(0, R - 2 * d, W, 2 * d);
    // blocks with a name tab
    const names = autoNames(), labelsAt = labelsAll();
    for (const c of list) {
      const xa = X(c.start), xb = X(c.end); if (xb < 0 || xa > W) continue;
      const sel = c === A.S.sel;
      g.fillStyle = v(sel ? '--t-clip-sel' : '--t-clip'); g.fillRect(xa, top, xb - xa, h);
      g.fillStyle = v(sel ? '--t-tab-sel' : '--t-tab'); g.fillRect(xa, top, xb - xa, LB);
      g.save(); g.beginPath(); g.rect(xa, top, xb - xa, LB); g.clip();
      g.fillStyle = v(sel ? '--t-tab-text-sel' : '--t-tab-text'); g.font = `700 ${11.5 * d}px Figtree, system-ui, sans-serif`;
      const labs = labelsAt.get(c) || [], mark = (c.loop ? ' ⟲' : '') + (labs.includes('best') ? ' ★' : '') + (labs.some(k => k !== 'best') ? ' ⚠' : '');
      g.fillText(names.get(c) + mark, Math.max(xa, 0) + 6 * d, top + LB / 2); g.restore();
    }
    g.fillStyle = v('--t-centre'); g.fillRect(0, Math.round(mid), W, d);
    // the wave: grey outside the sounds; inside, what the download gets (after the fades) in the accent
    const pk = peaks(f, a, b, W, 'tl'), per = (b - a) / W, amp = wh / 2 * 0.94, dim = v('--t-dim'), acc = v('--t-wave');
    let ci = 0;
    for (let x = 0; x < W; x++) {
      const s = a + (x + 0.5) * per; while (ci < list.length && list[ci].end < s) ci++;
      const c = ci < list.length && list[ci].start <= s ? list[ci] : null, lo = pk[2 * x], hi = pk[2 * x + 1];
      const y0 = mid - hi * amp, y1 = mid - lo * amp, k = c ? gainAt(c, s) : 0;
      if (k < 1) { g.fillStyle = dim; g.fillRect(x, y0, 1, Math.max(d, y1 - y0)) }
      if (k > 0) { g.fillStyle = acc; g.fillRect(x, mid - hi * k * amp, 1, Math.max(d, (hi - lo) * k * amp)) }
    }
    // a loop: the tail is folded into the start, so playback wraps where the hatching begins
    for (const c of list) {
      if (!c.loop) continue;
      const xw = X(c.end - loopTail(c)), xb = X(c.end); if (xb < 0 || xw > W) continue;
      g.save(); g.beginPath(); g.rect(xw, wTop, xb - xw, wh); g.clip();
      g.fillStyle = v('--t-bg'); g.globalAlpha = 0.55; g.fillRect(xw, wTop, xb - xw, wh); g.globalAlpha = 1;
      g.strokeStyle = v('--t-clip-line'); g.lineWidth = d;
      for (let k = xw - wh; k < xb; k += 8 * d) { g.beginPath(); g.moveTo(k, wTop + wh); g.lineTo(k + wh, wTop); g.stroke() }
      g.restore();
      g.strokeStyle = v('--t-ink'); g.lineWidth = 1.5 * d; g.setLineDash([5 * d, 4 * d]);
      g.beginPath(); g.moveTo(xw, wTop); g.lineTo(xw, wTop + wh); g.stroke(); g.setLineDash([]);
    }
    // outlines; the selected sound in ink with its fade lines, round fade handles and edge grips
    for (const c of list) {
      const xa = X(c.start), xb = X(c.end), sel = c === A.S.sel; if (xb < 0 || xa > W) continue;
      g.strokeStyle = v(sel ? '--t-ink' : '--t-clip-line'); g.lineWidth = (sel ? 2.5 : 1.5) * d;
      g.strokeRect(xa, top + g.lineWidth / 2, xb - xa, h - g.lineWidth);
      if (!sel) continue;
      if (c.loop) { g.fillStyle = v('--t-handle'); g.strokeStyle = v('--t-ink'); g.lineWidth = 2 * d; for (const x of [xa, xb]) { g.beginPath(); g.roundRect(x - 5 * d, mid - 16 * d, 10 * d, 32 * d, 5 * d); g.fill(); g.stroke() } continue }
      const half = (c.end - c.start) / 2, xi = X(c.start + Math.min(half, c.fadeIn / 1000 * sr)), xo = X(c.end - Math.min(half, c.fadeOut / 1000 * sr));
      g.fillStyle = v('--t-fadefill'); g.beginPath(); g.moveTo(xa, wTop); g.lineTo(xi, wTop); g.lineTo(xa, wTop + wh); g.closePath(); g.fill();
      g.beginPath(); g.moveTo(xb, wTop); g.lineTo(xo, wTop); g.lineTo(xb, wTop + wh); g.closePath(); g.fill();
      g.strokeStyle = v('--t-ink'); g.lineWidth = 1.75 * d; g.beginPath(); g.moveTo(xa, wTop + wh); g.lineTo(xi, wTop); g.moveTo(xo, wTop); g.lineTo(xb, wTop + wh); g.stroke();
      g.fillStyle = v('--t-handle'); g.lineWidth = 2 * d;
      for (const x of [xi, xo]) { g.beginPath(); g.arc(x, wTop + 8 * d, 6.5 * d, 0, 7); g.fill(); g.stroke() }
      for (const x of [xa, xb]) { g.beginPath(); g.roundRect(x - 5 * d, mid - 16 * d, 10 * d, 32 * d, 5 * d); g.fill(); g.stroke() }
    }
    // playhead
    const xp = X(playPos()); g.fillStyle = v('--t-play'); g.fillRect(xp - d, 0, 2 * d, H);
    g.beginPath(); g.moveTo(xp - 6 * d, 0); g.lineTo(xp + 6 * d, 0); g.lineTo(xp, 8 * d); g.closePath(); g.fill();
    $('clock').textContent = fmtClock(playPos() / sr);
    drawOverview();
    if (A.afterDraw) A.afterDraw();   // the tracks under the timeline follow an edit as it happens
  }
  // the overview: always there; the whole file, the sounds, and the part you see
  function drawOverview() {
    const ov = $('overview'); $('tl').dataset.zoomed = String(zoomed());
    const f = curFile(), { W, H, d } = sizeCanvas(ov), g = ov.getContext('2d'), cs = getComputedStyle(ov), v = n => cs.getPropertyValue(n).trim();
    const X = s => s / f.len * W, pk = peaks(f, 0, f.len, W, 'ov'), mid = H / 2;
    g.fillStyle = v('--t-ruler'); g.fillRect(0, 0, W, H);
    for (const c of fileClips()) { g.fillStyle = v('--t-clip-sel'); g.fillRect(X(c.start), 0, X(c.end) - X(c.start), H) }
    g.fillStyle = v('--t-wave');
    for (let x = 0; x < W; x++) { const y0 = mid - pk[2 * x + 1] * mid, y1 = mid - pk[2 * x] * mid; g.fillRect(x, y0, 1, Math.max(d, y1 - y0)) }
    if (!zoomed()) return;
    const x0 = X(A.S.view[0]), x1 = X(A.S.view[1]);
    g.fillStyle = v('--t-shade'); g.fillRect(0, 0, x0, H); g.fillRect(x1, 0, W - x1, H);
    g.strokeStyle = v('--t-ink'); g.lineWidth = 2 * d; g.strokeRect(x0 + d, d, Math.max(2 * d, x1 - x0 - 2 * d), H - 2 * d);
  }

  // ---------- the timeline with the mouse, pen or finger ----------
  const coarse = matchMedia('(pointer: coarse)');
  function hit(e) {
    const cv = $('tl'), r = cv.getBoundingClientRect(), x = e.clientX - r.left, y = e.clientY - r.top, [a, b] = A.S.view;
    const toS = px => a + px / r.width * (b - a), X = s => (s - a) / (b - a) * r.width, thr = coarse.matches ? 14 : 8, sr = curFile().sr;
    const res = { x, s: toS(x), toS };
    if (y < PX.ruler) return { ...res, kind: 'ruler' };
    const list = fileClips(), c = A.S.sel && A.S.sel.fi === A.S.cur ? A.S.sel : null;
    if (c && !c.loop && y < PX.ruler + PX.tab + 26) {
      const half = (c.end - c.start) / 2, xi = X(c.start + Math.min(half, c.fadeIn / 1000 * sr)), xo = X(c.end - Math.min(half, c.fadeOut / 1000 * sr));
      if (Math.abs(x - xi) < thr + 2 && x >= X(c.start) - 2) return { ...res, kind: 'fadeIn', clip: c };
      if (Math.abs(x - xo) < thr + 2 && x <= X(c.end) + 2) return { ...res, kind: 'fadeOut', clip: c };
    }
    // the playhead line itself can be dragged, anywhere along its height
    if (Math.abs(x - X(playPos())) < 6) return { ...res, kind: 'playhead' };
    const order = c ? [c, ...list.filter(o => o !== c)] : list;
    for (const o of order) {
      if (Math.abs(x - X(o.start)) < thr) return { ...res, kind: 'start', clip: o };
      if (Math.abs(x - X(o.end)) < thr) return { ...res, kind: 'end', clip: o };
    }
    const inside = list.find(o => res.s >= o.start && res.s <= o.end);
    return inside ? { ...res, kind: 'body', clip: inside } : { ...res, kind: 'empty' };
  }
  const CURSOR = { playhead: 'col-resize', ruler: 'text', fadeIn: 'ew-resize', fadeOut: 'ew-resize', start: 'ew-resize', end: 'ew-resize', body: 'grab', empty: 'crosshair' };
  $('tl').addEventListener('pointermove', e => { if (A.S && !e.buttons) { const k = hit(e).kind; $('tl').style.cursor = k === 'ruler' && zoomed() ? 'grab' : CURSOR[k] } });
  $('tl').addEventListener('pointerdown', e => {
    if (!A.S || e.button !== 0) return;
    const cv = $('tl'), h = hit(e), x0 = e.clientX, f = curFile();
    e.preventDefault(); cv.setPointerCapture(e.pointerId);
    let moved = false, made = null;
    const grab = h.clip ? h.s - h.clip.start : 0;
    const sAt = ev => h.toS(ev.clientX - cv.getBoundingClientRect().left);
    // within 8 pixels of the playhead, an edge lands on it
    const pxS = (A.S.view[1] - A.S.view[0]) / cv.getBoundingClientRect().width, near = s => Math.abs(s - playPos()) < 8 * pxS;
    const pan = h.kind === 'ruler' && zoomed() ? A.S.view.slice() : null;
    if (h.clip && h.clip !== A.S.sel) { stop(); A.S.sel = h.clip; render() }
    const mv = ev => {
      if (!moved && Math.abs(ev.clientX - x0) < 4) return;
      moved = true; const s = Math.max(0, Math.min(f.len, sAt(ev)));
      if (pan) { cv.style.cursor = 'grabbing'; const d = (x0 - ev.clientX) * pxS; setView(pan[0] + d, pan[1] + d); return }
      if (h.kind === 'start' || h.kind === 'end') { beginEdit(); stop(); setEdge(h.clip, h.kind, near(s) ? Math.round(playPos()) : s) }
      else if (h.kind === 'fadeIn' || h.kind === 'fadeOut') {
        beginEdit(); stop(); const c = h.clip, half = (c.end - c.start) / 2 / f.sr * 1000;
        const ms = h.kind === 'fadeIn' ? (s - c.start) / f.sr * 1000 : (c.end - s) / f.sr * 1000;
        c[h.kind] = Math.round(Math.max(0, Math.min(half, 2000, ms)) / 5) * 5;
      } else if (h.kind === 'empty') {
        // a new sound across the silence, between its neighbours
        const list = fileClips(), lo = Math.max(0, ...list.filter(o => o.end <= h.s).map(o => o.end)), hi = Math.min(f.len, ...list.filter(o => o.start >= h.s).map(o => o.start));
        const a = Math.max(lo, Math.min(h.s, s)), b = Math.min(hi, Math.max(h.s, s));
        if (b - a < Math.round(f.sr * 0.01)) return;
        if (!made) { beginEdit(); stop(); made = newClip(f, A.S.cur, Math.round(a), Math.round(b)); A.S.clips.push(made); sortClips(); A.S.sel = made }
        made.start = Math.round(a); made.end = Math.round(b);
      } else if (h.kind === 'body') {
        beginEdit(); stop(); const c = h.clip, n = c.end - c.start, list = fileClips(), i = list.indexOf(c);
        const lo = i > 0 ? list[i - 1].end : 0, hi = i < list.length - 1 ? list[i + 1].start : f.len;
        let a0 = s - grab; const p = playPos(); if (near(a0)) a0 = p; else if (near(a0 + n)) a0 = p - n;
        const a = Math.round(Math.max(lo, Math.min(hi - n, a0)));
        c.start = a; c.end = a + n;
      } else { stop(); A.S.play = s }   // the ruler or the playhead line: move the playhead
      renderInsp(); draw();
    };
    const up = () => {
      cv.removeEventListener('pointermove', mv); cv.removeEventListener('pointerup', up); cv.removeEventListener('pointercancel', up);
      if (!moved && (h.kind === 'ruler' || h.kind === 'body' || h.kind === 'empty')) { stop(); A.S.play = Math.max(0, Math.min(f.len, Math.round(h.s))); if (h.kind === 'empty') A.S.sel = null }
      commit(); render();
    };
    cv.addEventListener('pointermove', mv); cv.addEventListener('pointerup', up); cv.addEventListener('pointercancel', up);
  });
  // Ctrl or Cmd with the wheel zooms where the pointer is; a sideways scroll (or Shift) moves along when zoomed in
  $('tl').addEventListener('wheel', e => {
    if (!A.S) return;
    const [a, b] = A.S.view, r = $('tl').getBoundingClientRect(), at = a + (e.clientX - r.left) / r.width * (b - a);
    if (e.ctrlKey || e.metaKey) { e.preventDefault(); zoomBy(e.deltaY > 0 ? 1.25 : 0.8, at); return }
    const dx = e.shiftKey ? e.deltaY : e.deltaX;
    if (zoomed() && Math.abs(dx) > Math.abs(e.shiftKey ? 0 : e.deltaY)) { e.preventDefault(); const k = (b - a) / r.width; setView(a + dx * k, b + dx * k) }
  }, { passive: false });
  // the overview: click or drag to move the visible part
  $('overview').addEventListener('pointerdown', e => {
    if (!A.S || e.button !== 0) return;
    const ov = $('overview'); ov.setPointerCapture(e.pointerId);
    const go = ev => { const r = ov.getBoundingClientRect(), s = (ev.clientX - r.left) / r.width * curFile().len, span = A.S.view[1] - A.S.view[0]; setView(s - span / 2, s + span / 2) };
    go(e);
    const up = () => { ov.removeEventListener('pointermove', go); ov.removeEventListener('pointerup', up); ov.removeEventListener('pointercancel', up) };
    ov.addEventListener('pointermove', go); ov.addEventListener('pointerup', up); ov.addEventListener('pointercancel', up);
  });

  // ---------- keys: Space plays, S splits, Delete removes, Z zooms to the sound, L loops, Ctrl+Z undoes ----------
  document.addEventListener('keydown', e => {
    if (!inStudio() || A.busy || document.querySelector('.info:popover-open')) return;
    if (!A.S) { if (e.key === 'Escape') { e.preventDefault(); closeStudio() } return }
    const el = e.target, tag = el && el.tagName, typing = tag === 'INPUT' && !/^(radio|checkbox|range|button|file)$/.test(el.type) || tag === 'TEXTAREA' || tag === 'SELECT';
    if ((e.ctrlKey || e.metaKey) && !e.shiftKey && !e.altKey && e.key.toLowerCase() === 'z') { if (typing) return; e.preventDefault(); undo(); return }
    if (typing || e.ctrlKey || e.metaKey || e.altKey) return;
    const k = e.key;
    if (k === ' ') { e.preventDefault(); if (A.tracksActive && A.tracksActive()) A.toggleTracks(); else A.cur ? stop() : play() }
    else if (k === 's' || k === 'A.S') { e.preventDefault(); split() }
    else if (k === 'j' || k === 'J') { e.preventDefault(); join() }
    else if (k === 'g' || k === 'G') { e.preventDefault(); A.game ? stop() : gamePlay() }
    else if (k === 'Delete' || k === 'Backspace') { if (A.S.sel) { e.preventDefault(); removeClip(A.S.sel) } }
    else if (k === 'z' || k === 'Z') { e.preventDefault(); zoomFit() }
    else if (k === 'l' || k === 'L') { e.preventDefault(); $('loopBtn').click() }
    else if (k === 'Escape') { e.preventDefault(); if (A.S.sel) { stop(); A.S.sel = null; render() } else closeStudio() }
  });

  // ---------- names from a script ----------
  function linesOf() { return $('linesText').value.split(/\r?\n/).map(x => x.trim()).filter(Boolean) }
  function linesCount() {
    if (!A.S) { $('linesCount').textContent = ''; return }
    const L = linesOf().length, n = fileClips().length;
    $('linesCount').textContent = !L ? '' : L === n ? t('linesMatch', { lines: L, sounds: n }) : L > n ? t('linesMore', { lines: L, sounds: n, k: L - n }) : t('linesFewer', { lines: L, sounds: n, k: n - L });
  }
  $('linesText').addEventListener('input', linesCount);
  $('linesPop').addEventListener('toggle', e => { if (e.newState === 'open') { linesCount(); $('linesText').focus() } });
  $('linesApply').addEventListener('click', () => {
    if (!A.S) return;
    const L = linesOf(), list = fileClips(); if (!L.length) return;
    pushHist(); list.forEach((c, i) => { c.line = L[i] || null; if (L[i]) c.name = null });
    $('linesPop').hidePopover(); render(); note(t('linesDone', { n: Math.min(L.length, list.length) }));
  });

  // ---------- recording (9): straight from the microphone, nothing leaves the computer ----------
  let rec = null;
  const fmtRec = sec => Math.floor(sec / 60) + ':' + String(Math.floor(sec % 60)).padStart(2, '0');
  function recUi() { $('recL').textContent = rec ? t('recStop', { time: fmtRec(rec.n / rec.sr) }) : t('record'); $('recBtn').title = rec ? '' : t('record'); $('recBtn').classList.toggle('rec-on', !!rec) }
  async function recStart() {
    stop();
    try {
      const stream = await navigator.mediaDevices.getUserMedia({ audio: { echoCancellation: false, noiseSuppression: false, autoGainControl: false } });
      const ctx = new (window.AudioContext || window.webkitAudioContext)();
      await ctx.audioWorklet.addModule('src/rec-worklet.js');
      const src = ctx.createMediaStreamSource(stream), node = new AudioWorkletNode(ctx, 'chomp-rec'), mute = ctx.createGain(); mute.gain.value = 0;
      src.connect(node); node.connect(mute); mute.connect(ctx.destination);
      rec = { stream, ctx, parts: [], n: 0, sr: ctx.sampleRate, loud: false };
      node.port.onmessage = e => {
        if (!rec) return;
        const chs = e.data; rec.parts.push(chs); rec.n += chs[0].length;
        if (!rec.loud) for (const c of chs) for (const v of c) if (Math.abs(v) >= 0.99) { rec.loud = true; break }
        if (rec.n % (rec.sr / 4) < chs[0].length) { recUi(); note(rec.loud ? t('recLoud') : t('recording'), rec.loud) }
      };
      recUi(); note(t('recording'));
    } catch (e) { rec = null; recUi(); note(t('recDenied'), true) }
  }
  function recStop() {
    const r = rec; rec = null; recUi();
    r.stream.getTracks().forEach(x => x.stop()); r.ctx.close();
    if (!r.n) return;
    const ch = r.parts[0].length, chs = Array.from({ length: ch }, () => new Float32Array(r.n)); let at = 0;
    for (const p of r.parts) { for (let c = 0; c < ch; c++) chs[c].set(p[c], at); at += p[0].length }
    const d = new Date(), pad = x => String(x).padStart(2, '0'), name = 'recording ' + d.getFullYear() + '-' + pad(d.getMonth() + 1) + '-' + pad(d.getDate()) + ' ' + pad(d.getHours()) + '-' + pad(d.getMinutes()) + '.wav';
    load([new File([C.encodeWav(chs, r.sr)], name, { type: 'audio/wav' })], false, true);
  }
  $('recBtn').addEventListener('click', () => rec ? recStop() : recStart());
  recUi(); $('linesBtn').title = t('linesBtn');

  return { drawEmpty, renderInsp, draw };
};
