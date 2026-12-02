// Tests of the audio core with signals made here (no browser, no files from others). Run: node tests/audio.mjs
import path from 'node:path';
import { createRequire } from 'node:module';
const require = createRequire(import.meta.url);
const ROOT = path.resolve(path.dirname(new URL(import.meta.url).pathname.replace(/^\/([A-Z]:)/, '$1')), '..');
const C = require(path.join(ROOT, 'site/src/core.js'));

let problems = 0;
const check = (what, ok, msg) => { if (!ok) { problems++; console.log(`FAIL [${what}] ${msg}`) } else console.log(`ok   [${what}]`) };
const db = x => 20 * Math.log10(x);

// deterministic noise
let seed = 7; const rnd = () => { seed = (seed * 16807) % 2147483647; return seed / 2147483647 * 2 - 1 };
const sr = 48000, ms = x => Math.round(sr * x / 1000);
const silence = (n, lvl = 0.0005) => Float32Array.from({ length: n }, () => rnd() * lvl); // room tone, about -72 dBFS
// a clap: noise burst, fast attack, decay of 30 ms, 150 ms long
const clap = (amp = 0.6) => Float32Array.from({ length: ms(150) }, (_, i) => rnd() * amp * Math.min(1, i / ms(1)) * Math.exp(-i / ms(30)));
const cat = parts => { const n = parts.reduce((s, p) => s + p.length, 0), o = new Float32Array(n); let at = 0; for (const p of parts) { o.set(p, at); at += p.length } return o };
const claps = (count, pauseMs) => { const parts = [silence(ms(500))]; for (let k = 0; k < count; k++) { parts.push(clap(0.3 + 0.1 * k)); parts.push(silence(ms(pauseMs))) } parts.push(silence(ms(500))); return parts };

// ---------- trimming ----------
{
  const tone = Float32Array.from({ length: ms(400) }, (_, i) => 0.5 * Math.sin(2 * Math.PI * 440 * i / sr));
  const sig = cat([silence(ms(800)), tone, silence(ms(1200))]);
  const p = C.findPieces([sig], sr);
  check('trim: one piece', p.length === 1, `got ${p.length}`);
  const s0 = ms(800), e0 = s0 + tone.length;
  check('trim: start at the sound', p[0] && Math.abs(p[0].start - s0) <= ms(15), `start ${p[0] && p[0].start} vs ${s0}`);
  check('trim: end at the sound', p[0] && p[0].end >= e0 && p[0].end - e0 <= ms(60), `end ${p[0] && p[0].end} vs ${e0}`);
  check('trim: sound kept whole', p[0] && p[0].start <= s0 && p[0].end >= e0, 'cut into the tone');
}
// an explosion: a hit with a long tail (2 s decay) stays one piece with its tail
{
  const boom = Float32Array.from({ length: sr * 3 }, (_, i) => rnd() * 0.8 * Math.exp(-i / (sr * 0.5)));
  const sig = cat([silence(ms(300)), boom, silence(ms(1000))]);
  const p = C.findPieces([sig], sr);
  check('tail: one piece', p.length === 1, `got ${p.length}`);
  // the tail falls to 1% of the peak after 0.5 s * ln(100) = 2.3 s
  check('tail: kept to about -40 dB', p[0] && (p[0].end - ms(300)) / sr > 2.0, `end at ${p[0] && ((p[0].end - ms(300)) / sr).toFixed(2)} s`);
}
// silence only
check('silence: no pieces', C.findPieces([silence(sr * 2)], sr).length === 0, 'found sound in room tone');
check('zeros: no pieces', C.findPieces([new Float32Array(sr)], sr).length === 0, 'found sound in zeros');

