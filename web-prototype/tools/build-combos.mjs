// Level 1 combo / counter finder for the 3D catalog. Static and precomputed:
//   node tools/build-combos.mjs --app <igm-combined>   -> <app>/public/gm3d/combos.json
// (also run automatically at the end of `node tools/build-data.mjs --app <app>`.)
//
// Two sources, both read straight from GrappleMap.txt:
//  1. Graph search. Every catalog move starts and ends on a GrappleMap position. From a move's end position we walk
//     0-2 transitions and collect the catalog moves that start there. The athlete the cues are written for (the
//     "hero") is tracked through every transition, so we know who is who on arrival:
//       combos   = the same athlete keeps attacking (plus other options from the move's own start position),
//       counters = the opponent's catalog moves from a position the move passes through or leads to.
//  2. Pose similarity ("hidden bridges"). Positions the graph does not connect can still be a small physical shift
//     apart. All 601 positions are compared pairwise after the best rigid alignment GrappleMap itself allows: yaw about
//     the vertical axis + translation on the mat (2D Kabsch in the XZ plane), optionally mirrored and / or with the two
//     players swapped. The score is the mean joint displacement in cm over both players (46 joints). Pairs that would
//     need a body to pass through the other, or a limb / torso to teleport, are thrown out.
//
// Only our own ids, titles and clean position labels are written: no GrappleMap labels, tags or reference lines.
import fs from 'node:fs';
import { loadGraph, isReoriented, applyReo, mirror, swapPlayers, J } from './gm-decode.mjs';
import { MOVES } from './moves.config.mjs';

export const BRIDGE_MAX_CM = 30;      // mean joint shift for a hidden bridge (30-35 cm pairs were mostly not believable shifts)
const SAME_CM = 4;                    // closer than this is the same position, not a bridge
const NEAREST_CM = 15;                // an unnamed chain end is treated as the named position this close to it
const JOINT_MAX_M = 0.75;             // no single joint may travel further than this
const TRUNK_MAX_M = 0.50;             // ... and no head / core / hip / shoulder further than this
const LIFT_MAX_M = 0.30;              // ... nor rise / drop more than this (kneeling vs standing is not a small shift)
const FACING_MIN = 0.5;               // cos of the largest allowed turn of a torso (facing normal and spine): 60 degrees
const MAX_LINKS = 3, MAX_BRIDGES = 2, MAX_HOPS = 2, FAR_FILL = 2;
const HIDDEN_HOPS = 3;                // a bridge is only "hidden" if the graph needs more transitions than this, either way
export const matchPct = cm => Math.round(Math.max(50, Math.min(99, 100 - cm * 1.1)));

