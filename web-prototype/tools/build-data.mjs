// Builds the whole 3D catalog from GrappleMap.txt + moves.config.mjs. One command:
//   node tools/build-data.mjs                      -> ../data/moves.js (this prototype)
//   node tools/build-data.mjs --app <igm-combined> -> also the Jarvitsu app's lazy per-move files:
//        <app>/public/gm3d/<id>.json   quantized keyframes, fetched on demand (one file per move)
//        <app>/web/gm3d/index.ts       tiny synchronous index: id, title, system, role, yaw, players, cues, frameCount
//        <app>/public/gm3d/combos.json  combo / counter / hidden-bridge links (tools/build-combos.mjs, run automatically)
//        <app>/web/gm3d/skeleton.js    joint radii + limb table for the stage
//   (--out-dir <dir> writes only the per-move JSON files to <dir>.)
// Only geometry and our own cue text are exported: GrappleMap's transition labels, descriptions and reference
// lines never leave this repo.
// Chains transitions exactly like the GrappleMap graph does: the first frame of the next transition is a
// reorientation (yaw about the vertical axis + mat translation, optionally mirror / player swap) of the last
// frame of the previous one. Rigid transforms only — joint geometry is never scaled or distorted.
import fs from 'node:fs';
import { loadGraph, isReoriented, applyReo, basicallySame, LIMBS, JOINT_RADII, JOINTS } from './gm-decode.mjs';
import { MOVES, SYSTEMS } from './moves.config.mjs';

const root = new URL('../../', import.meta.url).pathname;
const g = loadGraph(root + 'GrappleMap.txt');
const nodeName = x => (x ? g.nodes[x.node].name : null);

// Default camera azimuth offset (degrees): a three-quarter view of the pair's long axis on the mat, on whichever
// side needs the smallest turn from the stage's standard iso angle. Round pairs (no clear axis) keep 0.
const ISO_THETA = 0.62 * 180 / Math.PI;
function autoYaw(frames) {
  let sxx = 0, szz = 0, sxz = 0;
  for (const f of frames) for (const pl of f) for (const [x, , z] of pl) { sxx += x * x; szz += z * z; sxz += x * z; }
  const spread = Math.hypot(sxx - szz, 2 * sxz), tr = sxx + szz;
  if (Math.sqrt((tr + spread) / Math.max(1e-9, tr - spread)) < 1.15) return 0;
  const a = 0.5 * Math.atan2(2 * sxz, sxx - szz), axis = Math.atan2(Math.cos(a), Math.sin(a)) * 180 / Math.PI;
  let best = 0, bestAbs = 1e9;
  for (const side of [0, 180]) for (const off of [60, -60]) { const y = ((axis + side + off - ISO_THETA + 540) % 360) - 180; if (Math.abs(y) < bestAbs) { best = y; bestAbs = Math.abs(y); } }
  return Math.round(best);
}

/** Cue ranges in keyframes: each cue runs to the next cue's first keyframe, the last one to the final keyframe. */
export const cueRanges = (m, frameCount) => m.cues.map((c, i, arr) => ({ text: c.text, start: c.at, end: i + 1 < arr.length ? arr[i + 1].at : frameCount - 1 }));
/** Keyframes as integer millimetres (the source resolution): per keyframe 2 players x 23 joints x [x, y, z]. */
export const quantize = frames => frames.map(f => f.flat(2).map(v => Math.round(v * 1000)));
export const SKELETON = { joints: JOINTS, jointRadii: JOINT_RADII, limbs: LIMBS.map(l => [l.a, l.b, l.len, l.mid, l.vis]) };
/** What the app's index knows synchronously about a move (no keyframes). */
export const moveMeta = (m, built) => ({ id: m.id, title: m.title, system: m.system, role: m.role, yaw: built.yaw, ...(m.players ? { players: m.players } : {}), frameCount: built.frames.length, cues: cueRanges(m, built.frames.length) });
/** The lazily fetched per-move file. */
export const moveFile = (m, built) => JSON.stringify({ id: m.id, unit: 'mm', frames: quantize(built.frames) });

