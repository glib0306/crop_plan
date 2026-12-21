/**
 * Record-form check: on every page and tab, finds each "form + table" record manager (a card with an "Add"
 * button), fills every field the way a person would (typing, choosing the first option in each dropdown),
 * presses Add and checks the new row appears with no error; then edits that row and deletes it.
 * Parent pickers ("(choose)") above child tables are set to their first option first.
 * Creates (and removes) records: run it against a TEST database only.
 *
 * Usage (services running): ADPW=<admin password> [CLIS_WEB=http://127.0.0.1:3000] [OUT=<folder>] [PAGES=/a,/b] node records.js
 * Exit code 0 = every form passed.
 */
const fs = require('fs');
const os = require('os');
const path = require('path');
const { launch, sleep } = require('./cdp');
const HELPERS = require('./page-helpers');

const BASE = process.env.CLIS_WEB || 'http://127.0.0.1:3000';
const OUT = process.env.OUT || path.join(os.tmpdir(), 'clis-records-check');
const U = String(Date.now()).slice(-5);
const PAGES = (process.env.PAGES || '/land,/soil,/climate,/planning,/irrigation,/nutrients,/operations,/harvest,/facilities,/economics,/admin').split(',');
fs.mkdirSync(OUT, { recursive: true });
if (!process.env.ADPW) { console.error('set ADPW to the admin password'); process.exit(2); }

/* Card-scoped helpers, injected into every page. */
const R = `window.__r = (() => {
  const vis = (el) => !!el && el.getClientRects().length > 0 && getComputedStyle(el).visibility !== 'hidden';
  const txt = (el) => (el.innerText || '').replace(/\\s+/g, ' ').trim();
  const isAdd = (b) => /^(add|save changes)$/i.test(txt(b));
  function cards() {
    return Array.from(document.querySelectorAll('.MuiCard-root')).filter(vis).filter((c) => Array.from(c.querySelectorAll('button')).some(isAdd));
  }
  const title = (c) => { const t = c.querySelector('.MuiTypography-subtitle1'); return t ? txt(t) : '(untitled)'; };
  const card = (t) => cards().find((c) => title(c) === t);
  const grid = (c) => { const b = Array.from(c.querySelectorAll('button')).find(isAdd); return b ? b.parentElement : null; };
  function fields(t) {
    const g = grid(card(t)); if (!g) return [];
    return Array.from(g.querySelectorAll('.MuiFormControl-root')).filter(vis).map((fc, i) => {
      const l = fc.querySelector('label'); const label = l ? txt(l).replace(/\\s*\\*$/, '') : '';
      const sel = fc.querySelector('[aria-haspopup="listbox"]');
      const inp = fc.querySelector('input:not([type=hidden]), textarea:not([aria-hidden])');
      return { i, label, kind: sel ? 'select' : 'input', type: inp ? inp.type : '', required: !!(l && /\\*/.test(l.textContent)), value: sel ? txt(sel) : (inp ? inp.value : '') };
    });
  }
  function fc(t, i) { return Array.from(grid(card(t)).querySelectorAll('.MuiFormControl-root')).filter(vis)[i]; }
  function setInput(t, i, v) {
    const el = fc(t, i).querySelector('input:not([type=hidden]), textarea:not([aria-hidden])');
    const proto = el.tagName === 'TEXTAREA' ? HTMLTextAreaElement.prototype : HTMLInputElement.prototype;
    el.focus(); Object.getOwnPropertyDescriptor(proto, 'value').set.call(el, String(v));
    el.dispatchEvent(new Event('input', { bubbles: true })); el.dispatchEvent(new Event('change', { bubbles: true })); el.blur();
    return el.value;
  }
  function openSel(el) { el.dispatchEvent(new MouseEvent('mousedown', { bubbles: true, button: 0 })); return true; }
  function openField(t, i) { return openSel(fc(t, i).querySelector('[aria-haspopup="listbox"]')); }
  function pickFirst() {
    const os = Array.from(document.querySelectorAll('[role="listbox"] [role="option"]'));
    const o = os.find((x) => !/^\\((none|choose|all)\\)$/i.test(txt(x)) && !x.getAttribute('aria-disabled'));
    if (!o) { document.activeElement && document.activeElement.dispatchEvent(new KeyboardEvent('keydown', { key: 'Escape', bubbles: true })); const bd = document.querySelector('.MuiBackdrop-invisible'); if (bd) bd.click(); return null; }
    o.click(); return txt(o);
  }
  // parent pickers: selects outside record forms whose current value is empty
  function pickers() {
    const inCardGrid = (el) => cards().some((c) => { const g = grid(c); return g && g.contains(el); });
    return Array.from(document.querySelectorAll('[aria-haspopup="listbox"]')).filter(vis).filter((s) => !inCardGrid(s) && !s.closest('header') && !txt(s).replace(/\\u200b/g, ''))
      .map((s, i) => i);
  }
  function openPicker(n) {
    const inCardGrid = (el) => cards().some((c) => { const g = grid(c); return g && g.contains(el); });
    const s = Array.from(document.querySelectorAll('[aria-haspopup="listbox"]')).filter(vis).filter((s) => !inCardGrid(s) && !s.closest('header') && !txt(s).replace(/\\u200b/g, ''))[n];
    return s ? openSel(s) : false;
  }
  function press(t, label) { const b = Array.from(card(t).querySelectorAll('button')).find((x) => txt(x).toLowerCase() === label.toLowerCase()); if (!b) throw new Error('no "' + label + '" button'); if (b.disabled) throw new Error('"' + label + '" is disabled'); b.click(); return true; }
  function errors(t) { const c = card(t); return c ? Array.from(c.querySelectorAll('[class*="MuiAlert-"][class*="Error"]')).filter(vis).map(txt) : ['form disappeared']; }
  // data rows only (the empty-table placeholder is a single cell spanning all columns)
  function rows(t) { const c = card(t); return c ? Array.from(c.querySelectorAll('tbody tr')).filter((r) => r.querySelectorAll('td').length > 1).map(txt) : []; }
  function rowAction(t, needle, aria) {
    const tr = Array.from(card(t).querySelectorAll('tbody tr')).find((r) => txt(r) === needle) || Array.from(card(t).querySelectorAll('tbody tr')).find((r) => txt(r).indexOf(needle) >= 0);
    if (!tr) throw new Error('row with "' + needle + '" not found');
    const b = tr.querySelector('[aria-label="' + aria + '"]'); if (!b) return false; b.click(); return true;
  }
  // rows that open a detail view (DataTable sets cursor: pointer when a row is clickable); click the first of each table
  function openDetails() {
    let n = 0;
    Array.from(document.querySelectorAll('tbody')).filter(vis).forEach((tb) => {
      const tr = Array.from(tb.querySelectorAll('tr')).find((r) => r.querySelectorAll('td').length > 1 && getComputedStyle(r).cursor === 'pointer');
      if (tr) { tr.click(); n++; }
    });
    return n;
  }
  const tabs = () => Array.from(document.querySelectorAll('[role="tab"]')).map(txt);
  const clickTab = (i) => { document.querySelectorAll('[role="tab"]')[i].click(); return true; };
  return { openDetails, cards: () => cards().map(title), fields, setInput, openField, pickFirst, pickers, openPicker, press, errors, rows, rowAction, tabs, clickTab };
})();`;

