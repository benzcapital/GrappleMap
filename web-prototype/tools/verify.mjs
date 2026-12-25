// Sanity checks for the decoder, the whole move catalog and its combo links. Run: node tools/verify.mjs [--app /path/to/igm-combined]
import fs from 'node:fs';
import { loadGraph, readSeqs, LIMBS, JOINTS, J } from './gm-decode.mjs';
import { MOVES, SYSTEMS } from './moves.config.mjs';
import { buildMove, moveFile, moveMeta } from './build-data.mjs';
import { buildCombos, matchPct, BRIDGE_MAX_CM } from './build-combos.mjs';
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

// 4. Chained moves (the whole catalog in moves.config.mjs). Every move must pass every check:
//    finite coords, seams < 10 mm, limb lengths within 6 cm of the segment table in every keyframe, nothing through
//    the mat, nothing exploded (pair stays on the mat, no joint teleports), white starts on top, 3-4 cues on
//    strictly increasing keyframes inside the clip, and clean ids / titles / cue text.
console.log('\nchained moves:');
const SEAM_MAX = 0.010, LIMB_MAX = 0.06, STEP_MAX = 1.8, REACH_MAX = 2.5;
const height = pl => (pl[J.Core][1] + pl[J.Head][1] + pl[J.LeftHip][1] + pl[J.RightHip][1]) / 4;
// Raw GrappleMap vocabulary / reference markers that must never reach a title or a cue.
const RAW = /\b(t-rex|homie|homer|judo side|pimp|new jersey|new york|gangsta|stoner|w\/|ref:|http|youtu)\b/i;
// Strings that must never reach the export: marketing claims, schedule words, source / people references.
const FORBIDDEN = /backed by|322\+|\b(today|tonight|before class|after class|next class)\b|ref:|https?:|youtu|properties:|tags:|\b(eddie|bravo|marcelo|garcia|danaher|gordon ryan|ryan hall|rener|gracie|galvao|lachlan|giles|craig jones|lister|josh|jean jacques)\b/i;
const TITLE = /^[A-Z][A-Za-z'’/-]*(?: (?:[A-Z][A-Za-z'’/-]*|to|and|on|of|the|vs|in|La))* · [A-Z][A-Za-z'’/-]*(?: (?:[A-Z][A-Za-z'’/-]*|to|and|on|of|the|vs|in|La))*$/;
const GI = /\b(gi|lapel|sleeve|collar choke|cross collar|belt|spider guard|lasso|worm)\b/i;
const titles = new Set();
const ids = new Set(); const stats = { moves: 0, frames: 0, seam: 0, limb: 0 };
for (const m of MOVES) {
  const { frames, maxSeam, yaw } = buildMove(m); const n = frames.length; const errs = [];
  let worst = 0, minY = 9, maxY = 0, reach = 0, step = 0, finite = true;
  for (const f of frames) for (const pl of f) {
    for (const l of LIMBS) worst = Math.max(worst, Math.abs(dist(pl[l.a], pl[l.b]) - l.len));
    for (const v of pl) { if (!v.every(Number.isFinite)) finite = false; minY = Math.min(minY, v[1]); maxY = Math.max(maxY, v[1]); reach = Math.max(reach, Math.hypot(v[0], v[2])); }
  }
  for (let i = 1; i < n; i++) for (const pl of [0, 1]) for (let j = 0; j < 23; j++) step = Math.max(step, dist(frames[i][pl][j], frames[i - 1][pl][j]));
  if (!finite) errs.push('non-finite coordinate');
  if (frames.some(f => f.length !== 2 || f.some(pl => pl.length !== 23))) errs.push('bad pose shape');
  if (!(maxSeam < SEAM_MAX)) errs.push(`seam ${(maxSeam * 1000).toFixed(1)} mm`);
  if (!(worst < LIMB_MAX)) errs.push(`limb deviation ${(worst * 100).toFixed(1)} cm`);
  if (!(minY > -0.03)) errs.push(`joint below the mat (${minY.toFixed(3)} m)`);
  if (!(maxY < 2.2 && reach < REACH_MAX)) errs.push(`exploded pose (max y ${maxY.toFixed(2)} m, reach ${reach.toFixed(2)} m)`);
  if (!(step < STEP_MAX)) errs.push(`joint jumps ${(step * 100).toFixed(0)} cm between keyframes`);
  if (n < 5) errs.push(`only ${n} keyframes`);
  // White (player 0 after swapColors) starts on top. Level starts (standing, or both flat on a side) are exempt from
  // the height test; standing starts must then end with white on top or level.
  const d0 = height(frames[0][0]) - height(frames[0][1]), d1 = height(frames[n - 1][0]) - height(frames[n - 1][1]);
  const standing = Math.min(height(frames[0][0]), height(frames[0][1])) > 0.7;
  if (!standing && d0 < -0.08) errs.push(`white starts underneath (${d0.toFixed(2)} m): flip swapColors`);
  if (standing && d1 < -0.08) errs.push(`standing start but white ends underneath (${d1.toFixed(2)} m): flip swapColors`);
  if (standing && !m.players) errs.push('standing start needs players: [white, cyan] legend labels');
  // Cues.
  if (m.cues.length < 3 || m.cues.length > 4) errs.push(`${m.cues.length} cues (need 3-4)`);
  if (m.cues[0]?.at !== 0) errs.push('first cue must start at keyframe 0');
  m.cues.forEach((c, i) => {
    if (!Number.isInteger(c.at) || c.at < 0 || c.at > n - 2) errs.push(`cue ${i + 1} at ${c.at} outside 0..${n - 2}`);
    if (i && c.at <= m.cues[i - 1].at) errs.push(`cue ${i + 1} does not start after cue ${i}`);
    if (!c.text || c.text.length < 8 || c.text.length > 60) errs.push(`cue ${i + 1} text length ${c.text?.length}`);
    if (RAW.test(c.text)) errs.push(`cue ${i + 1} uses raw GrappleMap wording`);
  });
  if (!/^[a-z0-9-]+$/.test(m.id) || ids.has(m.id)) errs.push('bad or duplicate id'); ids.add(m.id);
  if (!m.title || RAW.test(m.title) || RAW.test(m.chip || '')) errs.push('bad title / chip');
  if (m.role !== 'top' && m.role !== 'bottom') errs.push('bad role');
  if (!TITLE.test(m.title)) errs.push('title is not "Technique · Position" in Title Case');
  if (titles.has(m.title)) errs.push('duplicate title'); titles.add(m.title);
  if (!SYSTEMS.includes(m.system)) errs.push(`unknown system "${m.system}"`);
  const words = [m.title, m.chip || '', ...(m.players || []), ...m.cues.map(c => c.text)].join(' | ');
  if (FORBIDDEN.test(words)) errs.push('forbidden string in title / cues');
  if (GI.test(words)) errs.push('gi wording in a No-Gi catalog');
  if (!Number.isFinite(yaw)) errs.push('bad yaw');
  // The exported file carries geometry only.
  const file = JSON.parse(moveFile(m, { frames })), meta = moveMeta(m, { frames, yaw });
  if (Object.keys(file).join() !== 'id,unit,frames' || file.frames.length !== n || file.frames.some(f => f.length !== 138 || !f.every(Number.isInteger))) errs.push('bad export file');
  if (Object.keys(meta).some(k => !['id', 'title', 'system', 'role', 'yaw', 'players', 'frameCount', 'cues'].includes(k))) errs.push('unexpected index field');
  stats.moves++; stats.frames += n; stats.seam = Math.max(stats.seam, maxSeam); stats.limb = Math.max(stats.limb, worst);
  check(!errs.length, `${m.id}: ${n} keyframes, seam ${(maxSeam * 1000).toFixed(1)} mm, limb ${(worst * 100).toFixed(1)} cm, min y ${minY.toFixed(3)} m, max step ${(step * 100).toFixed(0)} cm, start ${d0 >= 0 ? '+' : ''}${d0.toFixed(2)} m${errs.length ? ' :: ' + errs.join('; ') : ''}`);
}
console.log(`  ${stats.moves} moves, ${stats.frames} keyframes; worst seam ${(stats.seam * 1000).toFixed(1)} mm, worst limb deviation ${(stats.limb * 100).toFixed(1)} cm`);

