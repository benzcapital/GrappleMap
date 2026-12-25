// Sanity checks for the decoder. Run: node tools/verify.mjs
import fs from 'node:fs';
import { loadGraph, readSeqs, LIMBS, JOINTS, J } from './gm-decode.mjs';
import { MOVES } from './moves.config.mjs';
import { buildMove } from './build-data.mjs';
const file = new URL('../../GrappleMap.txt', import.meta.url).pathname;
const text = fs.readFileSync(file, 'latin1');
const g = loadGraph(file);
const dist = (a, b) => Math.hypot(a[0] - b[0], a[1] - b[1], a[2] - b[2]);
let fail = 0; const check = (ok, msg) => { console.log((ok ? '  ok   ' : '  FAIL ') + msg); if (!ok) fail++; };

// 1. Round trip: re-encode every decoded position with the C++ writer's formula and compare to the file's digits.
const B62 = 'abcdefghijklmnopqrstuvwxyzABCDEFGHIJKLMNOPQRSTUVWXYZ0123456789';
const enc = p => p.flat().map(([x, y, z]) => [x + 2, y, z + 2].map(d => { const i = Math.round(d * 1000); return B62[Math.floor(i / 62)] + B62[i % 62]; }).join('')).join('');
const srcDigits = text.split('\n').filter(l => l.startsWith(' ')).map(l => l.trim()).join('');
const all = readSeqs(text).flatMap(s => s.positions);
check(all.map(enc).join('') === srcDigits, `round trip: ${all.length} positions re-encode to the identical ${srcDigits.length} base-62 digits`);
console.log(`  graph: ${g.nodes.length} named positions, ${g.edges.length} transitions`);

// 2. Per-position sanity on a few named positions.
for (const name of ['half guard kimura', 'full guard kimura', 'mount', 'locked triangle', 'staredown']) {
  const n = g.nodes.find(n => n.name === name); const p = n.pos;
  console.log(`\nposition "${name}" (line ${n.line})`);
  let worst = 0, worstName = '';
  for (const pl of [0, 1]) for (const l of LIMBS) { const d = dist(p[pl][l.a], p[pl][l.b]); const err = Math.abs(d - l.len); if (err > worst) { worst = err; worstName = `p${pl} ${l.name} ${d.toFixed(3)} vs ${l.len}`; } }
  const row = pl => ['LeftKnee-LeftHip', 'LeftAnkle-LeftKnee', 'LeftShoulder-LeftElbow', 'LeftElbow-LeftWrist', 'Neck-Head', 'LeftHip-RightHip']
    .map(nm => { const l = LIMBS.find(l => l.name === nm); return `${nm.replace(/Left|Right/g, m => m[0])} ${dist(p[pl][l.a], p[pl][l.b]).toFixed(3)}/${l.len}`; }).join('  ');
  console.log('  p0 (top)    ' + row(0)); console.log('  p1 (bottom) ' + row(1));
  check(worst < 0.06, `all 28 limb lengths x2 within 6 cm of the segment table (worst: ${worstName})`);
  const ys = p.flat().map(v => v[1]); const minY = Math.min(...ys), maxY = Math.max(...ys);
  check(minY > -0.02 && minY < 0.12, `lowest joint is on the mat: min y = ${minY.toFixed(3)} m (max y = ${maxY.toFixed(3)} m)`);
  const cd = dist(p[0][J.Core], p[1][J.Core]);
  let minPair = 9; for (let j = 0; j < 23; j++) minPair = Math.min(minPair, dist(p[0][j], p[1][j]));
  check(cd > 0.1 && cd < 2.5, `two distinct bodies: core-to-core ${cd.toFixed(3)} m, closest same-joint pair ${minPair.toFixed(3)} m`);
  if (name === 'staredown') for (const pl of [0, 1]) { const h = p[pl][J.Head][1], f = Math.min(p[pl][J.LeftHeel][1], p[pl][J.RightHeel][1]); check(h > 1.4 && h < 1.9 && f < 0.08, `standing player ${pl}: head height ${h.toFixed(3)} m, heel ${f.toFixed(3)} m`); }
}

// 3. Whole database: mean absolute limb-length error per limb type.
const errs = new Map();
for (const p of all) for (const pl of p) for (const l of LIMBS) { const k = l.name.replace(/Left|Right/g, ''); const e = errs.get(k) || [0, 0, l.len]; e[0] += dist(pl[l.a], pl[l.b]); e[1]++; errs.set(k, e); }
console.log(`\nmean decoded limb length over all ${all.length} positions (table value):`);
for (const [k, [sum, n, len]] of errs) console.log(`  ${k.padEnd(18)} ${(sum / n).toFixed(3)}  (${len})`);
check([...errs.values()].every(([s, n, len]) => Math.abs(s / n - len) < 0.03), 'every limb type averages within 3 cm of the table');

// 4. Chained moves: seams, limb lengths in every keyframe, floor contact.
console.log('\nchained moves:');
for (const m of MOVES) {
  const { frames, maxSeam } = buildMove(m); let worst = 0, minY = 9;
  for (const f of frames) for (const pl of f) { for (const l of LIMBS) worst = Math.max(worst, Math.abs(dist(pl[l.a], pl[l.b]) - l.len)); for (const v of pl) minY = Math.min(minY, v[1]); }
  check(maxSeam < 0.04 && worst < 0.12 && minY > -0.03, `${m.id}: ${frames.length} keyframes, seam ${(maxSeam * 1000).toFixed(1)} mm, worst limb deviation ${(worst * 100).toFixed(1)} cm, min y ${minY.toFixed(3)} m`);
}
console.log(fail ? `\n${fail} check(s) FAILED` : '\nall checks passed'); process.exit(fail ? 1 : 0);