let b;
const q = (v) => JSON.stringify(v);
const X = (expr) => b.eval(`__r.${expr}`);
const settle = async (ms = 300) => { await sleep(ms); await b.idle(500); };
const day = (n) => new Date(Date.now() + n * 86400000).toISOString().slice(0, 10);

/** A plausible value for a field, from its label. */
function valueFor(f, n) {
  const l = f.label.toLowerCase();
  // a different past day each run, so records that must be unique per date do not collide with earlier runs
  if (f.type === 'date') return /end|to\b|until|harvest|expected|due|expir/.test(l) ? day(30) : day(-1 - (Number(U) % 300));
  if (f.type === 'number') {
    if (/^(x|y)\b/.test(l)) return 0.5; // positions inside a structure
    if (/^(width|length)\b/.test(l)) return 1;
    if (/\bph\b/.test(l)) return 6.5;
    if (/latitude/.test(l)) return -1.28;
    if (/longitude/.test(l)) return 36.82;
    if (/elevation|altitude/.test(l)) return 1600;
    if (/year/.test(l)) return 2026;
    if (/month/.test(l)) return 6;
    if (/min/.test(l)) return 10;
    if (/max/.test(l)) return 30;
    if (/%|percent|humidity|moisture|efficiency|share|rate/.test(l)) return 20;
    if (/temp|°c/.test(l)) return 22;
    return 5;
  }
  if (/e-?mail/.test(l)) return `e2e${U}${n}@example.test`;
  if (/phone|tel/.test(l)) return '0700000000';
  if (/code|no\.|number|ref/.test(l)) return `E2E${U}${n}`;
  return `E2E ${f.label} ${U}`;
}

async function pickParents() {
  for (let round = 0; round < 3; round++) {
    const ps = await X('pickers()');
    if (!ps.length) return;
    await X('openPicker(0)'); await sleep(350);
    const chosen = await X('pickFirst()'); await settle(500);
    if (!chosen) return;
  }
}

