// Loads the extension in Chromium and opens a page that shows pictures in every way we handle.
// Usage: ./build.sh && node test/run.js [folder for screenshots]
const { chromium } = require('playwright');
const http = require('http'), fs = require('fs'), os = require('os'), path = require('path');
const samples = path.join(__dirname, '../../PixelBlur/samples'), shots = process.argv[2];
const serve = (port, page) => http.createServer((q, r) => {
  const name = q.url.split('?')[0];
  if (name === '/') { r.writeHead(200, { 'content-type': 'text/html', ...page?.headers }); return r.end(page?.html); }
  if (name === '/icon.svg') { r.writeHead(200, { 'content-type': 'image/svg+xml' }); return r.end('<svg xmlns="http://www.w3.org/2000/svg" width="300" height="200"><rect width="300" height="200" fill="teal"/></svg>'); }
  fs.readFile(path.join(samples, path.basename(name)), (e, d) => { r.writeHead(e ? 404 : 200, { 'content-type': name.endsWith('png') ? 'image/png' : 'image/jpeg' }); r.end(d); });
}).listen(port);
const other = 'http://127.0.0.1:8402'; // another site, so its pixels are off limits to the page
const html = `<!doctype html><meta name=viewport content="width=device-width"><style>img{width:340px;display:block;margin:8px}#back{width:340px;height:230px;background:url(${other}/office.jpg?back) center/cover}</style>
<img id=plain src="${other}/office.jpg"><img id=drawing src="${other}/icon.svg"><img id=small src="${other}/office.jpg?small" style="width:32px">
<picture><source srcset="${other}/office.jpg?source"><img id=picture src="${other}/beach.jpg"></picture>
<img id=set srcset="${other}/office.jpg?set 1x" src="${other}/beach.jpg"><div id=back></div><img id=broken src="${other}/missing.jpg"><video id=video width=340 height=100></video>
<div style="height:3000px"></div><img id=far src="${other}/suit.png">`;
serve(8401, { html });
serve(8402);
serve(8403, { html, headers: { 'content-security-policy': `default-src 'self'; style-src 'unsafe-inline'; img-src ${other}` } });

let failed = 0;
const is = (what, got, want) => { const ok = got === want; failed += !ok; console.log(ok ? 'ok  ' : 'FAIL', what, ok ? '' : `got ${got}, wanted ${want}`); };
(async () => {
  const ext = path.join(__dirname, '../dist/chrome-test');
  const browser = await chromium.launchPersistentContext(fs.mkdtempSync(path.join(os.tmpdir(), 'gaze-')), {
    channel: 'chromium', viewport: { width: 390, height: 844 }, args: [`--disable-extensions-except=${ext}`, `--load-extension=${ext}`] });
  const sw = browser.serviceWorkers()[0] ?? await browser.waitForEvent('serviceworker');
  const id = new URL(sw.url()).host;
  const popup = await browser.newPage();
  await popup.goto(`chrome-extension://${id}/popup.html`);
  await popup.waitForFunction(() => !/Starting/.test(document.getElementById('status').textContent), null, { timeout: 40000 });
  is('the detectors start', await popup.locator('#status').innerText(), 'Pictures are checked on this iPhone.');
  if (failed) { await browser.close(); process.exit(1); }
  if (shots) await popup.screenshot({ path: `${shots}/popup.png` });

  const page = await browser.newPage();
  page.on('console', m => /Gaze/.test(m.text()) && console.log('    ', m.text()));
  page.on('pageerror', e => { failed++; console.log('FAIL page error', e.message); });
  const state = () => page.evaluate(() => Object.fromEntries([...document.querySelectorAll('[id]')].map(e => [e.id, {
    seen: getComputedStyle(e).opacity !== '0', ours: (e.currentSrc || getComputedStyle(e).backgroundImage).includes('data:image/jpeg'), back: e.dataset.gazeBack }])));
  const settle = (ids) => page.waitForFunction(ids => ids.every(i => { const e = document.getElementById(i); return e.dataset.gaze === 'done' || e.dataset.gazeBack === 'done'; }), ids, { timeout: 25000 }).catch(() => {});
  await page.goto('http://localhost:8401/', { waitUntil: 'commit' });
  await page.waitForSelector('#plain', { state: 'attached' });
  is('a picture is hidden before its check', (await state()).plain.seen, false);
  const t = Date.now();
  await settle(['plain', 'drawing', 'small', 'picture', 'set', 'back']);
  console.log('     all pictures near the screen took', Date.now() - t, 'ms');
  let s = await state();
  for (const k of ['plain', 'picture', 'set']) { is(`${k}: shown`, s[k].seen, true); is(`${k}: blurred copy`, s[k].ours, true); }
  if (failed) { console.log(JSON.stringify(s)); await browser.close(); process.exit(1); }
  is('drawing: shown untouched', s.drawing.seen && !s.drawing.ours, true);
  is('small: shown untouched', s.small.seen && !s.small.ours, true);
  is('background: blurred copy', s.back.ours && s.back.back === 'done', true);
  is('far picture is not checked yet', s.far.seen, false);
  is('video hidden', s.video.seen, false);
  if (shots) await page.screenshot({ path: `${shots}/page.png`, fullPage: false });

  await page.evaluate(() => document.getElementById('far').scrollIntoView());
  await settle(['far']);
  is('far picture is checked when scrolled to', (await state()).far.ours, true);

  // The page puts another picture in the same place, as endless feeds do.
  const hidden = await page.evaluate(src => new Promise(done => { const e = document.getElementById('far'); e.src = src; requestAnimationFrame(() => done(getComputedStyle(e).opacity)); }), `${other}/beach.jpg?new`);
  is('a swapped picture is hidden again', hidden, '0');
  await settle(['far']);
  is('and then shown', (await state()).far.seen, true);

  await page.evaluate(() => scrollTo(0, 0));
  await popup.bringToFront();
  await popup.click('#viewer-woman');
  await page.bringToFront();
  await page.waitForTimeout(300);
  await settle(['plain']);
  console.log('     after changing to woman:', JSON.stringify((await state()).plain));
  if (shots) await page.screenshot({ path: `${shots}/woman.png` });
  is('woman looking: same photo needs no blur', (await state()).plain.ours, false);
  await popup.click('#on-false');
  await page.waitForTimeout(300);
  s = await state();
  console.log('     off:', JSON.stringify(s));
  is('off: everything as the page made it', s.plain.seen && s.video.seen && !s.plain.ours && !s.back.ours, true);
  await popup.click('#on-true');
  await popup.click('#viewer-man');

  await page.goto('http://localhost:8403/');
  await settle(['plain']);
  s = await state();
  is('site with strict security rules: blurred copy', s.plain.seen && s.plain.ours, true);
  if (shots) await page.screenshot({ path: `${shots}/strict-site.png` });
  await browser.close();
  console.log(failed ? `${failed} failed` : 'all passed');
  process.exit(failed ? 1 : 0);
})().catch(e => { console.log('FAIL', e.message); process.exit(1); });
