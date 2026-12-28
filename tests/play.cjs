// node tests/play.cjs script.js [w] [h]  — boots the game, runs steps, takes screenshots
const { chromium } = require('playwright');
const path = require('path');
(async () => {
  const [script, w = 1280, h = 640] = process.argv.slice(2);
  const b = await chromium.launch({ args: ['--use-gl=angle', '--use-angle=swiftshader', '--enable-unsafe-swiftshader', '--ignore-gpu-blocklist'] });
  const page = await b.newPage({ viewport: { width: +w, height: +h } });
  const errors = [];
  page.on('console', (m) => { if (['error', 'warning'].includes(m.type()) && !/ReadPixels/.test(m.text())) errors.push(m.text().slice(0, 500)); });
  page.on('pageerror', (e) => errors.push('pageerror: ' + e.message + '\n' + (e.stack || '').split('\n').slice(0, 4).join('\n')));
  const t0 = Date.now();
  await page.goto(process.env.URL || 'http://127.0.0.1:8123/index.html');
  page.on('response', (r) => { if (r.status() >= 400) errors.push('HTTP ' + r.status() + ' ' + r.url()); });
  try {
    await page.waitForFunction('window.app || !document.getElementById("loadError").hidden', null, { timeout: 180000 });
    console.log('booted in', ((Date.now() - t0) / 1000).toFixed(1), 's', await page.evaluate('document.getElementById("loadError").textContent'));
    await require(path.resolve(script))(page);
  } catch (e) { console.log('test failed:', e.message.slice(0, 600)); }
  console.log([...new Set(errors)].slice(0, 12).join('\n') || 'no console errors');
  await b.close();
})();
