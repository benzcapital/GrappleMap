// Move Study playback. One clock (`t`, in keyframe units) drives the pose, the scrubber and the cue
// highlight in the same animation frame, so cues can never drift from the animation.
import { MOVES } from './data/moves.js';
import { Stage } from './stage.js';

const SEC_PER_KEYFRAME = 0.62;   // at 1x
const HOLD_END = 1.1, REWIND = 0.7, HOLD_START = 0.35; // loop: hold the finish, quick rewind, breathe, replay
const $ = id => document.getElementById(id);
const stage = new Stage($('gl'));
const pose = new Float32Array(138);

const S = { move: null, n: 0, t: 0, playing: true, speed: 1, phase: 'play', phaseT: 0, dragging: false, cue: -1, view: 'iso' };

// Catmull-Rom through the GrappleMap keyframes (clamped ends); passes exactly through every keyframe.
function sample(frames, t, out) {
  const n = frames.length, i = Math.min(Math.max(Math.floor(t), 0), n - 2), u = Math.min(Math.max(t - i, 0), 1);
  const p0 = frames[Math.max(i - 1, 0)], p1 = frames[i], p2 = frames[i + 1], p3 = frames[Math.min(i + 2, n - 1)];
  const u2 = u * u, u3 = u2 * u;
  const a = -0.5 * u3 + u2 - 0.5 * u, b = 1.5 * u3 - 2.5 * u2 + 1, c = -1.5 * u3 + 2 * u2 + 0.5 * u, d = 0.5 * u3 - 0.5 * u2;
  for (let k = 0; k < 138; k++) out[k] = a * p0[k] + b * p1[k] + c * p2[k] + d * p3[k];
  for (let k = 1; k < 138; k += 3) if (out[k] < 0.018) out[k] = 0.018; // never dip a joint through the mat
}

const cueAt = t => { const c = S.move.cues; for (let i = c.length - 1; i >= 0; i--) if (t >= c[i].start - 1e-6) return i; return 0; };
const fmt = s => `0:${String(Math.floor(s)).padStart(2, '0')}`;

function setMove(i, keepTime) {
  const m = S.move = MOVES[i]; S.n = m.frames.length; S.cue = -1;
  if (!keepTime) { S.t = 0; S.phase = 'play'; S.phaseT = 0; }
  $('moveTitle').textContent = m.title;
  $('loopLen').textContent = `${Math.round((S.n - 1) * SEC_PER_KEYFRAME / S.speed)}s loop`;
  [...$('moves').children].forEach((b, k) => { b.classList.toggle('on', k === i); b.setAttribute('aria-selected', k === i); });
  $('moves').children[i].scrollIntoView({ block: 'nearest', inline: 'center', behavior: 'smooth' });
  $('cueCount').textContent = `${m.cues.length} CUES`;
  $('role').innerHTML = `<i class="${m.role === 'top' ? 'w' : 'c'}"></i>For the ${m.role} player`;
  stage.yawOffset = m.yaw * Math.PI / 180; setView('iso', !S.started);
  $('cueList').innerHTML = '';
  m.cues.forEach((c, k) => {
    const li = document.createElement('li');
    li.innerHTML = `<button><span class="n">${k + 1}</span><span class="tx"></span></button><div class="bar2"></div>`;
    li.querySelector('.tx').textContent = c.text;
    li.querySelector('button').addEventListener('click', () => seek(c.start, true));
    $('cueList').appendChild(li);
  });
  $('marks').innerHTML = '';
  for (let k = 1; k < S.n - 1; k++) if (!m.cues.some(c => c.start === k)) addMark(k, 'kf');
  m.cues.forEach(c => { if (c.start > 0) addMark(c.start, 'cue'); });
  history.replaceState(null, '', `#${m.id}`);
  draw();
}
function addMark(k, cls) { const el = document.createElement('i'); el.className = cls; el.dataset.k = k; el.style.left = `${(k / (S.n - 1)) * 100}%`; $('marks').appendChild(el); }

function seek(t, fromCue) {
  S.t = Math.min(Math.max(t, 0), S.n - 1); S.phase = 'play'; S.phaseT = 0;
  if (fromCue && !S.playing) setPlaying(true);
  draw();
}
function setPlaying(p) {
  S.playing = p; $('pp').classList.toggle('paused', !p); $('pp').setAttribute('aria-label', p ? 'Pause' : 'Play');
  $('statePill').classList.toggle('paused', !p); $('stateText').textContent = p ? 'Looping' : 'Paused';
  if (p && S.t >= S.n - 1 - 1e-6 && S.phase === 'play') S.t = 0;
}
function setSpeed(v) {
  S.speed = v; document.querySelectorAll('.speed button').forEach(b => b.classList.toggle('on', +b.dataset.speed === v));
  $('loopLen').textContent = `${Math.round((S.n - 1) * SEC_PER_KEYFRAME / S.speed)}s loop`;
}