export function buildMove(m) {
  let frames = [], segments = [], maxSeam = 0;
  for (const link of m.chain) {
    const e = g.edges[link.id];
    if (e.name !== link.expect) throw new Error(`${m.id}: transition ${link.id} is "${e.name}", expected "${link.expect}"`);
    let pos = link.reverse ? [...e.positions].reverse() : e.positions;
    if (frames.length) {
      const last = frames[frames.length - 1];
      const reo = isReoriented(pos[0], last);
      if (!reo) throw new Error(`${m.id}: transition ${link.id} does not connect to the previous one`);
      pos = pos.map(p => applyReo(reo, p));
      if (!basicallySame(pos[0], last)) throw new Error('seam mismatch');
      for (let pl = 0; pl < 2; pl++) for (let j = 0; j < 23; j++) maxSeam = Math.max(maxSeam, Math.hypot(...pos[0][pl][j].map((v, k) => v - last[pl][j][k])));
      pos = pos.slice(1); // shared keyframe
    }
    const start = Math.max(0, frames.length - 1);
    frames.push(...pos);
    segments.push({ name: e.name, from: nodeName(link.reverse ? e.to : e.from), to: nodeName(link.reverse ? e.from : e.to), start, end: frames.length - 1, line: e.line });
  }
  // centre on the mat (translation only)
  let cx = 0, cz = 0;
  for (const f of frames) for (const pl of f) { cx += pl[20][0]; cz += pl[20][2]; }
  cx /= frames.length * 2; cz /= frames.length * 2;
  frames = frames.map(f => f.map(pl => pl.map(([x, y, z]) => [x - cx, y, z - cz])));
  if (m.swapColors) frames = frames.map(f => [f[1], f[0]]);
  return { frames, segments, maxSeam, yaw: m.yaw ?? autoYaw(frames) };
}

