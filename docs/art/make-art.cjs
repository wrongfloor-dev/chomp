// README art for Chomp: banner, a real chomp (one recording in, separate game-ready sounds out) and the sound types,
// as SVG with the site's fonts embedded. The audio in the pictures is made here and cut by Chomp's own core.
// Usage: node docs/art/make-art.cjs   (the screenshots: node docs/art/make-shots.mjs)
const fs = require('fs'), path = require('path'), REPO = path.join(__dirname, '../..'), OUT = __dirname;
const C = require(path.join(REPO, 'site/src/core.js'));
const font = f => fs.readFileSync(path.join(REPO, 'site/fonts', f)).toString('base64');
const FONTS = `@font-face{font-family:Bagel;src:url(data:font/woff2;base64,${font('bagel-fat-one-latin.woff2')}) format('woff2')}
@font-face{font-family:Figtree;font-weight:300 900;src:url(data:font/woff2;base64,${font('figtree-latin.woff2')}) format('woff2')}`;
// the site's light colours (site/src/styles.css)
const INK = '#1F1A14', PAPER = '#FBF3E4', ACC = '#1D6B43', TINT = '#E3F1DF', MUTED = '#5E5244', LINE = '#E3D3B8', BITTEN = '#CDBFA8';
const CSS = `${FONTS}
.c-body{fill:#9BD15C;stroke:${INK};stroke-width:2.5;stroke-linejoin:round}.c-foot{fill:#7DB443;stroke:${INK};stroke-width:2.5}
.c-horn{fill:#F3E6CF;stroke:${INK};stroke-width:2.5;stroke-linejoin:round}.c-eye{fill:#fff;stroke:${INK};stroke-width:2.5}
.c-pupil{fill:${INK}}.c-shine{fill:#fff}.c-cheek{fill:#F4A49C}.c-mouth{fill:#3A1F1A;stroke:${INK};stroke-width:2.5;stroke-linejoin:round}
.c-tooth{fill:#fff;stroke:${INK};stroke-width:1.5;stroke-linejoin:round}.c-tongue{fill:#E9787A}
.logo{font-family:Bagel,'Arial Black',sans-serif}.ui{font-family:Figtree,'Segoe UI',Arial,sans-serif}.mono{font-family:ui-monospace,SFMono-Regular,Menlo,Consolas,monospace}`;
// the critter from site/src/app.js; open = the jaw dropped for a bite
const critter = (x, y, size, open) => `<g transform="translate(${x - size / 2},${y - size / 2}) scale(${size / 64})">` +
  '<ellipse class="c-foot" cx="22" cy="57.5" rx="6" ry="3.5"/><ellipse class="c-foot" cx="42" cy="57.5" rx="6" ry="3.5"/>' +
  '<path class="c-horn" d="M17.5 14.5C14 11 13.5 6.5 16 3.5c2.5 2.5 5 5.5 6.5 8.5z"/><path class="c-horn" d="M46.5 14.5C50 11 50.5 6.5 48 3.5c-2.5 2.5-5 5.5-6.5 8.5z"/>' +
  '<path class="c-body" d="M32 9c15 0 26 10.5 26 25.5C58 48.5 47 57 32 57S6 48.5 6 34.5C6 19.5 17 9 32 9z"/>' +
  '<ellipse class="c-cheek" cx="13" cy="37.5" rx="3.2" ry="2.1"/><ellipse class="c-cheek" cx="51" cy="37.5" rx="3.2" ry="2.1"/>' +
  '<circle class="c-eye" cx="23.5" cy="24.5" r="7"/><circle class="c-eye" cx="40.5" cy="24.5" r="7"/>' +
  '<circle class="c-pupil" cx="25" cy="26" r="3.4"/><circle class="c-pupil" cx="39" cy="26" r="3.4"/>' +
  '<circle class="c-shine" cx="26.3" cy="24.6" r="1.2"/><circle class="c-shine" cx="40.3" cy="24.6" r="1.2"/>' +
  `<g transform="translate(0,36) scale(1,${open ? 1.3 : 1}) translate(0,-36)"><path class="c-mouth" d="M17 36Q32 40.5 47 36C47 46 40.5 52 32 52S17 46 17 36z"/>` +
  '<path class="c-tongue" d="M25.5 49.3C27 45.5 37 45.5 38.5 49.3 34.5 51.4 29.5 51.4 25.5 49.3z"/></g>' +
  '<path class="c-tooth" d="M21 37.3l5 1.1-2.9 4.6zM43 37.3l-5 1.1 2.9 4.6z"/></g>';