// ------------------------------------------------------------------ pose alignment
const TRUNK = [J.Core, J.Head, J.Neck, J.LeftHip, J.RightHip, J.LeftShoulder, J.RightShoulder];
const SPHERE = { [J.Core]: 0.13, [J.Head]: 0.11, [J.Neck]: 0.06, [J.LeftHip]: 0.10, [J.RightHip]: 0.10, [J.LeftShoulder]: 0.09, [J.RightShoulder]: 0.09 };
/** A pose as 46 points, centred on the mat (translation invariance). */
const centred = p => {
  const pts = [...p[0], ...p[1]]; let cx = 0, cz = 0;
  for (const v of pts) { cx += v[0]; cz += v[2]; }
  cx /= pts.length; cz /= pts.length;
  return pts.map(v => [v[0] - cx, v[1], v[2] - cz]);
};
/** The four ways GrappleMap treats a pose as "the same": as is, mirrored, players swapped, both. */
const variants = p => [p, mirror(p), swapPlayers(p), swapPlayers(mirror(p))].map(centred);
/** Best yaw of b onto a (2D Kabsch about the vertical axis), then per-joint distances. */
function alignOne(a, b) {
  let sin = 0, cos = 0;
  for (let i = 0; i < a.length; i++) { cos += a[i][0] * b[i][0] + a[i][2] * b[i][2]; sin += a[i][2] * b[i][0] - a[i][0] * b[i][2]; }
  const n = Math.hypot(sin, cos) || 1, c = cos / n, s = sin / n;
  let sum = 0, max = 0, trunk = 0, lift = 0; const moved = new Array(b.length);
  for (let i = 0; i < a.length; i++) {
    const q = [c * b[i][0] - s * b[i][2], b[i][1], s * b[i][0] + c * b[i][2]]; moved[i] = q;
    const d = Math.hypot(a[i][0] - q[0], a[i][1] - q[1], a[i][2] - q[2]);
    sum += d; if (d > max) max = d;
    if (TRUNK.includes(i % 23)) { if (d > trunk) trunk = d; lift = Math.max(lift, Math.abs(a[i][1] - q[1])); }
  }
  return { mean: sum / a.length, max, trunk, lift, moved };
}
/** Halfway between the two aligned poses, does a trunk sphere of one player sink into the other's? */
function clips(a, b) {
  const d = (p, i, j) => Math.hypot(p[i][0] - p[j][0], p[i][1] - p[j][1], p[i][2] - p[j][2]);
  const mid = a.map((v, i) => [(v[0] + b[i][0]) / 2, (v[1] + b[i][1]) / 2, (v[2] + b[i][2]) / 2]);
  for (const i of TRUNK) for (const j of TRUNK) {
    const m = d(mid, i, 23 + j), ends = Math.min(d(a, i, 23 + j), d(b, i, 23 + j));
    if (m < 0.6 * (SPHERE[i] + SPHERE[j]) && m < 0.6 * ends) return true;
  }
  return false;
}
/** Does either player end up flipped (belly-up vs belly-down, or head where the hips were)? Joint distances alone
 *  do not see that on two tangled bodies. Compares each torso's facing normal and spine direction. */
function flipped(a, b) {
  const sub = (p, i, j) => [p[i][0] - p[j][0], p[i][1] - p[j][1], p[i][2] - p[j][2]];
  const unit = v => { const l = Math.hypot(...v) || 1; return v.map(x => x / l); };
  const dot = (u, v) => u[0] * v[0] + u[1] * v[1] + u[2] * v[2];
  for (const o of [0, 23]) {
    const frame = p => { const u = sub(p, o + J.RightShoulder, o + J.LeftShoulder), v = sub(p, o + J.Neck, o + J.Core);
      const mid = [0, 1, 2].map(k => (p[o + J.LeftHip][k] + p[o + J.RightHip][k]) / 2), spine = unit([0, 1, 2].map(k => p[o + J.Neck][k] - mid[k]));
      return { face: unit([u[1] * v[2] - u[2] * v[1], u[2] * v[0] - u[0] * v[2], u[0] * v[1] - u[1] * v[0]]), spine }; };
    const A = frame(a), B = frame(b);
    if (dot(A.face, B.face) < FACING_MIN || dot(A.spine, B.spine) < FACING_MIN) return true;
  }
  return false;
}
/** Pose distance: { cm, ok, swap } for the best of the four variants. `va` = centred(a), `vb` = variants(b). */
function poseShift(va, vb) {
  let best = null, k = 0;
  vb.forEach((b, i) => { const r = alignOne(va, b); if (!best || r.mean < best.mean) { best = r; k = i; } });
  const ok = best.max < JOINT_MAX_M && best.trunk < TRUNK_MAX_M && best.lift < LIFT_MAX_M && !flipped(va, best.moved) && !clips(va, best.moved);
  return { cm: best.mean * 100, ok, swap: k >= 2 };
}

