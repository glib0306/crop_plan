/**
 * Browser check of the CLIS frontend: drives headless Edge (or Chrome) over the DevTools protocol.
 * Signs in through the real form, opens every page and every tab, and records script errors, failed or 5xx
 * requests, on-screen error alerts and any request to a host other than this server (the offline check).
 * With INTERACT=1 it also measures a distance on the farm map with real mouse clicks.
 *
 * Usage (services running, test database only):
 *   ADPW=<admin password> [CLIS_WEB=http://127.0.0.1:3000] [EDGE=<browser exe>] [OUT=<folder>] [FARM_ID=<farm from ids.json>] [LAYOUT_ID=6] [INTERACT=1] [VIEWPORT=390x844] node browser.js
 * Writes screenshots and report.json to OUT (default: a folder in the system temp directory).
 * Exits 1 if anything other than missing optional map tiles was found.
 */
const WebSocket = require(require('path').join(__dirname, '../../backend/node_modules/ws'));
const http = require('http');
const fs = require('fs');
const path = require('path');
const { spawn } = require('child_process');

const EDGE = process.env.EDGE || 'C:/Program Files (x86)/Microsoft/Edge/Application/msedge.exe';
const BASE = process.env.CLIS_WEB || 'http://127.0.0.1:3000';
const OUT = process.env.OUT || path.join(require('os').tmpdir(), 'clis-browser-check');
// Default farm: the one workflow.py created (ids.json), so the check works on any database.
const savedIds = (() => { try { return JSON.parse(fs.readFileSync(path.join(__dirname, 'ids.json'), 'utf8')); } catch (e) { return {}; } })();
const FARM = process.env.FARM_ID || String(savedIds.farm || 4);
// VIEWPORT=WxH; widths under 768 are emulated as a phone (touch, mobile layout)
const [VW, VH] = (process.env.VIEWPORT || '1440x900').split('x').map(Number);
const SHOTS = path.join(OUT, 'shots');
fs.mkdirSync(SHOTS, { recursive: true });
if (!process.env.ADPW) { console.error('set ADPW to the admin password'); process.exit(2); }

const PAGES = (process.env.PAGES || `/,/farms,/farms/${FARM},/layouts,/land,/soil,/climate,/crops,/planning,/allocations,/irrigation,/nutrients,/operations,/harvest,/facilities,/gis,/economics,/calculators,/ai,/reports,/admin,/profile${process.env.LAYOUT_ID ? `,/layouts/${process.env.LAYOUT_ID}` : ''}`).split(',');

const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
const getJson = (url) => new Promise((res, rej) => http.get(url, (r) => { let b = ''; r.on('data', (c) => (b += c)); r.on('end', () => { try { res(JSON.parse(b)); } catch (e) { rej(e); } }); }).on('error', rej));

const report = { external: [], pages: [] };
let cur = null; // current page record
const inflight = new Map();
let lastNet = Date.now();

function note(kind, detail) {
  const rec = cur || { path: '(startup)', issues: [] };
  rec.issues.push({ kind, detail: String(detail).slice(0, 400) });
}

