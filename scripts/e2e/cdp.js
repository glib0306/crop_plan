/**
 * Minimal DevTools-protocol driver for the browser checks (headless Edge or Chrome; no extra packages:
 * it borrows `ws` from backend/node_modules). Records script errors, console errors, failed and 4xx/5xx
 * requests and every request to a host other than the CLIS server.
 */
const WebSocket = require(require('path').join(__dirname, '../../backend/node_modules/ws'));
const http = require('http');
const fs = require('fs');
const path = require('path');
const { spawn } = require('child_process');

const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
const getJson = (url) => new Promise((res, rej) => http.get(url, (r) => { let b = ''; r.on('data', (c) => (b += c)); r.on('end', () => { try { res(JSON.parse(b)); } catch (e) { rej(e); } }); }).on('error', rej));

async function launch({ out, port = 9333 }) {
  const exe = process.env.EDGE || 'C:/Program Files (x86)/Microsoft/Edge/Application/msedge.exe';
  const proc = spawn(exe, ['--headless=new', `--remote-debugging-port=${port}`, `--user-data-dir=${path.join(out, 'browser-profile')}`, '--no-first-run',
    '--disable-extensions', '--disable-sync', '--window-size=1440,900', 'about:blank'], { stdio: 'ignore' });
  let targets = [];
  for (let i = 0; i < 40; i++) { try { targets = await getJson(`http://127.0.0.1:${port}/json/list`); if (targets.some((t) => t.type === 'page')) break; } catch (e) { /* starting */ } await sleep(500); }
  const page = targets.find((t) => t.type === 'page');
  if (!page) throw new Error('browser did not start');
  const ws = new WebSocket(page.webSocketDebuggerUrl, { perMessageDeflate: false });
  await new Promise((r) => ws.on('open', r));

  const b = { external: [], events: [], inflight: new Map(), lastNet: Date.now(), proc, ws };
  let seq = 0; const pending = new Map(); const waiters = [];
  const note = (kind, detail) => b.events.push({ kind, detail: String(detail).slice(0, 400) });
  ws.on('message', (m) => {
    const msg = JSON.parse(m);
    if (msg.id && pending.has(msg.id)) { const p = pending.get(msg.id); pending.delete(msg.id); msg.error ? p.rej(new Error(JSON.stringify(msg.error))) : p.res(msg.result); return; }
    const { method, params } = msg;
    for (let i = waiters.length - 1; i >= 0; i--) if (waiters[i].method === method) { waiters[i].res(params); waiters.splice(i, 1); }
    if (method === 'Network.requestWillBeSent') {
      const u = params.request.url; b.lastNet = Date.now(); b.inflight.set(params.requestId, `${params.request.method} ${u}`);
      if (!/^(data:|blob:|about:)/.test(u)) { const h = new URL(u).hostname; if (h !== '127.0.0.1' && h !== 'localhost') b.external.push(u); }
    } else if (method === 'Network.loadingFinished') { b.inflight.delete(params.requestId); b.lastNet = Date.now(); }
    else if (method === 'Network.loadingFailed') {
      const u = b.inflight.get(params.requestId); b.inflight.delete(params.requestId); b.lastNet = Date.now();
      if (params.errorText !== 'net::ERR_ABORTED' && !params.canceled) note('request-failed', `${params.errorText} ${u}`);
    } else if (method === 'Network.responseReceived') {
      const s = params.response.status;
      if (s >= 400) note(s >= 500 ? 'http-5xx' : 'http-4xx', `${s} ${params.response.url}`);
    } else if (method === 'Runtime.exceptionThrown') note('js-exception', (params.exceptionDetails.exception && params.exceptionDetails.exception.description) || params.exceptionDetails.text);
    else if (method === 'Runtime.consoleAPICalled' && params.type === 'error') note('console-error', params.args.map((a) => a.value || a.description || '').join(' '));
    else if (method === 'Page.javascriptDialogOpening') { b.send('Page.handleJavaScriptDialog', { accept: true, promptText: b.promptText || '' }); }
  });
  b.send = (method, params = {}) => new Promise((res, rej) => { const id = ++seq; pending.set(id, { res, rej }); ws.send(JSON.stringify({ id, method, params })); });
  b.waitFor = (method, ms = 15000) => Promise.race([new Promise((res) => waiters.push({ method, res })), sleep(ms).then(() => null)]);
  b.eval = async (expr) => {
    const r = await b.send('Runtime.evaluate', { expression: expr, awaitPromise: true, returnByValue: true });
    if (r.exceptionDetails) throw new Error((r.exceptionDetails.exception && r.exceptionDetails.exception.description) || r.exceptionDetails.text);
    return r.result.value;
  };
  b.idle = async (quiet = 800, max = 20000) => { const t0 = Date.now(); while (Date.now() - t0 < max) { await sleep(150); if (b.inflight.size === 0 && Date.now() - b.lastNet > quiet) return true; } return false; };
  b.shot = async (file) => { const r = await b.send('Page.captureScreenshot', { format: 'png' }); fs.writeFileSync(file, Buffer.from(r.data, 'base64')); };
  b.goto = async (url) => { await b.send('Page.navigate', { url }); await b.waitFor('Page.loadEventFired'); await b.idle(); };
  b.mouse = async (x, y) => { for (const type of ['mousePressed', 'mouseReleased']) await b.send('Input.dispatchMouseEvent', { type, x, y, button: 'left', clickCount: 1 }); await sleep(250); };
  b.close = () => { try { ws.close(); } catch (e) { /* closed */ } proc.kill(); };

  await b.send('Page.enable'); await b.send('Runtime.enable'); await b.send('Network.enable');
  await b.send('Emulation.setDeviceMetricsOverride', { width: 1440, height: 900, deviceScaleFactor: 1, mobile: false });
  return b;
}

module.exports = { launch, sleep };
