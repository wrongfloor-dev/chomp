// The Worker (worker/index.js): /count keeps only fixed words and a number, refuses anything else, and passes
// every other path to the static files. Run: node tests/worker.mjs
import worker, { parseCount } from '../worker/index.js';
let problems = 0;
const check = (name, ok, info = '') => { console.log((ok ? 'ok   ' : 'FAIL ') + `[${name}]` + (ok ? '' : ' ' + info)); if (!ok) problems++ };
const points = [], env = { COUNTS: { writeDataPoint: d => points.push(d) }, ASSETS: { fetch: () => new Response('asset', { status: 200 }) } };
const post = body => worker.fetch(new Request('https://chomp.wrongfloor.studio/count', { method: 'POST', body }), env);

check('parse: zip fx 6', JSON.stringify(parseCount('zip fx 6')) === JSON.stringify({ save: 'zip', kind: 'fx', n: 6 }));
for (const bad of ['', 'zip', 'zip fx', 'zip fx 0', 'zip fx 1000', 'zap fx 6', 'zip loud 6', 'zip fx 6 extra', 'zip fx footsteps.wav', 'ZIP FX 6', 'zip fx -1'])
  check(`parse: refuses "${bad}"`, parseCount(bad) === null);

let r = await post('zip voice 12');
check('count: 204 and one point', r.status === 204 && points.length === 1, `${r.status} ${points.length}`);
check('count: the point holds only save, type and number', JSON.stringify(points[0]) === JSON.stringify({ blobs: ['zip', 'voice'], doubles: [12], indexes: ['zip'] }), JSON.stringify(points[0]));
r = await post('zip fx my secret file.wav');
check('count: bad line is 400 and not stored', r.status === 400 && points.length === 1);
r = await post('wav fx 1'.padEnd(5000, ' x'));
check('count: long body is refused', r.status === 400 && points.length === 1);
r = await worker.fetch(new Request('https://chomp.wrongfloor.studio/count'), env);
check('count: GET is 405', r.status === 405 && r.headers.get('Allow') === 'POST');
r = await worker.fetch(new Request('https://chomp.wrongfloor.studio/count', { method: 'POST', body: 'wav fx 1' }), { ASSETS: env.ASSETS });
check('count: works without the dataset (local, preview)', r.status === 204);
r = await worker.fetch(new Request('https://chomp.wrongfloor.studio/'), env);
check('other paths go to the static files', (await r.text()) === 'asset');

console.log(problems ? `${problems} worker test(s) failed` : 'all worker tests passed');
process.exitCode = problems ? 1 : 0;