(async () => {
  const prof = path.join(OUT, 'edge-profile');
  const edge = spawn(EDGE, ['--headless=new', '--remote-debugging-port=9333', `--user-data-dir=${prof}`, '--no-first-run', '--disable-extensions', '--disable-sync', '--window-size=1440,900', 'about:blank'], { stdio: 'ignore' });
  let targets;
  for (let i = 0; i < 40; i++) { try { targets = await getJson('http://127.0.0.1:9333/json/list'); if (targets.some((t) => t.type === 'page')) break; } catch (e) {} await sleep(500); }
  const page = targets.find((t) => t.type === 'page');
  const ws = new WebSocket(page.webSocketDebuggerUrl, { perMessageDeflate: false });
  await new Promise((r) => ws.on('open', r));
  let seq = 0; const pending = new Map(); const waiters = [];
  ws.on('message', (m) => {
    const msg = JSON.parse(m);
    if (msg.id && pending.has(msg.id)) { const p = pending.get(msg.id); pending.delete(msg.id); msg.error ? p.rej(new Error(JSON.stringify(msg.error))) : p.res(msg.result); return; }
    const { method, params } = msg;
    for (let i = waiters.length - 1; i >= 0; i--) if (waiters[i].method === method) { waiters[i].res(params); waiters.splice(i, 1); }
    if (method === 'Network.requestWillBeSent') {
      const u = params.request.url; lastNet = Date.now(); inflight.set(params.requestId, u);
      if (!/^(data:|blob:|about:)/.test(u)) { const h = new URL(u).hostname; if (h !== '127.0.0.1' && h !== 'localhost') report.external.push({ page: cur && cur.path, url: u }); }
    } else if (method === 'Network.loadingFinished') { inflight.delete(params.requestId); lastNet = Date.now(); }
    else if (method === 'Network.loadingFailed') {
      const u = inflight.get(params.requestId); inflight.delete(params.requestId); lastNet = Date.now();
      if (params.errorText !== 'net::ERR_ABORTED' && !params.canceled) note('request-failed', `${params.errorText} ${u}`);
    } else if (method === 'Network.responseReceived') {
      const s = params.response.status; const u = params.response.url;
      if (s >= 500) note('http-5xx', `${s} ${u}`);
      else if (s >= 400) note('http-4xx', `${s} ${u}`);
    } else if (method === 'Runtime.exceptionThrown') note('js-exception', (params.exceptionDetails.exception && params.exceptionDetails.exception.description) || params.exceptionDetails.text);
    else if (method === 'Runtime.consoleAPICalled' && params.type === 'error') note('console-error', params.args.map((a) => a.value || a.description || '').join(' '));
    else if (method === 'Log.entryAdded' && params.entry.level === 'error') note('log-error', `${params.entry.text} ${params.entry.url || ''}`);
  });
  const send = (method, params = {}) => new Promise((res, rej) => { const id = ++seq; pending.set(id, { res, rej }); ws.send(JSON.stringify({ id, method, params })); });
  const waitFor = (method, ms = 15000) => Promise.race([new Promise((res) => waiters.push({ method, res })), sleep(ms).then(() => null)]);
  const evalJs = async (expr) => { const r = await send('Runtime.evaluate', { expression: expr, awaitPromise: true, returnByValue: true }); if (r.exceptionDetails) throw new Error(r.exceptionDetails.text); return r.result.value; };
  const idle = async (quiet = 1200, max = 20000) => { const t0 = Date.now(); while (Date.now() - t0 < max) { await sleep(200); if (inflight.size === 0 && Date.now() - lastNet > quiet) return true; } return false; };
  const shot = async (name) => { const r = await send('Page.captureScreenshot', { format: 'png' }); fs.writeFileSync(path.join(SHOTS, name + '.png'), Buffer.from(r.data, 'base64')); };
  const state = () => evalJs(`(() => {
    const t = (sel) => Array.from(document.querySelectorAll(sel)).map((e) => e.innerText.trim()).filter(Boolean);
    return {
      url: location.pathname,
      h: t('h1,h2,h3,h4,h5,h6').slice(0, 3),
      errorAlerts: t('[class*="MuiAlert-"][class*="Error"]'),
      nextError: /Application error|Unhandled Runtime Error|This page could not be found/.test(document.body.innerText),
      textLen: document.body.innerText.length,
      tabs: t('[role="tab"]'),
      buttons: document.querySelectorAll('button').length,
    };
  })()`);

  await send('Page.enable'); await send('Runtime.enable'); await send('Log.enable'); await send('Network.enable');
  await send('Emulation.setDeviceMetricsOverride', { width: VW, height: VH, deviceScaleFactor: 1, mobile: VW < 768 });

  // ---- login through the real form
  cur = { path: '/login', issues: [] }; report.pages.push(cur);
  await send('Page.navigate', { url: BASE + '/login' }); await waitFor('Page.loadEventFired'); await idle();
  await evalJs(`(() => {
    const set = (el, v) => { Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, 'value').set.call(el, v); el.dispatchEvent(new Event('input', { bubbles: true })); };
    set(document.querySelector('input[autocomplete="username"]'), 'admin');
    set(document.querySelector('input[type="password"]'), ${JSON.stringify(process.env.ADPW)});
    document.querySelector('button[type="submit"]').click();
  })()`);
  await sleep(1500); await idle();
  cur.state = await state(); await shot('login-after');
  if (cur.state.url === '/login') { console.log('LOGIN FAILED', JSON.stringify(cur.state)); }

  // ---- every page, then every tab on it
  for (const p of PAGES) {
    cur = { path: p, issues: [], tabs: [] }; report.pages.push(cur);
    await send('Page.navigate', { url: BASE + p }); await waitFor('Page.loadEventFired'); await idle();
    cur.state = await state();
    // the page itself must not scroll sideways (wide tables scroll inside their own container)
    const overflow = await evalJs(`document.documentElement.scrollWidth - window.innerWidth`);
    if (overflow > 1) note('page-overflow', `page is ${overflow}px wider than the window`);
    const name = p === '/' ? 'home' : p.slice(1).replace(/\//g, '_');
    await shot(name);
    const nTabs = cur.state.tabs.length;
    for (let i = 1; i < nTabs; i++) {
      await evalJs(`document.querySelectorAll('[role="tab"]')[${i}].click()`); await sleep(400); await idle(800);
      const st = await state();
      cur.tabs.push({ tab: cur.state.tabs[i], errorAlerts: st.errorAlerts, nextError: st.nextError, textLen: st.textLen });
      await shot(`${name}__tab${i}`);
    }
    process.stdout.write(`${p} tabs=${nTabs} issues=${cur.issues.length}\n`);
  }

  // ---- real mouse interaction with the Leaflet map: measure a distance with two clicks
  if (process.env.INTERACT) {
    cur = { path: '(map-measure)', issues: [] }; report.pages.push(cur);
    await send('Page.navigate', { url: BASE + '/farms/' + FARM }); await waitFor('Page.loadEventFired'); await idle();
    const box = await evalJs(`(() => { const r = document.querySelector('.leaflet-container').getBoundingClientRect(); return { x: r.x, y: r.y, w: r.width, h: r.height }; })()`);
    const view0 = await evalJs(`document.querySelector('.leaflet-map-pane').style.transform`);
    // every drawn shape must be inside the map box (the map zooms to fit the farm's data on load)
    const allInView = await evalJs(`(() => { const c = document.querySelector('.leaflet-container').getBoundingClientRect();
      return Array.from(document.querySelectorAll('.leaflet-overlay-pane path')).every((p) => { const r = p.getBoundingClientRect();
        return r.left >= c.left - 1 && r.right <= c.right + 1 && r.top >= c.top - 1 && r.bottom <= c.bottom + 1; }); })()`);
    await evalJs(`Array.from(document.querySelectorAll('button')).find((b) => /Measure distance/i.test(b.innerText)).click()`); await sleep(400);
    const click = async (x, y) => {
      for (const type of ['mousePressed', 'mouseReleased']) await send('Input.dispatchMouseEvent', { type, x, y, button: 'left', clickCount: 1 });
      await sleep(300);
    };
    await click(box.x + box.w * 0.3, box.y + box.h * 0.5);
    await click(box.x + box.w * 0.7, box.y + box.h * 0.5);
    await sleep(500);
    cur.state = { chip: await evalJs(`Array.from(document.querySelectorAll('.MuiChip-label')).map((c) => c.innerText).join(' | ')`),
      viewMoved: view0 !== await evalJs(`document.querySelector('.leaflet-map-pane').style.transform`),
      allInView,
      markers: await evalJs(`document.querySelectorAll('.leaflet-overlay-pane path').length`) };
    await shot('map-measure');
    console.log('map measure:', JSON.stringify(cur.state));
  }

  cur = { path: '(end)', issues: [] }; report.pages.push(cur);
  report.done = true;
  fs.writeFileSync(path.join(OUT, 'report.json'), JSON.stringify(report, null, 2));
  ws.close(); edge.kill();
  // Missing tiles are expected when no tiles are installed (see docs/INSTALL-OFFLINE.md); everything else counts.
  const problems = report.pages.reduce((n, p) => n + p.issues.filter((i) => !/\/tiles\//.test(i.detail)).length
    + ((p.state && p.state.errorAlerts && p.state.errorAlerts.length) || 0) + ((p.state && p.state.nextError) ? 1 : 0)
    + (p.tabs || []).filter((t) => t.errorAlerts.length || t.nextError).length, 0);
  const loginOk = report.pages[0].state && report.pages[0].state.url !== '/login';
  const measureOk = !process.env.INTERACT || (() => { const st = report.pages.find((p) => p.path === '(map-measure)').state;
    return st.chip.indexOf('Distance') >= 0 && st.allInView && !st.viewMoved; })();
  console.log(`pages ${PAGES.length}, external requests ${report.external.length}, problems ${problems}, login ${loginOk ? 'ok' : 'FAILED'}, map ${measureOk ? 'ok' : 'FAILED'} -> ${OUT}`);
  setTimeout(() => process.exit(report.external.length || problems || !loginOk || !measureOk ? 1 : 0), 500);
})().catch((e) => { console.error('DRIVER ERROR', e); fs.writeFileSync(path.join(OUT, 'report.json'), JSON.stringify(report, null, 2)); process.exit(2); });
