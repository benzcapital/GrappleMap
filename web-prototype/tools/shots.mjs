// Renders contact sheets / UI screenshots with headless Chromium. Usage: node tools/shots.mjs <outDir> [moveId...]
// Needs playwright-core resolvable (e.g. NODE_PATH=/tmp/gmtools/node_modules) and a static server on :8377.
import { createRequire } from 'node:module';
const require = createRequire(process.env.NODE_PATH ? process.env.NODE_PATH + '/' : import.meta.url);
const { chromium } = require('playwright-core');
import fs from 'node:fs'; import os from 'node:os';
const dir = os.homedir() + '/.cache/ms-playwright'; const sh = fs.readdirSync(dir).find(d => d.startsWith('chromium_headless_shell'));
const exe = `${dir}/${sh}/chrome-headless-shell-linux64/chrome-headless-shell`;
const [out, ...ids] = process.argv.slice(2); fs.mkdirSync(out, { recursive: true });
const b = await chromium.launch({ executablePath: exe, args: ['--use-angle=swiftshader', '--enable-unsafe-swiftshader', '--ignore-gpu-blocklist'] });
const mode = process.env.MODE || 'sheet';
const errors = [];
if (mode === 'yaw') {
  const page = await b.newPage({ viewport: { width: 1000, height: 640 } });
  await page.goto('http://localhost:8377/?t=0'); await page.waitForFunction(() => window.__jv);
  for (const id of ids) { await page.evaluate(id => { __jv.setMove(__jv.MOVES.findIndex(m => m.id === id)); __jv.setPlaying(false); }, id);
    const n = await page.evaluate(() => __jv.S.n);
    for (const t of (process.env.TS ? process.env.TS.split(',').map(Number) : [Math.round((n - 1) * 0.4), n - 1])) for (const yaw of (process.env.YAWS || '0,90,180,270').split(',')) {
      await page.evaluate(([t, yaw]) => { __jv.seek(t); __jv.stage.yawOffset = yaw * Math.PI / 180; __jv.setView('iso', true); }, [t, +yaw]); await page.waitForTimeout(150);
      await page.locator('#stage').screenshot({ path: `${out}/${id}-t${String(t).padStart(2, '0')}-yaw${String(yaw).padStart(3, '0')}.png` }); } }
} else if (mode === 'sheet') {
  const page = await b.newPage({ viewport: { width: 1100, height: 760 } });
  page.on('console', m => { if (m.type() === 'error') errors.push(m.text()); }); page.on('pageerror', e => errors.push(String(e)));
  page.on('requestfailed', r => errors.push('failed ' + r.url()));
  await page.goto('http://localhost:8377/?t=0'); await page.waitForFunction(() => window.__jv);
  const moves = await page.evaluate(() => __jv.MOVES.map(m => ({ id: m.id, n: m.frames.length })));
  for (const m of moves) { if (ids.length && !ids.includes(m.id)) continue;
    await page.evaluate(id => { __jv.setMove(__jv.MOVES.findIndex(m => m.id === id)); __jv.setPlaying(false); }, m.id);
    for (const view of (process.env.VIEWS || 'iso').split(',')) {
      await page.evaluate(v => __jv.setView(v, true), view);
      const step = +(process.env.STEP || 1);
      for (let t = 0; t <= m.n - 1 + 1e-9; t += step) { await page.evaluate(t => __jv.seek(t), t); await page.waitForTimeout(120);
        await page.locator('#stage').screenshot({ path: `${out}/${m.id}-${view}-${String(t.toFixed(1)).padStart(4, '0')}.png` }); }
    } }
} else {
  for (const [name, w, h, dpr] of [['mobile', 390, 844, 2], ['desktop', 1440, 900, 1]]) {
    const page = await b.newPage({ viewport: { width: w, height: h }, deviceScaleFactor: dpr, hasTouch: name === 'mobile', isMobile: name === 'mobile' });
    page.on('console', m => { if (m.type() === 'error') errors.push(m.text()); }); page.on('pageerror', e => errors.push(String(e)));
    for (const id of ids) { await page.goto(`http://localhost:8377/?move=${id}&t=${process.env.T || 5}`); await page.waitForFunction(() => window.__jv); await page.waitForTimeout(400);
      await page.screenshot({ path: `${out}/ui-${name}-${id}.png` });
      console.log(name, id, 'scrollHeight', await page.evaluate(() => document.documentElement.scrollHeight), 'innerHeight', h); }
  }
}
if (errors.length) console.log('ERRORS', errors);
await b.close();
