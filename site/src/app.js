// Chomp interface. Chomp Trim: read the files, let the core find the sounds, show them simply, download.
// Chomp Studio: its own full-window screen where every sound is a block on a timeline you can adjust.
// Everything happens in this tab. Nothing is sent anywhere (the CSP has connect-src 'none').
(function () {
  'use strict';
  const C = window.ChompCore, $ = id => document.getElementById(id);
  const fill = (s, o) => s.replace(/\{(\w+)\}/g, (m, k) => (k in o ? o[k] : m));
  const t = (k, o) => fill(STR[k], o || {});
  const minus = x => String(x).replace('-', '−');
  const reduced = matchMedia('(prefers-reduced-motion: reduce)');

  // ---------- static text and the critter ----------
  document.querySelectorAll('[data-str]').forEach(el => { el.textContent = STR[el.dataset.str] });
  const infoVals = { gap: String(C.GAP_MS / 1000), fin: C.FADE_IN_MS, fout: C.FADE_OUT_MS, fx: minus(C.KINDS.fx.lufs), voice: minus(C.KINDS.voice.lufs), amb: minus(C.KINDS.ambience.lufs), music: minus(C.KINDS.music.lufs) };
  $('infoList').replaceChildren(...STR.info.map(s => { const li = document.createElement('li'); li.textContent = fill(s, infoVals); return li }));
  // feet and horns sit behind the body; the jaw (mouth and tongue) closes for the bite, the fangs stay put
  const CRITTER = '<ellipse class="c-foot" cx="22" cy="57.5" rx="6" ry="3.5"/><ellipse class="c-foot" cx="42" cy="57.5" rx="6" ry="3.5"/>' +
    '<path class="c-horn" d="M17.5 14.5C14 11 13.5 6.5 16 3.5c2.5 2.5 5 5.5 6.5 8.5z"/><path class="c-horn" d="M46.5 14.5C50 11 50.5 6.5 48 3.5c-2.5 2.5-5 5.5-6.5 8.5z"/>' +
    '<path class="c-body" d="M32 9c15 0 26 10.5 26 25.5C58 48.5 47 57 32 57S6 48.5 6 34.5C6 19.5 17 9 32 9z"/>' +
    '<ellipse class="c-cheek" cx="13" cy="37.5" rx="3.2" ry="2.1"/><ellipse class="c-cheek" cx="51" cy="37.5" rx="3.2" ry="2.1"/>' +
    '<circle class="c-eye" cx="23.5" cy="24.5" r="7"/><circle class="c-eye" cx="40.5" cy="24.5" r="7"/>' +
    '<circle class="c-pupil" cx="25" cy="26" r="3.4"/><circle class="c-pupil" cx="39" cy="26" r="3.4"/>' +
    '<circle class="c-shine" cx="26.3" cy="24.6" r="1.2"/><circle class="c-shine" cx="40.3" cy="24.6" r="1.2"/>' +
    '<g class="jaw"><path class="c-mouth" d="M17 36Q32 40.5 47 36C47 46 40.5 52 32 52S17 46 17 36z"/>' +
    '<path class="c-tongue" d="M25.5 49.3C27 45.5 37 45.5 38.5 49.3 34.5 51.4 29.5 51.4 25.5 49.3z"/></g>' +
    '<path class="c-tooth" d="M21 37.3l5 1.1-2.9 4.6zM43 37.3l-5 1.1 2.9 4.6z"/>';
  document.querySelectorAll('[data-critter]').forEach(s => { s.innerHTML = CRITTER });
  function bite() {
    if (reduced.matches) return;
    document.querySelectorAll('.top .critter').forEach(c => { c.classList.remove('bite'); void c.getBoundingClientRect(); c.classList.add('bite') });
  }

  // ---------- reading files ----------
  // the sample rate in the file header, so decoding keeps it (decodeAudioData resamples to its context's rate)
  function sniffRate(u8) {
    const v = new DataView(u8.buffer, u8.byteOffset, u8.byteLength), tag = (p, s) => [...s].every((ch, i) => u8[p + i] === ch.charCodeAt(0));
    const find = (s, from, to) => { for (let p = from; p < Math.min(u8.length - s.length, to); p++) if (tag(p, s)) return p; return -1 };
    if (u8.length < 16) return 0;
    if (tag(0, 'RIFF') && tag(8, 'WAVE')) { const p = find('fmt ', 12, 4096); return p > 0 ? v.getUint32(p + 12, true) : 0 }
    if (tag(0, 'fLaC')) return (u8[18] << 12) | (u8[19] << 4) | (u8[20] >> 4);
    if (tag(0, 'OggS')) { if (find('OpusHead', 0, 512) > 0) return 48000; const p = find('\x01vorbis', 0, 512); if (p > 0) return v.getUint32(p + 12, true); const f = find('\x7fFLAC', 0, 512); if (f > 0) return (u8[f + 27] << 12) | (u8[f + 28] << 4) | (u8[f + 29] >> 4); return 0 }
    const m = find('mp4a', 0, Math.min(u8.length, 1 << 20)); if (m > 0) return v.getUint16(m + 28, false);
    let p = 0; if (tag(0, 'ID3')) p = 10 + ((u8[6] & 127) << 21 | (u8[7] & 127) << 14 | (u8[8] & 127) << 7 | (u8[9] & 127));
    for (const end = Math.min(u8.length - 4, p + 65536); p < end; p++) {
      if (u8[p] !== 0xFF || (u8[p + 1] & 0xE0) !== 0xE0) continue;
      const ver = (u8[p + 1] >> 3) & 3, layer = (u8[p + 1] >> 1) & 3, ri = (u8[p + 2] >> 2) & 3;
      if (ver === 1 || layer === 0 || ri === 3) continue;
      return [44100, 48000, 32000][ri] / (ver === 3 ? 1 : ver === 2 ? 2 : 4);
    }
    return 0;
  }
  async function decode(file) {
    const bytes = await file.arrayBuffer(), u8 = new Uint8Array(bytes), crc = C.crc32(u8.subarray(0, 65536));
    let sr = sniffRate(u8); if (!(sr >= 3000 && sr <= 768000)) sr = 48000;
    const oc = new OfflineAudioContext(1, 1, sr);
    const ab = await oc.decodeAudioData(bytes);
    if (ab.duration > C.MAX_SECONDS) throw Object.assign(new Error('long'), { why: 'long' });
    const chs = []; for (let c = 0; c < ab.numberOfChannels; c++) chs.push(ab.getChannelData(c).slice());
    return { name: file.name, sr: ab.sampleRate, chs, len: ab.length, crc };
  }
  function whyText(e, name) {
    const why = e && e.why ? e.why : e && (e.name === 'RangeError' || /memory/i.test(e.message || '')) ? 'memory' : 'read';
    return why === 'long' ? t('errLong', { name, min: C.MAX_SECONDS / 60 }) : why === 'memory' ? t('errMemory', { name }) : why === 'silent' ? t('errSilent', { name }) : t('errRead', { name });
  }
  // the view of a piece: the piece with some of the bitten silence around it, never into a neighbour

  // ---------- state ----------
  // S.files: decoded files. S.clips: every sound, in timeline order: {f, fi, start, end, fadeIn, fadeOut, level, name}
  // (samples; fades in ms; level true = match the loudness; name null = automatic). S.cur: the file on the timeline,
  // S.sel: the selected sound or null, S.view: the visible part [a, b] in samples, S.play: the playhead in samples.
  let S = null, busy = false, Layers = null;
  // the browser asks before a reload or close throws away open files
  addEventListener('beforeunload', e => { if (S && S.files.length) { e.preventDefault(); e.returnValue = '' } });
  const fmtLen = s => s.toFixed(3) + ' s';
  const fmtClock = s => Math.floor(s / 60) + ':' + (s % 60).toFixed(3).padStart(6, '0');
  // id: stays the same through undo (which copies the sounds), so a sound on a track (layers.js) keeps finding its block
  let clipIds = 0;
  const newClip = (f, fi, a, b) => ({ id: ++clipIds, f, fi, start: a, end: b, fadeIn: C.FADE_IN_MS, fadeOut: C.FADE_OUT_MS, level: true, name: null, loop: false, rumble: false, line: null });
  // how a sound is made, for playing and for saving: what you hear is what you get
  const optOf = c => ({ kind, lufs: customLufs, fadeIn: c.fadeIn, fadeOut: c.fadeOut, level: c.level, loop: c.loop, rumble: c.rumble, mono: !!c.f.monoOut });
  // the sound type (effects, voice, music, ambience, or your own value) sets the loudness for the whole set;
  // the result screen and the Studio each show the same choice; remembered in this browser
  const KIND_KEYS = { fx: ['kindFx'], voice: ['kindVoice'], music: ['kindMusic'], ambience: ['kindAmb'], custom: ['kindCustom'] };
  let kind = C.DEFAULT_KIND, customLufs = C.CUSTOM.start;
  try { const k = localStorage.getItem('chomp:kind'); if (KIND_KEYS[k]) kind = k; const v = localStorage.getItem('chomp:lufs'); if (v !== null) customLufs = C.clampLufs(v) } catch (e) { /* no storage */ }
  const targetOf = () => kind === 'custom' ? customLufs : C.KINDS[kind].lufs;
  function kindUi() {
    document.querySelectorAll('[data-kind-group]').forEach(g => {
      const sel = g.querySelector('select'), num = g.querySelector('input'), act = document.activeElement;
      if (!sel.options.length) for (const k of Object.keys(KIND_KEYS)) sel.add(new Option('', k));
      for (const o of sel.options) o.textContent = o.value === 'custom' ? t('kindCustom') : t('kindOption', { name: t(KIND_KEYS[o.value][0]), lufs: minus(C.KINDS[o.value].lufs) });
      sel.value = kind;
      num.closest('label').hidden = kind !== 'custom'; num.setAttribute('aria-label', t('kindCustomLabel'));
      if (act !== num) num.value = customLufs;
    });
    $('levelMatchL').textContent = t('levelMatch', { lufs: minus(targetOf()) });
  }
  const saveKind = () => { try { localStorage.setItem('chomp:kind', kind); localStorage.setItem('chomp:lufs', String(customLufs)) } catch (e) { /* no storage */ } };
  document.querySelectorAll('[data-kind-group] select').forEach(sel => sel.addEventListener('change', () => { kind = sel.value; saveKind(); stop(); kindUi(); if (S) render(); if (Layers) Layers.render() }));
  document.querySelectorAll('[data-kind-group] input').forEach(num => num.addEventListener('change', () => { customLufs = C.clampLufs(num.value); num.value = customLufs; saveKind(); stop(); kindUi(); if (S) render(); if (Layers) Layers.render() }));
  const loopTail = c => Math.min(Math.round(c.f.sr * C.LOOP_XF_MS / 1000), (c.end - c.start) >> 2);
  const pieceOf = c => C.makePiece(c.f.chs, c.f.sr, c.start, c.end, optOf(c));
  const wavOf = c => C.encodeWav(pieceOf(c).chs, c.f.sr, { loop: c.loop });
  const fileClips = () => S.clips.filter(c => c.fi === S.cur);
  const sortClips = () => S.clips.sort((x, y) => x.fi - y.fi || x.start - y.start);
  const curFile = () => S.files[S.cur];

  const inStudio = () => !$('studio').hidden;
  // whole: each file is one block over the whole file (the Studio opened on its own). In the Studio a new file stays in the Studio.
  // add: a file dropped into the Studio joins the files already open (a chip each) instead of replacing them.
  async function load(list, whole, split, add) {
    if (inStudio()) whole = split ? false : studioWhole;
    const files = [...list].filter(f => f && f.size > 0);
    if (!files.length || busy) return;
    busy = true; stop();
    const studio = whole || inStudio(), before = S ? 'result' : 'empty';
    const label = t('working', { name: files.length === 1 ? files[0].name : t('nFiles', { n: files.length }) });
    toast('');
    if (inStudio()) note(label + '…');
    else { $('working').textContent = label; $('empty').hidden = true; $('result').hidden = true; $('working').hidden = false }
    const done = [], errs = [];
    for (const f of files) {
      try {
        const d = await decode(f), found = whole ? [{ start: 0, end: d.len }] : C.findPieces(d.chs, d.sr);
        if (!found.length) throw Object.assign(new Error('silent'), { why: 'silent' });
        d.found = found; d.monoOut = C.sameChannels(d.chs); d.monoSame = d.monoOut;
        done.push({ d, found, saved: files.length === 1 ? recall(d) : null });
      } catch (e) { errs.push(whyText(e, f.name)) }
      await new Promise(r => setTimeout(r, 0));
    }
    $('working').hidden = true; busy = false;
    if (!done.length) { if (!inStudio()) $(before).hidden = false; note(errs.join(' '), true); return }
    if (add && S && inStudio()) {
      pushHist(); const base = S.files.length;
      done.forEach((x, k) => {
        const fi = base + k; S.files.push(x.d);
        if (x.saved) { x.d.monoOut = x.saved.mono; x.saved.clips.forEach(o => S.clips.push(Object.assign(newClip(x.d, fi, o.start, o.end), o))); return }
        x.found.forEach(r => S.clips.push(newClip(x.d, fi, r.start, r.end)));
      });
      sortClips(); S.multi = true;
      const first = S.clips.find(c => c.fi === base) || null;
      S.cur = base; S.sel = first; S.view = [0, curFile().len]; S.play = first ? first.start : 0;
      render();
      note([...errs, done.length === 1 ? t('addedFile', { name: done[0].d.name }) : t('addedFiles', { n: done.length })].join(' '), !!errs.length);
      bite(); return;
    }
    const multi = done.length > 1, clips = [];
    done.forEach((x, fi) => {
      const ranges = multi && !whole ? [{ start: x.found[0].start, end: x.found[x.found.length - 1].end }] : x.found;
      if (x.saved) { x.d.monoOut = x.saved.mono; x.saved.clips.forEach(o => clips.push(Object.assign(newClip(x.d, fi, o.start, o.end), o))); return }
      ranges.forEach(r => clips.push(newClip(x.d, fi, r.start, r.end)));
    });
    S = { files: done.map(x => x.d), clips, multi, base: C.baseName(done[0].d.name), cur: 0, sel: clips[0], view: [0, done[0].d.len], play: clips[0].start, loop: false, hist: [], pending: null };
    if (studio) openStudio(clips[0], true);
    else { $('result').hidden = false; render(); $('resTitle').tabIndex = -1; $('resTitle').focus({ preventScroll: true }) }
    const monoN = done.filter(x => x.d.monoOut && !x.saved).map(x => t('monoNote', { name: x.d.name }));
    note([...errs, ...monoN].join(' '), !!errs.length);
    const back = done.filter(x => x.saved);
    if (back.length === 1 && !multi) toast(t('restored', { name: back[0].d.name }), t('startFresh'), () => startFresh(0), back[0].d.name);
    bite();
  }
  // forget what was remembered for one file and use Chomp's own cuts again
  function startFresh(fi) {
    const f = S.files[fi]; pushHist(); stop();
    S.clips = S.clips.filter(c => c.fi !== fi);
    const ranges = studioWhole && inStudio() ? [{ start: 0, end: f.len }] : f.found;
    ranges.forEach(r => S.clips.push(newClip(f, fi, r.start, r.end))); sortClips();
    f.monoOut = f.monoSame; S.sel = S.clips.find(c => c.fi === fi) || null; render();
  }

  // ---------- remembering cuts per file, in this browser only ----------
  const MEM = 'chomp:mem:', MEMLIST = 'chomp:memlist';
  function keyOf(d) { return MEM + d.name + ':' + d.len + ':' + d.sr + ':' + d.crc }
  function recall(d) {
    try { const v = JSON.parse(localStorage.getItem(keyOf(d)) || 'null'); return v && Array.isArray(v.clips) && v.clips.length && v.clips.every(o => o.end <= d.len) ? v : null } catch (e) { return null }
  }
  let memTimer = 0;
  function remember() {
    clearTimeout(memTimer);
    memTimer = setTimeout(() => {
      if (!S) return;
      try {
        let keys = JSON.parse(localStorage.getItem(MEMLIST) || '[]');
        S.files.forEach((d, fi) => {
          const k = keyOf(d), clips = S.clips.filter(c => c.fi === fi).map(c => ({ start: c.start, end: c.end, fadeIn: c.fadeIn, fadeOut: c.fadeOut, level: c.level, name: c.name, loop: c.loop, rumble: c.rumble, line: c.line }));
          if (!S.hist.length && !clips.some(c => c.name || c.loop || c.rumble || c.line)) return;   // nothing changed: nothing to remember
          localStorage.setItem(k, JSON.stringify({ clips, mono: !!d.monoOut })); keys = [k, ...keys.filter(x => x !== k)];
        });
        for (const k of keys.slice(30)) localStorage.removeItem(k);
        localStorage.setItem(MEMLIST, JSON.stringify(keys.slice(0, 30)));
      } catch (e) { /* storage full or blocked: Chomp works without it */ }
    }, 400);
  }

  // ---------- the two screens: the simple result (Chomp Trim) and the Studio ----------
  // whole: the Studio was opened on its own, so new files open untrimmed. The address gets #studio, so the Studio has its own link.
  let studioWhole = true;
  function openStudio(sel, fresh, whole) {
    stop();
    if (whole !== undefined) studioWhole = whole;
    if (!fresh) { $('result').hidden = true; $('empty').hidden = true }
    $('studio').hidden = false; document.body.classList.add('in-studio');
    if (location.hash !== '#studio') history.replaceState(null, '', '#studio');
    if (S) {
      S.sel = sel || null;
      if (sel) { S.cur = sel.fi; S.play = sel.start }
      S.view = [0, curFile().len];
    }
    render(); note('');
    $('sTitle').tabIndex = -1; $('sTitle').focus({ preventScroll: true });
  }
  function closeStudio() {
    stop(); if (S) S.pending = null;
    $('studio').hidden = true; document.body.classList.remove('in-studio');
    if (location.hash) history.replaceState(null, '', location.pathname + location.search);
    if (S) { $('result').hidden = false; render(); note(''); $('toStudio').focus({ preventScroll: true }) }
    else { $('empty').hidden = false; note(''); $('openStudio').focus({ preventScroll: true }) }
  }
  const studioOnItsOwn = e => { if (e) e.preventDefault(); if (!busy) openStudio(S ? S.sel || S.clips[0] : null, false, !S) };
  $('toStudio').addEventListener('click', () => openStudio(S.sel || S.clips[0], false, false));
  $('openStudio').addEventListener('click', studioOnItsOwn);
  $('studioLink').addEventListener('click', studioOnItsOwn);
  $('sBack').addEventListener('click', closeStudio);
  window.addEventListener('hashchange', () => { if (location.hash === '#studio' && !inStudio()) studioOnItsOwn(); else if (location.hash !== '#studio' && inStudio()) closeStudio() });

  // ---------- messages ----------
  function note(msg, err) {
    const el = inStudio() ? $('sDone') : !$('result').hidden ? $('done') : $('emptyErr');
    for (const id of ['emptyErr', 'done', 'sDone']) { $(id).textContent = ''; $(id).classList.remove('err') }
    el.textContent = msg; el.classList.toggle('err', !!err);
  }
  // a message at the bottom, sometimes with an action; it goes after 8 s (not while the pointer or focus is on it),
  // with its close button, or with Esc
  let toastAct = null, toastTimer = 0;
  // bold: a file or sound name inside msg, shown in bold
  function toast(msg, label, act, bold) {
    clearTimeout(toastTimer);
    const at = bold ? msg.indexOf(bold) : -1;
    if (at < 0) $('toastMsg').textContent = msg;
    else { const b = document.createElement('b'); b.textContent = bold; $('toastMsg').replaceChildren(msg.slice(0, at), b, msg.slice(at + bold.length)) } $('toast').classList.toggle('on', !!msg);
    toastAct = act || null; $('toastBtn').hidden = !act; $('toastBtn').textContent = label || '';
    if (msg) armToast();
  }
  function armToast() { clearTimeout(toastTimer); toastTimer = setTimeout(() => { if ($('toast').matches(':hover, :focus-within')) armToast(); else toast('') }, 8000) }
  $('toastClose').addEventListener('click', () => toast(''));
  document.addEventListener('keydown', e => { if (e.key === 'Escape' && $('toast').classList.contains('on')) { e.preventDefault(); e.stopImmediatePropagation(); toast('') } }, true);
  $('toastBtn').addEventListener('click', () => { const a = toastAct; toast(''); if (a) a() });

  // ---------- labels: what stands out in a set (clips, tail cut off, much quieter, much longer, best take) ----------
  const statCache = new WeakMap();
  function statsOf(c) { const k = c.start + ':' + c.end, h = statCache.get(c); if (h && h.k === k) return h.v; const v = C.soundStats(c.f.chs, c.f.sr, c.start, c.end); statCache.set(c, { k, v }); return v }
  const LABEL = { clipped: 'labelClipped', cutoff: 'labelCutoff', quieter: 'labelQuieter', longer: 'labelLonger', best: 'labelBest' };
  function labelsAll() {
    const out = new Map();
    S.files.forEach((f, fi) => { const list = S.clips.filter(c => c.fi === fi), l = C.setLabels(list.map(statsOf)); list.forEach((c, i) => out.set(c, c.loop ? l[i].filter(x => x !== 'cutoff') : l[i])) });
    return out;
  }
  function labelEls(list) { return list.map(k => { const e = document.createElement('span'); e.className = 'lab lab-' + k; e.textContent = t(LABEL[k]); if (k === 'best') e.title = t('labelBestWhy'); return e }) }

  // ---------- names: a typed name wins, then a line from the script; otherwise file_01, file_02 (or the file's name when it is one sound) ----------
  function autoNames() {
    const out = new Map();
    S.files.forEach((f, fi) => {
      const list = S.clips.filter(c => c.fi === fi), base = C.baseName(f.name);
      list.forEach((c, i) => out.set(c, c.name || (c.line ? C.lineName(c.line) : list.length === 1 ? base : C.pieceName(base, i, list.length).replace(/\.wav$/, ''))));
    });
    return out;
  }

  // ---------- undo: a copy of the sounds before each change ----------
  const snap = () => ({ clips: S.clips.map(c => ({ ...c })), sel: S.clips.indexOf(S.sel) });
  function pushHist(h) { S.hist.push(h || snap()); if (S.hist.length > 100) S.hist.shift(); $('undoBtn').disabled = false }
  const beginEdit = () => { if (!S.pending) S.pending = snap() };
  const commit = () => { if (S.pending) { pushHist(S.pending); S.pending = null } };
  function undo() {
    if (!S || !S.hist.length || busy) return;
    stop(); S.pending = null;
    const h = S.hist.pop(); S.clips = h.clips; S.sel = h.sel >= 0 ? S.clips[h.sel] : null;
    if (S.sel && S.sel.fi !== S.cur) { S.cur = S.sel.fi; S.view = [0, curFile().len] }
    render();
  }
  $('undoBtn').addEventListener('click', undo);

  // ---------- rendering ----------
  function render() {
    const has = !!S;
    if (Layers) Layers.render();
    // without a file the Studio shows itself anyway: an empty timeline, the controls greyed out
    $('studio').classList.toggle('is-empty', !has);
    $('sChooseL').textContent = has ? t('chooseAnother') : t('choose');
    $('sBackL').textContent = $('sKeysBack').textContent = has ? t('back') : t('backStart');
    document.querySelectorAll('#sGrid button, #sGrid input').forEach(x => { x.disabled = !has });
    $('layFiles').disabled = false;   // Import in Media works in an empty Studio too
    if (!has) {
      $('sTitle').textContent = t('noFile'); $('sSub').textContent = ''; $('files').hidden = true;
      $('undoBtn').disabled = true; $('sDownload').disabled = true; $('sDownload').textContent = t('downloadOne');
      $('clipPos').textContent = t('nSounds', { n: 0 }); $('inspEmpty').hidden = true; $('inspBody').hidden = false;
      for (const id of ['clipName', 'clipStart', 'clipEnd']) $(id).value = '';
      $('fadeIn').value = 0; $('fadeOut').value = 0;
      $('clipLen').textContent = '–'; $('fadeInV').textContent = ''; $('fadeOutV').textContent = ''; $('loudNow').textContent = '';
      $('clock').textContent = fmtClock(0); $('playLabel').textContent = t('play');
      drawEmpty(); return;
    }
    const n = S.clips.length, title = S.multi ? t('nFiles', { n: S.files.length }) : S.files[0].name, sub = n === 1 ? t('oneSound') : t('nSounds', { n });
    for (const [h, p] of [['resTitle', 'resSub'], ['sTitle', 'sSub']]) { $(h).textContent = title; $(p).textContent = sub }
    const dl = n > 1 ? t('downloadZip', { n }) : t('downloadOne');
    for (const id of ['download', 'sDownload']) { $(id).textContent = dl; $(id).disabled = !n }
    $('undoBtn').disabled = !S.hist.length;
    const fl = $('files'); fl.hidden = !S.multi;
    if (S.multi) {
      fl.setAttribute('aria-label', t('filesLabel'));
      fl.replaceChildren(...S.files.map((f, fi) => {
        const b = document.createElement('button'); b.type = 'button'; b.className = 'chip'; b.textContent = f.name;
        b.setAttribute('aria-pressed', String(fi === S.cur));
        b.addEventListener('click', () => showFile(fi, S.clips.find(c => c.fi === fi) || null));
        return b;
      }));
    }
    $('tl').setAttribute('aria-label', t('timeline', { name: curFile().name }));
    if (!n) note(t('allRemoved'));
    if (!$('result').hidden) renderList();
    if (inStudio()) { renderInsp(); draw() }
    uiPlay(); remember();
  }

  // the simple result: one card per sound; the card opens the Studio at that sound
  function renderList() {
    const cardLabels = labelsAll(), names = autoNames(), mk = (tag, cls) => { const e = document.createElement(tag); if (cls) e.className = cls; return e };
    $('pieces').replaceChildren(...S.clips.map((c, i) => {
      const li = mk('li', 'piece'), open = mk('button', 'open'), num = mk('span', 'num'), name = mk('span', 'name'), cv = mk('canvas');
      const nm = names.get(c) + '.wav';
      open.type = 'button'; num.textContent = String(i + 1); name.textContent = nm; cv.setAttribute('aria-hidden', 'true');
      const lb = document.createElement('span'); lb.className = 'labels'; lb.append(...labelEls(cardLabels.get(c) || []));
      open.append(num, name, lb, cv); open.title = t('editInStudio', { name: nm }); open.setAttribute('aria-label', open.title);
      open.addEventListener('click', () => openStudio(c));
      open.addEventListener('keydown', e => { if (e.key === 'Delete' || e.key === 'Backspace') { e.preventDefault(); removeClip(c) } });
      const row = mk('div', 'row'), dur = mk('span', 'dur'), acts = mk('span', 'acts'), pb = mk('button', 'btn ghost icon pplay'), xb = mk('button', 'btn ghost icon x');
      dur.textContent = fmtLen((c.end - c.start) / c.f.sr);
      pb.type = 'button'; pb.setAttribute('aria-label', t('playSound', { name: nm }));
      pb.innerHTML = '<svg class="i f" viewBox="0 0 24 24" aria-hidden="true"><path class="ic-play" d="M7 4.5l13 7.5-13 7.5z"/><rect class="ic-stop" x="6" y="6" width="12" height="12" rx="2"/></svg>';
      pb.addEventListener('click', () => cur && cur.c === c ? stop() : play(c));
      xb.type = 'button'; xb.setAttribute('aria-label', t('removeSound', { name: nm })); xb.innerHTML = '<span aria-hidden="true">×</span>';
      xb.addEventListener('click', () => removeClip(c));
      acts.append(pb, xb); row.append(dur, acts); li.append(open, row);
      return li;
    }));
    drawMinis();
  }
  function drawMinis() {
    if (!S || $('result').hidden) return;
    const acc = getComputedStyle(document.documentElement).getPropertyValue('--acc').trim();
    document.querySelectorAll('#pieces canvas').forEach((cv, i) => {
      const c = S.clips[i]; if (!c) return;
      const { W, H, d } = sizeCanvas(cv), g = cv.getContext('2d'), pk = peaks(c.f, c.start, c.end, W, 'm' + i), per = (c.end - c.start) / W, mid = H / 2;
      g.clearRect(0, 0, W, H); g.fillStyle = acc;
      for (let x = 0; x < W; x++) { const k = gainAt(c, c.start + (x + 0.5) * per), lo = pk[2 * x] * k, hi = pk[2 * x + 1] * k; g.fillRect(x, mid - hi * mid, 1, Math.max(d, (hi - lo) * mid)) }
    });
  }
  function showFile(fi, sel) { stop(); S.cur = fi; S.view = [0, curFile().len]; S.sel = sel; S.play = sel ? sel.start : 0; render() }
  function select(c) {
    if (c === S.sel) return;
    stop(); S.sel = c;
    if (c && c.fi !== S.cur) { S.cur = c.fi; S.view = [0, curFile().len] }
    if (c) S.play = c.start;
    render();
  }

  // ---------- removing a sound (cards and Studio) ----------
  function removeClip(c) {
    if (!c) return;
    stop(); pushHist();
    const name = autoNames().get(c), list = S.clips.filter(x => x.fi === c.fi), i = list.indexOf(c), idx = S.clips.indexOf(c);
    S.clips.splice(idx, 1);
    S.sel = list[i + 1] || list[i - 1] || null;
    render();
    if (!inStudio()) { const k = Math.min(S.clips.length - 1, idx), b = document.querySelectorAll('#pieces .open')[k]; if (b) b.focus() }
    toast(t('removed', { name }), t('undo'), () => { undo(); toast('') }, name);
  }

  // ---------- drawing ----------
  function sizeCanvas(cv) {
    const r = cv.getBoundingClientRect(), d = Math.min(2, window.devicePixelRatio || 1), W = Math.max(1, Math.round(r.width * d)), H = Math.max(1, Math.round(r.height * d));
    if (cv.width !== W || cv.height !== H) { cv.width = W; cv.height = H }
    return { W, H, d };
  }
  function monoOf(f) { if (!f.mono) { f.mono = C.mixMono(f.chs); let m = 0; for (const v of f.mono) m = Math.max(m, Math.abs(v)); f.scale = m > 0 ? 0.92 / m : 1 } return f.mono }
  function peaks(f, a, b, W, slot) {
    const key = a + ':' + b + ':' + W; f.pk = f.pk || {}; if (f.pk[slot] && f.pk[slot].key === key) return f.pk[slot].v;
    const m = monoOf(f), v = new Float32Array(W * 2), per = (b - a) / W;
    for (let x = 0; x < W; x++) {
      const i0 = Math.floor(a + x * per), i1 = Math.max(i0 + 1, Math.floor(a + (x + 1) * per)); let lo = 0, hi = 0;
      for (let i = i0; i < i1 && i < m.length; i++) { const s = m[i]; if (s < lo) lo = s; if (s > hi) hi = s }
      v[2 * x] = lo * f.scale; v[2 * x + 1] = hi * f.scale;
    }
    f.pk[slot] = { key, v }; return v;
  }
  // the gain the download gets at sample s of a sound (linear fades, as in ChompCore.makePiece)
  function gainAt(c, s) {
    const sr = c.f.sr, half = (c.end - c.start) / 2, fi = Math.min(half, c.fadeIn / 1000 * sr), fo = Math.min(half, c.fadeOut / 1000 * sr);
    let k = 1; if (fi > 0 && s - c.start < fi) k = Math.min(k, (s - c.start) / fi); if (fo > 0 && c.end - s < fo) k = Math.min(k, (c.end - s) / fo);
    return Math.max(0, k);
  }
  // ---------- playing: the selected sound as it will be downloaded; with nothing selected, the file from the playhead ----------
  let ac = null, cur = null;
  // c: that sound as it will be downloaded, from its start (the cards). Without c (the Studio): from the playhead.
  // In a sound: that sound as it will be downloaded, from the playhead on. In the silence: the file as it is.
  function play(c) {
    stop();
    if (!S) return;
    if (!ac) { const A = window.AudioContext || window.webkitAudioContext; if (!A) return; ac = new A() }
    if (ac.state === 'suspended') ac.resume();
    let off = 0;
    if (c === undefined) {
      const p = S.play, inside = x => x && x.fi === S.cur && p >= x.start && p < x.end - 1;
      c = inside(S.sel) ? S.sel : fileClips().find(inside) || null;
      if (c) off = Math.round(p - c.start);
    }
    const f = c ? c.f : curFile();
    let chs, from;
    if (c) { chs = pieceOf(c).chs; from = c.start }
    else { from = S.play >= f.len - 1 ? 0 : Math.round(S.play); chs = f.chs.map(ch => ch.subarray(from)) }
    if (!chs[0].length) return;
    const buf = ac.createBuffer(chs.length, chs[0].length, f.sr); chs.forEach((ch, k) => buf.copyToChannel(ch, k));
    const s = ac.createBufferSource(); s.buffer = buf; s.loop = !!(c && S.loop && inStudio()); s.connect(ac.destination);
    s.onended = () => { if (cur && cur.src === s) { cur = null; uiPlay(); draw() } };
    s.start(0, off / f.sr); cur = { src: s, c, t0: ac.currentTime, off, from, n: chs[0].length, sr: f.sr, pos: from + off };
    uiPlay(); requestAnimationFrame(frame);
  }
  let game = null;
  function gamePlay() {
    const list = fileClips(); if (!list.length) return;
    stop();
    if (!ac) { const A = window.AudioContext || window.webkitAudioContext; if (!A) return; ac = new A() }
    if (ac.state === 'suspended') ac.resume();
    const g = game = { last: -1, timer: 0 };
    const next = () => {
      if (game !== g) return;
      let i = Math.floor(Math.random() * list.length); if (list.length > 1 && i === g.last) i = (i + 1) % list.length; g.last = i;
      const c = list[i], chs = pieceOf(c).chs, buf = ac.createBuffer(chs.length, chs[0].length, c.f.sr); chs.forEach((ch, k) => buf.copyToChannel(ch, k));
      const src = ac.createBufferSource(), rate = 1 + (Math.random() - 0.5) * 0.1; src.buffer = buf; src.playbackRate.value = rate; src.connect(ac.destination);
      src.onended = () => { if (game === g) g.timer = setTimeout(next, 180 + Math.random() * 220) };
      src.start(); cur = { src, c, t0: ac.currentTime, off: 0, from: c.start, n: chs[0].length, sr: c.f.sr * rate, pos: c.start, game: true };
      uiPlay(); requestAnimationFrame(frame);
    };
    next();
  }
  function stop() {
    if (game) { clearTimeout(game.timer); game = null }
    if (cur) { const s = cur.src; cur = null; try { s.stop() } catch (e) { /* already ended */ } uiPlay() } }
  function frame() {
    if (!cur || !S) return;
    let k = Math.round((ac.currentTime - cur.t0) * cur.sr) + cur.off; k = cur.src.loop ? k % cur.n : Math.min(cur.n, k);
    cur.pos = cur.from + k; draw(); requestAnimationFrame(frame);
  }
  function uiPlay() {
    document.querySelectorAll('#pieces .piece').forEach((li, i) => li.classList.toggle('playing', !!cur && cur.c === S.clips[i]));
    const on = !!cur && !cur.mix, b = $('playBtn');
    if (Layers) Layers.playUi();
    $('gameBtn').setAttribute('aria-pressed', String(!!game)); $('gameBtn').classList.toggle('on', !!game);
    b.classList.toggle('on', on); $('playLabel').textContent = on ? t('stop') : t('play');
    if (S) { $('loopBtn').setAttribute('aria-pressed', String(S.loop)); $('loopBtn').classList.toggle('on', S.loop) }
  }
  // the layered sound (layers.js): plays once, the playhead stays where it is
  function playChs(chs, sr) {
    stop();
    if (!ac) { const A = window.AudioContext || window.webkitAudioContext; if (!A) return; ac = new A() }
    if (ac.state === 'suspended') ac.resume();
    const buf = ac.createBuffer(chs.length, chs[0].length, sr); chs.forEach((ch, k) => buf.copyToChannel(ch, k));
    const s = ac.createBufferSource(); s.buffer = buf; s.connect(ac.destination);
    s.onended = () => { if (cur && cur.src === s) { cur = null; uiPlay() } };
    const at = S ? S.play : 0; s.start(); cur = { src: s, c: null, mix: true, t0: ac.currentTime, off: 0, from: at, n: 0, sr, pos: at };
    uiPlay();
  }
  $('playBtn').addEventListener('click', () => cur ? stop() : play());
  $('gameBtn').addEventListener('click', () => game ? stop() : gamePlay());
  $('gameBtn').title = t('gameTitle');
  $('loopBtn').addEventListener('click', () => { S.loop = !S.loop; if (cur) cur.src.loop = !!(cur.c && S.loop); uiPlay() });

  // ---------- download ----------
  function save(bytes, name, type) {
    const url = URL.createObjectURL(new Blob([bytes], { type })), a = document.createElement('a');
    a.href = url; a.download = name; document.body.append(a); a.click(); a.remove();
    setTimeout(() => URL.revokeObjectURL(url), 30000);
  }
  // LAME, loaded once, the first time someone saves an MP3
  let lameP = null;
  function lame() {
    if (!lameP) lameP = new Promise((res, rej) => { const s = document.createElement('script'); s.src = 'src/vendor/lame.min.js'; s.onload = () => window.lamejs ? res(window.lamejs) : rej(); s.onerror = () => { lameP = null; rej() }; document.head.append(s) });
    return lameP;
  }
  // the download counter: one line such as "zip fx 6" to our own /count. No file, no name, nothing about you.
  function count(how, n) { try { navigator.sendBeacon('/count', how + ' ' + kind + ' ' + n) } catch (e) { /* counting never blocks a download */ } }
  // every file a download or a folder gets: the WAVs, a Godot set per file (when chosen), lines.csv (when named from a script)
  function outFiles() {
    const list = S.clips, auto = autoNames(), names = C.uniqueNames(list.map(c => auto.get(c) + '.wav'));
    const out = list.map((c, i) => ({ name: names[i], data: wavOf(c) }));
    if (list.length > 1 && $('optGodot').checked) {
      S.files.forEach((f, fi) => { const mine = list.map((c, i) => c.fi === fi ? names[i] : null).filter(Boolean); if (mine.length > 1) out.push({ name: C.baseName(f.name) + '.tres', data: new TextEncoder().encode(C.godotSet(mine)) }) });
    }
    if (list.length > 1 && list.some(c => c.line)) {
      const q = v => '"' + String(v).replace(/"/g, '""') + '"';
      out.push({ name: 'lines.csv', data: new TextEncoder().encode('file,line\r\n' + list.map((c, i) => q(names[i]) + ',' + q(c.line || '')).join('\r\n') + '\r\n') });
    }
    return out;
  }
  try { $('optGodot').checked = localStorage.getItem('chomp:godot') === '1' } catch (e) { /* no storage */ }
  $('optGodot').addEventListener('change', e => { try { localStorage.setItem('chomp:godot', e.target.checked ? '1' : '0') } catch (x) { /* no storage */ } });
  $('spriteBtn').addEventListener('click', () => {
    $('exportMenu').hidePopover();
    if (!S || !S.clips.length) return;
    const sr = S.clips[0].f.sr; if (S.clips.some(c => c.f.sr !== sr)) { note(t('spriteMixed'), true); return }
    const auto = autoNames(), names = C.uniqueNames(S.clips.map(c => auto.get(c))), base = S.multi ? 'chomp-sprite' : S.base + '-sprite';
    const sp = C.makeSprite(S.clips.map((c, i) => ({ name: names[i], chs: pieceOf(c).chs })), sr, 250);
    // one map for both: Howler.js reads src and sprite (ms), Phaser 3 reads resources and spritemap (seconds)
    const spritemap = Object.fromEntries(Object.entries(sp.sprite).map(([k, [at, len]]) => [k, { start: at / 1000, end: (at + len) / 1000, loop: false }]));
    const json = JSON.stringify({ src: [base + '.wav'], sprite: sp.sprite, resources: [base + '.wav'], spritemap }, null, 2);
    save(C.makeZip([{ name: base + '.wav', data: C.encodeWav(sp.chs, sr) }, { name: base + '.json', data: new TextEncoder().encode(json) }]), base + '.zip', 'application/zip');
    note(t('downloadedSprite', { file: base + '.zip', n: S.clips.length })); count('sprite', S.clips.length);
  });
  // straight into a folder (Chrome and Edge): the folder is remembered for this browser
  let folder = null;
  const idb = (mode, fn) => new Promise(res => { try { const o = indexedDB.open('chomp', 1); o.onupgradeneeded = () => o.result.createObjectStore('kv'); o.onsuccess = () => { const tx = o.result.transaction('kv', mode), st = tx.objectStore('kv'), q = fn(st); q.onsuccess = () => res(q.result); q.onerror = () => res(null) }; o.onerror = () => res(null) } catch (e) { res(null) } });
  function folderUi() { $('folderBtn').textContent = folder ? t('folderSave', { folder: folder.name }) : t('folderPick'); $('folderChange').hidden = !folder }
  if (window.showDirectoryPicker) { $('folderRow').hidden = false; idb('readonly', st => st.get('folder')).then(h => { folder = h || null; folderUi() }); folderUi() }
  async function pickFolder() { try { folder = await window.showDirectoryPicker({ mode: 'readwrite' }); idb('readwrite', st => st.put(folder, 'folder')); folderUi(); return true } catch (e) { return false } }
  $('folderChange').addEventListener('click', pickFolder);
  $('folderBtn').addEventListener('click', async () => {
    if (!S || !S.clips.length) return;
    if (!folder && !(await pickFolder())) return;
    try {
      if ((await folder.queryPermission({ mode: 'readwrite' })) !== 'granted' && (await folder.requestPermission({ mode: 'readwrite' })) !== 'granted') return;
      const files = outFiles();
      for (const o of files) { const h = await folder.getFileHandle(o.name, { create: true }), w = await h.createWritable(); await w.write(o.data); await w.close() }
      $('exportMenu').hidePopover(); note(t('savedFolder', { n: files.length, folder: folder.name })); count('folder', S.clips.length);
    } catch (e) { note(t('errMemory', { name: S.base }), true) }
  });

  async function download(btn) {
    const list = S.clips; if (!list.length) return;
    stop();
    const label = btn.textContent; btn.disabled = true; btn.textContent = '…';
    await new Promise(r => setTimeout(r, 20));
    try {
      const files = outFiles();
      if (files.length === 1) { save(files[0].data, files[0].name, 'audio/wav'); note(t('downloaded', { file: files[0].name })); count('wav', 1) }
      else {
        const zip = C.makeZip(files), name = (S.multi ? 'chomp-sounds' : S.base) + '.zip';
        save(zip, name, 'application/zip'); note(t('downloadedZip', { file: name, n: list.length })); count('zip', list.length);
      }
    } catch (e) { note(t('errMemory', { name: S.base }), true) }
    btn.textContent = label; btn.disabled = false;
  }
  for (const id of ['download', 'sDownload']) $(id).addEventListener('click', e => download(e.currentTarget));
  // every sound as an MP3: one as name.mp3, more in a zip
  $('mp3Btn').addEventListener('click', async () => {
    $('exportMenu').hidePopover();
    if (!S || !S.clips.length) return;
    stop();
    let L; try { L = await lame() } catch (e) { note(t('errMp3'), true); return }
    try {
      const list = S.clips, auto = autoNames(), names = C.uniqueNames(list.map(c => auto.get(c) + '.mp3'));
      const files = list.map((c, i) => ({ name: names[i], data: C.encodeMp3(pieceOf(c).chs, c.f.sr, L) }));
      if (files.length === 1) { save(files[0].data, files[0].name, 'audio/mpeg'); note(t('downloaded', { file: files[0].name })) }
      else { const name = (S.multi ? 'chomp-sounds' : S.base) + '-mp3.zip'; save(C.makeZip(files), name, 'application/zip'); note(t('downloadedZip', { file: name, n: files.length })) }
      count('mp3', files.length);
    } catch (e) { note(t('errMemory', { name: S.base }), true) }
  });

  // ---------- the Studio (studio.js) gets what both screens share ----------
  const Studio = window.ChompStudio({
    get kind() { return kind },
    get S() { return S },
    get cur() { return cur },
    get busy() { return busy },
    get game() { return game },
    C, $, t, autoNames, fmtLen, minus, labelsAll, labelEls, pushHist, stop, render, kindUi, select, beginEdit, commit, removeClip, fileClips, note, newClip, sortClips, curFile, fmtClock, inStudio, sizeCanvas, peaks, gainAt, loopTail, closeStudio, undo, play, gamePlay, load,
    afterDraw: () => { if (Layers) Layers.draw() },
    tracksActive: () => !!Layers && Layers.active(),
    toggleTracks: () => Layers.toggle(),
  });
  Layers = window.ChompLayers({
    lame,
    get kind() { return kind },
    get lufs() { return customLufs },
    get S() { return S },
    get cur() { return cur },
    get ac() { return ac },
    C, $, t, stop, note, fmtLen, minus, autoNames, sizeCanvas, save, count, playChs, select, peaks, gainAt, load, inStudio,
  });
  function drawEmpty(...a) { return Studio.drawEmpty(...a) }
  function renderInsp(...a) { return Studio.renderInsp(...a) }
  function draw(...a) { return Studio.draw(...a) }

  // ---------- files in: the buttons, or dropping anywhere on the page ----------
  for (const id of ['fileInput', 'fileInput2', 'fileInput3']) $(id).addEventListener('change', e => { load(e.target.files); e.target.value = '' });
  let depth = 0;
  const hasFiles = e => e.dataTransfer && [...e.dataTransfer.types].includes('Files');
  window.addEventListener('dragenter', e => { if (!hasFiles(e)) return; e.preventDefault(); depth++; $('drop').classList.add('on') });
  // where a drop lands, shown while dragging: on Layers, into the open Studio, or a new start
  const onLayers = e => inStudio() && e.target && e.target.closest && !!e.target.closest('#layers');
  let zone = '';
  window.addEventListener('dragover', e => {
    if (!hasFiles(e)) return; e.preventDefault(); e.dataTransfer.dropEffect = 'copy';
    const z = onLayers(e) ? 'layers' : inStudio() && S ? 'add' : 'new';
    if (z !== zone) { zone = z; $('dropText').textContent = t(z === 'layers' ? 'dropLayers' : z === 'add' ? 'dropAdd' : 'dropHere'); $('layers').classList.toggle('drop-on', z === 'layers'); $('drop').dataset.zone = z }
  });
  const dragEnd = () => { zone = ''; $('drop').classList.remove('on'); $('layers').classList.remove('drop-on') };
  window.addEventListener('dragleave', e => { if (!hasFiles(e)) return; depth = Math.max(0, depth - 1); if (!depth) dragEnd() });
  // in the Studio: on Layers a file goes onto a track where it is dropped (and joins the open files), anywhere else it joins the open files
  window.addEventListener('drop', e => {
    if (!hasFiles(e)) return; e.preventDefault(); depth = 0; dragEnd();
    const files = [...e.dataTransfer.files];
    if (onLayers(e)) Layers.addFiles(files, e); else load(files, undefined, false, inStudio());
  });

  // redraw when the size or the colour scheme changes
  const ro = new ResizeObserver(() => { draw(); drawMinis() });
  ro.observe($('tl')); ro.observe($('pieces'));
  matchMedia('(prefers-color-scheme: dark)').addEventListener('change', () => { draw(); drawMinis() });
  if (/Mac|iPhone|iPad/.test(navigator.platform || navigator.userAgent)) $('kbdMod').textContent = '⌘';
  if (location.hash === '#studio') studioOnItsOwn();
})();