// ---------- splitting ----------
{
  const p = C.findPieces([cat(claps(5, 400))], sr);
  check('split: 5 claps, 400 ms pauses = 5 pieces', p.length === 5, `got ${p.length}`);
  const ok = p.every((x, i) => i === 0 || x.start >= p[i - 1].end);
  check('split: pieces do not overlap', ok, JSON.stringify(p));
}
check('split: 5 claps, 150 ms pauses = 1 piece', C.findPieces([cat(claps(5, 150))], sr).length === 1, `got ${C.findPieces([cat(claps(5, 150))], sr).length}`);
// short loud clicks (UI sounds) stay; a quiet stray tick goes
{
  const click = () => Float32Array.from({ length: ms(15) }, (_, i) => rnd() * 0.7 * Math.exp(-i / ms(3)));
  const tick = Float32Array.from({ length: ms(8) }, () => rnd() * 0.05);
  const sig = cat([silence(ms(300)), click(), silence(ms(500)), click(), silence(ms(500)), tick, silence(ms(500)), click(), silence(ms(300))]);
  const p = C.findPieces([sig], sr);
  check('clicks: 3 kept, quiet tick dropped', p.length === 3, `got ${p.length}`);
}

// ---------- loudness ----------
{
  const T = C.KINDS[C.DEFAULT_KIND].lufs;
  const sine = Float32Array.from({ length: sr * 5 }, (_, i) => Math.sin(2 * Math.PI * 997 * i / sr));
  const l = C.loudness([sine], sr);
  check('loudness: full 997 Hz sine = -3.01 LUFS', Math.abs(l + 3.01) <= 0.05, `got ${l.toFixed(3)}`);
  const sig = cat(claps(5, 400)), p = C.findPieces([sig], sr);
  for (const [i, r] of p.entries()) {
    const m = C.makePiece([sig], sr, r.start, r.end), l2 = C.levelOf(m.chs, sr, C.DEFAULT_KIND), pk = C.peakOf(m.chs);
    const atTarget = Math.abs(l2 - T) <= 0.5, peakOk = db(pk) <= -1 + 1e-6;
    // a clap is peaky: the peak limit may win, then the piece is softer than the target and exactly at -1 dBFS
    check(`level: piece ${i + 1} at target or peak-limited (${l2.toFixed(1)} LUFS, ${db(pk).toFixed(2)} dBFS)`, peakOk && (atTarget || (l2 < T && db(pk) > -1.05)), 'wrong level');
  }
  // a sustained sound reaches the target exactly
  const hum = Float32Array.from({ length: sr * 2 }, (_, i) => 0.05 * Math.sin(2 * Math.PI * 220 * i / sr));
  const m = C.makePiece([hum], sr, 0, hum.length), l3 = C.levelOf(m.chs, sr, C.DEFAULT_KIND);
  check('level: sustained sound at target ±0.5', Math.abs(l3 - T) <= 0.5, `got ${l3.toFixed(2)}`);
  check('level: peak ≤ -1 dBFS', db(C.peakOf(m.chs)) <= -1 + 1e-6, `peak ${db(C.peakOf(m.chs)).toFixed(2)}`);
  // fades: the first and last sample are silent
  check('fades: ends at zero', m.chs[0][0] === 0 && Math.abs(m.chs[0][m.chs[0].length - 1]) < 1e-3, `${m.chs[0][0]} ${m.chs[0][m.chs[0].length - 1]}`);
}

