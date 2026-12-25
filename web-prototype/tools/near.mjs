import { loadGraph, isReoriented } from './gm-decode.mjs';
const g = loadGraph(new URL('../../GrappleMap.txt', import.meta.url).pathname);
const e = g.edges[+process.argv[2]]; console.log(e.description.join(' | '), 'line', e.line);
for (const [lbl, p] of [['start', e.positions[0]], ['end', e.positions.at(-1)]])
  for (const o of g.edges) { if (o === e) continue;
    for (const [l2, q] of [['start', o.positions[0]], ['end', o.positions.at(-1)]]) if (isReoriented(q, p)) console.log(lbl, 'matches', l2, 'of TR', o.id, o.name, o.positions.length+'f', 'from', o.from && g.nodes[o.from.node].name, 'to', o.to && g.nodes[o.to.node].name); }
