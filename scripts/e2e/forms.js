/**
 * Browser form check: fills in and submits the main CLIS forms in a real (headless) browser, the way a person
 * would — labels, dropdowns, buttons, mouse clicks on the map and the layout canvas — and checks each result
 * both on screen and through the API. Creates records: run it against a TEST database only.
 *
 * Usage (services running): ADPW=<admin password> [CLIS_WEB=http://127.0.0.1:3000] [EDGE=<browser exe>] [OUT=<folder>]
 *        [STEPS=name,name] node forms.js
 * Exit code 0 = every step passed. Screenshots of failed steps and report.json go to OUT.
 */
const fs = require('fs');
const os = require('os');
const path = require('path');
const { launch, sleep } = require('./cdp');
const HELPERS = require('./page-helpers');

const BASE = process.env.CLIS_WEB || 'http://127.0.0.1:3000';
const OUT = process.env.OUT || path.join(os.tmpdir(), 'clis-forms-check');
const U = String(Date.now()).slice(-5); // makes every record from this run unique
const ONLY = process.env.STEPS ? process.env.STEPS.split(',') : null;
fs.mkdirSync(OUT, { recursive: true });
if (!process.env.ADPW) { console.error('set ADPW to the admin password'); process.exit(2); }

let b; const ctx = { U };
const q = (v) => JSON.stringify(v);
const T = (expr) => b.eval(`__t.${expr}`);
const settle = async (ms = 300) => { await sleep(ms); await b.idle(600); };
const set = async (label, value, nth) => T(`set(${q(label)}, ${q(value)}, ${nth || 0})`);
const select = async (label, option, nth) => { await T(`open(${q(label)}, ${nth || 0})`); await sleep(350); const r = await T(`pick(${q(option)})`); await settle(250); return r; };
const press = async (text, nth) => { await T(`button(${q(text)}, ${nth || 0})`); await settle(); };
const tab = async (name) => { await T(`tab(${q(name)})`); await settle(); };
const go = async (p) => { await b.goto(BASE + p); await settle(200); };
const has = (text) => T(`has(${q(text)})`);
const api = (p) => b.eval(`fetch('/api/v1${p}', { credentials: 'same-origin' }).then((r) => r.json()).then((j) => j.data !== undefined ? j.data : j)`);
function expect(cond, msg) { if (!cond) throw new Error(msg); }
async function expectText(text, why) { for (let i = 0; i < 10; i++) { if (await has(text)) return; await sleep(300); } throw new Error(`"${text}" not shown${why ? ` (${why})` : ''}`); }
async function noErrors(why) { const a = await T('alerts()'); expect(!a.error.length, `error shown${why ? ` after ${why}` : ''}: ${a.error.join(' / ')}`); return a; }
async function signIn(user, pw) {
  await go('/login'); await set('Username', user); await set('Password', pw); await press('Sign in'); await settle(800);
}

const steps = [];
const step = (name, fn) => steps.push({ name, fn });

// ---------------------------------------------------------------- farm, boundary and field drawn with the mouse
step('sign-in', async () => {
  await signIn('admin', process.env.ADPW);
  expect(await b.eval('location.pathname') !== '/login', 'still on the login page');
  await noErrors('sign-in');
});

step('register-farm', async () => {
  await go('/farms'); await press('Register farm');
  await set('Code', `UI${U}`); await set('Name', `UI Farm ${U}`);
  await select('Farm type', 'mixed'); await set('Owner', 'Form check'); await select('Ownership', 'owned');
  await set('Latitude', '-1.25'); await set('Longitude', '36.85'); await set('Elevation (m)', '1650');
  await press('Save'); await noErrors('saving the farm');
  await expectText(`UI Farm ${U}`, 'farm list');
  const farms = await api('/farms?limit=500');
  const f = farms.find((x) => x.code === `UI${U}`);
  expect(f, 'farm not found through the API');
  expect(Number(f.latitude) === -1.25 && Number(f.longitude) === 36.85, `coordinates stored as ${f.latitude}, ${f.longitude}`);
  ctx.farm = f;
});

async function drawOnMap(button, fracs, finish) {
  await press(button);
  const box = await b.eval(`(() => { const r = document.querySelector('.leaflet-container').getBoundingClientRect(); return { x: r.x, y: r.y, w: r.width, h: r.height }; })()`);
  for (const [fx, fy] of fracs) await b.mouse(box.x + box.w * fx, box.y + box.h * fy);
  await settle(200);
  await T(`button(${q(finish)})`); await settle(500);
}