// ------------------------------------------------------------------ clean position labels (never the raw node names)
const LABELS = [
  [/honey hole|tony montana|knee knot|game over/, 'Saddle'], [/50\/50/, '50/50'], [/single leg x|single-x|\bslx\b/, 'Single Leg X'], [/ashi|footsies/, 'Ashi Garami'],
  [/x[- ]guard|standing x/, 'X-Guard'], [/twister side|twister pass/, 'Side Control'], [/truck|calf crank|twister|lower back control|baseball bat/, 'Truck'],
  [/crucifi/, 'Crucifix'], [/spider ?web|pre-web|arm ?bar|arm lock|arm crush/, 'Armbar Position'], [/knee bar/, 'Kneebar'], [/toe hold/, 'Toe Hold'],
  [/omoplata|jiu-claw|monoplata|\bmono\b|gogo/, 'Omoplata'], [/arm triangle/, 'Arm Triangle'], [/triangle/, 'Triangle'],
  [/guillotine|front headlock|snapp|darce|vice|necktie|gator|chestlock/, 'Front Headlock'], [/kimura/, 'Kimura Grip'],
  [/standing behind|body lock from side|flanking body lock|standing body lock|standing back|standing rnc|crotch rocket/, 'Rear Body Lock'],
  [/sprawl/, 'Front Headlock'], [/turtle|hippo/, 'Turtle'], [/knee on belly|kob\b/, 'Knee on Belly'], [/north.?south/, 'North-South'],
  [/mount/, 'Mount'], [/side control|side ctrl|judo side|kesa|scarf|cradle|jailbreak|stepped over|lat trap/, 'Side Control'],
  [/deep half|waiter|homer/, 'Deep Half Guard'], [/dogfight|half and half/, 'Dogfight'], [/lockdown|electric|old school|stomp|stoner|no hand pass/, 'Lockdown Half Guard'],
  [/z[- ]guard|knee shield|upright z|quarter z/, 'Knee Shield'], [/half|quarter|¼|back step|inverted/, 'Half Guard'],
  [/de la riva|dlr|berimbolo|spiral|goes guard|sitting after trip/, 'De La Riva Guard'], [/butterfl|cocoon|homie|cop landing|top lock/, 'Butterfly Guard'],
  [/closed guard|full guard|rubber|mission control|new york|new jersey|chill dog|invisible collar|irish collar|boston|sit[- ]up guard|clamp|octopus|rat guard|muddy|double bag|100%/, 'Closed Guard'],
  [/^(seated |straight |flattened |prone )?back\b|seat ?-? ?belt|rnc|rear naked|fetal|safe haven|leg ride|crab/, 'Back Control'],
  [/leg drag/, 'Leg Drag'], [/knee slice|sliced/, 'Knee Cut'], [/stack|double under pass|passee|pimp-arm/, 'Stack Pass'],
  [/single[- ]leg|single w\/|sweep single|high single|shooting for single|coming up on/, 'Single Leg'], [/double leg|double-leg|level dropped/, 'Double Leg'],
  [/standing vs|standing inside|standing outside|standing between|standing knee|combat base|kneeling|supine|seated|open guard|recovering guard|tornado|leg smash|knee pin|air 300|chest pass|spider guard|survival|rolling away|\.\.\.|^\?$/, 'Open Guard'],
  [/standing|staredown|collar|clinch|2-on-1|russian|whizzer|duck under|fireman|throw|trip|o-soto|ankle pick|kick|roundhouse|arm drag|underhook|overhook|thai|imanari|flying|south paw|south-paw/, 'Standing'],
];
const label = (name, fallback) => { const n = name.toLowerCase(); for (const [re, l] of LABELS) if (re.test(n)) return l; return fallback; };

