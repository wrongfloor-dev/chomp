// Chomp audio core: find the sound, cut it into pieces at pauses, make each piece game-ready, write WAV and zip.
// No DOM here, so the same file runs in the browser (window.ChompCore) and in Node (require) for the tests.
// Envelope, sound span, K-weighting, loudness, WAV and zip writing are from Babble Engine (MIT), adapted to
// work on every channel. Splitting at pauses is new.
(function (root) {
  'use strict';

  // ---------- the defaults (no settings in the interface: these are the settings) ----------
  const HOP_MS = 5;         // envelope frame
  const GAP_MS = 300;       // a quiet stretch longer than this separates two pieces
  const MIN_MS = 50;        // a piece shorter than this is dropped when it is also quiet (a stray tick)
  const PRE_MS = 5;         // kept before the first sound: room for the fade-in, no delay in the game
  const POST_MS = 40;       // kept after the tail
  const FADE_IN_MS = 5;
  const FADE_OUT_MS = 10;
  // the kind of sound sets the loudness. No published standard exists per single asset; these are
  // estimates anchored on the GANG IESD mix levels (console -24, mobile -16 LUFS) and dialogue sitting about 4 dB above
  // the rest. Effects are measured as the loudest 400 ms (momentary, EBU Tech 3341), so short hits are measured fairly.
  const KINDS = {
    fx: { lufs: -20, measure: 'momentary' },       // UI, footsteps, foley, hits, stingers
    voice: { lufs: -16, measure: 'integrated' },   // dialogue and voice lines; Babble Engine's babble is -16.1
    music: { lufs: -20, measure: 'integrated' },   // music and stingers: level with effects, 4 dB under dialogue (Audiokinetic)
    ambience: { lufs: -24, measure: 'integrated' } // ambience and loops: they keep playing, so they sit lower
  };
  const DEFAULT_KIND = 'fx';
  const CUSTOM = { min: -40, max: -6, start: -18 }; // 'custom': your own target, measured integrated
  const clampLufs = v => Math.max(CUSTOM.min, Math.min(CUSTOM.max, isFinite(+v) ? +v : CUSTOM.start));
  const PEAK = 0.891;       // sample peak at or below -1 dBFS (20*log10(0.891) = -1.00)
  const MAX_SECONDS = 600;  // longer files: refused, the tab would run out of memory

  // ---------- analysis ----------
  // one channel to look at; cutting applies to every channel
  function mixMono(chs) {
    if (chs.length === 1) return chs[0];
    const n = chs[0].length, out = new Float32Array(n);
    for (const c of chs) for (let i = 0; i < n; i++) out[i] += c[i];
    for (let i = 0; i < n; i++) out[i] /= chs.length;
    return out;
  }
  // RMS envelope in frames of `ms` (from Babble Engine)
  function envOf(pcm, sr, ms) {
    const hop = Math.max(1, Math.round(sr * ms / 1000)), n = Math.floor(pcm.length / hop), e = new Float32Array(n);
    for (let i = 0; i < n; i++) { let s = 0; for (let j = 0; j < hop; j++) { const v = pcm[i * hop + j]; s += v * v } e[i] = Math.sqrt(s / hop) }
    return { e, hop };
  }
  function levels(e) {
    let mx = 0; for (const v of e) mx = Math.max(mx, v);
    const s = Array.from(e).sort((x, y) => x - y), floor = s[Math.floor(s.length * 0.1)] || 0;
    return { mx, floor, core: Math.max(floor * 4, mx * 0.03), soft: Math.max(floor * 2, mx * 0.01) };
  }

  // The pieces of a recording, as sample ranges [start, end). One piece = one sound with the silence around it
  // bitten off. Loud cores (above 3% of the peak and well above the room noise) that are more than GAP_MS apart
  // are separate pieces. Each core is widened to the soft sound around it (an attack before the hit, a tail or
  // reverb after it) down to 1% of the peak, the way Babble Engine's soundSpan keeps soft consonants.
  function findPieces(chs, sr) {
    const mono = mixMono(chs), len = mono.length, { e, hop } = envOf(mono, sr, HOP_MS), n = e.length;
    if (!n) return [];
    const L = levels(e);
    if (L.mx < 1e-3) return [];                       // below -60 dBFS: room tone at most, nothing to hear
    if (L.floor > L.mx * 0.25) return [{ start: 0, end: len }]; // no real silence anywhere (an ambience, a loop): keep it whole
    const gap = Math.round(GAP_MS / HOP_MS);
    let cores = [], st = -1, last = -1;
    for (let i = 0; i < n; i++) {
      if (e[i] > L.core) { if (st < 0) st = i; last = i }
      else if (st >= 0 && i - last > gap) { cores.push([st, last]); st = -1 }
    }
    if (st >= 0) cores.push([st, last]);
    // widen: the end first (bounded by the next core), then the start (bounded by the widened end before it)
    const wide = cores.map(c => c.slice());
    for (let k = 0; k < wide.length; k++) {
      const lim = k < wide.length - 1 ? wide[k + 1][0] - 1 : n - 1;
      let b = wide[k][1], quiet = 0;
      for (let j = b + 1; j <= lim; j++) { if (e[j] > L.soft) { b = j; quiet = 0 } else if (++quiet > 6) break }
      wide[k][1] = b;
    }
    for (let k = 0; k < wide.length; k++) {
      const lim = k ? wide[k - 1][1] + 1 : 0;
      let a = wide[k][0], quiet = 0;
      for (let j = a - 1; j >= lim; j--) { if (e[j] > L.soft) { a = j; quiet = 0 } else if (++quiet > 12) break }
      wide[k][0] = a;
    }
    const pre = Math.round(sr * PRE_MS / 1000), post = Math.round(sr * POST_MS / 1000), minLen = sr * MIN_MS / 1000;
    let out = wide.map(([a, b], k) => {
      let pk = 0; for (let j = cores[k][0]; j <= cores[k][1]; j++) pk = Math.max(pk, e[j]);
      return { start: a * hop, end: (b + 1) * hop, peak: pk };
    });
    out = out.filter(p => !(p.end - p.start < minLen && p.peak < L.mx * 0.25));
    // margins, without running into the neighbour
    return out.map((p, k) => {
      const lo = k ? Math.ceil((out[k - 1].end + p.start) / 2) : 0, hi = k < out.length - 1 ? Math.floor((p.end + out[k + 1].start) / 2) : len;
      return { start: Math.max(lo, p.start - pre), end: Math.min(hi, p.end + post) };
    });
  }

  // ---------- loudness (ITU-R BS.1770: K-weighting, 400 ms blocks, absolute and relative gate), from Babble Engine ----------
  function kFilter(sr) { // the two K-weighting stages for any sample rate (same formulas as libebur128)
    let K = Math.tan(Math.PI * 1681.974450955533 / sr), Q = 0.7071752369554196;
    const Vh = Math.pow(10, 3.999843853973347 / 20), Vb = Math.pow(Vh, 0.4996667741545416);
    let a0 = 1 + K / Q + K * K;
    const s1 = { b: [(Vh + Vb * K / Q + K * K) / a0, 2 * (K * K - Vh) / a0, (Vh - Vb * K / Q + K * K) / a0], a: [1, 2 * (K * K - 1) / a0, (1 - K / Q + K * K) / a0] };
    K = Math.tan(Math.PI * 38.13547087602444 / sr); Q = 0.5003270373238773; a0 = 1 + K / Q + K * K;
    const s2 = { b: [1, -2, 1], a: [1, 2 * (K * K - 1) / a0, (1 - K / Q + K * K) / a0] };
    return [s1, s2];
  }
  // squared K-weighted samples summed per 100 ms, over all channels, in one pass (no copies: a 10-minute file stays small)
  function squaresPer100ms(chs, sr, step) {
    const len = chs[0].length, Q = Math.ceil(len / step), sub = new Float64Array(Q), [f1, f2] = kFilter(sr);
    for (const x of chs) {
      let a1 = 0, a2 = 0, b1 = 0, b2 = 0, c1 = 0, c2 = 0;
      for (let i = 0; i < len; i++) {
        const v = f1.b[0] * x[i] + f1.b[1] * a1 + f1.b[2] * a2 - f1.a[1] * b1 - f1.a[2] * b2; a2 = a1; a1 = x[i];
        const w = f2.b[0] * v + f2.b[1] * b1 + f2.b[2] * b2 - f2.a[1] * c1 - f2.a[2] * c2; b2 = b1; b1 = v; c2 = c1; c1 = w;
        sub[(i / step) | 0] += w * w;
      }
    }
    return sub;
  }
  // 400 ms blocks with 75% overlap; channels summed (BS.1770 weight 1 for left, right and mono); a piece shorter than 400 ms is one block
  function loudness(chs, sr) {
    const len = chs[0].length; if (!len) return -Infinity;
    const step = Math.max(1, Math.round(sr * 0.1)), sub = squaresPer100ms(chs, sr, step), z = [];
    if (len < step * 4) z.push(sub.reduce((p, q) => p + q, 0) / len);
    else for (let k = 0; k + 4 <= Math.floor(len / step); k++) z.push((sub[k] + sub[k + 1] + sub[k + 2] + sub[k + 3]) / (step * 4));
    const Lk = m => -0.691 + 10 * Math.log10(m), mean = a => a.reduce((p, q) => p + q, 0) / a.length;
    let g = z.filter(m => Lk(m) > -70); if (!g.length) return -Infinity;
    const rel = Lk(mean(g)) - 10; g = g.filter(m => Lk(m) > rel);
    return g.length ? Lk(mean(g)) : -Infinity;
  }
  // the loudest 400 ms window (momentary loudness, no gate); a sound shorter than 400 ms counts as padded with silence
  function maxMomentary(chs, sr) {
    const len = chs[0].length; if (!len) return -Infinity;
    const step = Math.max(1, Math.round(sr * 0.1)), sub = squaresPer100ms(chs, sr, step), w = step * 4;
    let best = 0;
    if (len < w) best = sub.reduce((p, q) => p + q, 0) / w;
    else for (let k = 0; k + 4 <= Math.floor(len / step); k++) best = Math.max(best, (sub[k] + sub[k + 1] + sub[k + 2] + sub[k + 3]) / w);
    return best > 0 ? -0.691 + 10 * Math.log10(best) : -Infinity;
  }
  // the loudness a kind is matched on: momentary for effects and for anything shorter than one 400 ms block
  function levelOf(chs, sr, kind) {
    const k = kind === 'custom' ? { measure: 'integrated' } : KINDS[kind] || KINDS[DEFAULT_KIND];
    return k.measure === 'momentary' || chs[0].length < sr * 0.4 ? maxMomentary(chs, sr) : loudness(chs, sr);
  }
  function peakOf(chs) { let p = 0; for (const c of chs) for (const v of c) { const a = Math.abs(v); if (a > p) p = a } return p }

  // ---------- one piece, ready for the game ----------
  // the range on every channel, a short fade at both ends, then to the loudness of its kind with the peak at or below -1 dBFS
  // (a very peaky sound ends up softer than the target: the peak limit wins)
  // opt.kind: 'fx', 'voice', 'music', 'ambience' (default fx), or 'custom' with opt.lufs as the target
  // opt (the Studio): fadeIn and fadeOut in ms (each at most half the sound), level false keeps the original level,
  // rumble true removes everything below RUMBLE_HZ, mono true mixes the channels, loop true crossfades the end into
  // the start instead of fading (the result is shorter; loop points cover the whole result)
  function makePiece(chs, sr, start, end, opt) {
    let out = chs.map(c => c.slice(start, end));
    if (opt && opt.rumble) out = out.map(c => highPass(c, sr, RUMBLE_HZ));
    if (opt && opt.mono && out.length > 1) out = [mixMono(out)];
    if (opt && opt.loop && out[0].length > 8) out = loopCrossfade(out, sr);
    const n = out[0].length;
    const noFade = opt && opt.loop;
    const fi = noFade ? 0 : opt ? Math.min(Math.round(sr * opt.fadeIn / 1000), n >> 1) : Math.min(Math.round(sr * FADE_IN_MS / 1000), n >> 2);
    const fo = noFade ? 0 : opt ? Math.min(Math.round(sr * opt.fadeOut / 1000), n >> 1) : Math.min(Math.round(sr * FADE_OUT_MS / 1000), n >> 2);
    for (const c of out) {
      for (let i = 0; i < fi; i++) c[i] *= i / fi;
      for (let i = 0; i < fo; i++) c[n - 1 - i] *= i / fo;
    }
    if (opt && !opt.level) return { chs: out, sr, gain: 1, lufsBefore: NaN };
    return levelTo(out, sr, opt);
  }
  // to the loudness of opt.kind (or opt.lufs for 'custom'), with the sample peak at or below -1 dBFS; changes out in place
  function levelTo(out, sr, opt) {
    const n = out[0].length, kind = opt && (KINDS[opt.kind] || opt.kind === 'custom') ? opt.kind : DEFAULT_KIND, lufs = levelOf(out, sr, kind), pk = peakOf(out);
    const target = kind === 'custom' ? clampLufs(opt.lufs) : KINDS[kind].lufs;
    let gain = pk > 0 ? PEAK / pk : 1;
    if (isFinite(lufs)) gain = Math.min(Math.pow(10, (target - lufs) / 20), gain);
    for (const c of out) for (let i = 0; i < n; i++) c[i] *= gain;
    return { chs: out, sr, gain, lufsBefore: lufs };
  }

  // ---------- layers: several sounds on top of each other, as one bigger sound ----------
  // one channel at another sample rate, by linear interpolation (simple; enough for layering effects)
  function resample(x, from, to) {
    if (from === to) return x;
    const n = Math.max(1, Math.round(x.length * to / from)), y = new Float32Array(n), k = from / to;
    for (let i = 0; i < n; i++) { const p = i * k, j = Math.floor(p), u = p - j, a = x[Math.min(j, x.length - 1)], b = x[Math.min(j + 1, x.length - 1)]; y[i] = a + (b - a) * u }
    return y;
  }
  // layers: [{ chs, sr, at, db }], each already made by makePiece (fades, same loudness); at: start in seconds, db: volume.
  // Adds them up at their start times at sample rate sr, in stereo when any layer is stereo (a mono layer goes to both
  // sides), then sets the sum to the loudness of opt.kind with the peak at or below -1 dBFS.
  function mixLayers(layers, sr, opt) {
    if (!layers.length) return null;
    const ch = Math.min(2, Math.max(...layers.map(l => l.chs.length)));
    const parts = layers.map(l => ({ chs: l.chs.map(c => resample(c, l.sr, sr)), at: Math.max(0, Math.round((l.at || 0) * sr)), g: Math.pow(10, (l.db || 0) / 20) }));
    const n = Math.max(...parts.map(p => p.at + p.chs[0].length)), out = Array.from({ length: ch }, () => new Float32Array(n));
    for (const p of parts) for (let c = 0; c < ch; c++) { const src = p.chs[Math.min(c, p.chs.length - 1)], dst = out[c]; for (let i = 0; i < src.length; i++) dst[p.at + i] += src[i] * p.g }
    return levelTo(out, sr, opt);
  }

  // MP3 at 128 kbit/s through LAME (lame: the loaded lamejs). LAME takes 8 to 48 kHz: other rates are resampled first.
  const MP3_RATES = [8000, 11025, 12000, 16000, 22050, 24000, 32000, 44100, 48000];
  function encodeMp3(chs, sr, lame) {
    const to = MP3_RATES.includes(sr) ? sr : sr > 48000 ? (sr % 44100 === 0 ? 44100 : 48000) : MP3_RATES.find(r => r >= sr);
    const pcm = chs.slice(0, 2).map(c => { const x = resample(c, sr, to), o = new Int16Array(x.length); for (let i = 0; i < x.length; i++) { const v = Math.max(-1, Math.min(1, x[i])); o[i] = v < 0 ? v * 32768 : v * 32767 } return o });
    const enc = new lame.Mp3Encoder(pcm.length, to, 128), parts = [], n = pcm[0].length;
    for (let i = 0; i < n; i += 1152) { const b = enc.encodeBuffer(...pcm.map(p => p.subarray(i, i + 1152))); if (b.length) parts.push(b) }
    parts.push(enc.flush());
    const out = new Uint8Array(parts.reduce((s, p) => s + p.length, 0)); let a = 0;
    for (const p of parts) { out.set(new Uint8Array(p.buffer, p.byteOffset, p.length), a); a += p.length }
    return out;
  }

  // ---------- files ----------
  // 16-bit PCM WAV, interleaved, any number of channels (from Babble Engine; no rescaling: makePiece keeps the peak below -1 dBFS)
  // opt.loop: write loop points over the whole sound (a smpl chunk after the data; Godot and samplers read it)
  function encodeWav(chs, sr, opt) {
    const ch = chs.length, n = chs[0].length, smpl = opt && opt.loop ? 68 : 0, buf = new ArrayBuffer(44 + n * ch * 2 + smpl), v = new DataView(buf);
    const ws = (o, s) => { for (let i = 0; i < s.length; i++) v.setUint8(o + i, s.charCodeAt(i)) };
    ws(0, 'RIFF'); v.setUint32(4, 36 + n * ch * 2 + smpl, true); ws(8, 'WAVE'); ws(12, 'fmt '); v.setUint32(16, 16, true); v.setUint16(20, 1, true); v.setUint16(22, ch, true);
    v.setUint32(24, sr, true); v.setUint32(28, sr * ch * 2, true); v.setUint16(32, ch * 2, true); v.setUint16(34, 16, true); ws(36, 'data'); v.setUint32(40, n * ch * 2, true);
    let o = 44;
    for (let i = 0; i < n; i++) for (let c = 0; c < ch; c++) { const x = Math.max(-1, Math.min(1, chs[c][i])); v.setInt16(o, Math.round(x * 32767), true); o += 2 }
    if (smpl) {
      ws(o, 'smpl'); v.setUint32(o + 4, 60, true); v.setUint32(o + 16, Math.round(1e9 / sr), true); v.setUint32(o + 20, 60, true); v.setUint32(o + 36, 1, true);
      v.setUint32(o + 52, 0, true); v.setUint32(o + 56, n - 1, true);   // loop 0: forward, start 0, end n-1
    }
    return new Uint8Array(buf);
  }
  // a 16-bit PCM WAV back to channels (for the tests)
  function readWav(u8) {
    const v = new DataView(u8.buffer, u8.byteOffset, u8.byteLength);
    if (u8.length < 44 || v.getUint32(0, false) !== 0x52494646 || v.getUint32(8, false) !== 0x57415645) return null;
    let p = 12, sr = 0, ch = 0, bits = 0, fmt = 0, data = null;
    while (p + 8 <= u8.length) {
      const id = v.getUint32(p, false), n = v.getUint32(p + 4, true);
      if (id === 0x666d7420) { fmt = v.getUint16(p + 8, true); ch = v.getUint16(p + 10, true); sr = v.getUint32(p + 12, true); bits = v.getUint16(p + 22, true) }
      else if (id === 0x64617461) { data = [p + 8, n]; break }
      p += 8 + n + (n & 1);
    }
    if (!data || fmt !== 1 || bits !== 16 || !ch || data[0] + data[1] > u8.length) return null;
    const len = data[1] / 2 / ch, chs = Array.from({ length: ch }, () => new Float32Array(len));
    for (let i = 0; i < len; i++) for (let c = 0; c < ch; c++) chs[c][i] = v.getInt16(data[0] + (i * ch + c) * 2, true) / 32767;
    return { chs, sr };
  }
  const CRCT = (() => { const t = new Uint32Array(256); for (let n = 0; n < 256; n++) { let c = n; for (let k = 0; k < 8; k++) c = c & 1 ? 0xEDB88320 ^ (c >>> 1) : c >>> 1; t[n] = c >>> 0 } return t })();
  function crc32(u) { let c = 0xFFFFFFFF; for (let i = 0; i < u.length; i++) c = CRCT[(c ^ u[i]) & 255] ^ (c >>> 8); return (c ^ 0xFFFFFFFF) >>> 0 }
  // zip without compression (WAV hardly compresses), UTF-8 names (from Babble Engine's makeZipN)
  function makeZip(files, when) {
    const d = when || new Date(), time = (d.getHours() << 11) | (d.getMinutes() << 5) | (d.getSeconds() >> 1);
    const date = ((Math.max(1980, d.getFullYear()) - 1980) << 9) | ((d.getMonth() + 1) << 5) | d.getDate();
    const enc = new TextEncoder(), parts = [], cds = []; let off = 0;
    for (const f of files) {
      const nm = enc.encode(f.name), data = f.data, crc = crc32(data), lh = new Uint8Array(30 + nm.length), cd = new Uint8Array(46 + nm.length);
      const Lh = new DataView(lh.buffer), C = new DataView(cd.buffer);
      Lh.setUint32(0, 0x04034b50, true); Lh.setUint16(4, 20, true); Lh.setUint16(6, 0x800, true); Lh.setUint16(10, time, true); Lh.setUint16(12, date, true);
      Lh.setUint32(14, crc, true); Lh.setUint32(18, data.length, true); Lh.setUint32(22, data.length, true); Lh.setUint16(26, nm.length, true); lh.set(nm, 30);
      C.setUint32(0, 0x02014b50, true); C.setUint16(4, 20, true); C.setUint16(6, 20, true); C.setUint16(8, 0x800, true); C.setUint16(12, time, true); C.setUint16(14, date, true);
      C.setUint32(16, crc, true); C.setUint32(20, data.length, true); C.setUint32(24, data.length, true); C.setUint16(28, nm.length, true); C.setUint32(42, off, true); cd.set(nm, 46);
      parts.push(lh, data); cds.push(cd); off += lh.length + data.length;
    }
    const cdl = cds.reduce((s, x) => s + x.length, 0), end = new Uint8Array(22), E = new DataView(end.buffer);
    E.setUint32(0, 0x06054b50, true); E.setUint16(8, files.length, true); E.setUint16(10, files.length, true); E.setUint32(12, cdl, true); E.setUint32(16, off, true);
    const all = [...parts, ...cds, end], z = new Uint8Array(all.reduce((s, x) => s + x.length, 0)); let p = 0;
    for (const x of all) { z.set(x, p); p += x.length }
    return z;
  }
  // stored zip back to {name: bytes} (for the tests)
  function readZip(u8) {
    const v = new DataView(u8.buffer, u8.byteOffset, u8.byteLength), dec = new TextDecoder(), out = {}; let p = 0;
    while (p + 30 <= u8.length && v.getUint32(p, true) === 0x04034b50) {
      const m = v.getUint16(p + 8, true), crc = v.getUint32(p + 14, true), n = v.getUint32(p + 18, true), nl = v.getUint16(p + 26, true), xl = v.getUint16(p + 28, true);
      const name = dec.decode(u8.subarray(p + 30, p + 30 + nl)), at = p + 30 + nl + xl, data = u8.subarray(at, at + n);
      if (m !== 0 || crc32(data) !== crc) return null;
      out[name] = data; p = at + n;
    }
    return out;
  }


  // ---------- extras for game sets ----------
  // thresholds below are Chomp's own choices, not standards: they decide when a label shows, nothing more
  const LOOP_XF_MS = 500;      // a loop crossfades at most this much of the end into the start (and at most a quarter)
  const RUMBLE_HZ = 80;        // "remove low rumble": high-pass at this frequency
  const MONO_DB = -40;         // left minus right this far below the sound: the channels are the same
  const CLIP_AT = 0.999;       // a sample at or above this counts as clipped
  const CUTOFF_DB = -30;       // the last 10 ms still this loud compared with the peak: the tail is cut off
  const QUIETER_LU = 10;       // this far below the middle of the set: "much quieter recorded"
  const LONGER_X = 2.5;        // this many times the middle length: "much longer"

  // a 2nd-order high-pass (RBJ cookbook), on a copy
  function highPass(x, sr, hz) {
    const w = 2 * Math.PI * hz / sr, cs = Math.cos(w), al = Math.sin(w) / (2 * Math.SQRT1_2), a0 = 1 + al;
    const b0 = (1 + cs) / 2 / a0, b1 = -(1 + cs) / a0, b2 = b0, a1 = -2 * cs / a0, a2 = (1 - al) / a0;
    const y = new Float32Array(x.length); let x1 = 0, x2 = 0, y1 = 0, y2 = 0;
    for (let i = 0; i < x.length; i++) { const v = x[i], o = b0 * v + b1 * x1 + b2 * x2 - a1 * y1 - a2 * y2; x2 = x1; x1 = v; y2 = y1; y1 = o; y[i] = o }
    return y;
  }
  // the two channels carry the same sound (a mono recording saved as stereo)
  function sameChannels(chs) {
    if (chs.length !== 2) return false;
    const [l, r] = chs; let d = 0, e = 0;
    for (let i = 0; i < l.length; i++) { const a = l[i] - r[i]; d += a * a; e += l[i] * l[i] + r[i] * r[i] }
    return e > 0 && 10 * Math.log10(d / (e / 2) + 1e-20) < MONO_DB;
  }
  // a seamless loop: the end crossfades (equal power) into the start; the result is shorter by the crossfade
  function loopCrossfade(chs, sr) {
    const n = chs[0].length, xf = Math.min(Math.round(sr * LOOP_XF_MS / 1000), n >> 2), m = n - xf;
    return chs.map(c => {
      const o = c.slice(0, m);
      for (let i = 0; i < xf; i++) { const u = i / xf; o[i] = c[i] * Math.sin(u * Math.PI / 2) + c[m + i] * Math.cos(u * Math.PI / 2) }
      return o;
    });
  }
  // what one sound looks like: for the labels and the best take
  function soundStats(chs, sr, start, end) {
    const n = end - start, pk = (() => { let p = 0; for (const c of chs) for (let i = start; i < end; i++) { const a = Math.abs(c[i]); if (a > p) p = a } return p })();
    let clipped = 0; for (const c of chs) for (let i = start; i < end; i++) if (Math.abs(c[i]) >= CLIP_AT) clipped++;
    const rms = (a, b) => { a = Math.max(0, a); b = Math.min(chs[0].length, b); if (b <= a) return 0; let s = 0; for (const c of chs) for (let i = a; i < b; i++) s += c[i] * c[i]; return Math.sqrt(s / ((b - a) * chs.length)) };
    const w = Math.round(sr * 0.01), db = v => 20 * Math.log10(v + 1e-12);
    const tail = pk > 0 ? db(rms(end - w, end)) - db(pk) : -Infinity;
    const noise = Math.min(rms(start - Math.round(sr * 0.1), start) || Infinity, rms(end, end + Math.round(sr * 0.1)) || Infinity);
    let lufs = NaN; try { lufs = loudness(chs.map(c => c.subarray(start, end)), sr) } catch (e) { lufs = NaN }
    return { dur: n / sr, peak: pk, clipped, cutoff: tail > CUTOFF_DB, lufs, snr: isFinite(noise) && noise > 0 ? db(rms(start, end)) - db(noise) : 60 };
  }
  const median = a => { const s = [...a].sort((x, y) => x - y), k = s.length >> 1; return s.length % 2 ? s[k] : (s[k - 1] + s[k]) / 2 };
  // labels per sound within one set: 'clipped', 'cutoff', 'quieter', 'longer', and 'best' for the best of repeated takes
  function setLabels(stats) {
    const out = stats.map(s => { const l = []; if (s.clipped >= 3) l.push('clipped'); if (s.cutoff) l.push('cutoff'); return l });
    if (stats.length >= 3) {
      const ml = median(stats.map(s => s.lufs).filter(isFinite)), md = median(stats.map(s => s.dur));
      stats.forEach((s, i) => { if (isFinite(s.lufs) && s.lufs < ml - QUIETER_LU) out[i].push('quieter'); if (s.dur > md * LONGER_X) out[i].push('longer') });
    }
    // repeated takes: two or more sounds in a row, each longer than half a second, lengths within 25% of each other
    for (let i = 0; i < stats.length;) {
      let j = i + 1;
      while (j < stats.length && stats[i].dur > 0.5 && stats[j].dur > 0.5 && Math.abs(stats[j].dur - stats[i].dur) <= 0.25 * Math.max(stats[i].dur, stats[j].dur)) j++;
      if (j - i >= 2) {
        let best = -1, score = -Infinity;
        for (let k = i; k < j; k++) { const s = stats[k], sc = s.snr - (s.clipped >= 3 ? 100 : 0) - (s.cutoff ? 50 : 0); if (sc > score) { score = sc; best = k } }
        out[best].push('best');
      }
      i = j;
    }
    return out;
  }
  // one WAV with all sounds after each other, plus the sprite map Howler.js and Phaser read: name -> [start ms, length ms]
  function makeSprite(pieces, sr, gapMs) {
    const ch = Math.max(...pieces.map(p => p.chs.length)), gap = Math.round(sr * gapMs / 1000);
    const total = pieces.reduce((s, p) => s + p.chs[0].length + gap, 0), out = Array.from({ length: ch }, () => new Float32Array(total)), map = {};
    let at = 0;
    for (const p of pieces) {
      const n = p.chs[0].length;
      for (let c = 0; c < ch; c++) out[c].set(p.chs[Math.min(c, p.chs.length - 1)], at);
      map[p.name] = [Math.round(at / sr * 1000), Math.round(n / sr * 1000)];
      at += n + gap;
    }
    return { chs: out, sprite: map };
  }
  // a Godot 4 AudioStreamRandomizer that plays the set at random (the WAVs next to it, same folder)
  function godotSet(files) {
    const lines = [`[gd_resource type="AudioStreamRandomizer" load_steps=${files.length + 1} format=3]`, ''];
    files.forEach((f, i) => lines.push(`[ext_resource type="AudioStream" path="${f}" id="${i + 1}"]`));
    lines.push('', '[resource]', `streams_count = ${files.length}`);
    files.forEach((f, i) => { lines.push(`stream_${i}/stream = ExtResource("${i + 1}")`, `stream_${i}/weight = 1.0`) });
    return lines.join('\n') + '\n';
  }
  // a file name from a line of a script: "Hey, you there!" -> "hey_you_there"
  function lineName(line) {
    const s = String(line || '').toLowerCase().normalize('NFKD').replace(/[̀-ͯ]/g, '').replace(/[^a-z0-9]+/g, '_').replace(/^_+|_+$/g, '').slice(0, 40).replace(/_+$/, '');
    return s || 'line';
  }

  // ---------- names ----------
  // the file name without extension, safe on every system
  function baseName(name) {
    const b = String(name || '').replace(/\.[^.]*$/, '').replace(/[\\/:*?"<>|\u0000-\u001f]+/g, '').replace(/\s+/g, ' ').trim().slice(0, 80);
    return b || 'sound';
  }
  const pieceName = (base, i, total) => base + '_' + String(i + 1).padStart(Math.max(2, String(total).length), '0') + '.wav';
  // names for several files at once: no two the same
  function uniqueNames(names) {
    const seen = new Map();
    return names.map(n => { const k = n.toLowerCase(), c = seen.get(k) || 0; seen.set(k, c + 1); return c ? n.replace(/\.wav$/, '') + '_' + (c + 1) + '.wav' : n });
  }

  const api = {
    HOP_MS, GAP_MS, MIN_MS, PRE_MS, POST_MS, FADE_IN_MS, FADE_OUT_MS, KINDS, DEFAULT_KIND, CUSTOM, clampLufs, PEAK, MAX_SECONDS,
    LOOP_XF_MS, RUMBLE_HZ, MONO_DB, CLIP_AT, CUTOFF_DB, QUIETER_LU, LONGER_X,
    mixMono, envOf, findPieces, loudness, maxMomentary, levelOf, peakOf, makePiece, encodeWav, encodeMp3, readWav, makeZip, readZip, crc32, baseName, pieceName, uniqueNames,
    highPass, sameChannels, loopCrossfade, levelTo, resample, mixLayers, soundStats, setLabels, makeSprite, godotSet, lineName,
  };
  if (typeof module !== 'undefined' && module.exports) module.exports = api;
  else root.ChompCore = api;
})(typeof globalThis !== 'undefined' ? globalThis : this);
