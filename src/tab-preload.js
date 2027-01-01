// Runs in every web page, hidden from the page's own scripts. Only notices sign-in forms and fills them when told to.
const { ipcRenderer } = require('electron');
const shown = (e) => e.getClientRects().length > 0 && !e.disabled;
const passwordBox = () => [...document.querySelectorAll('input[type=password]')].find(shown);
function nameBox(p) {
  const all = [...(p.form || document).querySelectorAll('input')].filter((e) => shown(e) && /^(text|email|tel|)$/.test(e.getAttribute('type') || ''));
  return all.filter((e) => e.compareDocumentPosition(p) & Node.DOCUMENT_POSITION_FOLLOWING).pop();
}
let had = false, timer;
const look = () => { timer = null; const has = !!passwordBox(); if (has !== had) { had = has; ipcRenderer.send('login-form', has); } };
const used = () => { const p = passwordBox(); if (p?.value) ipcRenderer.send('login-used', { username: nameBox(p)?.value || '', password: p.value }); };
addEventListener('DOMContentLoaded', () => { look(); new MutationObserver(() => { timer ||= setTimeout(look, 400); }).observe(document, { childList: true, subtree: true, attributes: true, attributeFilter: ['type', 'style', 'class', 'hidden'] }); });
addEventListener('submit', used, true);
addEventListener('keydown', (e) => { if (e.isTrusted && e.key === 'Enter' && e.target?.type === 'password') used(); }, true);
addEventListener('click', (e) => { const b = e.target?.closest?.('button,input[type=submit],[role=button]'); if (b && b.type !== 'reset') used(); }, true);
ipcRenderer.on('fill-login', (_, { origin, username, password }) => {
  const p = passwordBox(); if (location.origin !== origin || !p) return;
  const set = (e, v) => { Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, 'value').set.call(e, v); e.dispatchEvent(new Event('input', { bubbles: true })); e.dispatchEvent(new Event('change', { bubbles: true })); };
  const n = nameBox(p); if (n && username) set(n, username); set(p, password); p.focus();
});
