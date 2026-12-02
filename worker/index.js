// Chomp's Worker. Everything is static (site/), except POST /count: the page sends one line per download, such as
// "zip fx 6" (how it was saved, the sound type, how many sounds). That goes into Workers Analytics Engine as a count.
// No IP address, no file, no file name, no cookie: the line is checked against fixed words and a number, nothing else is kept.
export const SAVES = ['wav', 'zip', 'sprite', 'folder', 'layers', 'mp3'];
export const KINDS = ['fx', 'voice', 'music', 'ambience', 'custom'];
export const MAX_SOUNDS = 999;

// "zip fx 6" -> { save: 'zip', kind: 'fx', n: 6 }, or null for anything else
export function parseCount(text) {
  const m = /^([a-z0-9]{1,8}) ([a-z]{1,8}) (\d{1,4})$/.exec(String(text).trim());
  if (!m || !SAVES.includes(m[1]) || !KINDS.includes(m[2])) return null;
  const n = +m[3]; if (n < 1 || n > MAX_SOUNDS) return null;
  return { save: m[1], kind: m[2], n };
}

export async function handleCount(request, env) {
  if (request.method !== 'POST') return new Response(null, { status: 405, headers: { Allow: 'POST' } });
  const c = parseCount((await request.text()).slice(0, 40));
  if (!c) return new Response(null, { status: 400 });
  // blob1 = how it was saved, blob2 = sound type, double1 = number of sounds; index = how it was saved (sampling key)
  if (env && env.COUNTS) env.COUNTS.writeDataPoint({ blobs: [c.save, c.kind], doubles: [c.n], indexes: [c.save] });
  return new Response(null, { status: 204, headers: { 'Cache-Control': 'no-store' } });
}

export default {
  async fetch(request, env) {
    if (new URL(request.url).pathname === '/count') return handleCount(request, env);
    return env.ASSETS.fetch(request); // only /count runs the Worker first (wrangler.jsonc), so this is a fallback
  },
};