const results = [];
const done = new Set();
async function testCard(page, title) {
  const r = { page, form: title, add: null, edit: null, del: null, error: null };
  try {
    const beforeRows = await X(`rows(${q(title)})`); const before = beforeRows.length;
    const fields = await X(`fields(${q(title)})`);
    let n = 0; let marker = null;
    for (const f of fields) {
      n++;
      if (f.kind === 'select') {
        await X(`openField(${q(title)}, ${f.i})`); await sleep(300);
        const v = await X('pickFirst()'); await settle(250);
        if (!v && f.required) throw new Error(`required dropdown "${f.label}" has no options`);
      } else if (!f.value || f.type === 'date') { // keep values the form fills in itself (such as USD); dates are always set
        const v = valueFor(f, n);
        if (f.type !== 'number' && f.type !== 'date' && !marker) marker = String(v);
        await X(`setInput(${q(title)}, ${f.i}, ${q(v)})`);
      }
    }
    await X(`press(${q(title)}, 'Add')`); await settle(900);
    let err = await X(`errors(${q(title)})`);
    if (err.length) throw new Error(`add refused: ${err.join(' / ')}`);
    const after = await X(`rows(${q(title)})`);
    // the new row: by the text typed into it, else the one row that was not there before
    const fresh = after.filter((t) => beforeRows.indexOf(t) < 0);
    const needle = marker && after.some((t) => t.indexOf(marker) >= 0) ? marker : (fresh.length === 1 ? fresh[0] : null);
    if (!needle && after.length <= before) throw new Error(`no new row after Add (${before} -> ${after.length} rows)`);
    r.add = 'ok';
    if (!needle) { r.edit = r.del = 'skipped (row not identifiable)'; return r; }
    if (await X(`rowAction(${q(title)}, ${q(needle)}, 'edit')`)) {
      await settle(400);
      await X(`press(${q(title)}, 'Save changes')`); await settle(900);
      err = await X(`errors(${q(title)})`);
      if (err.length) throw new Error(`edit refused: ${err.join(' / ')}`);
      r.edit = 'ok';
    } else r.edit = 'no edit button';
    if (await X(`rowAction(${q(title)}, ${q(needle)}, 'delete')`)) {
      await settle(900);
      err = await X(`errors(${q(title)})`);
      if (err.length) throw new Error(`delete refused: ${err.join(' / ')}`);
      if ((await X(`rows(${q(title)})`)).some((t) => t.indexOf(needle) >= 0)) throw new Error('row still there after delete');
      r.del = 'ok';
    } else r.del = 'no delete button';
  } catch (e) { r.error = e.message; await b.shot(path.join(OUT, `FAIL-${title.replace(/[^\w]+/g, '_')}.png`)); }
  return r;
}

(async () => {
  b = await launch({ out: OUT });
  await b.send('Page.addScriptToEvaluateOnNewDocument', { source: HELPERS + '\n' + R });
  await b.goto(BASE + '/login'); await settle();
  await b.eval(`__t.set('Username', 'admin'); __t.set('Password', ${q(process.env.ADPW)}); __t.button('Sign in')`); await settle(1500);
  for (const page of PAGES) {
    await b.goto(BASE + page); await settle(600);
    const nTabs = (await X('tabs()')).length || 1;
    for (let t = 0; t < nTabs; t++) {
      if (t > 0) { await b.goto(BASE + page); await settle(500); await X(`clickTab(${t})`); await settle(700); }
      // forms can appear only after a parent is picked or a row is opened: repeat until nothing new shows up
      for (let pass = 0; pass < 3; pass++) {
        await pickParents();
        if (pass > 0) { await X('openDetails()'); await settle(800); await pickParents(); }
        const fresh = (await X('cards()')).filter((title) => !done.has(title));
        if (!fresh.length && pass > 0) break;
        for (const title of fresh) {
          done.add(title);
          const before = b.events.length;
          const r = await testCard(page + (t ? `#tab${t}` : ''), title);
          const serious = b.events.slice(before).filter((e) => e.kind !== 'http-4xx' && !/\/tiles\//.test(e.detail));
          if (!r.error && serious.length) r.error = 'browser reported: ' + serious.map((e) => `${e.kind} ${e.detail}`).join(' | ');
          results.push(r);
          console.log(`${r.error ? 'FAIL' : 'ok  '} ${r.page} · ${title}${r.error ? ' - ' + r.error : ` (add ${r.add}, edit ${r.edit}, delete ${r.del})`}`);
        }
      }
    }
  }
  const failed = results.filter((r) => r.error).length;
  fs.writeFileSync(path.join(OUT, 'report.json'), JSON.stringify({ run: U, external: b.external, results }, null, 2));
  console.log(`\n${results.length - failed}/${results.length} forms passed, ${b.external.length} requests to other hosts -> ${OUT}`);
  b.close();
  setTimeout(() => process.exit(failed || b.external.length ? 1 : 0), 300);
})().catch((e) => { console.error('DRIVER ERROR', e); if (b) b.close(); process.exit(2); });
