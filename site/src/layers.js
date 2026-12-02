// Chomp Studio, Layers: tracks under the timeline that stack sounds into one bigger sound (a hit, some debris, a low boom).
// Drag a sound from the list on the right onto a track. Sounds on different tracks play at the same time; on one track
// they follow each other, so the same short sound can sound twice in a row. A sound on a track is linked to its block
// in the timeline (by the block's id, which survives undo): click it and the block opens above, edit it there and the
// track follows as you drag. Each sound is made like a download (fades, the loudness of the sound type), so 0 dB on a
// track means "as loud as the others"; the sum gets the loudness of the sound type again. app.js calls ChompLayers(A) once.
window.ChompLayers = function (A) {
  'use strict';
  const { C, $, t, stop, note, fmtLen, minus, autoNames, sizeCanvas, save, count, playChs, select, peaks, gainAt } = A;
  const T = [];          // tracks: { db, items: [{ uid, cid, clip, at (s) }] }
  let sel = null, uids = 0, drag = null, raf = 0, v0 = 0, v1 = 1, ownView = false, ph = 0, active = false;
  const ROW = 64, RULER = 22, MAXAT = 600;   // CSS pixels; a sound starts at most 10 minutes in

  // ---------- the model ----------
  // the live block for an item: the one with its id in the open files, or the last one seen (a block removed later still sounds)
  function clipOf(it) {
    const S = A.S, live = S && S.clips.find(c => c.id === it.cid);
    if (live) it.clip = live;
    return it.clip;
  }
  const lenOf = it => { const c = clipOf(it); return (c.end - c.start) / c.f.sr };
  const endOf = it => it.at + lenOf(it);
  const items = () => T.flatMap(tr => tr.items);
  const total = () => items().reduce((m, it) => Math.max(m, endOf(it)), 0);
  const trackOf = it => T.find(tr => tr.items.includes(it));
  const nameOf = c => { const S = A.S; return (S && S.clips.includes(c) && autoNames().get(c)) || c.name || C.baseName(c.f.name) };
  const snap5 = s => Math.max(0, Math.min(MAXAT, Math.round(s * 200) / 200));
  function tidy() { for (let i = T.length - 1; i >= 0; i--) if (!T[i].items.length) T.splice(i, 1) }
  function place(c, k, at) {
    if (k >= T.length) { T.push({ db: 0, items: [] }); k = T.length - 1 }
    const it = { uid: ++uids, cid: c.id, clip: c, at: snap5(at) };
    T[k].items.push(it); return it;
  }
  const endOfTrack = k => T[k] ? T[k].items.reduce((m, it) => Math.max(m, endOf(it)), 0) : 0;

  // a sound as it sounds: made like a download, at the loudness of the current sound type (cached until the block changes)
  const pcCache = new WeakMap();
  function pieceOf(c) {
    const key = [A.kind, A.lufs, c.start, c.end, c.fadeIn, c.fadeOut, c.rumble, !!c.f.monoOut].join(':'), h = pcCache.get(c);
    if (h && h.key === key) return h.v;
    const v = C.makePiece(c.f.chs, c.f.sr, c.start, c.end, { kind: A.kind, lufs: A.lufs, fadeIn: c.fadeIn, fadeOut: c.fadeOut, level: true, loop: false, rumble: c.rumble, mono: !!c.f.monoOut });
    pcCache.set(c, { key, v }); return v;
  }
  function mix() {
    const all = T.flatMap(tr => tr.items.map(it => ({ it, db: tr.db })));
    if (!all.length) return null;
    const sr = clipOf(all[0].it).f.sr;
    return C.mixLayers(all.map(({ it, db }) => { const c = clipOf(it); return { chs: pieceOf(c).chs, sr: c.f.sr, at: it.at, db } }), sr, { kind: A.kind, lufs: A.lufs });
  }

  // ---------- adding: from the list, or files (they join the open files, so they can be edited above) ----------
  function addClip(c, k, at) {
    stop();
    if (k == null) k = sel ? T.indexOf(trackOf(sel)) : 0;
    if (k < 0) k = 0;
    if (at == null) at = endOfTrack(k);
    sel = place(c, k, at); render(); note(t('layPlaced', { name: nameOf(c), n: T.indexOf(trackOf(sel)) + 1 }));
  }
  // files: opened next to the files already open, so they show up in Media. Dropped on the tracks (e), their sounds also go
  // onto the track where they land, as far apart as in the recording.
  async function addFiles(list, e) {
    const files = [...list].filter(f => f && f.size > 0); if (!files.length) return;
    const before = new Set(A.S ? A.S.clips.map(c => c.id) : []);
    const spot = e ? where(e) : null;
    await A.load(files, undefined, false, true);
    const S = A.S; if (!S) return;
    const fresh = S.clips.filter(c => !before.has(c.id)); if (!fresh.length) return;
    if (!spot) { render(); note(t(fresh.length === 1 ? 'layImportedOne' : 'layImported', { n: fresh.length })); return }
    let k = spot.k, at = spot.at, first = null;
    for (let fi = Math.min(...fresh.map(c => c.fi)); fi <= Math.max(...fresh.map(c => c.fi)); fi++) {
      const mine = fresh.filter(c => c.fi === fi); if (!mine.length) continue;
      const a0 = mine[0].start;
      for (const c of mine) { const it = place(c, k, at + (c.start - a0) / c.f.sr); k = T.indexOf(trackOf(it)); first = first || it }
      at = endOfTrack(k);
    }
    sel = first; render();
    note(t('layAddedN', { n: fresh.length, k: k + 1 }));
  }
  $('layFiles').addEventListener('change', e => { const f = [...e.target.files]; e.target.value = ''; addFiles(f) });

  // ---------- the selected sound: duplicate (right after itself), remove ----------
  function dup() {
    if (!sel) return; stop();
    const tr = trackOf(sel), it = { uid: ++uids, cid: sel.cid, clip: sel.clip, at: snap5(endOf(sel)) };
    tr.items.push(it); sel = it; render();
  }
  function del() {
    if (!sel) return; stop();
    const tr = trackOf(sel), k = T.indexOf(tr), name = nameOf(clipOf(sel));
    tr.items.splice(tr.items.indexOf(sel), 1);
    sel = tr.items[0] || null; tidy(); render(); note(t('layRemoved', { name, n: k + 1 }));
  }
  $('layDup').title = t('layDup') + ' (D)'; $('layDel').title = t('layDel');
  $('layDup').addEventListener('click', dup);
  $('layDel').addEventListener('click', del);

  // ---------- playing and saving ----------
  $('layPlay').addEventListener('click', () => {
    if (A.cur && A.cur.mix) { stop(); return }
    toggle();
  });
  // play the tracks from their playhead (from the start when it is past the end); Space does this when the tracks are active
  function toggle() {
    if (A.cur) { stop(); return }
    const m = mix(); if (!m) return;
    if (ph >= m.chs[0].length / m.sr - 0.01) ph = 0;
    const from = Math.round(ph * m.sr);
    playChs(m.chs.map(ch => ch.subarray(from)), m.sr); playFrom = ph; tick();
  }
  let playFrom = 0;
  $('layMp3').setAttribute('aria-label', t('layMp3Of')); $('layMp3').title = t('layMp3Of');
  $('layMp3').addEventListener('click', async () => {
    const m = mix(); if (!m) return;
    stop();
    let L; try { L = await A.lame() } catch (e) { note(t('errMp3'), true); return }
    const n = items().length, name = C.baseName(nameOf(clipOf(T[0].items[0])) + '_layered') + '.mp3';
    try { save(C.encodeMp3(m.chs, m.sr, L), name, 'audio/mpeg'); note(t(n === 1 ? 'layDownloadedOne' : 'layDownloaded', { file: name, n })); count('layers', n) }
    catch (e) { note(t('errMemory', { name }), true) }
  });
  $('layDownload').addEventListener('click', () => {
    const m = mix(); if (!m) return;
    stop();
    const n = items().length, name = C.baseName(nameOf(clipOf(T[0].items[0])) + '_layered') + '.wav';
    try { save(C.encodeWav(m.chs, m.sr), name, 'audio/wav'); note(t(n === 1 ? 'layDownloadedOne' : 'layDownloaded', { file: name, n })); count('layers', n) }
    catch (e) { note(t('errMemory', { name }), true) }
  });
  // the playhead while the layers play
  function tick() { cancelAnimationFrame(raf); const go = () => { draw(); if (A.cur && A.cur.mix) raf = requestAnimationFrame(go); else draw() }; raf = requestAnimationFrame(go) }
  const playPos = () => A.cur && A.cur.mix && A.ac ? playFrom + A.ac.currentTime - A.cur.t0 : ph;

  // ---------- the canvas: a ruler, one lane per track, and an empty lane for a new track ----------
  const cv = $('layCv');
  // a label every 70 CSS pixels at most
  const tickStep = (span, w) => [0.01, 0.02, 0.05, 0.1, 0.2, 0.5, 1, 2, 5, 10, 15, 30, 60].find(s => span / s <= Math.max(2, Math.min(10, w / 70))) || 120;
  function geom() {
    const r = cv.getBoundingClientRect();
    return { r, W: r.width, X: s => (s - v0) / (v1 - v0) * r.width, toS: px => v0 + px / r.width * (v1 - v0) };
  }
  // where a pointer is on the canvas: track index (T.length = the new-track lane) and time
  function where(e) {
    const { r, toS } = geom(), y = e.clientY - r.top;
    return { k: Math.max(0, Math.min(T.length, Math.floor((y - RULER) / ROW))), at: toS(e.clientX - r.left), x: e.clientX - r.left, y, inside: e.clientX >= r.left && e.clientX <= r.right && e.clientY >= r.top && e.clientY <= r.bottom };
  }
  // snap a start to 5 ms, or to the start or end of another sound when it is within 8 pixels
  function snapAt(s, len, not) {
    const { toS } = geom(), thr = toS(8); let best = snap5(s), d = thr;
    for (const it of items()) {
      if (it === not) continue;
      for (const edge of [it.at, endOf(it)]) for (const [mine, off] of [[s, 0], [s + len, len]]) if (Math.abs(mine - edge) < d) { d = Math.abs(mine - edge); best = Math.max(0, edge - off) }
    }
    return best;
  }
  function hitItem(e) {
    const { k, at } = where(e); if (k >= T.length || e.clientY - cv.getBoundingClientRect().top < RULER) return null;
    return [...T[k].items].reverse().find(it => at >= it.at && at <= endOf(it)) || null;
  }
  function draw() {
    if ($('studio').hidden) return;
    const H = RULER + ROW * Math.max(T.length + 1, 3);
    if (cv.style.height !== H + 'px') cv.style.height = H + 'px';
    const { W, H: h, d } = sizeCanvas(cv), g = cv.getContext('2d'), cs = getComputedStyle(cv), v = n => cs.getPropertyValue(n).trim();
    const X = s => (s - v0) / (v1 - v0) * W, R = RULER * d, RH = ROW * d;
    g.clearRect(0, 0, W, h); g.fillStyle = v('--l-bg'); g.fillRect(0, 0, W, h);
    // ruler and grid
    const step = tickStep(v1 - v0, W / d);
    g.fillStyle = v('--l-ruler'); g.fillRect(0, 0, W, R);
    g.font = `600 ${11 * d}px Figtree, system-ui, sans-serif`; g.textBaseline = 'middle';
    for (let k = Math.ceil(v0 / step - 1e-9); k * step <= v1; k++) {
      const x = Math.round(X(k * step)); g.fillStyle = v('--l-grid'); g.fillRect(x, R, d, h - R);
      g.fillStyle = v('--l-text'); g.fillText((step < 1 ? (k * step).toFixed(step < 0.1 ? 2 : 1) : String(k * step)) + ' s', x + 4 * d, R / 2);
    }
    // lanes
    T.forEach((tr, k) => {
      const y = R + k * RH; g.fillStyle = v(k % 2 ? '--l-lane2' : '--l-lane'); g.fillRect(0, y, W, RH);
      const gain = Math.pow(10, tr.db / 20);
      for (const it of tr.items) {
        const c = clipOf(it), x0 = X(it.at), x1 = X(endOf(it)), on = it === sel, twin = sel && !on && it.cid === sel.cid;
        if (x1 < 0 || x0 > W) continue;
        g.fillStyle = v(on ? '--l-block-sel' : '--l-block'); g.fillRect(x0, y + 3 * d, x1 - x0, RH - 6 * d);
        // the wave as the download gets it: the block's samples through its fades, at the track's volume
        const per = (c.end - c.start) / Math.max(1, x1 - x0), xa = Math.max(0, Math.floor(x0)), xb = Math.min(W, Math.ceil(x1)), w = Math.max(1, xb - xa);
        const a = c.start + (xa - x0) * per, pk = peaks(c.f, Math.max(c.start, a), Math.min(c.end, a + w * per), w, 'lay' + it.uid), mid = y + RH / 2 + 5 * d, amp = (RH - 18 * d) / 2;
        g.fillStyle = v('--l-wave');
        for (let x = 0; x < w; x++) { const k2 = gainAt(c, a + (x + 0.5) * per) * gain, hi = Math.min(1, pk[2 * x + 1] * k2), lo = Math.max(-1, pk[2 * x] * k2); g.fillRect(xa + x, mid - hi * amp, 1, Math.max(d, (hi - lo) * amp)) }
        g.save(); g.beginPath(); g.rect(x0, y, x1 - x0, RH); g.clip();
        g.fillStyle = v('--l-text'); g.font = `700 ${11 * d}px Figtree, system-ui, sans-serif`; g.fillText(nameOf(c), Math.max(x0, 0) + 5 * d, y + 11 * d); g.restore();
        g.strokeStyle = v(on || twin ? '--l-ink' : '--l-line'); g.lineWidth = (on ? 2.5 : 1.25) * d; g.setLineDash(twin ? [4 * d, 3 * d] : []);
        g.strokeRect(x0 + g.lineWidth / 2, y + 3 * d, Math.max(2 * d, x1 - x0 - g.lineWidth), RH - 6 * d); g.setLineDash([]);
      }
    });
    // the empty lane: a new track, or a hint when there is nothing yet
    { const y = R + T.length * RH; g.fillStyle = v('--l-text'); g.globalAlpha = 0.65; g.font = `600 ${12 * d}px Figtree, system-ui, sans-serif`; g.fillText(t(T.length ? 'layNewLane' : 'layEmptyLane'), 10 * d, y + RH / 2); g.globalAlpha = 1 }
    // a sound being dragged in from the list
    if (drag && drag.ghost && drag.spot) {
      const { k, at } = drag.spot, y = R + k * RH, x0 = X(at), x1 = X(at + drag.len);
      g.strokeStyle = v('--l-ink'); g.lineWidth = 2 * d; g.setLineDash([5 * d, 4 * d]); g.strokeRect(x0, y + 3 * d, x1 - x0, RH - 6 * d); g.setLineDash([]);
    }
    // the playhead while the layers play
    if (T.length) { const x = X(playPos()); g.fillStyle = v('--l-play'); g.fillRect(x - d, 0, 2 * d, h); g.beginPath(); g.moveTo(x - 6 * d, 0); g.lineTo(x + 6 * d, 0); g.lineTo(x, 8 * d); g.closePath(); g.fill() }
  }

  // ---------- on the canvas: click to open a sound above, drag to move it in time or to another track, Alt+drag copies ----------
  cv.addEventListener('pointerdown', e => {
    if (e.button !== 0) return;
    const it0 = hitItem(e);
    if (!it0) {
      stop(); const seek = ev => { ph = Math.max(0, geom().toS(ev.clientX - cv.getBoundingClientRect().left)); draw() };
      seek(e); cv.setPointerCapture(e.pointerId);
      const up = () => { cv.removeEventListener('pointermove', seek); cv.removeEventListener('pointerup', up); cv.removeEventListener('pointercancel', up) };
      cv.addEventListener('pointermove', seek); cv.addEventListener('pointerup', up); cv.addEventListener('pointercancel', up);
      if (sel) { sel = null; render() } return
    }
    e.preventDefault(); cv.focus({ preventScroll: true }); cv.setPointerCapture(e.pointerId); stop();
    let it = it0; const p0 = where(e), at0 = it.at, len = lenOf(it); let moved = false;
    sel = it; pick(it); render();
    const mv = ev => {
      if (!moved && Math.abs(ev.clientX - e.clientX) < 4 && Math.abs(ev.clientY - e.clientY) < 6) return;
      if (!moved && ev.altKey) { it = { uid: ++uids, cid: it.cid, clip: it.clip, at: it.at }; trackOf(it0).items.push(it); sel = it }
      moved = true;
      const p = where(ev), tr = trackOf(it), k = Math.min(p.k, T.length);
      it.at = snapAt(at0 + (p.at - p0.at), len, it);
      if (k !== T.indexOf(tr)) { tr.items.splice(tr.items.indexOf(it), 1); if (k >= T.length) T.push({ db: 0, items: [] }); T[k].items.push(it) }   // empty tracks go on release
      draw();
    };
    const up = () => { cv.removeEventListener('pointermove', mv); cv.removeEventListener('pointerup', up); cv.removeEventListener('pointercancel', up); tidy(); render() };
    cv.addEventListener('pointermove', mv); cv.addEventListener('pointerup', up); cv.addEventListener('pointercancel', up);
  });
  cv.addEventListener('pointermove', e => { if (!e.buttons) cv.style.cursor = hitItem(e) ? 'grab' : 'default' });
  // open the sound's block in the timeline above, when its file is still open
  function pick(it) { const S = A.S, c = clipOf(it); if (S && S.clips.includes(c)) select(c) }
  // keys on the canvas (they stay here, so Delete does not remove the block above)
  cv.addEventListener('keydown', e => {
    if (e.ctrlKey || e.metaKey) return;
    const k = e.key;
    if (!sel) { if (/^Arrow/.test(k) && T.length) { e.preventDefault(); e.stopPropagation(); sel = T[0].items[0]; pick(sel); render() } return }
    if (k === 'Delete' || k === 'Backspace') { e.preventDefault(); e.stopPropagation(); del() }
    else if (k === 'd' || k === 'D') { e.preventDefault(); e.stopPropagation(); dup() }
    else if (k === 'ArrowLeft' || k === 'ArrowRight') { e.preventDefault(); e.stopPropagation(); stop(); sel.at = snap5(sel.at + (k === 'ArrowLeft' ? -1 : 1) * (e.shiftKey ? 0.05 : 0.005)); render() }
    else if (k === 'ArrowUp' || k === 'ArrowDown') {
      e.preventDefault(); e.stopPropagation(); stop();
      const tr = trackOf(sel), to = T.indexOf(tr) + (k === 'ArrowUp' ? -1 : 1);
      if (to < 0 || (to >= T.length && tr.items.length === 1)) return;
      tr.items.splice(tr.items.indexOf(sel), 1); if (to >= T.length) T.push({ db: 0, items: [] }); T[to].items.push(sel); tidy(); render();
    }
  });

  // ---------- the list of sounds: every block in the open files, per file; drag one onto a track ----------
  const mk = (tag, cls) => { const e = document.createElement(tag); if (cls) e.className = cls; return e };
  let seenIn = null; const seen = new Set(), freshAt = new Map();   // sounds Media has shown; a new one lights up for a moment
  function renderBin() {
    if (drag) return;
    const S = A.S, list = $('layBin');
    $('layBinEmpty').hidden = !!(S && S.clips.length);
    if (!S) { list.replaceChildren(); return }
    const names = autoNames(), out = [];
    S.files.forEach((f, fi) => {
      const mine = S.clips.filter(c => c.fi === fi); if (!mine.length) return;
      const base = C.baseName(f.name);
      if (mine.length > 1) { const h = mk('li', 'bin-file'); h.textContent = base; h.title = f.name; out.push(h) }
      for (const c of mine) {
        const li = mk('li', 'bin-item' + (mine.length > 1 ? ' sub' : '')), nm = mk('span', 'bin-name'), ln = mk('span', 'bin-len'), len = (c.end - c.start) / c.f.sr, full = names.get(c);
        nm.textContent = mine.length > 1 && full.startsWith(base) && full.length > base.length ? full.slice(base.length).replace(/^[_ -]+/, '') : full;
        li.title = full; ln.textContent = fmtLen(len);
        li.tabIndex = 0; li.setAttribute('role', 'button'); li.setAttribute('aria-label', t('layBinItem', { name: names.get(c), len: fmtLen(len) }));
        li.classList.toggle('on', c === S.sel);
        if (S === seenIn && !seen.has(c.id)) freshAt.set(c.id, Date.now());   // only a file added to the open ones, not a new start
        if (Date.now() - (freshAt.get(c.id) || 0) < 2400) li.classList.add('fresh');
        const plus = mk('button', 'bin-add'), k = Math.max(0, sel ? T.indexOf(trackOf(sel)) : 0);
        plus.type = 'button'; plus.innerHTML = '<svg class="i" viewBox="0 0 24 24" aria-hidden="true"><path d="M12 5v14M5 12h14"/></svg>'; plus.setAttribute('aria-label', t('layAddTo', { name: names.get(c), n: k + 1 })); plus.title = plus.getAttribute('aria-label');
        plus.addEventListener('pointerdown', e => e.stopPropagation()); plus.addEventListener('click', e => { e.stopPropagation(); addClip(c) });
        li.append(nm, ln, plus); binDrag(li, c, len); out.push(li);
      }
    });
    list.replaceChildren(...out);
    S.clips.forEach(c => seen.add(c.id)); seenIn = S;
  }
  function binDrag(li, c, len) {
    li.addEventListener('keydown', e => { if (e.target === li && (e.key === 'Enter' || e.key === ' ')) { e.preventDefault(); e.stopPropagation(); select(c) } });
    li.addEventListener('pointerdown', e => {
      if (e.button !== 0) return;
      e.preventDefault(); li.setPointerCapture(e.pointerId);
      drag = { c, len, ghost: null, spot: null };
      const mv = ev => {
        if (!drag.ghost) { if (Math.abs(ev.clientX - e.clientX) + Math.abs(ev.clientY - e.clientY) < 5) return; drag.ghost = mk('div', 'bin-ghost'); drag.ghost.textContent = li.querySelector('.bin-name').textContent; document.body.append(drag.ghost) }
        drag.ghost.style.transform = `translate(${ev.clientX + 10}px, ${ev.clientY + 10}px)`;
        const p = where(ev); drag.spot = p.inside && p.y >= RULER ? { k: p.k, at: snapAt(p.at, len, null) } : null;
        $('layers').classList.toggle('drop-on', !!drag.spot); draw();
      };
      const up = () => {
        li.removeEventListener('pointermove', mv); li.removeEventListener('pointerup', up); li.removeEventListener('pointercancel', up);
        const d = drag; drag = null; if (d.ghost) d.ghost.remove(); $('layers').classList.remove('drop-on');
        if (!d.ghost) select(c);                        // a click: open the sound in the editor above
        else if (d.spot) addClip(c, d.spot.k, d.spot.at);
        else draw();
      };
      li.addEventListener('pointermove', mv); li.addEventListener('pointerup', up); li.addEventListener('pointercancel', up);
    });
  }

  // ---------- the track heads: name and volume ----------
  function renderHeads() {
    const heads = T.map((tr, k) => {
      const d = mk('div', 'lay-hd'), nm = mk('span', 'lay-hd-name'), vo = mk('input'), out = mk('output');
      nm.textContent = t('layTrack', { n: k + 1 });
      vo.type = 'range'; vo.min = '-24'; vo.max = '6'; vo.step = '1'; vo.value = String(tr.db); vo.setAttribute('aria-label', t('layVolOf', { n: k + 1 }));
      const txt = () => (tr.db > 0 ? '+' : '') + minus(tr.db) + ' dB';
      out.textContent = txt();
      vo.addEventListener('input', () => { tr.db = +vo.value; out.textContent = txt(); stop(); draw() });
      d.append(nm, vo, out); return d;
    });
    const sp = mk('div', 'lay-hd lay-hd-new'); heads.push(sp);
    $('layHeads').replaceChildren(...heads);
  }

  function render() {
    if (sel && !trackOf(sel)) sel = null;
    const n = items().length;
    $('laySub').textContent = n ? (n === 1 ? t('layOne', { len: fmtLen(total()) }) : t(T.length === 1 ? 'layNOne' : 'layN', { n, k: T.length, len: fmtLen(total()) })) : '';
    $('layPlay').disabled = $('layDownload').disabled = !n; $('layMp3').disabled = $('layDownload').disabled;
    $('layDup').disabled = $('layDel').disabled = !sel;
    cv.setAttribute('aria-label', t('layCanvas'));
    if (!drag && !ownView) fit();
    renderHeads(); renderBin(); draw(); playUi();
  }
  function playUi() {
    const on = !!(A.cur && A.cur.mix);
    $('layPlay').classList.toggle('on', on); $('layPlayL').textContent = on ? t('stop') : t('layPlay');
  }
  // ---------- zoom: Ctrl or Cmd with the wheel where the pointer is, a sideways scroll (or Shift) moves along; the buttons ----------
  function fit() { v0 = 0; v1 = Math.max(0.5, total() * 1.15) }
  function zoomBy(k, at) {
    const span = Math.max(0.05, Math.min(MAXAT, (v1 - v0) * k));
    if (at == null) at = (v0 + v1) / 2;
    v0 = Math.max(0, at - (at - v0) / (v1 - v0) * span); v1 = v0 + span; ownView = true; draw();
  }
  cv.addEventListener('wheel', e => {
    const { toS, r } = geom();
    if (e.ctrlKey || e.metaKey) { e.preventDefault(); zoomBy(e.deltaY > 0 ? 1.25 : 0.8, toS(e.clientX - r.left)); return }
    const dx = e.shiftKey ? e.deltaY : e.deltaX;
    if (Math.abs(dx) > Math.abs(e.shiftKey ? 0 : e.deltaY)) { e.preventDefault(); const k = (v1 - v0) / r.width, span = v1 - v0; v0 = Math.max(0, v0 + dx * k); v1 = v0 + span; ownView = true; draw() }
  }, { passive: false });
  $('layZoomIn').addEventListener('click', () => zoomBy(0.6, sel ? sel.at + lenOf(sel) / 2 : null));
  $('layZoomOut').addEventListener('click', () => zoomBy(1 / 0.6));
  $('layZoomFit').addEventListener('click', () => { ownView = false; fit(); draw() });
  // which part has the focus: the tracks (Space plays them) or the editor above (Space plays the sound)
  const setActive = on => { if (on !== active) { active = on; $('layers').classList.toggle('active', on) } };
  document.addEventListener('pointerdown', e => setActive(!!(e.target.closest && e.target.closest('#layers'))), true);
  document.addEventListener('focusin', e => { if (e.target.closest && e.target.closest('#studio')) setActive(!!e.target.closest('#layers')) });
  new ResizeObserver(() => draw()).observe(cv);
  matchMedia('(prefers-color-scheme: dark)').addEventListener('change', () => draw());
  render();
  return { render, draw, playUi, addFiles, toggle, active: () => active && T.length > 0 };
};