// ---------- stereo, sample rate, WAV, zip ----------
{
  const sr2 = 44100, n = sr2;
  const L = Float32Array.from({ length: n }, (_, i) => i > sr2 * 0.3 && i < sr2 * 0.6 ? 0.4 * Math.sin(i / 7) : 0);
  const R = Float32Array.from({ length: n }, (_, i) => i > sr2 * 0.3 && i < sr2 * 0.6 ? 0.2 * Math.sin(i / 5) : 0);
  const p = C.findPieces([L, R], sr2);
  check('stereo: found', p.length === 1, `got ${p.length}`);
  const m = C.makePiece([L, R], sr2, p[0].start, p[0].end);
  check('stereo: two channels out', m.chs.length === 2, `got ${m.chs.length}`);
  const wav = C.encodeWav(m.chs, sr2), back = C.readWav(wav);
  check('wav: reads back', !!back, 'unreadable');
  check('wav: sample rate kept', back && back.sr === sr2, `got ${back && back.sr}`);
  check('wav: stereo kept', back && back.chs.length === 2, `got ${back && back.chs.length}`);
  check('wav: length', back && back.chs[0].length === m.chs[0].length && wav.length === 44 + m.chs[0].length * 4, 'wrong length');
  const err = back ? Math.max(...back.chs[0].map((v, i) => Math.abs(v - m.chs[0][i]))) : 1;
  check('wav: samples match (16-bit)', err < 1 / 32767 + 1e-6, `max error ${err}`);
  const names = C.uniqueNames(['a.wav', 'b.wav', 'a.wav']);
  check('names: no duplicates', names[2] === 'a_2.wav', names.join(','));
  const zip = C.makeZip([{ name: names[0], data: wav }, { name: 'ü_02.wav', data: wav.subarray(0, 100) }]), files = C.readZip(zip);
  check('zip: reads back with crc', files && Object.keys(files).length === 2 && files['ü_02.wav'].length === 100, 'bad zip');
  check('zip: end record', zip.length > 22 && new DataView(zip.buffer).getUint32(zip.length - 22, true) === 0x06054b50, 'no end record');
}
check('names: base without extension', C.baseName('Big Boom.final.WAV') === 'Big Boom.final', C.baseName('Big Boom.final.WAV'));
check('names: numbered with zero', C.pieceName('take', 0, 5) === 'take_01.wav' && C.pieceName('take', 99, 120) === 'take_100.wav', C.pieceName('take', 99, 120));
check('names: unsafe characters out', C.baseName('a/b:c?.mp3') === 'abc', C.baseName('a/b:c?.mp3'));

// Trim by hand: chosen fades, and the original level when matching is off
{
  const sr = 48000, x = new Float32Array(sr).fill(0.3);
  const m = C.makePiece([x], sr, 0, sr, { fadeIn: 200, fadeOut: 100, level: false }), y = m.chs[0];
  check('by hand: level off keeps the level', Math.abs(y[sr / 2] - 0.3) < 1e-6 && m.gain === 1, y[sr / 2]);
  check('by hand: fade in 200 ms (halfway at 100 ms)', Math.abs(y[sr * 0.1] - 0.15) < 1e-3 && Math.abs(y[sr * 0.2] - 0.3) < 1e-6, y[sr * 0.1]);
  check('by hand: fade out 100 ms (halfway 50 ms before the end)', Math.abs(y[sr - 1 - sr * 0.05] - 0.15) < 1e-3, y[sr - 1 - sr * 0.05]);
  const z = C.makePiece([x], sr, 0, sr / 10, { fadeIn: 2000, fadeOut: 2000, level: false }).chs[0];
  check('by hand: long fades stop at half the sound', z[0] === 0 && Math.abs(z[sr / 20] - 0.3) < 0.01, z[sr / 20]);
  const l = C.makePiece([x], sr, 0, sr, { fadeIn: 0, fadeOut: 0, level: true }), T = C.KINDS[C.DEFAULT_KIND].lufs, lv = C.levelOf(l.chs, sr, C.DEFAULT_KIND);
  check('by hand: level on matches Chomp', Math.abs(lv - T) < 0.5 || C.peakOf(l.chs) >= C.PEAK - 1e-4, lv);
}

