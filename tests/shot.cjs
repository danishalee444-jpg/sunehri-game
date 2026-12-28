// node tests/shot.cjs "<path?query>" out.png [w] [h]
const { chromium } = require('playwright');
(async () => {
  const [path, out, w = 1400, h = 700] = process.argv.slice(2);
  const b = await chromium.launch({ args: ['--use-gl=angle', '--use-angle=swiftshader', '--enable-unsafe-swiftshader', '--ignore-gpu-blocklist'] });
  const p = await b.newPage({ viewport: { width: +w, height: +h } });
  p.on('console', (m) => { if (['error', 'warning'].includes(m.type())) console.log('console:', m.text().slice(0, 400)); });
  p.on('pageerror', (e) => console.log('pageerror:', e.message));
  await p.goto('http://127.0.0.1:8123/' + path);
  await p.waitForFunction('window.done', null, { timeout: 120000 }).catch(() => console.log('timeout'));
  await p.screenshot({ path: out });
  await b.close();
})();