// 5. Combo / counter / hidden-bridge links (tools/build-combos.mjs), checked on a fresh in-memory build.
console.log('\ncombos:');
const combos = buildCombos(file), cj = JSON.parse(combos.json);
{
  const byId = new Map(MOVES.map(m => [m.id, m])); const bad = []; let nb = 0, nc = 0, nk = 0;
  const VIA = /^[A-Z0-9][A-Za-z0-9/-]*( (on|[A-Z0-9][A-Za-z0-9/-]*))*$/;
  for (const [id, e] of Object.entries(cj.moves)) {
    if (!byId.has(id)) bad.push(`${id}: not a catalog move`);
    if (Object.keys(e).some(k => !['combos', 'counters', 'bridges'].includes(k))) bad.push(`${id}: unexpected key`);
    const seen = new Set([id]);
    for (const k of ['combos', 'counters']) {
      const list = e[k] || []; if (k === 'combos') nc += list.length; else nk += list.length;
      if (list.length > 3) bad.push(`${id}: ${list.length} ${k}`);
      for (const x of list) {
        if (Object.keys(x).join() !== 'id,title,hops,via') bad.push(`${id}: ${k} entry shape`);
        if (byId.get(x.id)?.title !== x.title) bad.push(`${id}: ${k} -> ${x.id} unknown move or stale title`);
        if (seen.has(x.id)) bad.push(`${id}: ${x.id} listed twice`); seen.add(x.id);
        if (![0, 1, 2].includes(x.hops)) bad.push(`${id}: hops ${x.hops}`);
        if (!VIA.test(x.via) || RAW.test(x.via) || x.via.length > 24) bad.push(`${id}: via "${x.via}" is not a clean position label`);
      }
    }
    const br = e.bridges || []; nb += br.length; if (br.length > 2) bad.push(`${id}: ${br.length} bridges`);
    for (const x of br) {
      if (Object.keys(x).join() !== 'id,title,shiftCm,matchPct,fromPhase') bad.push(`${id}: bridge entry shape`);
      if (byId.get(x.id)?.title !== x.title) bad.push(`${id}: bridge -> ${x.id} unknown move or stale title`);
      if (seen.has(x.id)) bad.push(`${id}: bridge ${x.id} is already a combo / counter`); seen.add(x.id);
      if (!(x.shiftCm > 0 && x.shiftCm < 35 && x.shiftCm <= BRIDGE_MAX_CM)) bad.push(`${id}: bridge shift ${x.shiftCm} cm`);
      if (x.matchPct !== matchPct(x.shiftCm) || x.matchPct < 50 || x.matchPct > 99) bad.push(`${id}: matchPct ${x.matchPct}`);
      if (x.fromPhase !== 'start' && x.fromPhase !== 'end') bad.push(`${id}: fromPhase ${x.fromPhase}`);
    }
  }
  check(!bad.length, `every link names a catalog move with its current title, clean position labels, sane numbers${bad.length ? ' :: ' + bad.slice(0, 8).join('; ') : ''}`);
  check(combos.json.length < 60 * 1024, `combos.json is ${(combos.json.length / 1024).toFixed(1)} KB (< 60 KB)`);
  check(nb >= 15, `${nb} hidden bridges (need 15+), ${nc} combo links, ${nk} counter links, ${Object.keys(cj.moves).length}/${MOVES.length} moves linked`);
  check(!FORBIDDEN.test(combos.json) && !RAW.test(combos.json), 'no forbidden strings or raw source wording in combos.json');
}

