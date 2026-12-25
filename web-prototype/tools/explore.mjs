import { loadGraph } from './gm-decode.mjs';
const g = loadGraph(new URL('../../GrappleMap.txt', import.meta.url).pathname);
console.log(g.nodes.length, 'positions', g.edges.length, 'transitions; unconnected ends:', g.edges.filter(e => !e.from || !e.to).length);
const re = new RegExp(process.argv[2] || 'kimura', 'i');
const nm = x => x ? `[${x.node}] ${g.nodes[x.node].name}` : '?';
for (const n of g.nodes) if (re.test(n.name)) console.log('POS', n.id, n.name, '|', n.tags.join(' '));
for (const e of g.edges) if (re.test(e.name) || (e.from && re.test(g.nodes[e.from.node].name)) || (e.to && re.test(g.nodes[e.to.node].name)))
  console.log('TR', e.id, `"${e.name}"`, e.positions.length + 'f', e.bidirectional ? 'bidi' : '', ':', nm(e.from), '->', nm(e.to));
