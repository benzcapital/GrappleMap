// In-browser checks: cue/marker/scrubber lockstep while playing, cue tap, scrub, speed, views, no external requests.
// Usage: NODE_PATH=<dir with playwright-core> node tools/test-ui.mjs   (static server on :8377)
import { createRequire } from 'node:module'; import fs from 'node:fs'; import os from 'node:os';
const require = createRequire(process.env.NODE_PATH + '/'); const { chromium } = require('playwright-core');
const dir = os.homedir() + '/.cache/ms-playwright'; const sh = fs.readdirSync(dir).find(d => d.startsWith('chromium_headless_shell'));
const b = await chromium.launch({ executablePath: `${dir}/${sh}/chrome-headless-shell-linux64/chrome-headless-shell`, args: ['--use-angle=swiftshader', '--enable-unsafe-swiftshader', '--ignore-gpu-blocklist'] });
const page = await b.newPage({ viewport: { width: 390, height: 844 }, hasTouch: true, isMobile: true });
const errors = [], external = [];
page.on('console', m => { if (m.type() === 'error') errors.push(m.text()); }); page.on('pageerror', e => errors.push(String(e)));
page.on('request', r => { if (!r.url().startsWith('http://localhost:8377/')) external.push(r.url()); });
await page.goto('http://localhost:8377/'); await page.waitForFunction(() => window.__jv);
let fail = 0; const check = (ok, msg) => { console.log((ok ? '  ok   ' : '  FAIL ') + msg); if (!ok) fail++; };
// read state and DOM atomically, inside one animation frame callback (after the app's own frame ran)
const snap = () => page.evaluate(() => new Promise(res => requestAnimationFrame(() => { const { S } = __jv, end = S.n - 1;
  const items = [...document.querySelectorAll('#cueList li')];
  res({ t: S.t, phase: S.phase, expected: __jv.cueAt(S.t), on: items.findIndex(li => li.classList.contains('on')), onCount: items.filter(li => li.classList.contains('on')).length,
    fill: parseFloat(document.getElementById('fill').style.width) / 100, f: S.t / end,
    marksOk: [...document.querySelectorAll('#marks i')].every(el => el.classList.contains('passed') === (S.t >= +el.dataset.k - 1e-6)),
    cueStart: S.move.cues[__jv.cueAt(S.t)].start, cueEnd: S.move.cues[__jv.cueAt(S.t)].end }); })));
for (const id of await page.evaluate(() => __jv.MOVES.map(m => m.id))) {
  await page.evaluate(id => { __jv.setMove(__jv.MOVES.findIndex(m => m.id === id)); __jv.setPlaying(true); __jv.setSpeed(1); }, id);
  let n = 0, bad = 0; const phases = new Set(), cuesSeen = new Set(); const t0 = Date.now();
  while (Date.now() - t0 < 11000) { const s = await snap(); n++; phases.add(s.phase); cuesSeen.add(s.on);
    if (s.on !== s.expected || s.onCount !== 1 || Math.abs(s.fill - s.f) > 1e-3 || !s.marksOk || s.t < s.cueStart - 1e-6 || (s.t > s.cueEnd + 1e-6)) { bad++; console.log('   mismatch', s); } }
  const nc = await page.evaluate(() => __jv.S.move.cues.length);
  check(bad === 0 && cuesSeen.size === nc, `${id}: ${n} sampled frames over a full loop, highlighted cue == cue range containing t in every one; all ${nc} cues highlighted; phases ${[...phases].join('>')}`);
}
// cue tap jumps exactly to the cue's first keyframe
await page.evaluate(() => { __jv.setMove(0); __jv.setPlaying(false); });
for (const k of [2, 0, 3, 1]) { await page.locator('#cueList li button').nth(k).tap(); await page.evaluate(() => __jv.setPlaying(false));
  const s = await page.evaluate(k => ({ t: __jv.S.t, start: __jv.S.move.cues[k].start, on: [...document.querySelectorAll('#cueList li')].findIndex(li => li.classList.contains('on')) }), k);
  check(Math.abs(s.t - s.start) < 0.35 && s.t >= s.start && s.on === k, `tap cue ${k + 1} → t=${s.t.toFixed(2)} (cue starts at keyframe ${s.start}), cue ${s.on + 1} highlighted`); }
// scrub
const box = await page.locator('#scrub').boundingBox();
await page.mouse.move(box.x + 5, box.y + box.height / 2); await page.mouse.down(); await page.mouse.move(box.x + box.width * 0.5, box.y + box.height / 2, { steps: 5 }); await page.mouse.up();
let s = await snap(); check(Math.abs(s.f - 0.5) < 0.02 && s.on === s.expected, `drag scrubber to 50% → t=${s.t.toFixed(2)} (${(s.f * 100).toFixed(0)}%), cue ${s.on + 1} highlighted`);
// play/pause, speed, views
await page.locator('#pp').tap(); check(await page.evaluate(() => __jv.S.playing), 'play button starts playback'); await page.locator('#pp').tap(); check(!(await page.evaluate(() => __jv.S.playing)), 'pause button pauses');
await page.locator('.speed button[data-speed="0.5"]').tap(); check(await page.evaluate(() => __jv.S.speed === 0.5 && document.getElementById('loopLen').textContent) === '15s loop', '0.5x toggle sets speed and loop label');
for (const v of ['side', 'top', 'iso']) { const before = await page.evaluate(() => __jv.stage.camera.position.toArray()); await page.locator(`.views button[data-view="${v}"]`).tap(); await page.waitForTimeout(1500);
  const after = await page.evaluate(() => __jv.stage.camera.position.toArray()); check(Math.hypot(...after.map((x, i) => x - before[i])) > 0.5, `${v} view moves the camera to y=${after[1].toFixed(2)}`); }
// drag to rotate, wheel to zoom
const st = await page.locator('#gl').boundingBox(); let c0 = await page.evaluate(() => __jv.stage.camera.position.toArray());
await page.mouse.move(st.x + 150, st.y + 200); await page.mouse.down(); await page.mouse.move(st.x + 260, st.y + 220, { steps: 6 }); await page.mouse.up(); await page.waitForTimeout(600);
let c1 = await page.evaluate(() => __jv.stage.camera.position.toArray()); check(Math.hypot(...c1.map((x, i) => x - c0[i])) > 0.3, 'drag on the stage orbits the camera');
await page.mouse.move(st.x + 150, st.y + 200); await page.mouse.wheel(0, -400); await page.waitForTimeout(600);
let c2 = await page.evaluate(() => __jv.stage.camera.position.toArray()); check(Math.hypot(...c2) < Math.hypot(...c1) - 0.1, `wheel zooms in (${Math.hypot(...c1).toFixed(2)} → ${Math.hypot(...c2).toFixed(2)} m)`);
check(external.length === 0, `no requests outside the static folder (${external.length})`); check(errors.length === 0, `no console errors ${errors.join(' | ')}`);
const text = await page.evaluate(() => document.body.innerText); const banned = ['backed by', '322+', 'Today', 'Tonight', 'Before class', 'After class', 'Next class', 'Correct this coaching'];
check(!banned.some(w => text.toLowerCase().includes(w.toLowerCase())), 'no banned copy on the page');
await b.close(); console.log(fail ? `${fail} FAILED` : 'all UI checks passed'); process.exit(fail ? 1 : 0);
