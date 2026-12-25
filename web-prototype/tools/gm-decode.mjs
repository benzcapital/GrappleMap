// GrappleMap.txt decoder — mirrors src/persistence.cpp (decodePosition/readSeqs/loadGraph)
// and src/positions.cpp (mirror / is_reoriented), without the Babylon dependency of src/gm.js.
import fs from 'node:fs';

export const JOINTS = ['LeftToe','RightToe','LeftHeel','RightHeel','LeftAnkle','RightAnkle','LeftKnee','RightKnee',
  'LeftHip','RightHip','LeftShoulder','RightShoulder','LeftElbow','RightElbow','LeftWrist','RightWrist',
  'LeftHand','RightHand','LeftFingers','RightFingers','Core','Neck','Head'];
export const J = Object.fromEntries(JOINTS.map((n, i) => [n, i]));
export const JOINT_COUNT = 23;

// limbs() table from src/players.hpp: [a, b, length(m), midpointRadius|null, visible]
const side = (S, fore) => [
  [S+'Toe', S+'Heel', 0.23, null, true], [S+'Toe', S+'Ankle', 0.18, null, false], [S+'Heel', S+'Ankle', 0.09, null, false],
  [S+'Ankle', S+'Knee', 0.43, 0.055, true], [S+'Knee', S+'Hip', 0.43, 0.085, true], [S+'Hip', 'Core', 0.27, null, false],
  ['Core', S+'Shoulder', 0.37, null, false], [S+'Shoulder', S+'Elbow', 0.29, null, true], [S+'Elbow', S+'Wrist', fore, 0.03, true],
  [S+'Wrist', S+'Hand', 0.08, null, true], [S+'Hand', S+'Fingers', 0.08, null, true], [S+'Wrist', S+'Fingers', 0.14, null, false]];
export const LIMBS = [...side('Left', 0.26), ...side('Right', 0.27),
  ['LeftHip', 'RightHip', 0.23, null, false], ['LeftShoulder', 'Neck', 0.175, null, false],
  ['RightShoulder', 'Neck', 0.175, null, false], ['Neck', 'Head', 0.165, 0.05, true]]
  .map(([a, b, len, mid, vis]) => ({ a: J[a], b: J[b], len, mid, vis, name: a + '-' + b }));
// jointDefs radii from src/positions.cpp (same as `joints` in src/gm.js)
export const JOINT_RADII = [0.025,0.025,0.03,0.03,0.03,0.03,0.05,0.05,0.09,0.09,0.08,0.08,0.045,0.045,0.02,0.02,0.02,0.02,0.02,0.02,0.1,0.05,0.11];

const B62 = 'abcdefghijklmnopqrstuvwxyzABCDEFGHIJKLMNOPQRSTUVWXYZ0123456789';
const b62 = c => { const i = B62.indexOf(c); if (i < 0) throw new Error('not a base 62 digit: ' + c); return i; };
const ENCODED = 2 * JOINT_COUNT * 3 * 2; // 276 digits

// position = [player0, player1], player = 23 joints, joint = [x, y, z] in metres; y is up, mat at y=0.
export function decodePosition(digits) {
  if (digits.length !== ENCODED) throw new Error('bad position length ' + digits.length);
  let o = 0;
  const g = () => { const v = (b62(digits[o]) * 62 + b62(digits[o + 1])) / 1000; o += 2; return v; };
  const p = [[], []];
  for (let pl = 0; pl < 2; pl++) for (let j = 0; j < JOINT_COUNT; j++) { const x = g() - 2, y = g(), z = g() - 2; p[pl].push([x, y, z]); }
  return p;
}

