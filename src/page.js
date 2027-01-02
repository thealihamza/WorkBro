// Code that runs inside a web page, in an isolated world the page's own scripts can't see.
const helpers = `
globalThis.__wb ||= (() => {
  const nonce = Math.random().toString(36).slice(2, 6); let n = 0;
  const byRef = new Map(), refOf = new WeakMap();
  const clean = (s) => (s || '').replace(/\\s+/g, ' ').trim().slice(0, 120);
  const SEL = 'a[href],button,input:not([type=hidden]),textarea,select,summary,[role=button],[role=link],[role=tab],[role=menuitem],[role=checkbox],[role=option],[role=textbox],[contenteditable=""],[contenteditable=true]';
  const secret = (e) => e.type === 'password' || /^(cc-|one-time-code|current-password|new-password)/.test(e.autocomplete || '');
  const label = (e) => clean(e.getAttribute('aria-label') || (e.labels && e.labels[0] && e.labels[0].innerText) ||
    (/^(submit|button|reset)$/.test(e.type) && e.tagName === 'INPUT' ? e.value : '') || e.innerText || e.placeholder || e.title || e.alt ||
    (e.querySelector && e.querySelector('img[alt]') || {}).alt || e.name);
  const visible = (e) => { const r = e.getBoundingClientRect(), s = getComputedStyle(e); return r.width > 0 && r.height > 0 && s.visibility !== 'hidden'; };
  const isSearch = (e) => { const f = e.form; const q = (x) => x && (x.type === 'search' || /^(searchbox|combobox)$/.test(x.getAttribute('role') || '') || /^(q|query|search|s)$/i.test(x.name || ''));
    return !!(q(e) || (f && (f.getAttribute('role') === 'search' || [...f.elements].some(q)))); };
  const info = (e) => ({ tag: e.tagName.toLowerCase(), type: e.type || undefined, label: label(e), secret: secret(e),
    submits: !!(e.form && (e.type === 'submit' || e.type === 'image')), search: isSearch(e) });
  const get = (ref) => { const w = byRef.get(ref), e = w && w.deref(); if (!e || !e.isConnected) throw new Error('That element is no longer on the page. Call read_page again.'); return e; };
  return {
    read() {
      const elements = [];
      for (const e of document.querySelectorAll(SEL)) {
        if (elements.length >= 400) break;
        if (!visible(e)) continue;
        let ref = refOf.get(e); if (!ref) { ref = nonce + (++n); refOf.set(e, ref); byRef.set(ref, new WeakRef(e)); }
        const i = info(e), o = { ref, tag: i.tag, label: i.label };
        if (i.tag === 'a') o.href = e.href.slice(0, 300);
        if (i.tag === 'input' || i.tag === 'textarea' || i.tag === 'select') { o.type = i.type; o.value = i.secret ? '(hidden)' : clean(e.value); }
        if (e.type === 'checkbox' || e.type === 'radio') o.checked = e.checked;
        elements.push(o);
      }
      return { url: location.href, title: document.title, text: document.body ? document.body.innerText : '', elements };
    },
    scroll(d) { const big = [document.scrollingElement, ...document.querySelectorAll('main,[role=main],[role=feed],div')].find((e) => e && e.clientHeight > innerHeight * 0.5 && e.scrollHeight > e.clientHeight + 50 && (e === document.scrollingElement || /auto|scroll/.test(getComputedStyle(e).overflowY))) || document.scrollingElement;
      big.scrollBy(0, d * innerHeight * 0.85); return { at: Math.round(big.scrollTop), of: big.scrollHeight - big.clientHeight }; },
    unsaved() {
      const box = (e) => !e.readOnly && !e.disabled && e.value && e.value !== e.defaultValue && !/^(hidden|submit|button|reset|checkbox|radio|search|image)$/.test(e.type);
      return [...document.querySelectorAll('input,textarea')].some(box) || [...document.querySelectorAll('[contenteditable=""],[contenteditable=true]')].some((e) => e.innerText.trim());
    },
    spot(ref) { // where it is on screen, after bringing it into view
      const e = get(ref); e.scrollIntoView({ block: 'center', behavior: 'instant' }); const r = e.getBoundingClientRect(), x = Math.max(0, r.x), y = Math.max(0, r.y);
      return { x, y, w: Math.min(innerWidth, r.right) - x, h: Math.min(innerHeight, r.bottom) - y };
    },
    describe(ref) { return { ...info(get(ref)), url: location.href }; },
    click(ref, want) {
      const e = get(ref);
      if (label(e) !== want.label || location.href !== want.url) throw new Error('The page changed before the click. Call read_page again.');
      e.scrollIntoView({ block: 'center' }); e.focus && e.focus(); e.click(); return true;
    },
    type(ref, text, submit, want) {
      const e = get(ref);
      if (location.href !== want.url) throw new Error('The page changed before typing. Call read_page again.');
      if (secret(e)) throw new Error('Agents cannot type into password, card or code fields.');
      e.scrollIntoView({ block: 'center' }); e.focus();
      if (e.tagName === 'SELECT') {
        const o = [...e.options].find((o) => o.text.trim() === text || o.value === text); if (!o) throw new Error('No such option.');
        e.value = o.value; e.dispatchEvent(new Event('input', { bubbles: true })); e.dispatchEvent(new Event('change', { bubbles: true }));
      } else if (e.isContentEditable) {
        getSelection().selectAllChildren(e); document.execCommand('insertText', false, text);
      } else if (e.tagName === 'INPUT' || e.tagName === 'TEXTAREA') {
        Object.getOwnPropertyDescriptor(e.tagName === 'INPUT' ? HTMLInputElement.prototype : HTMLTextAreaElement.prototype, 'value').set.call(e, text);
        e.dispatchEvent(new InputEvent('input', { bubbles: true, data: text, inputType: 'insertText' })); e.dispatchEvent(new Event('change', { bubbles: true }));
      } else throw new Error('That element does not accept text.');
      if (submit) {
        const k = { key: 'Enter', code: 'Enter', keyCode: 13, which: 13, bubbles: true, cancelable: true };
        const go = e.dispatchEvent(new KeyboardEvent('keydown', k)); e.dispatchEvent(new KeyboardEvent('keyup', k));
        if (go && e.form) e.form.requestSubmit();
      }
      return true;
    }
  };
})();`;

const WORLD = 1007;
async function inPage(wc, method, ...args) {
  // Errors are returned as data, because Electron drops their message otherwise.
  const code = `${helpers}\n(() => { try { return { ok: __wb.${method}(...${JSON.stringify(args)}) }; } catch (e) { return { error: e.message }; } })()`;
  const r = await wc.executeJavaScriptInIsolatedWorld(WORLD, [{ code }]);
  if (!r || r.error) throw new Error(r?.error || 'The page did not respond.');
  return r.ok;
}
module.exports = { inPage };