function advance(dt) {
  if (!S.playing || S.dragging) return;
  const end = S.n - 1;
  if (S.phase === 'play') { S.t += dt * S.speed / SEC_PER_KEYFRAME; if (S.t >= end) { S.t = end; S.phase = 'holdEnd'; S.phaseT = 0; } }
  else if (S.phase === 'holdEnd') { if ((S.phaseT += dt) >= HOLD_END) { S.phase = 'rewind'; S.phaseT = 0; } }
  else if (S.phase === 'rewind') { S.phaseT += dt; const u = Math.min(S.phaseT / REWIND, 1), e = u * u * (3 - 2 * u); S.t = end * (1 - e); if (u >= 1) { S.t = 0; S.phase = 'holdStart'; S.phaseT = 0; } }
  else if ((S.phaseT += dt) >= HOLD_START) { S.phase = 'play'; S.phaseT = 0; }
}

// Everything visible derives from S.t here, in one pass.
function draw() {
  const m = S.move, end = S.n - 1, f = S.t / end;
  sample(m.frames, S.t, pose); stage.setPose(pose);
  $('fill').style.width = `${f * 100}%`; $('knob').style.left = `${f * 100}%`;
  $('scrub').setAttribute('aria-valuenow', Math.round(f * 100));
  $('time').textContent = fmt(S.t * SEC_PER_KEYFRAME);
  for (const el of $('marks').children) el.classList.toggle('passed', S.t >= +el.dataset.k - 1e-6);
  const ci = cueAt(S.t), items = $('cueList').children;
  if (ci !== S.cue) { S.cue = ci; for (let k = 0; k < items.length; k++) { items[k].classList.toggle('on', k === ci); items[k].classList.toggle('done', k < ci); items[k].firstChild.setAttribute('aria-current', k === ci ? 'step' : 'false'); } }
  const c = m.cues[ci]; items[ci].lastChild.style.transform = `scaleX(${Math.min(Math.max((S.t - c.start) / (c.end - c.start), 0), 1)})`;
}

// ---------- wiring
MOVES.forEach((m, i) => { const b = document.createElement('button'); b.textContent = m.chip; b.setAttribute('role', 'tab'); b.title = m.title; b.addEventListener('click', () => setMove(i)); $('moves').appendChild(b); });
$('pp').addEventListener('click', () => setPlaying(!S.playing));
document.querySelectorAll('.speed button').forEach(b => b.addEventListener('click', () => setSpeed(+b.dataset.speed)));
document.querySelectorAll('.views button').forEach(b => b.addEventListener('click', () => setView(b.dataset.view)));
function setView(v, instant) { S.view = v; stage.setView(v, instant); document.querySelectorAll('.views button').forEach(b => b.classList.toggle('on', b.dataset.view === v)); }
stage.onUserOrbit = () => { document.querySelectorAll('.views button').forEach(b => b.classList.remove('on')); $('hint').classList.add('gone'); };

const scrub = $('scrub');
const scrubTo = e => { const r = scrub.getBoundingClientRect(); S.t = Math.min(Math.max((e.clientX - r.left) / r.width, 0), 1) * (S.n - 1); S.phase = 'play'; S.phaseT = 0; draw(); };
scrub.addEventListener('pointerdown', e => { scrub.setPointerCapture(e.pointerId); S.dragging = true; scrubTo(e); });
scrub.addEventListener('pointermove', e => { if (S.dragging) scrubTo(e); });
const endDrag = () => { S.dragging = false; };
scrub.addEventListener('pointerup', endDrag); scrub.addEventListener('pointercancel', endDrag);
addEventListener('keydown', e => {
  if (e.target.closest && e.target.closest('button') && e.key === ' ') return;
  if (e.key === ' ') { e.preventDefault(); setPlaying(!S.playing); }
  else if (e.key === 'ArrowRight' || e.key === 'ArrowLeft') { e.preventDefault(); setPlaying(false); seek(Math.round(S.t + (e.key === 'ArrowRight' ? 0.5001 : -0.5001))); }
});

const ro = new ResizeObserver(() => { stage.resize(); if (S.view) stage.setView(S.view, true); }); ro.observe($('stage'));
stage.resize();

const q = new URLSearchParams(location.search);
const startId = q.get('move') || location.hash.slice(1);
setMove(Math.max(0, MOVES.findIndex(m => m.id === startId)));
if (q.get('view')) setView(q.get('view'), true);
S.started = true;
if (q.has('t')) { setPlaying(false); seek(+q.get('t')); }

let last = performance.now();
function frame(now) {
  const dt = Math.min((now - last) / 1000, 0.1); last = now;
  const before = S.t; advance(dt);
  if (S.t !== before) draw();
  stage.render(dt);
  requestAnimationFrame(frame);
}
requestAnimationFrame(frame);
window.__jv = { S, MOVES, stage, seek, setMove, setPlaying, setView, setSpeed, cueAt };
