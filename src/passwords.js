// Saved logins, separate for each workspace. Encrypted by Windows for the signed-in Windows user. Agents have no tool that reaches these.
const { safeStorage, clipboard } = require('electron');
const { id } = require('./store');
const okOrigin = (u) => { try { const x = new URL(u); return x.protocol === 'https:' || /^(localhost|127\.0\.0\.1)$/.test(x.hostname) ? x.origin : null; } catch { return null; } };

function csv(text) {
  const rows = [[]]; let cell = '', q = false;
  for (let i = 0; i < text.length; i++) {
    const c = text[i];
    if (q) { if (c === '"' && text[i + 1] === '"') { cell += '"'; i++; } else if (c === '"') q = false; else cell += c; }
    else if (c === '"') q = true; else if (c === ',') { rows.at(-1).push(cell); cell = ''; }
    else if (c === '\n') { rows.at(-1).push(cell.replace(/\r$/, '')); cell = ''; rows.push([]); } else cell += c;
  }
  rows.at(-1).push(cell); return rows;
}
class Passwords {
  constructor(store) { this.store = store; this.all = store.load('passwords.json', []); this.offers = new Map(); }
  save() { this.store.queue('passwords.json', () => this.all); }
  get available() { return safeStorage.isEncryptionAvailable(); }
  open(e) { return safeStorage.decryptString(Buffer.from(e.secret, 'base64')); }
  list(ws) { return this.all.filter((e) => e.ws === ws).map(({ id, origin, username }) => ({ id, origin, username })).sort((a, b) => a.origin.localeCompare(b.origin)); }
  matches(ws, url) { const o = okOrigin(url); return o ? this.list(ws).filter((e) => e.origin === o) : []; }
  put(ws, url, username, password) {
    const origin = okOrigin(url);
    if (!this.available) throw new Error('Windows encryption is not available, so passwords cannot be stored safely.');
    if (!origin) throw new Error('Passwords can only be saved for https websites.'); if (!password) throw new Error('Enter a password.');
    const secret = safeStorage.encryptString(password).toString('base64'), old = this.all.find((e) => e.ws === ws && e.origin === origin && e.username === username);
    if (old) old.secret = secret; else this.all.push({ id: id('pw'), ws, origin, username, secret }); this.save();
  }
  remove(pid) { this.all = this.all.filter((e) => e.id !== pid); this.save(); }
  dropWorkspace(ws) { this.all = this.all.filter((e) => e.ws !== ws); this.save(); }
  show(pid) { const e = this.all.find((e) => e.id === pid); return e ? this.open(e) : ''; }
  copy(pid) { const p = this.show(pid); if (!p) return; clipboard.writeText(p); setTimeout(() => { if (clipboard.readText() === p) clipboard.clear(); }, 60000); }
  importCsv(ws, text) {
    const [head, ...rows] = csv(text.replace(/^\uFEFF/, '')), at = (n) => head.findIndex((h) => h.trim().toLowerCase() === n), u = at('url'), n = at('username'), p = at('password');
    if (u < 0 || p < 0) throw new Error('This file needs url, username and password columns, like an export from Edge or Chrome.');
    let count = 0; for (const r of rows) { try { this.put(ws, r[u], r[n] || '', r[p]); count++; } catch (e) { if (!this.available) throw e; } } return count;
  }
  // A page just used a login: offer to save it unless it is already saved.
  offer(ws, url, username, password) {
    const origin = okOrigin(url); if (!origin || !this.available || typeof password !== 'string' || password.length > 500) return false;
    const same = this.all.filter((e) => e.ws === ws && e.origin === origin);
    if (same.some((e) => (e.username === username || !username) && this.open(e) === password)) return false;
    this.offers.set(ws, { ws, origin, username: String(username).slice(0, 200), password, update: same.some((e) => e.username === username), until: Date.now() + 180000 }); return true;
  }
  offerFor(ws) { const o = this.offers.get(ws); if (o && o.until < Date.now()) { this.offers.delete(ws); return null; } return o ? { origin: o.origin, username: o.username, update: o.update } : null; }
  answer(ws, yes, username) { const o = this.offers.get(ws); this.offers.delete(ws); if (o && yes) this.put(ws, o.origin, String(username ?? o.username), o.password); }
}
module.exports = { Passwords, okOrigin };