// 6. If the app export exists (node tools/build-data.mjs --app <dir>), it must be exactly this catalog.
const appDir = (() => { const i = process.argv.indexOf('--app'); return i > 0 ? process.argv[i + 1].replace(/\/$/, '') : null; })();
if (appDir) {
  console.log(`\napp export (${appDir}):`);
  const dir = appDir + '/public/gm3d/'; const files = fs.existsSync(dir) ? fs.readdirSync(dir).filter(f => f.endsWith('.json') && f !== 'combos.json').sort() : [];
  check(files.join() === MOVES.map(m => m.id + '.json').sort().join(), `public/gm3d holds exactly the ${MOVES.length} catalog moves (found ${files.length})`);
  let stale = 0, bytes = 0, big = 0;
  for (const m of MOVES) { const f = dir + m.id + '.json'; if (!fs.existsSync(f)) { stale++; continue; } const t = fs.readFileSync(f, 'utf8'); bytes += t.length; big = Math.max(big, t.length); if (t !== moveFile(m, buildMove(m))) stale++; }
  check(stale === 0, `every per-move file matches a fresh build (${stale} stale), ${(bytes / 1024).toFixed(0)} KB total, largest ${(big / 1024).toFixed(1)} KB`);
  const idx = fs.existsSync(appDir + '/web/gm3d/index.ts') ? fs.readFileSync(appDir + '/web/gm3d/index.ts', 'utf8') : '';
  check(MOVES.every(m => idx.includes(JSON.stringify(moveMeta(m, buildMove(m))))), 'web/gm3d/index.ts lists every move with the current cues / frame counts');
  const cfile = dir + 'combos.json', ctext = fs.existsSync(cfile) ? fs.readFileSync(cfile, 'utf8') : '';
  check(ctext === combos.json, `public/gm3d/combos.json matches a fresh build (${(ctext.length / 1024).toFixed(1)} KB)`);
  const all = files.map(f => fs.readFileSync(dir + f, 'utf8')).join('\n') + idx + ctext;
  check(!/ref:|https?:|youtu|properties:|tags:/i.test(all), 'no GrappleMap reference lines, links or tags in the export');
  check(!FORBIDDEN.test(all), 'no forbidden strings (claims, schedule words, people / source references) anywhere in the export');
}
console.log(fail ? `\n${fail} check(s) FAILED` : '\nall checks passed'); process.exit(fail ? 1 : 0);