// ---------- the kind of sound sets the loudness ----------
{
  const tone = (sec, amp) => Float32Array.from({ length: Math.round(sr * sec) }, (_, i) => amp * Math.sin(2 * Math.PI * 440 * i / sr));
  check('kinds: effects -20, voice -16, ambience -24', C.KINDS.fx.lufs === -20 && C.KINDS.voice.lufs === -16 && C.KINDS.ambience.lufs === -24 && C.DEFAULT_KIND === 'fx');
  const x = tone(2, 0.05);
  for (const k of ['voice', 'ambience']) { const m = C.makePiece([x], sr, 0, x.length, { fadeIn: 0, fadeOut: 0, level: true, kind: k }), l = C.loudness(m.chs, sr);
    check(`kinds: ${k} integrated at ${C.KINDS[k].lufs} ±0.5`, Math.abs(l - C.KINDS[k].lufs) <= 0.5, l.toFixed(2)) }
  // momentary: a 2 s sound with one loud second is matched on that loud second
  const y = cat([tone(1, 0.02), tone(1, 0.1)]), m = C.makePiece([y], sr, 0, y.length, { fadeIn: 0, fadeOut: 0, level: true, kind: 'fx' });
  check('kinds: effects matched on the loudest 400 ms', Math.abs(C.maxMomentary(m.chs, sr) - C.KINDS.fx.lufs) <= 0.5, C.maxMomentary(m.chs, sr).toFixed(2));
  // short sounds count as padded to 400 ms: a 100 ms tone ends up softer than a 400 ms one at the same level
  const s1 = C.maxMomentary([tone(0.1, 0.1)], sr), s4 = C.maxMomentary([tone(0.4, 0.1)], sr);
  check('kinds: a 100 ms sound measures 6 dB below a 400 ms one', Math.abs(s4 - s1 - 6.02) < 0.3, (s4 - s1).toFixed(2));
  // music: -20 integrated; custom: your own target, integrated, kept between -40 and -6
  { const m = C.makePiece([x], sr, 0, x.length, { fadeIn: 0, fadeOut: 0, level: true, kind: 'music' }), l = C.loudness(m.chs, sr);
    check('kinds: music integrated at -20 ±0.5', C.KINDS.music.lufs === -20 && Math.abs(l + 20) <= 0.5, l.toFixed(2)) }
  { const m = C.makePiece([x], sr, 0, x.length, { fadeIn: 0, fadeOut: 0, level: true, kind: 'custom', lufs: -30 }), l = C.loudness(m.chs, sr);
    check('kinds: custom -30 reached', Math.abs(l + 30) <= 0.5, l.toFixed(2)) }
  check('kinds: custom kept between -40 and -6', C.clampLufs(-80) === -40 && C.clampLufs(3) === -6 && C.clampLufs('x') === C.CUSTOM.start && C.clampLufs('-12.5') === -12.5);
  // voice shorter than 400 ms falls back to momentary
  const v = tone(0.2, 0.1); check('kinds: short voice uses momentary', C.levelOf([v], sr, 'voice') === C.maxMomentary([v], sr));
}