step('draw-boundary', async () => {
  await go(`/farms/${ctx.farm.id}`);
  await drawOnMap('Draw boundary', [[0.2, 0.2], [0.8, 0.2], [0.8, 0.8], [0.2, 0.8]], 'Finish polygon');
  await select('Save as', 'boundary');
  await press('Save'); await noErrors('saving the boundary');
  await expectText('v1 (current)', 'boundary history');
  const hist = await api(`/farms/${ctx.farm.id}/boundary`);
  expect(hist.length === 1 && Number(hist[0].is_current), `boundary history has ${hist.length} versions`);
  const farm = await api(`/farms/${ctx.farm.id}`);
  expect(Number(farm.total_area_m2) > 0, `farm area after drawing is ${farm.total_area_m2}`);
  ctx.farmArea = Number(farm.total_area_m2);
});

step('draw-field', async () => {
  await go(`/farms/${ctx.farm.id}`);
  await drawOnMap('Draw boundary', [[0.35, 0.35], [0.55, 0.35], [0.55, 0.6], [0.35, 0.6]], 'Finish polygon');
  await select('Save as', 'field');
  await set('Field code', 'F1'); await set('Field name', `UI Field ${U}`);
  await press('Save'); await noErrors('saving the field');
  await expectText(`UI Field ${U}`, 'fields table');
  const fields = await api(`/farms/${ctx.farm.id}/fields`);
  const f = fields.find((x) => x.code === 'F1');
  expect(f, 'field not found through the API');
  expect(Number(f.area_m2) > 0 && Number(f.area_m2) < ctx.farmArea, `field area ${f.area_m2} m² should be >0 and inside the farm (${ctx.farmArea} m²)`);
  ctx.field = f;
});

step('field-outside-farm-rejected', async () => {
  // a field drawn partly outside the farm boundary must not be saved
  await go(`/farms/${ctx.farm.id}`);
  await drawOnMap('Draw boundary', [[0.7, 0.3], [0.95, 0.3], [0.95, 0.5], [0.7, 0.5]], 'Finish polygon');
  await select('Save as', 'field');
  await set('Field code', 'BAD'); await set('Field name', 'Outside');
  await T(`button('Save')`); await settle(500);
  const fields = await api(`/farms/${ctx.farm.id}/fields`);
  const shown = await T('alerts()');
  expect(!fields.some((x) => x.code === 'BAD'), 'a field outside the farm boundary was saved');
  expect(shown.error.length > 0, 'no error message was shown');
  ctx.outsideMessage = shown.error[0];
  try { await T(`button('Discard')`); } catch (e) { /* dialog already closed */ }
});

// ---------------------------------------------------------------- crops and allocation
step('new-crop', async () => {
  await go('/crops'); await press('New crop');
  await set('Code (A-Z, 0-9, _)', `UICROP${U}`); await set('Common name', `UI crop ${U}`); await set('Scientific name', 'Testus formae');
  await select('Family', 'Grass family'); await select('Category', 'cereal'); await set('Growth duration (days)', '100');
  await press('Create'); await noErrors('creating the crop');
  await go('/crops'); await expectText(`UI crop ${U}`, 'crop list');
  const crops = await api('/crops?limit=500');
  expect(crops.some((c) => c.code === `UICROP${U}`), 'crop not found through the API');
});

step('allocate-crop', async () => {
  await go('/allocations');
  await select('Farm', `UI Farm ${U}`); await select('Field', 'F1'); await select('Crop', 'Maize');
  await set('Area (m²)', '1000'); await set('Planting date', '2027-03-15');
  await press('Create (status: planned)'); await noErrors('creating the allocation');
  const list = await api(`/crop-allocations?field_id=${ctx.field.id}`);
  const a = list.find((x) => Number(x.allocated_area_m2 || x.area_m2) === 1000);
  expect(a, `allocation not found through the API (${list.length} on the field)`);
  expect(Number(a.plant_count || a.plant_population || 0) > 0, 'no plant count was calculated');
  ctx.alloc = a;
});

step('allocation-over-usable-area-rejected', async () => {
  await go('/allocations');
  await select('Farm', `UI Farm ${U}`); await select('Field', 'F1'); await select('Crop', 'Maize');
  await set('Area (m²)', String(Math.round(Number(ctx.field.area_m2) * 2))); await set('Planting date', '2027-03-15');
  await T(`button('Create (status: planned)')`); await settle(500);
  const list = await api(`/crop-allocations?field_id=${ctx.field.id}`);
  expect(list.length === 1, `an allocation larger than the field was saved (${list.length} allocations)`);
  const shown = await T('alerts()');
  expect(shown.error.length > 0, 'no error message was shown');
});

// ---------------------------------------------------------------- soil, climate, money, operations
step('soil-test', async () => {
  await go('/soil');
  await select('Farm', `UI Farm ${U}`); await select('Field', 'F1');
  await set('Sample code', `S${U}`); await set('Sampled on', '2027-01-10');
  await set('pH', '6.4'); await set('Organic matter (%)', '2.1'); await set('Sand (%)', '40'); await set('Clay (%)', '20'); await set('Silt (%)', '40');
  await press('Save'); await noErrors('saving the soil test');
  await expectText(`S${U}`, 'samples table');
  await expectText('loam', 'texture derived from sand/silt/clay');
});