const esc = s => s.replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;');
const card = (x, y, w, h, r, fill = '#fff', sh = 5) => `<rect x="${x + sh}" y="${y + sh}" width="${w}" height="${h}" rx="${r}" fill="${INK}"/><rect x="${x}" y="${y}" width="${w}" height="${h}" rx="${r}" fill="${fill}" stroke="${INK}" stroke-width="3"/>`;
const svg = (w, h, body) => `<svg xmlns="http://www.w3.org/2000/svg" width="${w}" height="${h}" viewBox="0 0 ${w} ${h}" role="img"><style>${CSS}</style>${body}</svg>`;
const dots = (w, h) => `<defs><pattern id="dots" width="22" height="22" patternUnits="userSpaceOnUse"><circle cx="2" cy="2" r="1.6" fill="${LINE}"/></pattern></defs><rect width="${w}" height="${h}" rx="28" fill="${PAPER}"/><rect width="${w}" height="${h}" rx="28" fill="url(#dots)"/>`;
// a waveform as a filled shape: min/max per pixel column
function wave(pcm, a, b, x0, w, mid, amp, fill, stroke = INK) {
  const step = (b - a) / w; let top = '', bot = '';
  for (let i = 0; i < w; i++) { let mn = 0, mx = 0; for (let j = Math.floor(a + i * step); j < Math.floor(a + (i + 1) * step); j++) { const v = pcm[j] || 0; if (v < mn) mn = v; if (v > mx) mx = v }
    mx = Math.max(mx, 0.004); mn = Math.min(mn, -0.004);
    top += `${i ? 'L' : 'M'}${(x0 + i).toFixed(1)} ${(mid - mx * amp).toFixed(1)}`; bot = `L${(x0 + i).toFixed(1)} ${(mid - mn * amp).toFixed(1)}` + bot }
  return `<path d="${top}${bot}Z" fill="${fill}" stroke="${stroke}" stroke-width="1" stroke-linejoin="round"/>`;
}

// one recording: five footsteps with pauses and room tone, the way someone records them (made here, same seed every run)
const sr = 48000, ms = x => Math.round(sr * x / 1000);
let seed = 11; const rnd = () => { seed = (seed * 16807) % 2147483647; return seed / 2147483647 * 2 - 1 };
const room = n => Float32Array.from({ length: n }, () => rnd() * 0.012);
const step = (amp, n = ms(230)) => Float32Array.from({ length: n }, (_, i) => rnd() * amp * Math.min(1, i / ms(3)) * (Math.exp(-i / ms(28)) + 0.35 * Math.exp(-Math.max(0, i - ms(70)) / ms(35)) * (i > ms(70))));
const parts = [room(ms(650))]; [0.55, 0.32, 0.6, 0.4, 0.5].forEach((a, k) => parts.push(step(a), room(ms(420 + 90 * (k % 3)))));
parts.push(room(ms(500)));
const take = (() => { const o = new Float32Array(parts.reduce((s, p) => s + p.length, 0)); let a = 0; for (const p of parts) { o.set(p, a); a += p.length } return o })();
const found = C.findPieces([take], sr);
const pieces = found.map(r => ({ r, out: C.makePiece([take], sr, r.start, r.end, { fadeIn: C.FADE_IN_MS, fadeOut: C.FADE_OUT_MS, level: true, kind: 'fx' }) }));
const names = pieces.map((_, i) => C.pieceName('footsteps', i, pieces.length));
// the stretches Chomp bites off: before, between and after the sounds
const gaps = (() => { const g = []; let at = 0; for (const p of pieces) { if (p.r.start > at) g.push([at, p.r.start]); at = p.r.end } if (at < take.length) g.push([at, take.length]); return g })();
const bitten = (x0, w, y, h) => gaps.map(([a, e]) => `<rect x="${(x0 + a / take.length * w).toFixed(1)}" y="${y}" width="${((e - a) / take.length * w).toFixed(1)}" height="${h}" rx="6" fill="${BITTEN}" opacity=".45"/>`).join('');
const lv = p => C.levelOf(p.out.chs, sr, 'fx');