// ------------------------------------------------------------------ the catalog on the graph
export function buildCombos(file = new URL('../../GrappleMap.txt', import.meta.url).pathname) {
  const g = loadGraph(file);
  const nodeVar = g.nodes.map(n => variants(n.pos)), nodeC = nodeVar.map(v => v[0]);

  // Named position nearest to a pose (for chain ends GrappleMap leaves unnamed).
  const nearest = pose => {
    const c = centred(pose); let best = null;
    g.nodes.forEach((n, i) => { const r = poseShift(c, nodeVar[i]); if (r.cm < NEAREST_CM && (!best || r.cm < best.cm)) best = { node: i, cm: r.cm, swap: r.swap }; });
    return best;
  };
  // Each move as stops on the graph: { node, hero } where hero = which of the position's two players (0 / 1) is the
  // athlete the cues are written for. White is chain player 0 unless swapColors; role 'top' = white.
  const catalog = MOVES.map(m => {
    const heroChain = (m.role === 'top' ? 0 : 1) ^ (m.swapColors ? 1 : 0);
    const stops = []; let last = null, first = null;
    m.chain.forEach((link, i) => {
      const e = g.edges[link.id];
      let pos = link.reverse ? [...e.positions].reverse() : e.positions, swapped = 0;
      if (last) { const reo = isReoriented(pos[0], last); pos = pos.map(p => applyReo(reo, p)); swapped = reo.swap ? 1 : 0; }
      const ends = link.reverse ? [e.to, e.from] : [e.from, e.to];
      const stop = (ref, pose) => {
        if (ref) return { node: ref.node, hero: heroChain ^ swapped ^ (ref.reo.swap ? 1 : 0) };
        const n = nearest(pose); return n ? { node: n.node, hero: heroChain ^ (n.swap ? 1 : 0) } : null;
      };
      if (i === 0) { first = pos[0]; stops.push(stop(ends[0], pos[0])); }
      last = pos[pos.length - 1]; stops.push(stop(ends[1], last));
    });
    return { m, stops, start: stops[0], end: stops[stops.length - 1], firstC: centred(first), firstVar: variants(first), lastC: centred(last) };
  });

  // Directed adjacency with player tracking: node -> [{ to, flip, by }]. flip = the two players trade indices on the
  // way; by = which player of the source position drives the transition (GrappleMap's top / bottom property, where a
  // position's player 0 is its "top"), or -1 when it does not say.
  const adj = g.nodes.map(() => []), linked = new Set();
  const NEUTRAL = /^(staredown|symmetric staggered standing|south-paw neutral standing)$/;
  const neutral = g.nodes.map(n => NEUTRAL.test(n.name)), reset = g.nodes.findIndex(n => n.name === 'staredown');
  for (const e of g.edges) {
    if (!e.from || !e.to || e.to.node === reset || e.from.node === reset) continue; // a tap resets to neutral: not a chain
    const flip = (e.from.reo.swap ? 1 : 0) ^ (e.to.reo.swap ? 1 : 0);
    const by = e.props.includes('top') ? 0 : e.props.includes('bottom') ? 1 : -1;
    adj[e.from.node].push({ to: e.to.node, flip, by });
    if (e.bidirectional) adj[e.to.node].push({ to: e.from.node, flip, by: by < 0 ? -1 : by ^ flip });
    linked.add(e.from.node + '>' + e.to.node); linked.add(e.to.node + '>' + e.from.node);
  }
  /** Positions within `maxHops` transitions of `from`: Map(node -> { hops, hero }) keeping the fewest hops.
   *  who = 'hero' / 'opp' follows only transitions that athlete drives (or unlabelled ones); 'any' follows all. */
  const reach = (from, who = 'any', maxHops = MAX_HOPS) => {
    const seen = new Map([[from.node, { hops: 0, hero: from.hero }]]); let frontier = [from.node];
    for (let h = 1; h <= maxHops; h++) {
      const next = [];
      for (const n of frontier) for (const a of adj[n]) {
        const hero = seen.get(n).hero;
        if (seen.has(a.to) || (who !== 'any' && a.by >= 0 && !neutral[n] && (a.by === hero) !== (who === 'hero'))) continue;
        seen.set(a.to, { hops: h, hero: hero ^ a.flip }); next.push(a.to);
      }
      frontier = next;
    }
    return seen;
  };

  const startsAt = new Map(); // node -> catalog entries starting there
  for (const c of catalog) if (c.start) { if (!startsAt.has(c.start.node)) startsAt.set(c.start.node, []); startsAt.get(c.start.node).push(c); }
  const passes = new Map(); // node -> [{ c, hero }] for positions a move passes through mid-clip (it can be joined there)
  for (const c of catalog) c.stops.slice(1, -1).forEach(st => { if (st && st.node !== c.start?.node) { if (!passes.has(st.node)) passes.set(st.node, []); passes.get(st.node).push({ c, hero: st.hero }); } });
  const via = (c, node) => label(g.nodes[node].name, c.m.title.split(' · ')[1]);
  const order = new Map(catalog.map((c, i) => [c.m.id, i]));

  const out = {}; const totals = { combos: 0, counters: 0, bridges: 0 };
  for (const A of catalog) {
    // --- graph links: best (fewest hops, then earliest source) per target move
    // score: 0 = starts where this move ends, 2 = one transition later, 3 = another option from a position this move
    // starts on / passes through, 4 = two transitions later, 5 / 6 = one / two transitions from this move's start
    const found = { true: new Map(), false: new Map() }; // same athlete attacking? -> id -> { c, hops, score }
    const offer = (B, hops, same, score, node = B.start.node) => {
      if (B === A) return; const cur = found[same].get(B.m.id);
      if (!cur || score < cur.score) found[same].set(B.m.id, { c: B, hops, score, node });
    };
    // combos follow what the hero does next, counters what the opponent does next
    const walk = (from, base) => { for (const who of ['hero', 'opp']) for (const [node, r] of reach(from, who)) for (const B of startsAt.get(node) || []) {
      const same = neutral[node] || B.start.hero === r.hero;
      if (r.hops === 0 || same === (who === 'hero')) offer(B, r.hops, same, base(r.hops));
    } };
    if (A.end) walk(A.end, h => h * 2);
    // ... or lands in the middle of another move (0-1 transitions on): the rest of that move is the follow-up
    if (A.end) for (const who of ['hero', 'opp']) for (const [node, r] of reach(A.end, who, 1)) for (const x of passes.get(node) || []) {
      const same = x.hero === r.hero; if (r.hops === 0 || same === (who === 'hero')) offer(x.c, r.hops, same, r.hops * 2 + 1, node);
    }
    // other options from the positions this move starts on / passes through
    A.stops.slice(0, -1).forEach(s => { if (s) walk(s, h => (h ? 4 + h : 3)); });
    // a move is listed once: as whichever it is more directly (a tie reads as a combo)
    for (const [id, f] of found.true) { const o = found.false.get(id); if (o) (o.score < f.score ? found.true : found.false).delete(id); }
    const pick = same => {
      const all = [...found[same].values()]
        .sort((a, b) => a.score - b.score || (a.c.m.system === A.m.system) - (b.c.m.system === A.m.system) || order.get(a.c.m.id) - order.get(b.c.m.id));
      const close = all.filter(f => f.score < 4).slice(0, MAX_LINKS);
      // distant links only pad thin lists; the most distant (two transitions from the start) only an empty one
      const far = all.filter(f => f.score >= 4 && (f.score < 6 || !close.length)).slice(0, Math.max(0, FAR_FILL - close.length));
      return [...close, ...far].map(f => ({ id: f.c.m.id, title: f.c.m.title, hops: f.hops, via: via(f.c, f.node) }));
    };
    const combos = pick(true), counters = pick(false);

    // --- hidden bridges: A's start / end pose is a small shift from the start of a move the graph does not connect
    const listed = new Set([...combos, ...counters].map(x => x.id)), cand = new Map();
    for (const [phase, stop, pose] of [['end', A.end, A.lastC], ['start', A.start, A.firstC]]) {
      if (!stop) continue; const near = reach(stop, 'any', HIDDEN_HOPS);
      for (const B of catalog) {
        if (B === A || !B.start || listed.has(B.m.id) || found.true.has(B.m.id) || found.false.has(B.m.id)) continue;
        if (B.start.node === stop.node || near.has(B.start.node) || linked.has(stop.node + '>' + B.start.node)) continue; // connected: not hidden
        if (reach(B.start, 'any', HIDDEN_HOPS).has(stop.node)) continue;
        const r = poseShift(pose, B.firstVar);
        if (!r.ok || r.cm >= BRIDGE_MAX_CM || r.cm < SAME_CM) continue;
        const cur = cand.get(B.start.node); // one bridge per target position: the nearest phase, first move in the catalog
        if (!cur || r.cm < cur.cm - 1e-9) cand.set(B.start.node, { B, cm: r.cm, phase });
      }
    }
    const bridges = [...cand.values()].sort((a, b) => a.cm - b.cm).slice(0, MAX_BRIDGES)
      .map(x => ({ id: x.B.m.id, title: x.B.m.title, shiftCm: Math.round(x.cm), matchPct: matchPct(Math.round(x.cm)), fromPhase: x.phase }));

    const entry = {}; if (combos.length) entry.combos = combos; if (counters.length) entry.counters = counters; if (bridges.length) entry.bridges = bridges;
    if (Object.keys(entry).length) out[A.m.id] = entry;
    totals.combos += combos.length; totals.counters += counters.length; totals.bridges += bridges.length;
  }

  // --- the whole position map, for the record: unconnected position pairs that are a small physical shift apart
  let hiddenPairs = 0;
  for (let i = 0; i < g.nodes.length; i++) for (let j = i + 1; j < g.nodes.length; j++) {
    if (linked.has(i + '>' + j)) continue;
    const r = poseShift(nodeC[i], nodeVar[j]); if (r.ok && r.cm < BRIDGE_MAX_CM && r.cm >= SAME_CM) hiddenPairs++;
  }
  const json = JSON.stringify({
    version: 1,
    stats: { moves: MOVES.length, linkedMoves: Object.keys(out).length, positions: g.nodes.length, combos: totals.combos, counters: totals.counters, bridges: totals.bridges, hiddenPositionPairs: hiddenPairs, bridgeMaxCm: BRIDGE_MAX_CM },
    moves: out,
  });
  return { json, totals, hiddenPairs, out };
}