step('soil-texture-must-sum-to-100', async () => {
  await go('/soil');
  await select('Farm', `UI Farm ${U}`); await select('Field', 'F1');
  await set('Sample code', `BAD${U}`); await set('Sampled on', '2027-01-11');
  await set('Sand (%)', '50'); await set('Clay (%)', '30'); await set('Silt (%)', '30');
  await T(`button('Save')`); await settle(500);
  expect(!(await has(`BAD${U}`)), 'a sample whose sand + silt + clay is 110% was saved');
  const shown = await T('alerts()');
  expect(shown.error.length + shown.helper.length > 0, 'no error message was shown');
});

step('climate-station', async () => {
  await go('/climate');
  await set('Name', `UI Station ${U}`); await select('Farm', `UI Farm ${U}`);
  await set('Latitude', '-1.25'); await set('Longitude', '36.85'); await set('Elevation (m)', '1650');
  await press('Add'); await noErrors('adding the station');
  await expectText(`UI Station ${U}`, 'stations table');
});

step('expense', async () => {
  await go('/economics'); await tab('Expenses');
  await select('Farm', `UI Farm ${U}`); await select('Category', 'fertilizer');
  await set('Amount', '432.5'); await set('Notes', `UI expense ${U}`);
  await press('Add'); await noErrors('adding the expense');
  await expectText(`UI expense ${U}`, 'expenses table');
});

step('operation-planned-then-done', async () => {
  await go('/operations');
  await select('Farm', `UI Farm ${U}`); await select('Type', 'planting'); await set('Notes', `UI op ${U}`);
  await press('Add'); await noErrors('adding the operation');
  await expectText(`UI Farm ${U}`, 'operations table');
  const row = await b.eval(`(() => { const r = Array.from(document.querySelectorAll('tr')).find((t) => t.innerText.indexOf(${q(`UI Farm ${U}`)}) >= 0); if (!r) return null;
    const d = Array.from(r.querySelectorAll('button')).find((x) => x.innerText.trim().toUpperCase() === 'DONE'); if (!d) return r.innerText; d.click(); return 'clicked'; })()`);
  expect(row === 'clicked', `no DONE button on the new operation (${row})`);
  await settle(600); await noErrors('marking the operation done');
  const st = await b.eval(`Array.from(document.querySelectorAll('tr')).find((t) => t.innerText.indexOf(${q(`UI Farm ${U}`)}) >= 0).innerText`);
  expect(/done/i.test(st), `operation row after DONE: ${st}`);
});

// ---------------------------------------------------------------- AI, calculators
step('ai-rank-crops', async () => {
  await go('/ai');
  await press('Rank crops'); await settle(1500); await noErrors('ranking crops');
  await expectText('S1', 'suitability classes in the result');
  const q2 = await api('/ai/recommendations?status=pending');
  expect(Array.isArray(q2) && q2.length > 0, 'the result was not stored as a pending recommendation');
});

step('plant-population-calculator', async () => {
  await go('/calculators');
  await set('Field length (m)', '100'); await set('Field width (m)', '50');
  await set('Row spacing (m)', '0.75'); await set('Plant spacing (m)', '0.25');
  await press('Calculate'); await noErrors('calculating');
  const txt = await b.eval('document.body.innerText');
  const m = txt.match(/population plantable\s+([\d,]+)/i);
  expect(m, 'no plantable population shown');
  ctx.plants = Number(m[1].replace(/,/g, ''));
  expect(ctx.plants > 15000 && ctx.plants <= 26667, `plant count ${ctx.plants} outside the plausible range for 5000 m² at 0.75 × 0.25 m`);
});

// ---------------------------------------------------------------- layout designer with the mouse
step('layout-design-and-submit', async () => {
  await go(`/farms/${ctx.farm.id}`);
  await set('Layout name', `UI Layout ${U}`); await press('Create farm-level layout'); await settle(1500);
  expect(/\/layouts\/\d+/.test(await b.eval('location.pathname')), 'did not open the layout designer');
  ctx.layoutId = Number((await b.eval('location.pathname')).split('/').pop());
  await T(`clickText('Crop bed')`); await settle(200);
  const svg = await b.eval(`(() => { const s = Array.from(document.querySelectorAll('svg')).sort((a, c) => c.getBoundingClientRect().width - a.getBoundingClientRect().width)[0]; const r = s.getBoundingClientRect(); return { x: r.x, y: r.y, w: r.width, h: r.height }; })()`);
  await b.mouse(svg.x + svg.w * 0.4, svg.y + svg.h * 0.4); await settle(300);
  await expectText('Crop bed (1)', 'layers list after placing a bed');
  await press('Save version'); await noErrors('saving the layout');
  const v = await api(`/layouts/${ctx.layoutId}`);
  expect(v.document && v.document.objects && v.document.objects.length === 1, `saved layout has ${v.document && v.document.objects ? v.document.objects.length : '?'} objects`);
  await press('Submit for review'); await noErrors('submitting for review');
  const v2 = await api(`/layouts/${ctx.layoutId}`);
  expect(/review/i.test(v2.layout.status), `layout status after submit: ${v2.layout.status}`);
});

