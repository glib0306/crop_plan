/* Injected into every page by forms.js: find MUI fields by their visible label, as a person would, and use them. */
module.exports = `window.__t = (() => {
  const norm = (s) => (s || '').replace(/\\s+/g, ' ').replace(/\\s*\\*\\s*$/, '').trim().toLowerCase();
  const vis = (el) => !!el && el.getClientRects().length > 0 && getComputedStyle(el).visibility !== 'hidden';
  const scope = () => { const d = Array.from(document.querySelectorAll('[role="dialog"]')).filter(vis); return d.length ? d[d.length - 1] : document; };
  function control(label, nth) {
    const s = scope(); const found = [];
    Array.from(s.querySelectorAll('label')).filter((l) => vis(l) && norm(l.textContent) === norm(label)).forEach((l) => {
      const fc = l.closest('.MuiFormControl-root') || l.parentElement;
      const sel = fc.querySelector('[aria-haspopup="listbox"]');
      if (sel) { found.push({ kind: 'select', el: sel }); return; }
      const inp = fc.querySelector('input:not([type=hidden]), textarea:not([aria-hidden])');
      if (inp && inp.type === 'checkbox') { found.push({ kind: 'check', el: inp }); return; }
      if (inp) found.push({ kind: 'input', el: inp });
    });
    Array.from(s.querySelectorAll('.MuiFormControlLabel-root')).filter((l) => vis(l) && norm(l.textContent) === norm(label))
      .forEach((l) => found.push({ kind: 'check', el: l.querySelector('input') }));
    Array.from(s.querySelectorAll('input, textarea')).filter((i) => vis(i) && i.placeholder && norm(i.placeholder) === norm(label))
      .forEach((i) => found.push({ kind: 'input', el: i }));
    return found[nth || 0] || null;
  }
  function need(label, nth, kind) {
    const c = control(label, nth);
    if (!c) throw new Error('no field "' + label + '"');
    if (kind && c.kind !== kind) throw new Error('field "' + label + '" is a ' + c.kind + ', not a ' + kind);
    return c;
  }
  function set(label, value, nth) {
    const c = need(label, nth, 'input');
    const proto = c.el.tagName === 'TEXTAREA' ? HTMLTextAreaElement.prototype : HTMLInputElement.prototype;
    c.el.focus();
    Object.getOwnPropertyDescriptor(proto, 'value').set.call(c.el, String(value));
    c.el.dispatchEvent(new Event('input', { bubbles: true }));
    c.el.dispatchEvent(new Event('change', { bubbles: true }));
    c.el.blur();
    return c.el.value;
  }
  function open(label, nth) { const c = need(label, nth, 'select'); c.el.dispatchEvent(new MouseEvent('mousedown', { bubbles: true, button: 0 })); return true; }
  const opts = () => Array.from(document.querySelectorAll('[role="listbox"] [role="option"]'));
  function options() { return opts().map((o) => o.textContent.trim()); }
  function pick(text) {
    const os = opts();
    const o = os.find((x) => norm(x.textContent) === norm(text)) || os.find((x) => norm(x.textContent).indexOf(norm(text)) >= 0);
    if (!o) { const list = os.map((x) => x.textContent.trim()).join(', '); document.dispatchEvent(new KeyboardEvent('keydown', { key: 'Escape', bubbles: true })); throw new Error('no option "' + text + '" in [' + list + ']'); }
    o.click(); return o.textContent.trim();
  }
  function check(label, on) { const c = need(label, 0, 'check'); if (c.el.checked !== (on !== false)) c.el.click(); return c.el.checked; }
  function button(text, nth) {
    const bs = Array.from(scope().querySelectorAll('button, [role="button"], a')).filter(vis);
    const m = bs.filter((b) => norm(b.innerText) === norm(text) || norm(b.getAttribute('aria-label')) === norm(text) || norm(b.getAttribute('title')) === norm(text));
    const b = m[nth || 0] || bs.filter((x) => norm(x.innerText).indexOf(norm(text)) === 0)[nth || 0];
    if (!b) throw new Error('no button "' + text + '"');
    if (b.disabled || b.getAttribute('aria-disabled') === 'true') throw new Error('button "' + text + '" is disabled');
    b.click(); return b.innerText.trim();
  }
  function clickText(text) {
    const el = Array.from(scope().querySelectorAll('td, li, span, p, div')).filter((e) => vis(e) && e.children.length === 0 && norm(e.textContent) === norm(text))[0];
    if (!el) throw new Error('no element with text "' + text + '"');
    (el.closest('tr') || el).click(); return true;
  }
  function tab(name) { const t = Array.from(document.querySelectorAll('[role="tab"]')).find((x) => norm(x.innerText) === norm(name)); if (!t) throw new Error('no tab "' + name + '"'); t.click(); return true; }
  function fields() {
    const s = scope();
    return {
      dialog: s !== document,
      labels: Array.from(s.querySelectorAll('label')).filter(vis).map((l) => { const c = control(l.textContent); return norm(l.textContent) + (c ? ' [' + c.kind + ']' : ''); }),
      placeholders: Array.from(s.querySelectorAll('input, textarea')).filter((i) => vis(i) && i.placeholder).map((i) => i.placeholder),
      buttons: Array.from(s.querySelectorAll('button')).filter(vis).map((b) => b.innerText.trim() || b.getAttribute('aria-label') || b.getAttribute('title')).filter(Boolean),
    };
  }
  function alerts() {
    const t = (sel) => Array.from(document.querySelectorAll(sel)).filter(vis).map((e) => e.innerText.trim());
    return { error: t('[class*="MuiAlert-"][class*="Error"]'), success: t('[class*="MuiAlert-"][class*="Success"]'), helper: t('.Mui-error.MuiFormHelperText-root') };
  }
  function has(text) { return document.body.innerText.indexOf(text) >= 0; }
  return { control: (l, n) => { const c = control(l, n); return c && c.kind; }, set, open, options, pick, check, button, clickText, tab, fields, alerts, has };
})();`;