if (import.meta.url === `file://${process.argv[1]}`) {
  const arg = k => { const i = process.argv.indexOf(k); return i > 0 ? process.argv[i + 1] : null; };
  const app = arg('--app'), outDir = arg('--out-dir') || (app ? app.replace(/\/$/, '') + '/public/gm3d' : null);
  const GEN = '// Generated by grapplemap-jarvitsu/web-prototype/tools/build-data.mjs from GrappleMap.txt (public domain). Do not edit by hand.\n';
  const built = MOVES.map(m => {
    const b = buildMove(m);
    console.log(`${m.id}: ${b.frames.length} keyframes, seam error ${(b.maxSeam * 1000).toFixed(1)} mm, yaw ${b.yaw}`);
    for (const s of b.segments) console.log(`   [${s.start}-${s.end}] "${s.name}": ${s.from} -> ${s.to} (GrappleMap.txt line ${s.line})`);
    return b;
  });
  // 1. The prototype's own bundle (keeps the transition names for its debug panel; never shipped to the app).
  const out = MOVES.map((m, i) => ({ id: m.id, chip: m.chip, title: m.title, role: m.role, yaw: built[i].yaw,
    source: built[i].segments.map(s => ({ name: s.name, from: s.from, to: s.to, start: s.start, end: s.end })),
    cues: cueRanges(m, built[i].frames.length), frames: built[i].frames.map(f => f.flat(2).map(v => Math.round(v * 1000) / 1000)) }));
  fs.writeFileSync(new URL('../data/moves.js', import.meta.url), GEN +
    '// frames: per keyframe 2 players x 23 joints x [x,y,z] metres, y up, mat at y=0. Player 0 = white, player 1 = cyan.\n' +
    'export const SKELETON = ' + JSON.stringify(SKELETON) + ';\nexport const MOVES = ' + JSON.stringify(out) + ';\n');
  console.log(`wrote data/moves.js (${MOVES.length} moves)`);
  // 2. The app's lazy per-move files.
  if (outDir) {
    fs.mkdirSync(outDir, { recursive: true });
    const keep = new Set([...MOVES.map(m => m.id + '.json'), 'combos.json']);
    for (const f of fs.readdirSync(outDir)) if (f.endsWith('.json') && !keep.has(f)) fs.rmSync(outDir + '/' + f); // moves removed from the config
    let total = 0, max = 0;
    MOVES.forEach((m, i) => { const s = moveFile(m, built[i]); fs.writeFileSync(`${outDir}/${m.id}.json`, s); total += s.length; max = Math.max(max, s.length); });
    console.log(`wrote ${MOVES.length} files to ${outDir} (${(total / 1024).toFixed(0)} KB total, largest ${(max / 1024).toFixed(1)} KB)`);
  }
  // 3. The app's synchronous index + skeleton.
  if (app) {
    const dir = app.replace(/\/$/, '') + '/web/gm3d/';
    const metas = MOVES.map((m, i) => moveMeta(m, built[i]));
    fs.writeFileSync(dir + 'index.ts', GEN +
      '// The 3D move index: everything the UI needs synchronously (3D badges, cues, loop length). The keyframes themselves\n' +
      '// are one small JSON file per move (public/gm3d/<id>.json), fetched by web/move3d.ts when a 3D Move Study opens.\n' +
      'export interface GmCue { text: string; /** First keyframe of the cue. */ start: number; /** Keyframe the cue ends on. */ end: number }\n' +
      'export type GmSystem = ' + SYSTEMS.map(x => JSON.stringify(x)).join(' | ') + ';\n' +
      'export const GM3D_SYSTEMS: GmSystem[] = ' + JSON.stringify(SYSTEMS) + ';\n' +
      'export interface GmMoveMeta {\n  id: string;\n  /** Always "Technique · Position". */\n  title: string;\n  /** The group the move is listed under. */\n  system: GmSystem;\n' +
      '  /** The player the cues are written for: "top" is player 0 (white), "bottom" is player 1 (cyan). White always starts on top. */\n  role: "top" | "bottom";\n' +
      '  /** Camera yaw in degrees for the default view. */\n  yaw: number;\n' +
      '  /** Legend labels [white, cyan] when Top / Bottom does not fit (standing starts). */\n  players?: [string, string];\n' +
      '  /** Number of keyframes in /gm3d/<id>.json. */\n  frameCount: number; cues: GmCue[];\n}\n' +
      '/** /gm3d/<id>.json: per keyframe 2 players x 23 joints x [x, y, z] in integer millimetres (138 numbers), y up, mat at y = 0. */\n' +
      'export interface GmMoveFile { id: string; unit: "mm"; frames: number[][] }\n' +
'/** /gm3d/combos.json: what chains from / answers each move. Lists are omitted when empty. */\n' +
      'export interface GmLink { id: string; title: string; /** Transitions between the two moves (0 = same position). */ hops: 0 | 1 | 2; /** Position where the follow-up starts. */ via: string }\n' +
      'export interface GmBridge { id: string; title: string; /** Mean joint shift between the two poses, cm. */ shiftCm: number; /** 50-99. */ matchPct: number; fromPhase: "start" | "end" }\n' +
      'export interface GmCombos { version: 1; stats: Record<string, number>; moves: Record<string, { combos?: GmLink[]; counters?: GmLink[]; bridges?: GmBridge[] }> }\n' +
            'export const GM3D_MOVES: GmMoveMeta[] = [\n' + metas.map(x => '  ' + JSON.stringify(x) + ',').join('\n') + '\n];\n');
    fs.writeFileSync(dir + 'skeleton.js', GEN + 'export const SKELETON = ' + JSON.stringify(SKELETON) + ';\n');
    fs.writeFileSync(dir + 'skeleton.d.ts', '// Types for skeleton.js (generated joint radii + limb table).\nexport const SKELETON: { joints: string[]; jointRadii: number[]; limbs: [number, number, number, number | null, boolean][] };\n');
    console.log(`wrote ${dir}index.ts, skeleton.js, skeleton.d.ts`);
    // 4. Combo / counter / hidden-bridge links for the same catalog.
    const { writeCombos } = await import('./build-combos.mjs');
    writeCombos(app);
  }
}