export function readSeqs(text) {
  const seqs = []; let desc = [], cur = null, buf = '', lineNr = 0;
  for (const line of text.split('\n')) {
    lineNr++;
    if (line.startsWith(' ')) {
      if (!cur) { cur = { description: desc, positions: [], line: lineNr - desc.length }; seqs.push(cur); desc = []; }
      buf += line.trim();
      if (buf.length === ENCODED) { cur.positions.push(decodePosition(buf)); buf = ''; }
    } else if (line.length || desc.length) { if (buf) throw new Error('truncated position at line ' + lineNr); cur = null; desc.push(line); }
  }
  for (const s of seqs) {
    const tagsLine = s.description.find(l => l.startsWith('tags:'));
    s.tags = tagsLine ? tagsLine.slice(5).trim().split(/\s+/) : [];
    s.props = (s.description.find(l => l.startsWith('properties:')) || '').slice(11).trim().split(/\s+/).filter(Boolean);
    s.name = s.description[0].replace(/\\n/g, ' ').replace(/\s+/g, ' ').trim();
  }
  return seqs;
}

const SWAP = JOINTS.map(n => J[n.startsWith('Left') ? 'Right' + n.slice(4) : n.startsWith('Right') ? 'Left' + n.slice(5) : n]);
export const mirror = p => p.map(pl => pl.map((_, j) => { const v = pl[SWAP[j]]; return [-v[0], v[1], v[2]]; }));
export const swapPlayers = p => [p[1], p[0]];
export const applyReo = (r, p) => {
  const c = Math.cos(r.angle), s = Math.sin(r.angle);
  let q = p.map(pl => pl.map(([x, y, z]) => [c * x - s * z + r.ox, y, s * x + c * z + r.oz]));
  if (r.mirror) q = mirror(q); if (r.swap) q = swapPlayers(q); return q;
};
const d2 = (a, b) => (a[0]-b[0])**2 + (a[1]-b[1])**2 + (a[2]-b[2])**2;
export const basicallySame = (a, b) => { for (let pl = 0; pl < 2; pl++) for (let j = 0; j < JOINT_COUNT; j++) if (d2(a[pl][j], b[pl][j]) > 0.0016) return false; return true; };

// Port of is_reoriented(): find r (yaw + xz offset, optional mirror / player swap) with r(a) ≈ b.
function reoNoMirrorSwap(a, b) {
  const ang = v => Math.atan2(v[0], v[1]);
  const xz = (u, v) => [u[0] - v[0], u[2] - v[2]];
  const off = ang(xz(b[1][22], b[0][22])) - ang(xz(a[1][22], a[0][22]));
  // yrot(a)*v in C++ = (cos*x + sin*z, y, -sin*x + cos*z)  => our angle = -off
  const angle = -off, c = Math.cos(angle), s = Math.sin(angle), h = a[0][22];
  const r = { angle, ox: b[0][22][0] - (c * h[0] - s * h[2]), oz: b[0][22][2] - (s * h[0] + c * h[2]), mirror: false, swap: false };
  return basicallySame(applyReo(r, a), b) ? r : null;
}
export function isReoriented(a, b) {
  const h2h = p => d2(p[0][22], p[1][22]);
  if (Math.abs(h2h(a) - h2h(b)) > 0.05) return null;
  for (const swap of [false, true]) {
    const bb = swap ? swapPlayers(b) : b;
    let r = reoNoMirrorSwap(a, bb); if (r) return { ...r, swap };
    r = reoNoMirrorSwap(a, mirror(bb)); if (r) return { ...r, mirror: true, swap };
  }
  return null;
}

export function loadGraph(file) {
  const seqs = readSeqs(fs.readFileSync(file, 'latin1'));
  const nodes = seqs.filter(s => s.positions.length === 1).map((s, i) => ({ ...s, id: i, pos: s.positions[0] }));
  const edges = seqs.filter(s => s.positions.length > 1).map((s, i) => ({ ...s, id: i }));
  const find = p => { for (const n of nodes) { const r = isReoriented(n.pos, p); if (r) return { node: n.id, reo: r }; } return null; };
  for (const e of edges) { e.from = find(e.positions[0]); e.to = find(e.positions[e.positions.length - 1]); e.bidirectional = e.props.includes('bidirectional'); }
  return { nodes, edges };
}
