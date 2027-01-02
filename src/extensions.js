// Chrome extensions, switched on or off per workspace. Electron supports only part of Chrome's extension system.
const { ElectronChromeExtensions } = require('electron-chrome-extensions');
const { download } = require('./crx');
const { app, dialog, nativeImage } = require('electron');
const fs = require('fs'), path = require('path');
const LIMITED = { sidePanel: 'side panel', debugger: 'browser control', identity: 'Google sign-in', nativeMessaging: 'links to desktop apps', proxy: 'proxy settings', declarativeNetRequest: 'built-in blocking rules', tabCapture: 'tab recording', desktopCapture: 'screen recording', tabGroups: 'tab groups', downloads: 'downloads', bookmarks: 'bookmarks', history: 'history' };
const storeId = (s) => String(s).trim().match(/(?:^|\/)([a-p]{32})(?:[/?#]|$)/)?.[1];

class Extensions {
  constructor(store, { sessionFor, hooks, changed }) { Object.assign(this, { store, sessionFor, hooks, changed }); this.dir = path.join(store.dir, 'extensions'); this.hosts = new Map(); this.icons = new Map(); }
  get all() { return this.store.state.extensions; }
  manifest(p) { return JSON.parse(fs.readFileSync(path.join(p, 'manifest.json'), 'utf8').replace(/^\uFEFF/, '')); }
  text(p, m, v) { // names are often "__MSG_appName__", pointing at a language file
    const k = /^__MSG_(.+)__$/.exec(v || '')?.[1]; if (!k) return v || '';
    for (const l of ['en', 'en_US', 'en_GB', m.default_locale]) try { const f = JSON.parse(fs.readFileSync(path.join(p, '_locales', l, 'messages.json'), 'utf8').replace(/^\uFEFF/, '')), hit = Object.keys(f).find((x) => x.toLowerCase() === k.toLowerCase()); if (hit) return f[hit].message; } catch {}
    return v;
  }
  icon(x) {
    if (!this.icons.has(x.path)) try { const i = this.manifest(x.path).icons || {}, f = path.resolve(x.path, '.' + path.sep + i[Object.keys(i).sort((a, b) => b - a)[0]]); const img = f.startsWith(path.resolve(x.path) + path.sep) ? nativeImage.createFromPath(f) : null; this.icons.set(x.path, img && !img.isEmpty() ? img.resize({ width: 32, quality: 'best' }).toDataURL() : null); } catch { this.icons.set(x.path, null); }
    return this.icons.get(x.path);
  }
  list() { return this.all.map((x) => ({ ...x, icon: this.icon(x), failed: this.failed?.[x.id] })); }
  host(ws) { return this.hosts.get(ws); }
  // Starts a workspace's extensions the first time the workspace is used, not when WorkBro opens.
  attach(ws) { this.started ||= new Map(); if (!this.started.has(ws)) this.started.set(ws, this.begin(ws)); return this.started.get(ws); }
  async begin(ws) {
    const s = this.sessionFor(ws);
    this.hosts.set(ws, new ElectronChromeExtensions({ session: s, ...this.hooks(ws) }));
    for (const x of this.all) if (x.on.includes(ws)) await this.load(x, s);
  }
  async load(x, s) {
    this.failed ||= {};
    try { const e = await s.extensions.loadExtension(x.path); x.id = e.id; delete this.failed[x.id]; if (e.manifest.background?.service_worker) await s.serviceWorkers.startWorkerForScope(`chrome-extension://${e.id}`).catch(() => {}); }
    catch (err) { this.failed[x.id] = err.message; }
  }
  async toggle(xid, ws, on) {
    const x = this.all.find((x) => x.id === xid), s = this.sessionFor(ws); if (!x) return;
    x.on = x.on.filter((w) => w !== ws); if (on) { const live = this.hosts.has(ws); x.on.push(ws); if (live) await this.load(x, s); } else if (this.hosts.has(ws)) s.extensions.removeExtension(xid);
    this.changed();
  }
  async approve(win, p, ws, name) {
    const m = this.manifest(p), hosts = [...(m.host_permissions || []), ...(m.permissions || []).filter((x) => /:\/\/|<all/.test(x)), ...(m.content_scripts || []).flatMap((c) => c.matches || [])];
    const broad = hosts.some((h) => /^(<all_urls>|\*:\/\/\*\/|https?:\/\/\*\/)/.test(h)), perms = [...new Set([...(m.permissions || []), ...(m.side_panel ? ['sidePanel'] : [])])], weak = perms.filter((x) => LIMITED[x]).map((x) => LIMITED[x]);
    const r = await dialog.showMessageBox(win, { type: 'question', message: `Add "${this.text(p, m, m.name)}" to ${name}?`, buttons: ['Add extension', 'Cancel'], defaultId: 1, cancelId: 1,
      detail: [broad ? 'It can read and change your data on every website you open in this workspace.' : hosts.length ? 'It can read and change your data on: ' + [...new Set(hosts)].slice(0, 6).join(', ') : 'It does not ask for access to websites.',
        perms.filter((x) => !/:\/\/|<all/.test(x)).length ? 'Permissions: ' + perms.filter((x) => !/:\/\/|<all/.test(x)).join(', ') : '', weak.length ? `It may not work fully. WorkBro has limited or no support for: ${weak.join(', ')}.` : ''].filter(Boolean).join('\n\n') });
    return r.response === 0;
  }
  async add(win, ws, name, p, source) {
    if (!(await this.approve(win, p, ws, name))) return false;
    await this.attach(ws); const s = this.sessionFor(ws), m = this.manifest(p), e = await s.extensions.loadExtension(p);
    const old = this.all.find((x) => x.id === e.id), x = old || { id: e.id, on: [] };
    Object.assign(x, { name: this.text(p, m, m.name), description: this.text(p, m, m.description).slice(0, 300), version: m.version, path: p, source }); if (!x.on.includes(ws)) x.on.push(ws); if (!old) this.all.push(x);
    if (e.manifest.background?.service_worker) await s.serviceWorkers.startWorkerForScope(`chrome-extension://${e.id}`).catch(() => {});
    this.icons.delete(p); this.changed(); return true;
  }
  async install(win, ws, name, link) {
    const xid = storeId(link); if (!xid) throw new Error('Paste a Chrome Web Store link, or the 32-letter extension ID.');
    if (this.all.some((x) => x.id === xid)) { await this.toggle(xid, ws, true); return true; }
    const folder = path.join(this.dir, xid);
    let p; try { p = await download(xid, folder); } catch (e) { throw new Error(`Could not download this extension (${e.message}).`); }
    const ok = await this.add(win, ws, name, p, 'store'); if (!ok) fs.rmSync(folder, { recursive: true, force: true }); return ok;
  }
  async remove(xid) {
    const x = this.all.find((x) => x.id === xid); if (!x) return;
    for (const ws of x.on) if (this.hosts.has(ws)) this.sessionFor(ws).extensions.removeExtension(xid);
    this.store.state.extensions = this.all.filter((y) => y !== x); if (x.source === 'store') fs.rmSync(path.join(this.dir, xid), { recursive: true, force: true }); this.changed();
  }
  press(xid, ws, wc, rect) { this.host(ws)?.api.browserAction.activate({ type: 'frame' }, { eventType: 'click', extensionId: xid, tabId: wc.id, anchorRect: rect, alignment: 'left' }); }
  optionsUrl(xid) { const x = this.all.find((x) => x.id === xid); if (!x) return; const m = this.manifest(x.path), p = m.options_ui?.page || m.options_page; return p && `chrome-extension://${xid}/${p.replace(/^\//, '')}`; }
}
module.exports = { Extensions, storeId };
