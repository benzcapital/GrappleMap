// Prints per-keyframe contact facts for a move (who grips what, heights) to help write accurate cues.
import { MOVES } from './moves.config.mjs'; import { buildMove } from './build-data.mjs'; import { JOINTS, J } from './gm-decode.mjs';
const d = (a, b) => Math.hypot(a[0] - b[0], a[1] - b[1], a[2] - b[2]);
const sh = n => n.replace('Left', 'L').replace('Right', 'R');
for (const m of MOVES) { if (process.argv[2] && m.id !== process.argv[2]) continue;
  const { frames, segments } = buildMove(m); console.log('\n== ' + m.id, segments.map(s => `[${s.start}-${s.end}] ${s.name}`).join('  '));
  frames.forEach((f, i) => {
    const line = [];
    for (const pl of [0, 1]) for (const h of ['LeftHand', 'RightHand', 'LeftAnkle', 'RightAnkle']) {
      let best = [9, '']; for (let j = 0; j < 23; j++) { const x = d(f[pl][J[h]], f[1 - pl][j]); if (x < best[0]) best = [x, JOINTS[j]]; }
      const self = h.endsWith('Hand') ? d(f[pl][J[h]], f[pl][J[h.startsWith('Left') ? 'RightWrist' : 'LeftWrist']]) : 9;
      if (best[0] < 0.13) line.push(`${'WC'[pl]}.${sh(h)}→${'WC'[1 - pl]}.${sh(best[1])} ${best[0].toFixed(2)}`);
      if (self < 0.1) line.push(`${'WC'[pl]}.${sh(h)}→own wrist ${self.toFixed(2)}`);
    }
    const y = (pl, j) => f[pl][J[j]][1].toFixed(2);
    console.log(String(i).padStart(2), `W core ${y(0, 'Core')} head ${y(0, 'Head')} | C core ${y(1, 'Core')} head ${y(1, 'Head')} |`, line.join(', '));
  });
}