// ---------------------------------------------------------------- users: create, sign out, first sign-in
step('create-user', async () => {
  await go('/admin'); await tab('Users'); await press('Add user');
  ctx.user = `ui${U}`; ctx.tempPw = `Temp${U}pass1`;
  await set('Username', ctx.user); await set('Full name', `UI User ${U}`); await set('Temporary password', ctx.tempPw);
  await select('Category', 'operator');
  await T(`open('Roles')`); await sleep(350); await T(`pick('Agricultural Operator')`); await b.send('Input.dispatchKeyEvent', { type: 'keyDown', key: 'Escape', code: 'Escape', windowsVirtualKeyCode: 27 }); await settle(300);
  await press('Create'); await noErrors('creating the user');
  await expectText(ctx.user, 'users table');
});

step('sign-out', async () => {
  await T(`button('Account menu')`); await settle(300);
  const clicked = await b.eval(`(() => { const m = Array.from(document.querySelectorAll('[role="menuitem"]')).find((x) => /sign out/i.test(x.innerText)); if (m) m.click(); return !!m; })()`);
  expect(clicked, 'no "Sign out" in the account menu');
  await settle(800);
  expect(await b.eval('location.pathname') === '/login', `after sign-out the page is ${await b.eval('location.pathname')}`);
  await go('/farms'); await settle(500);
  expect(await b.eval('location.pathname') === '/login', 'a protected page opened after signing out');
});

step('first-sign-in-forces-password-change', async () => {
  await signIn(ctx.user, ctx.tempPw);
  await go('/farms'); await settle(500);
  const where = await b.eval('location.pathname');
  expect(where === '/profile', `a user with a temporary password reached ${where} instead of the password change`);
  ctx.newPw = `New${U}secret9`;
  await set('Password given by the administrator', ctx.tempPw); await set('New password', ctx.newPw); await set('Repeat new password', ctx.newPw);
  await press('Change password'); await noErrors('changing the password');
  await go('/farms'); await settle(500);
  expect(await b.eval('location.pathname') === '/farms', 'still sent to the profile after changing the password');
  // an operator may not register farms
  const canRegister = await b.eval(`Array.from(document.querySelectorAll('button')).some((x) => /register farm/i.test(x.innerText))`);
  expect(!canRegister, 'an operator is offered "Register farm"');
});

// ---------------------------------------------------------------- runner
(async () => {
  b = await launch({ out: OUT });
  await b.send('Page.addScriptToEvaluateOnNewDocument', { source: HELPERS });
  const results = [];
  for (const s of steps) {
    if (ONLY && s.name !== 'sign-in' && ONLY.indexOf(s.name) < 0) continue;
    const before = b.events.length; const t0 = Date.now();
    let error = null;
    try { await s.fn(); } catch (e) { error = e.message; }
    const ev = b.events.slice(before).filter((e) => !/\/tiles\//.test(e.detail) && !(e.kind === 'http-4xx' && /\/favicon/.test(e.detail)));
    const serious = ev.filter((e) => e.kind !== 'http-4xx');
    if (!error && serious.length) error = `browser reported: ${serious.map((e) => `${e.kind} ${e.detail}`).join(' | ')}`;
    if (error) { await b.shot(path.join(OUT, `FAIL-${s.name}.png`)); try { console.log('   page:', JSON.stringify(await T('fields()'))); } catch (e) { /* page gone */ } }
    results.push({ step: s.name, ok: !error, error, ms: Date.now() - t0, http4xx: ev.filter((e) => e.kind === 'http-4xx').map((e) => e.detail) });
    console.log(`${error ? 'FAIL' : 'ok  '} ${s.name}${error ? ' - ' + error : ''}`);
  }
  const failed = results.filter((r) => !r.ok).length;
  fs.writeFileSync(path.join(OUT, 'report.json'), JSON.stringify({ run: U, external: b.external, results }, null, 2));
  console.log(`\n${results.length - failed}/${results.length} steps passed, ${b.external.length} requests to other hosts -> ${OUT}`);
  b.close();
  setTimeout(() => process.exit(failed || b.external.length ? 1 : 0), 300);
})().catch((e) => { console.error('DRIVER ERROR', e); if (b) b.close(); process.exit(2); });