export function writeCombos(app) {
  const file = app.replace(/\/$/, '') + '/public/gm3d/combos.json';
  const { json, totals, hiddenPairs, out } = buildCombos();
  fs.mkdirSync(file.replace(/\/[^/]+$/, ''), { recursive: true });
  fs.writeFileSync(file, json);
  console.log(`wrote ${file} (${(json.length / 1024).toFixed(1)} KB): ${Object.keys(out).length}/${MOVES.length} moves linked, ${totals.combos} combos, ${totals.counters} counters, ${totals.bridges} hidden bridges (${hiddenPairs} unconnected position pairs under ${BRIDGE_MAX_CM} cm in the whole map)`);
  return { json, totals, out };
}

if (import.meta.url === `file://${process.argv[1]}`) {
  const i = process.argv.indexOf('--app');
  if (i < 0 || !process.argv[i + 1]) { console.error('usage: node tools/build-combos.mjs --app <igm-combined>'); process.exit(1); }
  const { out } = writeCombos(process.argv[i + 1]);
  const all = Object.entries(out).flatMap(([id, e]) => (e.bridges || []).map(b => ({ from: MOVES.find(m => m.id === id).title, ...b })));
  for (const b of all.sort((a, b) => a.shiftCm - b.shiftCm).slice(0, 5)) console.log(`   bridge: ${b.from} (${b.fromPhase}) -> ${b.title}: ${b.shiftCm} cm, ${b.matchPct}% match`);
}
