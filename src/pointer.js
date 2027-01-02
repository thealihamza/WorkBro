// Shows on the page what an AI agent is doing: a pointer with the agent's name, a ring around what it is about to use, and a ripple on each click.
// It lives in the same isolated world as page.js, ignores the mouse, and is only a picture: nothing depends on it.
const WORLD = 1007;
const drawing = `
globalThis.__wbp ||= (() => {
  let host, root, arrow, tag, ring, sweep, ripple, x, y;
  const css = ':host{--c:#4f7a5b}*{box-sizing:border-box}div,svg{position:fixed;left:0;top:0;pointer-events:none}'
    + '.p{transition:transform var(--t) cubic-bezier(.3,.7,.2,1);z-index:3}.p svg{position:absolute;width:26px;height:26px;filter:drop-shadow(0 2px 4px #0006)}path{fill:var(--c);stroke:#fff;stroke-width:1.6;stroke-linejoin:round}'
    + '.l{position:absolute;left:20px;top:22px;width:max-content;max-width:280px;padding:4px 10px;border-radius:9px;background:var(--c);color:#fff;font:600 12px/1.4 "Segoe UI",system-ui,sans-serif;box-shadow:0 2px 10px #0004;overflow:hidden;text-overflow:ellipsis;white-space:nowrap}.left .l{left:auto;right:2px}.up .l{top:auto;bottom:6px}'
    + '.r{border:2.5px solid var(--c);border-radius:9px;box-shadow:0 0 0 4px color-mix(in srgb,var(--c) 28%,transparent);opacity:0;transition:opacity .18s;z-index:2}.r.on{opacity:1}'
    + '.o{width:44px;height:44px;margin:-22px;border-radius:50%;background:var(--c);opacity:0;z-index:1}.s{width:100%;height:90px;opacity:0;background:linear-gradient(transparent,color-mix(in srgb,var(--c) 26%,transparent),transparent)}';
  const el = (c) => { const d = document.createElement('div'); d.className = c; root.append(d); return d; };
  function make() {
    host = document.createElement('div'); host.setAttribute('aria-hidden', 'true'); host.setAttribute('popover', 'manual');
    for (const [k, v] of Object.entries({ all: 'initial', position: 'fixed', inset: '0', width: '100vw', height: '100vh', margin: '0', padding: '0', border: '0', background: 'none', overflow: 'hidden', 'pointer-events': 'none', 'z-index': '2147483647' })) host.style.setProperty(k, v, 'important');
    root = host.attachShadow({ mode: 'closed' }); const sheet = new CSSStyleSheet(); sheet.replaceSync(css); root.adoptedStyleSheets = [sheet];
    sweep = el('s'); ripple = el('o'); ring = el('r'); arrow = el('p'); const ns = 'http://www.w3.org/2000/svg', s = document.createElementNS(ns, 'svg'), p = document.createElementNS(ns, 'path');
    s.setAttribute('viewBox', '0 0 24 24'); p.setAttribute('d', 'M2 2 9 21l3.2-7.8L20 10z'); s.append(p); arrow.append(s); tag = document.createElement('div'); tag.className = 'l'; arrow.append(tag);
  }
  const clear = () => { host?.remove(); host = null; };
  addEventListener('pagehide', clear); // a page kept for the Back button must not come back with an old pointer
  return {
    show(o) {
      if (!host) { make(); x = o.from?.x ?? innerWidth / 2; y = o.from?.y ?? innerHeight / 2; arrow.style.transform = 'translate(' + x + 'px,' + y + 'px)'; }
      if (!host.isConnected) document.documentElement.append(host);
      try { host.matches(':popover-open') && host.hidePopover(); host.showPopover(); } catch {} // above dialogs that opened in the meantime
      host.style.setProperty('--c', o.color); host.style.setProperty('--t', o.glide ? '.42s' : '0s'); tag.textContent = o.text; arrow.getBoundingClientRect();
      if (o.at) { x = o.at.x + o.at.w / 2; y = o.at.y + o.at.h / 2; } x = Math.min(innerWidth - 8, Math.max(4, x)); y = Math.min(innerHeight - 8, Math.max(4, y));
      arrow.classList.toggle('left', x > innerWidth - 310); arrow.classList.toggle('up', y > innerHeight - 64); arrow.style.transform = 'translate(' + x + 'px,' + y + 'px)';
      ring.classList.toggle('on', !!o.at); if (o.at) Object.assign(ring.style, { left: o.at.x - 5 + 'px', top: o.at.y - 5 + 'px', width: o.at.w + 10 + 'px', height: o.at.h + 10 + 'px' });
      if (o.sweep && o.glide) sweep.animate([{ transform: 'translateY(-90px)', opacity: 1 }, { transform: 'translateY(100vh)', opacity: 1 }], { duration: 1100, easing: 'ease-in-out' });
      if (o.tap) { Object.assign(ripple.style, { left: x + 'px', top: y + 'px' }); ripple.animate([{ transform: 'scale(.3)', opacity: .7 }, { transform: 'scale(1.7)', opacity: 0 }], { duration: 520, easing: 'ease-out' }); }
      return { x, y };
    },
    rest(name) { if (host) { tag.textContent = name; ring.classList.remove('on'); } return true; },
    hide(on) { if (host) host.style.setProperty('visibility', on ? 'hidden' : 'visible', 'important'); return true; },
    clear() { clear(); return true; },
    about() { return host?.isConnected ? { text: tag.textContent, x, y, ring: ring.classList.contains('on') } : null; }
  };
})();`;
// A picture must never hold up or break the real work.
async function pointer(wc, method, arg) {
  if (!wc || wc.isDestroyed()) return null; let t;
  const work = wc.executeJavaScriptInIsolatedWorld(WORLD, [{ code: `${method === 'show' ? drawing : ''}\n(() => { try { return globalThis.__wbp ? __wbp.${method}(${JSON.stringify(arg ?? null)}) : null; } catch { return null; } })()` }]).catch(() => null);
  const r = await Promise.race([work, new Promise((ok) => { t = setTimeout(() => ok(null), 1000); })]); clearTimeout(t); return r;
}
module.exports = { pointer };