// 1. banner
{
  const W = 1400, H = 480; let b = dots(W, H);
  b += `<text x="70" y="200" class="logo" font-size="150" fill="${INK}">Chomp</text>`;
  b += `<text x="76" y="268" class="ui" font-weight="800" font-size="31" fill="${INK}">Game-ready sound files in one drop</text>`;
  b += `<text x="76" y="310" class="ui" font-weight="600" font-size="22" fill="${MUTED}">Trims the silence, splits at the pauses,</text>`;
  b += `<text x="76" y="340" class="ui" font-weight="600" font-size="22" fill="${MUTED}">every sound at the same loudness</text>`;
  b += `<text x="76" y="370" class="ui" font-weight="600" font-size="22" fill="${MUTED}">Runs in your browser · nothing is uploaded</text>`;
  b += `<rect x="76" y="398" width="172" height="40" rx="20" fill="${INK}"/><text x="162" y="425" text-anchor="middle" class="ui" font-weight="800" font-size="18" fill="${PAPER}">by Wrong Floor</text>`;
  // the recording, with the critter biting into it
  const x0 = 760, w = 590, mid = 130;
  b += card(x0 - 20, 60, w + 40, 140, 22, '#fff');
  b += `<text x="${x0}" y="92" class="ui" font-weight="800" font-size="17" fill="${MUTED}">footsteps.wav · one take</text>`;
  b += bitten(x0, w, mid + 12 - 40, 80) + wave(take, 0, take.length, x0, w, mid + 12, 70, BITTEN);
  for (const p of pieces) { const xa = x0 + p.r.start / take.length * w, xb = x0 + p.r.end / take.length * w; b += wave(take, p.r.start, p.r.end, xa, Math.max(2, Math.round(xb - xa)), mid + 12, 70, ACC) }
  b += critter(728, 322, 116, true);
  b += ``;
  // out come the sounds
  const cw = 104, gap = 14, y = 262; let x = 790;
  pieces.forEach((p, i) => {
    b += card(x, y, cw, 128, 16, '#fff', 4);
    b += `<rect x="${x + 3}" y="${y + 3}" width="${cw - 6}" height="70" rx="13" fill="${TINT}"/>`;
    b += wave(p.out.chs[0], 0, p.out.chs[0].length, x + 10, cw - 20, y + 38, 30, ACC);
    b += `<text x="${x + cw / 2}" y="${y + 96}" text-anchor="middle" class="ui" font-weight="800" font-size="13" fill="${INK}">${esc(names[i].replace('footsteps', 'step'))}</text>`;
    b += `<text x="${x + cw / 2}" y="${y + 116}" text-anchor="middle" class="ui" font-weight="600" font-size="12" fill="${MUTED}">${(p.out.chs[0].length / sr).toFixed(2)} s</text>`;
    x += cw + gap;
  });
  fs.writeFileSync(path.join(OUT, 'banner.svg'), svg(W, H, b));
}
// 2. a real chomp: the recording, what goes, and what comes out
{
  const W = 1400, H = 536, x0 = 70, w = 1260; let b = dots(W, H);
  b += `<text x="${x0}" y="70" class="logo" font-size="40" fill="${INK}">One take in, ${pieces.length} sounds out</text>`;
  b += `<text x="${x0}" y="104" class="ui" font-weight="600" font-size="19" fill="${MUTED}">A pause longer than ${C.GAP_MS / 1000} s splits two sounds. The silence goes, the tails stay, each sound gets a ${C.FADE_IN_MS} ms fade-in and a ${C.FADE_OUT_MS} ms fade-out.</text>`;
  const mid = 205, amp = 70;
  b += card(x0 - 16, 132, w + 32, 150, 22, '#fff');
  b += `<line x1="${x0}" y1="${mid}" x2="${x0 + w}" y2="${mid}" stroke="${LINE}" stroke-width="2"/>`;
  b += bitten(x0, w, mid - amp - 6, 2 * amp + 12) + wave(take, 0, take.length, x0, w, mid, amp, BITTEN, MUTED);
  for (const p of pieces) { const xa = x0 + p.r.start / take.length * w, xb = x0 + p.r.end / take.length * w; b += `<rect x="${xa.toFixed(1)}" y="${mid - amp - 6}" width="${(xb - xa).toFixed(1)}" height="${2 * amp + 12}" rx="6" fill="${TINT}" opacity=".7"/>` + wave(take, p.r.start, p.r.end, xa, Math.max(2, Math.round(xb - xa)), mid, amp, ACC) }
  b += `<text x="${x0}" y="${mid + amp + 52}" class="ui" font-weight="700" font-size="14" fill="${MUTED}">grey: bitten off · green: kept</text>`;
  const cw = (w - (pieces.length - 1) * 20) / pieces.length, y = 336;
  pieces.forEach((p, i) => {
    const x = x0 + i * (cw + 20); b += card(x, y, cw, 160, 18);
    b += `<rect x="${x + 3}" y="${y + 3}" width="${cw - 6}" height="86" rx="15" fill="${TINT}"/>`;
    b += wave(p.out.chs[0], 0, p.out.chs[0].length, x + 16, Math.round(cw - 32), y + 46, 38, ACC);
    b += `<text x="${x + 16}" y="${y + 116}" class="ui" font-weight="800" font-size="17" fill="${INK}">${esc(names[i])}</text>`;
    b += `<text x="${x + 16}" y="${y + 142}" class="ui" font-weight="600" font-size="15" fill="${MUTED}">${(p.out.chs[0].length / sr).toFixed(3)} s · ${lv(p).toFixed(1).replace('-', '−')} LUFS</text>`;
  });
  fs.writeFileSync(path.join(OUT, 'chomp.svg'), svg(W, H, b));
}
// 3. the sound types and their loudness
{
  const T = [['Effects', 'fx', 'UI clicks, footsteps, hits', 'loudest 400 ms'], ['Voice', 'voice', 'dialogue and voice lines', 'whole sound'], ['Music', 'music', 'music and stingers', 'whole sound'], ['Ambience', 'ambience', 'background and loops', 'whole sound'], ['Custom', 'custom', 'your own target', 'whole sound']];
  const W = 1400, cw = 246, gap = 18, H = 380; let b = dots(W, H);
  b += `<text x="60" y="78" class="logo" font-size="44" fill="${INK}">${T.length} sound types</text><text x="${60 + 300}" y="76" class="ui" font-weight="700" font-size="21" fill="${MUTED}">One choice per set sets the loudness. Peaks stay at or below −1 dBFS.</text>`;
  T.forEach(([name, k, what, how], i) => {
    const x = 50 + i * (cw + gap), y = 116; b += card(x, y, cw, 232, 22);
    const v = k === 'custom' ? null : C.KINDS[k].lufs;
    // a meter from -40 (bottom) to -6 LUFS (top)
    const mx = x + 26, my = y + 30, mh = 170, Y = l => my + mh * (1 - (l - C.CUSTOM.min) / (C.CUSTOM.max - C.CUSTOM.min));
    b += `<rect x="${mx}" y="${my}" width="22" height="${mh}" rx="11" fill="${PAPER}" stroke="${INK}" stroke-width="2"/>`;
    if (v != null) b += `<rect x="${mx + 3}" y="${Y(v).toFixed(1)}" width="16" height="${(my + mh - 3 - Y(v)).toFixed(1)}" rx="8" fill="${ACC}"/>`;
    else b += `<rect x="${mx + 3}" y="${my + 3}" width="16" height="${mh - 6}" rx="8" fill="${TINT}" stroke="${ACC}" stroke-width="2" stroke-dasharray="4 4"/>`;
    b += `<text x="${x + 64}" y="${y + 56}" class="ui" font-weight="800" font-size="24" fill="${INK}">${name}</text>`;
    b += `<text x="${x + 64}" y="${y + 108}" class="logo" font-size="${v != null ? 40 : 26}" fill="${ACC}">${v != null ? String(v).replace('-', '−') : '−40 to −6'}</text>`;
    b += `<text x="${x + 64}" y="${y + 132}" class="ui" font-weight="700" font-size="15" fill="${MUTED}">LUFS</text>`;
    b += `<text x="${x + 64}" y="${y + 172}" class="ui" font-weight="600" font-size="15" fill="${INK}">${esc(what)}</text>`;
    b += `<text x="${x + 64}" y="${y + 196}" class="ui" font-weight="600" font-size="13" fill="${MUTED}">measured: ${esc(how)}</text>`;
  });
  fs.writeFileSync(path.join(OUT, 'types.svg'), svg(W, H, b));
}
// 4. cover for itch.io (630 × 500, the size itch.io asks for)
{
  const W = 630, H = 500; let b = dots(W, H);
  b += `<text x="${W / 2}" y="132" text-anchor="middle" class="logo" font-size="112" fill="${INK}">Chomp</text>`;
  b += `<text x="${W / 2}" y="180" text-anchor="middle" class="ui" font-weight="800" font-size="27" fill="${INK}">Game-ready sound files</text>`;
  b += `<text x="${W / 2}" y="212" text-anchor="middle" class="ui" font-weight="800" font-size="27" fill="${INK}">in one drop</text>`;
  const x0 = 150, w = 430, mid = 290;
  b += card(x0 - 14, 246, w + 28, 88, 18, '#fff', 4);
  b += bitten(x0, w, mid - 32, 64) + wave(take, 0, take.length, x0, w, mid, 50, BITTEN);
  for (const p of pieces) { const xa = x0 + p.r.start / take.length * w, xb = x0 + p.r.end / take.length * w; b += wave(take, p.r.start, p.r.end, xa, Math.max(2, Math.round(xb - xa)), mid, 50, ACC) }
  b += critter(84, 300, 104, true);
  const cw = 92, gap = 12, y = 360; let x = (W - (pieces.length * cw + (pieces.length - 1) * gap)) / 2;
  pieces.forEach((p, i) => {
    b += card(x, y, cw, 66, 12, '#fff', 3);
    b += `<rect x="${x + 3}" y="${y + 3}" width="${cw - 6}" height="34" rx="9" fill="${TINT}"/>`;
    b += wave(p.out.chs[0], 0, p.out.chs[0].length, x + 8, cw - 16, y + 20, 14, ACC);
    b += `<text x="${x + cw / 2}" y="${y + 56}" text-anchor="middle" class="ui" font-weight="800" font-size="12" fill="${INK}">${esc(names[i].replace('footsteps', 'step'))}</text>`;
    x += cw + gap;
  });
  b += `<rect x="${W / 2 - 74}" y="452" width="148" height="30" rx="15" fill="${INK}"/><text x="${W / 2}" y="472" text-anchor="middle" class="ui" font-weight="800" font-size="14" fill="${PAPER}">by Wrong Floor</text>`;
  fs.writeFileSync(path.join(OUT, 'cover.svg'), svg(W, H, b));
}
// 5. divider for the itch.io page: the recording comes in from the left, the critter bites it, separate sounds go out on the right
{
  const W = 1400, H = 120, mid = 60; let b = '';
  const ln = (x1, x2, w = 6) => `<line x1="${x1}" y1="${mid}" x2="${x2}" y2="${mid}" stroke="${INK}" stroke-width="${w}" stroke-linecap="round"/>`;
  // left: the whole take, ink, silence and all
  b += ln(20, 640) + wave(take, 0, take.length, 40, 590, mid, 46, INK, INK);
  b += critter(W / 2, mid - 2, 104, true);
  // right: the sounds, cut out and green, with a short line between them
  b += ln(760, 1380);
  const sw = 86, step = (1380 - 790) / pieces.length;
  pieces.forEach((p, i) => { const o = p.out.chs[0], x = 790 + i * step; b += `<rect x="${x - 8}" y="${mid - 40}" width="${sw + 16}" height="80" rx="14" fill="${TINT}" stroke="${INK}" stroke-width="3"/>` + wave(o, 0, o.length, x, sw, mid, 34, ACC, INK) });
  fs.writeFileSync(path.join(OUT, 'divider.svg'), `<svg xmlns="http://www.w3.org/2000/svg" width="${W}" height="${H}" viewBox="0 0 ${W} ${H}" role="img"><style>${CSS}</style>${b}</svg>`);
}
// 6. share image (og:image, 1200 × 630): the banner layout, full-bleed so no corner shows in a link preview
{
  const W = 1200, H = 630; let b = `<defs><pattern id="dots" width="22" height="22" patternUnits="userSpaceOnUse"><circle cx="2" cy="2" r="1.6" fill="${LINE}"/></pattern></defs><rect width="${W}" height="${H}" fill="${PAPER}"/><rect width="${W}" height="${H}" fill="url(#dots)"/>`;
  b += `<text x="70" y="190" class="logo" font-size="150" fill="${INK}">Chomp</text>`;
  b += `<text x="76" y="256" class="ui" font-weight="800" font-size="36" fill="${INK}">Game-ready sound files in one drop</text>`;
  b += `<text x="76" y="300" class="ui" font-weight="600" font-size="25" fill="${MUTED}">Trims the silence, splits at the pauses, same loudness</text>`;
  const x0 = 220, w = 900, mid = 400;
  b += card(x0 - 20, 340, w + 40, 120, 22, '#fff');
  b += bitten(x0, w, mid - 46, 92) + wave(take, 0, take.length, x0, w, mid, 60, BITTEN);
  for (const p of pieces) { const xa = x0 + p.r.start / take.length * w, xb = x0 + p.r.end / take.length * w; b += wave(take, p.r.start, p.r.end, xa, Math.max(2, Math.round(xb - xa)), mid, 60, ACC) }
  b += critter(118, 400, 132, true);
  const cw = 150, gap = 20, y = 492; let x = (W - (pieces.length * cw + (pieces.length - 1) * gap)) / 2;
  pieces.forEach((p, i) => {
    b += card(x, y, cw, 92, 14, '#fff', 4);
    b += `<rect x="${x + 3}" y="${y + 3}" width="${cw - 6}" height="50" rx="11" fill="${TINT}"/>`;
    b += wave(p.out.chs[0], 0, p.out.chs[0].length, x + 12, cw - 24, y + 28, 20, ACC);
    b += `<text x="${x + cw / 2}" y="${y + 77}" text-anchor="middle" class="ui" font-weight="800" font-size="16" fill="${INK}">${esc(names[i].replace('footsteps', 'step'))}</text>`;
    x += cw + gap;
  });
  b += `<rect x="${W - 238}" y="60" width="172" height="40" rx="20" fill="${INK}"/><text x="${W - 152}" y="87" text-anchor="middle" class="ui" font-weight="800" font-size="18" fill="${PAPER}">by Wrong Floor</text>`;
  fs.writeFileSync(path.join(OUT, 'og.svg'), svg(W, H, b));
}
console.log('pieces found:', pieces.length, pieces.map(p => lv(p).toFixed(1)).join(' '));
for (const f of fs.readdirSync(OUT)) console.log(f, Math.round(fs.statSync(path.join(OUT, f)).size / 1024) + ' KB');