// ---------- extras for game sets ----------
{
  const tone = (hz, sec, amp = 0.4) => Float32Array.from({ length: Math.round(sr * sec) }, (_, i) => amp * Math.sin(2 * Math.PI * hz * i / sr));
  // 4 loop: shorter by the crossfade, no fades, loop points written
  const x = tone(220, 2), lp = C.makePiece([x], sr, 0, x.length, { fadeIn: 5, fadeOut: 10, level: false, loop: true });
  const xf = Math.min(Math.round(sr * C.LOOP_XF_MS / 1000), x.length >> 2);
  check('loop: shorter by the crossfade', lp.chs[0].length === x.length - xf, lp.chs[0].length);
  check('loop: no fade-in at the start', Math.abs(lp.chs[0][Math.round(sr * 0.002)]) > 0.05 || Math.abs(lp.chs[0][Math.round(sr * 0.0025)]) > 0.05);
  const w = C.encodeWav(lp.chs, sr, { loop: true }), dv = new DataView(w.buffer), sm = w.length - 68;
  check('loop: smpl chunk with points 0 … n-1', String.fromCharCode(...w.slice(sm, sm + 4)) === 'smpl' && dv.getUint32(sm + 36, true) === 1 && dv.getUint32(sm + 56, true) === lp.chs[0].length - 1 && dv.getUint32(4, true) === w.length - 8);
  const back = C.readWav(w);
  check('loop: the WAV still reads', back && back.chs[0].length === lp.chs[0].length);
  // the seam: the jump from the last sample to the first is no bigger than a normal step
  const o = lp.chs[0], step = Math.max(...Array.from({ length: 200 }, (_, i) => Math.abs(o[1000 + i + 1] - o[1000 + i])));
  check('loop: the seam has no jump', Math.abs(o[0] - o[o.length - 1]) <= step * 3, `${Math.abs(o[0] - o[o.length - 1]).toFixed(4)} vs ${step.toFixed(4)}`);

  // 8 rumble: 30 Hz mostly gone, 1 kHz stays
  const lo = C.makePiece([tone(30, 1)], sr, 0, sr, { fadeIn: 0, fadeOut: 0, level: false, rumble: true }).chs[0];
  const hi = C.makePiece([tone(1000, 1)], sr, 0, sr, { fadeIn: 0, fadeOut: 0, level: false, rumble: true }).chs[0];
  const pk2 = a => a.subarray(sr / 2).reduce((m, v) => Math.max(m, Math.abs(v)), 0);
  check('rumble: 30 Hz at least 15 dB down', db(pk2(lo) / 0.4) < -15, db(pk2(lo) / 0.4).toFixed(1));
  check('rumble: 1 kHz within 0.5 dB', Math.abs(db(pk2(hi) / 0.4)) < 0.5, db(pk2(hi) / 0.4).toFixed(2));

  // 6 mono: same channels found, different ones not; mono output has one channel
  const s1 = tone(440, 0.5), s2 = tone(660, 0.5);
  check('mono: same channels found', C.sameChannels([s1, s1.slice()]) && !C.sameChannels([s1, s2]) && !C.sameChannels([s1]));
  check('mono: output has one channel', C.makePiece([s1, s1], sr, 0, s1.length, { fadeIn: 5, fadeOut: 5, level: false, mono: true }).chs.length === 1);

  // 5, 7, 14 labels
  const clipT = Float32Array.from({ length: sr }, (_, i) => Math.max(-1, Math.min(1, 1.6 * Math.sin(2 * Math.PI * 200 * i / sr))));
  const st = C.soundStats([clipT], sr, 0, clipT.length);
  check('stats: clipping counted', st.clipped > 100, st.clipped);
  const cut = tone(300, 0.6); check('stats: a sound that stops at full level is cut off', C.soundStats([cut], sr, 0, cut.length).cutoff);
  const fade = Float32Array.from({ length: sr }, (_, i) => 0.4 * Math.sin(2 * Math.PI * 300 * i / sr) * Math.exp(-i / (sr * 0.1)));
  check('stats: a decaying sound is not cut off', !C.soundStats([fade], sr, 0, fade.length).cutoff);
  const set = [{ dur: 0.2, lufs: -20, clipped: 0, cutoff: false, snr: 40 }, { dur: 0.21, lufs: -21, clipped: 0, cutoff: false, snr: 40 }, { dur: 0.2, lufs: -35, clipped: 0, cutoff: false, snr: 40 }, { dur: 0.9, lufs: -20, clipped: 5, cutoff: false, snr: 40 }];
  const lab = C.setLabels(set);
  check('labels: quieter, longer and clipped', lab[2].includes('quieter') && lab[3].includes('longer') && lab[3].includes('clipped') && !lab[0].length, JSON.stringify(lab));
  const takes = C.setLabels([{ dur: 1.4, lufs: -20, clipped: 0, cutoff: false, snr: 30 }, { dur: 1.5, lufs: -20, clipped: 0, cutoff: false, snr: 45 }, { dur: 1.45, lufs: -20, clipped: 4, cutoff: false, snr: 50 }]);
  check('best take: the cleanest of the repeats', takes[1].includes('best') && !takes[0].includes('best') && !takes[2].includes('best'), JSON.stringify(takes));
  check('best take: not for short hits', !C.setLabels(set).some(l => l.includes('best')));

  // 11 sprite
  const sp = C.makeSprite([{ name: 'a', chs: [tone(300, 0.5)] }, { name: 'b', chs: [tone(300, 0.25), tone(300, 0.25)] }], sr, 250);
  check('sprite: stereo, offsets in ms', sp.chs.length === 2 && sp.sprite.a[0] === 0 && sp.sprite.a[1] === 500 && sp.sprite.b[0] === 750 && sp.sprite.b[1] === 250, JSON.stringify(sp.sprite));

  // 2 Godot set, 3 names from lines
  const g = C.godotSet(['step_01.wav', 'step_02.wav']);
  check('godot: randomizer with two streams', /type="AudioStreamRandomizer"/.test(g) && /streams_count = 2/.test(g) && /stream_1\/stream = ExtResource\("2"\)/.test(g));
  check('line names', C.lineName('Hey, you there!') === 'hey_you_there' && C.lineName('Café crème') === 'cafe_creme' && C.lineName('!!!') === 'line');
}

// ---------- layers: sounds on top of each other ----------
{
  const sine = (n, f, a) => Float32Array.from({ length: n }, (_, i) => a * Math.sin(2 * Math.PI * f * i / sr));
  const hitA = C.makePiece([sine(ms(300), 200, 0.5)], sr, 0, ms(300), { kind: 'fx', fadeIn: 5, fadeOut: 10, level: true });
  const hitB = C.makePiece([sine(ms(200), 900, 0.1), sine(ms(200), 900, 0.1)], sr, 0, ms(200), { kind: 'fx', fadeIn: 5, fadeOut: 10, level: true });
  const m = C.mixLayers([{ chs: hitA.chs, sr, at: 0, db: 0 }, { chs: hitB.chs, sr, at: 0.25, db: -6 }], sr, { kind: 'fx' });
  check('layers: as long as the latest end', m.chs[0].length === ms(250) + ms(200), m.chs[0].length);
  check('layers: stereo when one layer is stereo', m.chs.length === 2);
  const lv = C.levelOf(m.chs, sr, 'fx'), pk = C.peakOf(m.chs);
  check('layers: the sum gets the loudness of the type, peak at or below -1 dBFS', (Math.abs(lv - C.KINDS.fx.lufs) < 0.1 || pk > C.PEAK - 1e-3) && pk <= C.PEAK + 1e-6, `${lv.toFixed(2)} LUFS, peak ${db(pk).toFixed(2)}`);
  // a layer at 44.1 kHz in a 48 kHz mix keeps its length in time
  const r = C.resample(new Float32Array(44100), 44100, 48000);
  check('layers: resampling keeps the duration', r.length === 48000, r.length);
  const m2 = C.mixLayers([{ chs: [sine(ms(500), 300, 0.4)], sr, at: 0, db: 0 }, { chs: [new Float32Array(22050).fill(0.1)], sr: 44100, at: 0, db: 0 }], sr, { kind: 'fx' });
  check('layers: mixed sample rates come out at the first rate', m2.chs[0].length === ms(500), m2.chs[0].length);
  check('layers: nothing to mix gives nothing', C.mixLayers([], sr, { kind: 'fx' }) === null);
}

// ---------- MP3 through LAME ----------
{
  const vm = require('node:vm'), fs = require('node:fs'), ctx = {}; vm.createContext(ctx);
  vm.runInContext(fs.readFileSync(path.join(ROOT, 'site/src/vendor/lame.min.js'), 'utf8'), ctx);
  const L = ctx.lamejs, tone = (n, r) => Float32Array.from({ length: n }, (_, i) => 0.5 * Math.sin(2 * Math.PI * 440 * i / r));
  const frames = b => { let n = 0; for (let i = 0; i + 1 < b.length; i++) if (b[i] === 0xff && (b[i + 1] & 0xe0) === 0xe0) n++; return n };
  const m = C.encodeMp3([tone(48000, 48000)], 48000, L);
  check('mp3: mono 48 kHz gives MP3 frames', m[0] === 0xff && (m[1] & 0xe0) === 0xe0 && m.length > 10000 && m.length < 30000, m.length);
  const s = C.encodeMp3([tone(96000, 96000), tone(96000, 96000)], 96000, L);
  check('mp3: stereo 96 kHz is resampled and encoded', s[0] === 0xff && frames(s) > 30, s.length);
}

console.log(problems ? `\n${problems} failed` : '\nall audio tests passed');
process.exit(problems ? 1 : 0);
