const { app, BrowserWindow, WebContentsView, Menu, ipcMain, session, dialog, clipboard, nativeTheme, nativeImage, systemPreferences, safeStorage, net } = require('electron');
const os = require('os'), fs = require('fs'), path = require('path'), crypto = require('crypto');
const { Store, id, sha } = require('./store');
const { createApi } = require('./server');
const { LEVELS, levelFor, safeUrl } = require('./access');
const { Passwords } = require('./passwords');
const { Downloads } = require('./downloads');
const { inPage } = require('./page');
const { Chat } = require('./chat');
const { pointer } = require('./pointer');
const { forChat } = require('./mcp-tools');
const { Marks, fromHtml } = require('./marks');
const importer = require('./importer');
const { Remote } = require('./remote');
const { Updater } = require('./updater');
const { Extensions, storeId } = require('./extensions');

const PORT = Number(process.env.WORKBRO_PORT || 47821);
const SIDEBAR = 268, RAIL = 50, GAP = 8;
const COLORS = ['#4f7a5b', '#3f6c9c', '#a8623a', '#7a5a96', '#a24b5e', '#3d7f83', '#8a7432', '#b5533c', '#5661a8', '#5f6b66'];

if (!app.requestSingleInstanceLock()) app.quit();
app.on('second-instance', () => { if (win) { win.restore(); win.focus(); } });

const SEARCH = { google: 'https://www.google.com/search?q=', bing: 'https://www.bing.com/search?q=', duckduckgo: 'https://duckduckgo.com/?q=', brave: 'https://search.brave.com/search?q=', ecosia: 'https://www.ecosia.org/search?q=' };

let chat, marks, passwords, downloads, extensions, updater, remote, api, topHeight = 86, assistant = null, assistantUsed = 0, assistantUrl = 'https://claude.ai/new', find = null, note = null;
const loginForms = new Set();
let win, store, panel = false, serverError = null;
const views = new Map();      // tabId -> WebContentsView
const loading = new Set(), icons = new Map(), errors = new Map(), agentSeen = new Map(), busyTabs = new Map();
const approvals = new Map();

const S = () => store.state;
const wsOf = (wid) => S().workspaces.find((w) => w.id === wid);
const findTab = (tid) => { for (const w of S().workspaces) { const t = w.tabs.find((t) => t.id === tid); if (t) return { w, t }; } return {}; };
const current = () => { const w = wsOf(S().activeWorkspace); return { w, t: w?.tabs.find((t) => t.id === w.activeTab) }; };

// ---------- Telling the sidebar what changed ----------
let queued = null, lastSent = '';
function changed(save = true) { if (save) store.save(); queued ||= setTimeout(push, 30); } // many small changes become one message
function push() {
  clearTimeout(queued); queued = null; if (!win || win.isDestroyed()) return;
  const state = snapshot(), text = JSON.stringify(state); if (text !== lastSent) { lastSent = text; win.webContents.send('state', state); }
}
function snapshot(all) { // long lists are sent only while their page is open
  const { t } = current(), nav = t && views.get(t.id)?.webContents.navigationHistory;
  return {
    workspaces: S().workspaces.map((w) => ({ ...w, bookmarks: w.bookmarks.length, tabs: w.tabs.map((t) => ({ ...t, icon: icons.get(t.id), error: errors.get(t.id), loading: loading.has(t.id), agent: busyTabs.get(t.id)?.by, asleep: !!t.url && !views.has(t.id) })) })),
    bar: { rev: marks.rev, look: marks.look, mode: S().settings.marksBar }, colors: COLORS, activeWorkspace: S().activeWorkspace, compact: S().compact, assistantMode: S().assistantMode, helper: helper() ? { id: helper().id, access: levelFor(helper(), { wsId: S().activeWorkspace }) } : null, assistant: S().assistant ? assistantWidth() : 0, remote: remote.state, canBack: !!nav?.canGoBack(), canForward: !!nav?.canGoForward(),
    agents: S().agents.map(({ keyHash, ...a }) => a), activity: all || panel === 'activity' ? store.activity.slice(0, 200) : [], motion: motion(),
    ...pageExtras(t), note, settings: { ...S().settings, downloadDir: downloads.dir() }, extensions: extensions.list(), downloads: all || panel === 'downloads' ? downloads.all.slice(0, 100) : [], version: app.getVersion(), update: updater.state,
    approvals: [...approvals.values()].map(({ id, agent, what }) => ({ id, agent, what })), serverError, port: PORT
  };
}

function pageExtras(t) {
  const w = current().w, v = t && views.get(t.id);
  return {
    bookmarked: !!t?.url && w.bookmarks.some((b) => b.url === t.url), find: find && find.tab === t?.id ? { text: find.text, at: find.at, count: find.count } : null, zoom: v ? Math.round(v.webContents.getZoomFactor() * 100) : 100,
    storeItem: inStore(t?.url) ? { id: storeId(t.url), on: !!S().extensions.find((x) => x.id === storeId(t.url))?.on.includes(w.id) } : null,
    logins: t && loginForms.has(t.id) ? passwords.matches(w.id, t.url) : [], loginOffer: passwords.offerFor(w.id)
  };
}
let noteTimer;
function notice(text, open) { note = { text, open }; clearTimeout(noteTimer); noteTimer = setTimeout(() => { note = null; changed(false); }, 7000); changed(false); }

// ---------- Workspaces: each one has its own storage partition ----------
const ready = new Set();
function sessionFor(wid) {
  const s = session.fromPartition('persist:' + wid);
  if (!ready.has(wid)) {
    ready.add(wid); downloads.attach(s, wid);
    const quiet = new Set(['fullscreen', 'clipboard-sanitized-write', 'pointerLock']), asked = new Map();
    const NAMES = { media: 'use your camera or microphone', geolocation: 'know your location', notifications: 'show notifications', 'clipboard-read': 'read your clipboard', 'display-capture': 'share your screen' };
    s.setPermissionCheckHandler((wc, p, origin) => quiet.has(p) || asked.get(origin.replace(/\/$/, '') + p) === true);
    s.setPermissionRequestHandler(async (wc, p, done, d) => {
      if (quiet.has(p)) return done(true);
      if (!NAMES[p]) return done(false);
      let origin; try { origin = new URL(d.requestingUrl || wc.getURL()).origin; } catch { return done(false); }
      if (!asked.has(origin + p)) {
        const r = await dialog.showMessageBox(win, { message: `${origin} wants to ${NAMES[p]}.`, detail: `Workspace: ${wsOf(wid)?.name}`, buttons: ['Allow', 'Block'], defaultId: 1, cancelId: 1 });
        asked.set(origin + p, r.response === 0); if (p === 'notifications' && !r.response) notifies.add(wid + origin);
      }
      if (p === 'media' && asked.get(origin + p)) calls.add(wc.id);
      done(asked.get(origin + p));
    });
  }
  return s;
}
const browser = {
  createWorkspace(name) {
    const w = store.newWorkspace(name, COLORS[S().workspaces.length % COLORS.length]);
    S().workspaces.push(w); changed(); return w;
  },
  renameWorkspace(wid, name) { const w = wsOf(wid); if (w && name.trim()) { w.name = name.trim(); changed(); } },
  async deleteWorkspace(wid) {
    const w = wsOf(wid); if (!w) return;
    if (S().workspaces.length === 1) throw new Error('The last workspace cannot be deleted.');
    for (const t of [...w.tabs]) dropView(t.id);
    S().workspaces = S().workspaces.filter((x) => x !== w);
    for (const a of S().agents) { delete a.grants.workspaces[wid]; for (const t of w.tabs) delete a.grants.tabs[t.id]; }
    if (S().activeWorkspace === wid) S().activeWorkspace = S().workspaces[0].id;
    store.dropHistory(wid); passwords.dropWorkspace(wid); marks.dropWorkspace(wid); downloads.dropWorkspace(wid);
    for (const x of S().extensions) if (x.on.includes(wid)) { if (extensions.host(wid)) sessionFor(wid).extensions.removeExtension(x.id); x.on = x.on.filter((i) => i !== wid); }
    show(); changed();
    const s = sessionFor(wid); await s.clearStorageData(); await s.clearCache(); await s.clearAuthCache();
  },
  openTab(wid, url = '', { focus = true } = {}) {
    const w = wsOf(wid), t = { id: id('tab'), url, title: url ? '' : 'New tab' };
    w.tabs.push(t); if (focus || !w.activeTab) w.activeTab = t.id;
    if (url) { const v = ensureView(t.id); load(v.webContents, url, w.id); }
    show(); changed(); return t;
  },
  closeTab(tid) {
    const { w, t } = findTab(tid); if (!t) return;
    const i = w.tabs.indexOf(t); w.tabs.splice(i, 1); dropView(tid);
    for (const a of S().agents) delete a.grants.tabs[tid];
    if (w.activeTab === tid) w.activeTab = (w.tabs[i] || w.tabs[i - 1])?.id || null;
    show(); changed();
  },
  navigate(tid, url) {
    const { w, t } = findTab(tid); if (!t || !loadable(url)) return;
    const v = ensureView(tid); errors.delete(tid); t.url = url; frozen.delete(tid); load(v.webContents, url, w.id); show(); changed();
  },
  back(tid) { const wc = views.get(tid)?.webContents; if (wc) step(wc, -1); },
  async contents(tid) {
    const { t } = findTab(tid); if (!t?.url) throw new Error('This tab is empty. Use navigate first.');
    if (!views.has(tid)) { wake(tid); await this.settled(tid); }
    return views.get(tid).webContents;
  },
  async picture(wc) {
    await pointer(wc, 'hide', true); try { return await this.capture(wc); } finally { pointer(wc, 'hide', false); }
  },
  async capture(wc) {
    // Works for tabs that are not on screen too.
    const mine = !wc.debugger.isAttached(); if (mine) wc.debugger.attach('1.3');
    try { const r = await Promise.race([wc.debugger.sendCommand('Page.captureScreenshot', { format: 'jpeg', quality: 70 }), new Promise((_, no) => setTimeout(() => no(new Error('The screenshot took too long.')), 10000))]); return r.data; }
    finally { if (mine && wc.debugger.isAttached()) wc.debugger.detach(); }
  },
  // Put a tab in front of the user: its workspace, the tab itself, and the WorkBro window.
  reveal(tid, by) {
    const { w, t } = findTab(tid); if (!t) return;
    w.activeTab = tid; S().activeWorkspace = w.id; panel = false; win.webContents.send('close-panel'); show(); changed(); win.webContents.focus(); // typing already in progress must not land in the new page
    if (win.isMinimized()) win.restore(); win.show(); win.setAlwaysOnTop(true); win.moveTop(); win.setAlwaysOnTop(false); win.focus();
    notice(`${by} is showing you ${t.title || t.url || 'a new tab'}`);
  },
  // Wait for loading to finish, but never longer than 20 seconds.
  async settled(tid, pause = 250) {
    const { w } = findTab(tid); if (w) await extensions.attach(w.id); await new Promise((r) => setTimeout(r, pause));
    for (let i = 0; i < 200 && views.get(tid)?.webContents.isLoadingMainFrame(); i++) await new Promise((r) => setTimeout(r, 100));
  },
  // An agent counts as working on a tab from its first action until a few seconds after its last one (agents think in between), or until the built-in assistant has answered.
  working(tid, agent) {
    const b = busyTabs.get(tid) || { calls: 0 }; clearTimeout(b.timer); Object.assign(b, { calls: b.calls + 1, by: agent.name, builtin: !!agent.builtin }); busyTabs.set(tid, b); agentSeen.set(tid, Date.now()); changed(false); let ended = false;
    const idle = () => { if (b.calls || busyTabs.get(tid) !== b) return; if (b.builtin && chat.busy) b.timer = setTimeout(idle, 1000); else this.rested(tid); };
    return () => { if (ended) return; ended = true; b.calls--; agentSeen.set(tid, Date.now()); clearTimeout(b.timer); b.timer = setTimeout(idle, 8000); setTimeout(() => { if (!b.calls && busyTabs.get(tid) === b) pointer(views.get(tid)?.webContents, 'rest', b.by); }, 1200); };
  },
  rested(tid) { const b = busyTabs.get(tid); if (!b) return; clearTimeout(b.timer); busyTabs.delete(tid); pointer(views.get(tid)?.webContents, 'clear'); changed(false); },
  async point(tid, agent, text, ref, how) {
    const wc = views.get(tid)?.webContents, b = busyTabs.get(tid); if (!S().settings.agentCursor || !wc || !b) return;
    const seen = current().t?.id === tid && !panel && win.isVisible() && !win.isMinimized(), glide = seen && motion(); let at = null; if (ref) try { at = await inPage(wc, 'spot', ref); } catch { return; } // the action itself reports the problem
    const p = await pointer(wc, 'show', { text: `${agent.name}: ${text}`, color: current().w.tabs.some((t) => t.id === tid) ? current().w.color : findTab(tid).w?.color, from: b.at, at, glide, tap: how === true, sweep: how === 'read' }); if (p) b.at = p;
    if (glide && ref) await new Promise((r) => setTimeout(r, how === true ? 200 : 450)); // long enough to follow with your eyes
  }
};

// WorkBro tells websites its own name. WhatsApp mistakes that for an old Chrome and refuses to open, although the engine is current,
// so WhatsApp alone gets the name of the Chromium engine. Google sign-in and every other site still see WorkBro.
const PLAIN = (ua) => ua.replace(/ (?:workbro|electron)\/\S+/gi, '');
const nameFor = (url) => { let h = ''; try { h = new URL(url).hostname; } catch {} return /(^|\.)whatsapp\.com$/.test(h) ? PLAIN(app.userAgentFallback) : app.userAgentFallback; };
async function load(wc, url, wid) { // with wid: wait until that workspace's extensions are running
  if (wid) await extensions.attach(wid); if (wc.isDestroyed()) return;
  wc.setUserAgent(nameFor(url)); return wc.loadURL(url).catch(() => {});
}
function step(wc, by) { const h = wc.navigationHistory, e = h.canGoToOffset(by) && h.getEntryAtIndex(h.getActiveIndex() + by); if (e) { wc.setUserAgent(nameFor(e.url)); h.goToOffset(by); } }

// ---------- Tabs ----------
const host = (u) => { try { return new URL(u).host; } catch { return ''; } };
// Small icons are remembered, so saved tabs show them before they load.
const saveIcons = () => store.queue('icons.json', () => Object.fromEntries([...icons].filter(([, d]) => d.length < 60000)));
const setIcon = (tid, d) => {
  if (!findTab(tid).t) return; let img; try { img = nativeImage.createFromDataURL(d); } catch {}
  if (img && !img.isEmpty()) { if (img.getSize().width > 32) d = img.resize({ width: 32, quality: 'best' }).toDataURL(); } else if (d.length > 100000) return; // SVG and ICO files stay as they are
  icons.set(tid, d); saveIcons(); const { w, t } = findTab(tid); marks.keepIcon(w, t.url, d);
};
const dropIcon = (tid) => { if (icons.delete(tid)) saveIcons(); };
function ensureView(tid) {
  if (views.has(tid)) return views.get(tid);
  const { w } = findTab(tid), sess = sessionFor(w.id);
  const v = new WebContentsView({ webPreferences: { session: sess, preload: path.join(__dirname, 'tab-preload.js'), sandbox: true, contextIsolation: true, nodeIntegration: false } });
  const wc = v.webContents; views.set(tid, v); lastUsed.set(tid, Date.now()); extensions.attach(w.id); extensions.host(w.id)?.addTab(wc, win);
  v.setVisible(false); v.setBorderRadius(10); win.contentView.addChildView(v, 0); place(v, area());
  let iconHost = host(findTab(tid).t.url); // keep the icon while staying on the same site, so it doesn't flicker
  const upd = (o) => { const { t } = findTab(tid); if (t) { Object.assign(t, o); changed(); } };
  const visited = () => { const u = wc.getURL(); if (loadable(u) && !safeUrl(u)) return upd({ url: u }); if (!safeUrl(u)) return; upd({ url: u }); if (waking.delete(tid)) return; store.addHistory(w.id, u, wc.getTitle()); };
  wc.on('found-in-page', (e, r) => { if (find?.tab === tid && r.finalUpdate) { find.at = r.activeMatchOrdinal; find.count = r.matches; changed(false); } });
  wc.on('before-input-event', (e, k) => { if (k.type === 'keyDown' && (k.key.length === 1 || k.key === 'Backspace') && !k.control && !k.meta && !k.alt) typed.add(tid); });
  wc.on('did-navigate', () => { typed.delete(tid); calls.delete(wc.id); loginForms.delete(tid); if (find?.tab === tid) find = null; if (host(wc.getURL()) !== iconHost) { iconHost = host(wc.getURL()); dropIcon(tid); } if (safeUrl(wc.getURL()) && errors.delete(tid)) show(); visited(); });
  wc.on('dom-ready', () => storeButton(tid));
  wc.on('did-navigate-in-page', (e, u, main) => { if (main) { visited(); storeButton(tid); } });
  wc.on('page-title-updated', (e, title) => { upd({ title }); const h = store.history(w.id)[0]; if (h?.url === wc.getURL()) h.title = title; });
  wc.on('did-start-loading', () => { loading.add(tid); changed(false); });
  wc.on('did-stop-loading', () => { loading.delete(tid); changed(false); });
  wc.on('did-fail-load', (e, code, desc, url, main) => { if (main && code !== -3) { errors.set(tid, desc); upd({ url, title: "Page didn't open" }); show(); } });
  wc.on('render-process-gone', () => upd({ title: 'This tab crashed. Press Ctrl+R.' }));
  wc.on('page-favicon-updated', async (e, list) => {
    try { // fetched with the workspace's own session, so sites can't link workspaces through it
      const u = list.find((u) => /^(https?|data):/.test(u)); if (!u) return;
      if (u.startsWith('data:')) { if (u.length < 2e5) setIcon(tid, u); }
      else { const r = await sess.fetch(u), type = r.headers.get('content-type') || '', b = Buffer.from(await r.arrayBuffer()); if (r.ok && type.startsWith('image/') && b.length < 2e5) setIcon(tid, `data:${type.split(';')[0]};base64,${b.toString('base64')}`); }
      changed(false);
    } catch {}
  });
  wc.on('will-navigate', (d) => { if (!safeUrl(d.url) && !(loadable(d.url) && loadable(wc.getURL()) && !safeUrl(wc.getURL()))) return d.preventDefault(); turn(d); });
  // Entering or leaving WhatsApp through a link or redirect: start that page again under the right name.
  const turn = (d) => { if (d.isMainFrame !== false && safeUrl(d.url) && wc.getUserAgent() !== nameFor(d.url)) { d.preventDefault(); setImmediate(() => wc.isDestroyed() || load(wc, d.url)); } };
  wc.on('will-redirect', turn);
  wc.on('context-menu', (e, p) => {
    const m = [];
    if (safeUrl(p.linkURL)) m.push({ label: 'Open link in new tab', click: () => browser.openTab(w.id, p.linkURL, { focus: false }) }, { label: 'Copy link', click: () => clipboard.writeText(p.linkURL) }, { type: 'separator' });
    if (p.isEditable) m.push({ role: 'cut' }, { role: 'copy' }, { role: 'paste' }); else if (p.selectionText) m.push({ role: 'copy' });
    if (p.selectionText.trim()) m.push({ label: 'Ask the assistant about this', click: () => { S().assistant = true; S().assistantMode = 'chat'; slide(); win.webContents.focus(); win.webContents.send('chat-ask', p.selectionText.trim().slice(0, 4000)); } });
    m.push({ label: 'Back', enabled: wc.navigationHistory.canGoBack(), click: () => step(wc, -1) }, { label: 'Reload', click: () => wc.reload() }, { label: 'Save page as…', click: () => savePage(wc) }, { label: 'Print…', click: () => wc.print({}, () => {}) });
    if (p.hasImageContents && safeUrl(p.srcURL)) m.push({ label: 'Save image', click: () => wc.downloadURL(p.srcURL) });
    const extra = extensions.host(w.id)?.getContextMenuItems(wc, p) || []; if (extra.length) m.push({ type: 'separator' }, ...extra);
    Menu.buildFromTemplate(m).popup();
  });
  popups(wc, w.id);
  return v;
}
// Real pop-ups (such as sign-in windows) stay pop-ups in the same workspace; other new windows become tabs.
function popups(wc, wid) {
  wc.setWindowOpenHandler(({ url, disposition }) => {
    if (disposition === 'new-window' && (safeUrl(url) || url === 'about:blank' || url === ''))
      return { action: 'allow', overrideBrowserWindowOptions: { parent: win, autoHideMenuBar: true, webPreferences: { sandbox: true, contextIsolation: true, nodeIntegration: false } } };
    const to = wid ?? S().activeWorkspace; if (safeUrl(url) && wsOf(to)) browser.openTab(to, url, { focus: disposition !== 'background-tab' });
    return { action: 'deny' };
  });
  wc.on('did-create-window', (child) => { openers.set(wc.id, (openers.get(wc.id) || 0) + 1); child.on('closed', () => openers.set(wc.id, openers.get(wc.id) - 1)); popups(child.webContents, wid); });
}
// The Chrome Web Store only offers its own button to browsers it knows, so WorkBro puts one on the page.
const inStore = (u) => (/^https:\/\/chromewebstore\.google\.com\/detail\//.test(u || '') ? storeId(u) : null);
function storeButton(tid) {
  const { w } = findTab(tid), f = views.get(tid)?.webContents.mainFrame; if (!w || !f || !/^https:\/\/chromewebstore\.google\.com\//.test(f.url)) return;
  const xid = inStore(f.url); f.send('store-button', xid && { on: !!S().extensions.find((x) => x.id === xid)?.on.includes(w.id), busy: installing, workspace: w.name });
}
let installing = false;
async function installFrom(link, w) {
  if (installing) return; installing = true; storeButtons();
  try { return await attempt(() => extensions.install(win, w.id, w.name, link), (ok) => ok && `Extension added to ${w.name}. Reload open pages to use it.`); } finally { installing = false; storeButtons(); }
}
const storeButtons = () => { for (const tid of views.keys()) storeButton(tid); };
function dropView(tid) { closeView(tid); clearTimeout(busyTabs.get(tid)?.timer); busyTabs.delete(tid); for (const m of [frozen, lastUsed]) m.delete(tid); dropIcon(tid); errors.delete(tid); }
function closeView(tid) {
  const v = views.get(tid); views.delete(tid); for (const x of [loginForms, loading, typed, waking]) x.delete(tid);
  if (v) { calls.delete(v.webContents.id); openers.delete(v.webContents.id); win.contentView.removeChildView(v); v.webContents.close(); }
}

// ---------- Sleeping tabs ----------
// A sleeping tab gives its memory back. It keeps its place, its back button and its scroll position, and loads again when opened.
const frozen = new Map(), lastUsed = new Map(), waking = new Set(), typed = new Set(), calls = new Set(), notifies = new Set(), openers = new Map();
const MIN = 60000, within = (t, ms) => Date.now() - (t || 0) < ms;
async function whyAwake(tid, asked) { // null means it is safe to sleep
  const { w, t } = findTab(tid), v = views.get(tid); if (!t || !v) return 'It is already asleep.';
  const wc = v.webContents, at = host(wc.getURL());
  if (current().t?.id === tid) return 'You are looking at it.';
  if (wc.isCurrentlyAudible()) return 'It is playing sound.';
  if (calls.has(wc.id)) return 'It may be using your camera or microphone.';
  if (wc.isLoadingMainFrame() || wc.isDevToolsOpened() || openers.get(wc.id) > 0) return 'It is busy.';
  if (within(agentSeen.get(tid), asked ? MIN : 10 * MIN)) return 'An agent is using it.';
  if (!asked && (t.awake || /(^|\.)whatsapp\.com$/.test(at) || notifies.has(w.id + 'https://' + at))) return 'It is kept awake.';
  if (typed.has(tid) && at !== 'docs.google.com') return 'It has typing that may not be saved.'; // Google Docs saves by itself
  const unsaved = await Promise.race([inPage(wc, 'unsaved').catch(() => false), new Promise((r) => setTimeout(() => r(true), 1500))]);
  return unsaved ? 'It has typing that may not be saved.' : null;
}
async function sleepTab(tid, asked) {
  const v = views.get(tid), why = await whyAwake(tid, asked); if (why || views.get(tid) !== v || current().t?.id === tid) return why || 'You are looking at it.';
  const h = v.webContents.navigationHistory; frozen.set(tid, { entries: h.getAllEntries(), index: h.getActiveIndex() }); closeView(tid); changed(false); return null;
}
function wake(tid) {
  const { w, t } = findTab(tid), old = frozen.get(tid), wc = ensureView(tid).webContents; frozen.delete(tid); waking.add(tid);
  if (old?.entries[old.index]?.url !== t.url) return load(wc, t.url, w.id);
  return extensions.attach(w.id).then(() => { if (wc.isDestroyed()) return; wc.setUserAgent(nameFor(t.url)); return wc.navigationHistory.restore(old).catch((e) => { if (!wc.isDestroyed() && !/ERR_ABORTED/.test(e.message)) return load(wc, t.url); }); });
}
// Every half minute: tabs unused for the chosen time go to sleep, oldest first. When the PC is short of memory, five minutes is enough.
async function rest(everything) {
  const now = current().t; if (now) lastUsed.set(now.id, Date.now());
  const set = S().settings.sleepAfter, limit = (os.freemem() / os.totalmem() < 0.12 ? Math.min(set, 5) : set) * MIN; if (!set && !everything) return 0;
  let n = 0; for (const tid of [...views.keys()].sort((a, b) => (lastUsed.get(a) || 0) - (lastUsed.get(b) || 0))) if ((everything || !within(Math.max(lastUsed.get(tid) || 0, agentSeen.get(tid) || 0), limit)) && !(await sleepTab(tid, false))) n++;
  if (assistant && !claudeOn() && !assistant.webContents.isCurrentlyAudible() && !within(assistantUsed, Math.max(limit, 30 * MIN)) && ![...agentSeen.values()].some((t) => within(t, 10 * MIN))) { assistantUrl = assistant.webContents.getURL(); win.contentView.removeChildView(assistant); assistant.webContents.close(); assistant = null; }
  return n;
}
function memory() {
  const all = app.getAppMetrics(), kb = (m) => m.memory.privateBytes ?? m.memory.workingSetSize, of = new Map(all.map((m) => [m.pid, kb(m)]));
  return { total: all.reduce((n, m) => n + kb(m), 0), free: os.freemem(), installed: os.totalmem(),
    tabs: S().workspaces.flatMap((w) => w.tabs.filter((t) => t.url).map((t) => ({ id: t.id, title: t.title || t.url, workspace: w.name, shown: current().t?.id === t.id, kb: views.has(t.id) ? of.get(views.get(t.id).webContents.getOSProcessId()) || 0 : null }))).sort((a, b) => (b.kb ?? -1) - (a.kb ?? -1)) };
}

// ---------- Layout and movement ----------
const MOVE = 220; // the same time and curve as the sidebar in style.css
const motion = () => S().settings.motion && !systemPreferences.getAnimationSettings().prefersReducedMotion;
const spots = new WeakMap(), moving = new Map(); let ticker = null;
// Views slide at a fixed size, so a page is laid out once and not again on every frame.
function place(v, to, move) {
  const old = spots.get(v), key = JSON.stringify(to); if (old?.key === key) return; spots.set(v, { key, to });
  if (!move || !old) { moving.delete(v); return v.setBounds(to); }
  const from = v.getBounds(), edge = old.to.x === to.x ? Math.min : Math.max; // only the right edge moves: make room for the side panel straight away
  const size = { width: edge(old.to.width, to.width), height: Math.max(old.to.height, to.height) };
  v.setBounds({ x: from.x, y: from.y, ...size }); moving.set(v, { from, to, size, start: performance.now() });
  ticker ||= setInterval(frame, 8);
}
function frame() {
  for (const [v, m] of moving) {
    if (v.webContents?.isDestroyed?.() !== false) { moving.delete(v); continue; }
    const t = Math.min(1, (performance.now() - m.start) / MOVE), k = 1 - (1 - t) ** 2;
    if (t < 1) { v.setBounds({ x: Math.round(m.from.x + (m.to.x - m.from.x) * k), y: Math.round(m.from.y + (m.to.y - m.from.y) * k), ...m.size }); continue; }
    moving.delete(v); v.setBounds(m.to); if (v === assistant && !claudeOn()) v.setVisible(false);
  }
  if (!moving.size) { clearInterval(ticker); ticker = null; }
}
const sideWidth = () => (S().compact ? RAIL : SIDEBAR);
const HEAD = 46; // the strip at the top of the side panel
const claudeOn = () => S().assistant && S().assistantMode === 'claude';
const helper = () => S().agents.find((a) => a.builtin);
const assistantWidth = () => Math.round(Math.min(440, (win.getContentSize()[0] - sideWidth()) * 0.45));
function area() {
  const [w, h] = win.getContentSize(), x = sideWidth(), right = S().assistant ? assistantWidth() + GAP : 0;
  return { x, y: topHeight, width: Math.max(100, w - x - GAP - right), height: Math.max(100, h - topHeight - GAP) };
}
// Claude's website beside the page, with one sign-in shared by all workspaces. Agents can't see or control it.
function showAssistant(move) {
  const [w] = win.getContentSize(), a = area(), size = { y: a.y + HEAD, width: assistantWidth(), height: a.height - HEAD }, off = { x: w, ...size };
  if (!claudeOn()) { if (assistant) { assistantUsed ||= Date.now(); place(assistant, off, move && !S().assistant && assistant.getVisible()); if (!moving.has(assistant)) assistant.setVisible(false); } return; }
  assistantUsed = 0;
  if (!assistant) {
    assistant = new WebContentsView({ webPreferences: { session: sessionFor('assistant'), sandbox: true, contextIsolation: true, nodeIntegration: false } });
    const wc = assistant.webContents; assistant.setBorderRadius(10); win.contentView.addChildView(assistant); popups(wc, null);
    wc.on('will-navigate', (d) => { if (!safeUrl(d.url)) d.preventDefault(); });
    wc.on('context-menu', (e, p) => Menu.buildFromTemplate([...(p.isEditable ? [{ role: 'cut' }, { role: 'copy' }, { role: 'paste' }] : [{ role: 'copy', enabled: !!p.selectionText }]), { type: 'separator' }, { label: 'Back', enabled: wc.navigationHistory.canGoBack(), click: () => wc.navigationHistory.goBack() }, { label: 'Reload', click: () => wc.reload() }]).popup());
    wc.loadURL(assistantUrl).catch(() => {});
  }
  if (!assistant.getVisible() || !spots.get(assistant)) place(assistant, off);
  assistant.setVisible(true); place(assistant, { ...size, x: a.x + a.width + GAP }, move);
}
// Web pages, plus pages that belong to an installed extension (such as its options).
const loadable = (u) => safeUrl(u) || /^chrome-extension:\/\/[a-p]{32}\//.test(u || '');
let shownTab;
function show(move) {
  const { w, t } = current(), glide = move === true && motion();
  if (t?.url && !views.has(t.id)) wake(t.id); // saved and sleeping tabs load when opened
  if (t && views.has(t.id) && shownTab !== t.id) { lastUsed.set(shownTab, Date.now()); shownTab = t.id; extensions.host(w.id)?.selectTab(views.get(t.id).webContents); }
  for (const [tid, v] of views) { const on = tid === t?.id && !panel && !!t.url && !errors.has(tid); if (on) place(v, area(), glide && v.getVisible()); if (v.getVisible() !== on) v.setVisible(on); }
  showAssistant(glide);
}
function toUrl(text) {
  text = text.trim();
  if (/^https?:\/\//i.test(text)) return text;
  if (/^(localhost|127\.0\.0\.1)(:\d+)?(\/|$)/.test(text)) return 'http://' + text;
  if (/^[^\s/]+\.[a-z]{2,}(:\d+)?([/?#]|$)/i.test(text)) return 'https://' + text;
  return (SEARCH[S().settings.search] || SEARCH.google) + encodeURIComponent(text);
}

// ---------- Approvals ----------
function askUser(agent, what) {
  return new Promise((resolve) => {
    const a = { id: id('ok'), agent: agent.name, what, done: (v) => { clearTimeout(timer); if (approvals.delete(a.id)) { resolve(v); show(); changed(false); } } };
    const timer = setTimeout(() => a.done(false), agent.web ? 75000 : 120000);
    approvals.set(a.id, a); show(); changed(false); win.flashFrame(true);
  });
}

// ---------- Commands from the sidebar ----------
const focusAddress = () => { win.webContents.focus(); win.webContents.send('focus-address'); };
const slide = () => { store.save(); push(); show(true); }; // the sidebar and the page start moving together
const toggleCompact = () => { S().compact = !S().compact; slide(); };
const selectWs = (wid) => { if (wsOf(wid)) { S().activeWorkspace = wid; show(); changed(); } };
const newKey = (a) => { const k = 'wb_' + crypto.randomBytes(24).toString('hex'); a.keyHash = sha(k); return k; };
// WorkBro.exe doubles as the Node runtime for the connector, so agents need nothing else installed.
const config = (a, key) => ({ mcpServers: { workbro: { command: process.execPath, args: [path.join(__dirname, 'mcp.js')], env: { ELECTRON_RUN_AS_NODE: '1', WORKBRO_KEY: key, ...(PORT !== 47821 && { WORKBRO_PORT: String(PORT) }) } } } });
const commands = {
  state: () => snapshot(true),
  memory,
  sleepTab: async (tid) => { const why = await sleepTab(tid, true); if (why) notice(`This tab stays awake. ${why}`); return !why; },
  freeMemory: async () => { const before = memory().total, n = await rest(true); await new Promise((r) => setTimeout(r, 1200)); notice(n ? `${n} ${n === 1 ? 'tab' : 'tabs'} put to sleep, about ${Math.max(0, Math.round((before - memory().total) / 1024))} MB freed` : 'Nothing to put to sleep right now'); return n; },
  selectWorkspace: selectWs,
  createWorkspace: (name) => { const w = browser.createWorkspace(String(name || 'New workspace').slice(0, 60)); selectWs(w.id); },
  renameWorkspace: (wid, name) => browser.renameWorkspace(wid, String(name).slice(0, 60)),
  // An outline icon, or null to go back to the letters. Pictures only come in through the file picker below.
  styleWorkspace: (wid, { icon, color } = {}) => {
    const w = wsOf(wid); if (!w) return;
    if (COLORS.includes(color)) w.color = color;
    if (icon === null) delete w.icon; else if (/^icon:[a-z0-9-]{1,40}$/.test(icon || '')) w.icon = icon;
    changed();
  },
  pickWorkspaceIcon: async (wid) => {
    const r = await dialog.showOpenDialog(win, { title: 'Choose a picture or logo', properties: ['openFile'], filters: [{ name: 'Pictures', extensions: ['png', 'jpg', 'jpeg', 'ico'] }] }), w = wsOf(wid); if (r.canceled || !w) return;
    const img = nativeImage.createFromPath(r.filePaths[0]); if (img.isEmpty()) return notice('That picture could not be opened. Use a PNG, JPG or ICO file.');
    const { width, height } = img.getSize(); w.icon = img.resize({ ...(width > height ? { width: 72 } : { height: 72 }), quality: 'best' }).toDataURL(); changed();
  },
  workspaceMenu: (wid) => {
    const w = wsOf(wid); if (!w) return;
    Menu.buildFromTemplate([{ label: w.name, enabled: false }, { type: 'separator' }, { label: 'Change name, icon or colour…', click: () => { selectWs(wid); openPanel('workspace'); } }, { label: 'Delete workspace…', enabled: S().workspaces.length > 1, click: () => commands.deleteWorkspace(wid) }]).popup({ window: win });
  },
  deleteWorkspace: async (wid) => {
    const r = await dialog.showMessageBox(win, { type: 'warning', message: `Delete "${wsOf(wid)?.name}"?`, detail: 'Its tabs, logins, cache and history will be permanently removed.', buttons: ['Delete', 'Cancel'], defaultId: 1, cancelId: 1 });
    if (r.response === 0) await browser.deleteWorkspace(wid).catch((e) => dialog.showMessageBox(win, { message: e.message }));
  },
  newTab: () => { browser.openTab(S().activeWorkspace); win.webContents.focus(); win.webContents.send('focus-start'); },
  selectTab: (tid) => { const { w } = findTab(tid); if (w) { w.activeTab = tid; show(); changed(); } },
  closeTab: (tid) => browser.closeTab(tid),
  tabMenu: (tid) => {
    const { w, t } = findTab(tid); if (!t) return;
    Menu.buildFromTemplate([{ label: t.title || t.url || 'New tab', enabled: false }, { type: 'separator' }, { label: 'Reload', enabled: !!t.url, click: () => { commands.selectTab(tid); commands.reload(); } }, { label: 'Duplicate', enabled: safeUrl(t.url), click: () => browser.openTab(w.id, t.url) },
      { type: 'separator' }, { label: 'Put to sleep', enabled: views.has(tid) && current().t?.id !== tid, click: () => commands.sleepTab(tid) }, { label: 'Keep awake', type: 'checkbox', checked: !!t.awake, click: () => { t.awake = !t.awake; changed(); } },
      { type: 'separator' }, { label: 'Close tab', click: () => browser.closeTab(tid) }, { label: 'Close other tabs', enabled: w.tabs.length > 1, click: () => { for (const x of w.tabs.filter((x) => x.id !== tid)) browser.closeTab(x.id); } }]).popup({ window: win });
  },
  go: (text) => { if (!String(text).trim()) return; const { w, t } = current(), u = toUrl(String(text)); if (t) browser.navigate(t.id, u); else browser.openTab(w.id, u); views.get(current().t.id)?.webContents.focus(); },
  back: () => { const { t } = current(); if (t) browser.back(t.id); },
  forward: () => { const { t } = current(), wc = t && views.get(t.id)?.webContents; if (wc) step(wc, 1); },
  reload: () => { const { t } = current(); if (!t?.url) return; if (errors.has(t.id)) browser.navigate(t.id, t.url); else views.get(t.id)?.webContents.reload(); },
  compact: toggleCompact,
  top: (h) => { h = Math.round(h); if (h >= 40 && h <= 600 && h !== topHeight) { topHeight = h; show(true); } },
  assistant: (page) => { const go = page === 'connectors'; S().assistant = go || !S().assistant; if (go) S().assistantMode = 'claude'; slide(); if (go) assistant.webContents.loadURL('https://claude.ai/customize/connectors').catch(() => {}); changed(); },
  remote: async (on) => {
    if (!on) return remote.stop();
    const r = await dialog.showMessageBox(win, { type: 'question', message: 'Turn on the web connection?', buttons: ['Turn on', 'Cancel'], defaultId: 1, cancelId: 1,
      detail: 'WorkBro will download a small connection tool from Cloudflare and create a secret web link to this computer. Anyone who has the link gets the access you give "Claude on the web", so paste it only into your own Claude account.\n\nThe link stops working when you turn this off or close WorkBro. You get a new one each time.' });
    if (r.response) return; if (!S().agents.some((a) => a.web)) S().agents.unshift({ id: id('agent'), name: 'Claude on the web', web: true, keyHash: sha(crypto.randomBytes(32).toString('hex')), grants: { environment: 'none', workspaces: {}, tabs: {} } });
    await remote.start(); changed();
  },
  update: (action) => ({ check: () => updater.check(), download: () => updater.download(), install: () => updater.install() })[action]?.(),
  assistantMode: (m) => { if (['chat', 'claude'].includes(m)) { S().assistantMode = m; slide(); } },
  chat: () => chat.view(), chatSend: (text) => { chat.send(text); }, chatStop: () => chat.stop(), chatNew: () => chat.newChat(),
  aiModels: () => attempt(() => chat.models()), aiModel: (m) => chat.setModel(m), aiUse: (p) => chat.use(p), aiForget: (p) => chat.forget(p),
  aiConnect: async (p, key, base) => {
    try { await chat.connect(p, key, base); } catch (e) { return e.message; }
    if (!helper()) S().agents.unshift({ id: id('agent'), name: 'WorkBro assistant', builtin: true, keyHash: sha(crypto.randomBytes(32).toString('hex')), grants: { environment: 'none', workspaces: { [S().activeWorkspace]: 'act' }, tabs: {} } }); changed(); return '';
  },
  menu: () => { Menu.buildFromTemplate(template()).popup({ window: win }); },
  bookmark: () => { const { w, t } = current(); if (!t || !safeUrl(t.url)) return; if (w.bookmarks.some((b) => b.url === t.url)) return marks.remove(w, t.url); marks.add(w, [{ url: t.url, title: t.title || t.url }]); if (icons.get(t.id)) marks.keepIcon(w, t.url, icons.get(t.id)); },
  removeBookmark: (url) => marks.remove(current().w, url),
  editBookmark: (url, to = {}) => marks.change(current().w, url, to),
  moveBookmark: (url, before) => marks.move(current().w, url, before),
  marks: () => marks.bar(current().w),
  openMark: (url, fresh) => { if (current().w.bookmarks.some((b) => b.url === url)) openMark(url, fresh === true); },
  markFolder: (name, at) => marks.openFolder(win, current().w, String(name), at),
  markRest: (from, at) => marks.openRest(win, current().w, Number(from) || 0, at),
  markMenu: (what) => marks.context(win, current().w, what || {}),
  marksBarMenu: () => marks.popup(win, [{ label: 'Manage bookmarks', click: () => openPanel('bookmarks') }, { label: 'Import from another browser', click: () => openPanel('import') }, { type: 'separator' }, ...marksBarChoices()]),
  bookmarks: (q = '') => { q = String(q).toLowerCase(); return current().w.bookmarks.filter((b) => `${b.title} ${b.url} ${b.folder || ''}`.toLowerCase().includes(q)).slice(0, 1000); },
  browserProfiles: () => importer.profiles(),
  importBrowser: (pid, target, what = {}) => attempt(async () => {
    const p = importer.profiles().find((p) => p.id === pid); if (!p) throw new Error('That browser profile was not found.');
    const found = what.bookmarks === true ? importer.bookmarks(pid) : [], past = what.history === true ? importer.history(pid) : []; // read everything first, so a failure changes nothing
    const w = target === 'new' ? browser.createWorkspace(p.name.slice(0, 60)) : wsOf(target); if (!w) throw new Error('That workspace no longer exists.');
    const n = marks.add(w, found); for (const i of importer.icons(pid, found)) marks.keepIcon(w, i.url, i.data);
    const h = store.mergeHistory(w.id, past); selectWs(w.id); changed(); return [what.bookmarks && `${n} bookmarks`, what.history && `${h} history entries`].filter(Boolean).join(' and ') + ` added to ${w.name}`;
  }, (m) => m),
  importBookmarks: async () => {
    const f = await pick('Bookmarks file exported from Edge or Chrome', ['html', 'htm']); if (!f) return;
    const { w } = current(), n = marks.add(w, fromHtml(f).filter((b) => safeUrl(b.url)));
    notice(`${n} bookmarks added to ${w.name}`); changed();
  },
  openUrl: (url) => { const { w, t } = current(); if (!safeUrl(url)) return; if (t && !t.url) browser.navigate(t.id, url); else browser.openTab(w.id, url); },
  set: (key, value) => {
    const s = S().settings;
    if (key === 'search' && SEARCH[value]) s.search = value; else if (key === 'theme' && ['system', 'light', 'dark'].includes(value)) nativeTheme.themeSource = s.theme = value;
    else if (['askDownload', 'savePasswords', 'agentShow', 'agentCursor', 'motion'].includes(key)) s[key] = value === true; else if (key === 'marksBar' && ['always', 'newtab', 'never'].includes(value)) s.marksBar = value; else if (key === 'sleepAfter' && [0, 15, 30, 60, 120].includes(Number(value))) s.sleepAfter = Number(value); changed();
  },
  chooseDownloadDir: async () => { const r = await dialog.showOpenDialog(win, { properties: ['openDirectory'], defaultPath: downloads.dir() }); if (!r.canceled) { S().settings.downloadDir = r.filePaths[0]; changed(); } },
  clearData: async (what) => {
    const { w } = current(), names = { history: 'history', cache: 'cached files', cookies: 'cookies and site data (signs you out of websites)' }, list = Object.keys(names).filter((k) => what?.[k] === true); if (!list.length) return;
    const r = await dialog.showMessageBox(win, { type: 'warning', message: `Clear data in "${w.name}"?`, detail: 'This removes: ' + list.map((k) => names[k]).join(', ') + '. Other workspaces are not affected.', buttons: ['Clear', 'Cancel'], defaultId: 1, cancelId: 1 }); if (r.response) return;
    const s = sessionFor(w.id); if (what.history) store.clearHistory(w.id); if (what.cache) await s.clearCache(); if (what.cookies) { await s.clearStorageData({ storages: ['cookies', 'localstorage', 'indexdb', 'serviceworkers', 'cachestorage', 'filesystem'] }); await s.clearAuthCache(); }
    notice(`Data cleared in ${w.name}`);
  },
  download: (action, i) => ({ cancel: () => downloads.cancel(i), reveal: () => downloads.reveal(i), open: () => downloads.open(i, win), clear: () => downloads.clear() })[action]?.(),
  find: (text, back) => {
    const { t } = current(), wc = t && views.get(t.id)?.webContents; if (!wc) return;
    if (!text) { wc.stopFindInPage('clearSelection'); find = null; return changed(false); }
    const next = find?.tab === t.id && find.text === text; if (!next) find = { tab: t.id, text, at: 0, count: 0 }; wc.findInPage(text, { findNext: !next, forward: !back });
  },
  installExtension: (link) => installFrom(link, current().w),
  loadUnpacked: async () => { const r = await dialog.showOpenDialog(win, { properties: ['openDirectory'], title: 'Choose a folder that contains manifest.json' }); if (!r.canceled) await attempt(() => extensions.add(win, current().w.id, current().w.name, r.filePaths[0], 'folder'), (ok) => ok && 'Extension added.'); },
  toggleExtension: async (xid, wid, on) => { if (wsOf(wid)) { await extensions.toggle(xid, wid, on === true); storeButtons(); } },
  removeExtension: async (xid) => { const x = S().extensions.find((x) => x.id === xid); if (!x) return; const r = await dialog.showMessageBox(win, { message: `Remove "${x.name}" from all workspaces?`, buttons: ['Remove', 'Cancel'], defaultId: 1, cancelId: 1 }); if (!r.response) { await extensions.remove(xid); storeButtons(); } },
  pressExtension: (xid, rect) => attempt(() => { const { w, t } = current(), v = t && views.get(t.id); if (!v) throw new Error('Open a website first, then use the extension.'); extensions.press(xid, w.id, v.webContents, rect); }),
  extensionOptions: (xid) => { const u = extensions.optionsUrl(xid), { w } = current(); if (u && S().extensions.find((x) => x.id === xid)?.on.includes(w.id)) browser.openTab(w.id, u); else notice('This extension has no options, or is off in this workspace.'); },
  passwords: () => ({ available: passwords.available, list: passwords.list(current().w.id) }),
  addPassword: (url, user, pass) => attempt(() => passwords.put(current().w.id, /^https?:/.test(url) ? url : 'https://' + url, String(user), String(pass)), () => 'Password saved'),
  removePassword: (i) => passwords.remove(i), showPassword: (i) => passwords.show(i), copyPassword: (i) => { passwords.copy(i); notice('Copied. It will be cleared from the clipboard in a minute.'); },
  importPasswords: async () => { const f = await pick('Passwords file exported from Edge or Chrome', ['csv']); if (f) await attempt(() => passwords.importCsv(current().w.id, f), (n) => `${n} passwords added to ${current().w.name}. Delete the CSV file now, because anyone can read it.`); },
  answerLogin: (yes, user) => attempt(() => { passwords.answer(current().w.id, yes === true, user); changed(false); }),
  fillLogin: (i) => {
    const { w, t } = current(), frame = t && views.get(t.id)?.webContents.mainFrame, e = passwords.all.find((e) => e.id === i && e.ws === w.id);
    if (frame && e && new URL(frame.url).origin === e.origin) { frame.send('fill-login', { origin: e.origin, username: e.username, password: passwords.open(e) }); views.get(t.id).webContents.focus(); }
  },
  panel: (name) => { panel = typeof name === 'string' ? name : false; show(); return snapshot(); },
  history: (wid, q = '') => store.history(wid).filter((h) => (h.url + h.title).toLowerCase().includes(String(q).toLowerCase())).slice(0, 300),
  clearHistory: (wid) => store.clearHistory(wid),
  addAgent: (name) => { const a = { id: id('agent'), name: String(name || 'Claude').slice(0, 40), grants: { environment: 'none', workspaces: {}, tabs: {} } }; const k = newKey(a); S().agents.push(a); changed(); return config(a, k); },
  rekeyAgent: (aid) => { const a = S().agents.find((a) => a.id === aid); if (!a || a.web || a.builtin) return; const k = newKey(a); changed(); return config(a, k); },
  removeAgent: (aid) => { if (S().agents.find((a) => a.id === aid)?.web) remote.stop(); S().agents = S().agents.filter((a) => a.id !== aid); changed(); },
  grant: (aid, scope, target, level) => {
    const a = S().agents.find((a) => a.id === aid); if (!a || (level && !LEVELS.includes(level))) return;
    if (scope === 'environment') a.grants.environment = level || 'none';
    else if (scope === 'workspaces' || scope === 'tabs') { if (level) a.grants[scope][target] = level; else delete a.grants[scope][target]; }
    changed();
  },
  approve: (aid, yes) => approvals.get(aid)?.done(yes === true),
  copy: (text) => clipboard.writeText(String(text))
};

async function attempt(fn, done) { try { const r = await fn(), m = done?.(r); if (m) notice(m); return r; } catch (e) { notice(e.message); } }
async function pick(title, extensions) { const r = await dialog.showOpenDialog(win, { title, properties: ['openFile'], filters: [{ name: title, extensions }] }); return r.canceled ? null : fs.promises.readFile(r.filePaths[0], 'utf8'); }
async function savePage(wc) { const r = await dialog.showSaveDialog(win, { defaultPath: downloads.free((wc.getTitle() || 'page').replace(/[<>:"/\\|?*]/g, ' ').slice(0, 80) + '.html') }); if (!r.canceled) await attempt(() => wc.savePage(r.filePath, 'HTMLComplete'), () => 'Page saved'); }
async function screenshot() {
  const { t } = current(), wc = t && views.get(t.id)?.webContents; if (!wc) return notice('Open a website first.');
  const img = await wc.capturePage(), file = downloads.free(`Screenshot ${new Date().toISOString().slice(0, 19).replace(/[T:]/g, '-')}.png`);
  await fs.promises.writeFile(file, img.toPNG()); clipboard.writeImage(img); notice(`Screenshot copied, and saved as ${path.basename(file)}`);
}
const openPanel = (name, detail) => { win.webContents.focus(); win.webContents.send('open-panel', name, detail); };
function openMark(url, fresh) { const { w, t } = current(); if (fresh || !t) browser.openTab(w.id, url, { focus: !fresh }); else browser.navigate(t.id, url); if (!fresh) views.get(current().t?.id)?.webContents.focus(); }
const marksBarChoices = () => [['always', 'Always show the bookmarks bar'], ['newtab', 'Show it only on a new tab'], ['never', 'Hide it']].map(([v, label]) => ({ label, type: 'radio', checked: S().settings.marksBar === v, click: () => commands.set('marksBar', v) }));
// The same list makes the menu button and the keyboard shortcuts.
function template() {
  const wc = () => { const { t } = current(); return t && views.get(t.id)?.webContents; };
  const zoom = (d) => { const c = wc(); if (c) c.setZoomLevel(d ? c.getZoomLevel() + d : 0); changed(false); };
  const sep = { type: 'separator' }, P = (label, name, key) => I(label, key, () => openPanel(name));
  const I = (label, accelerator, click) => ({ label, accelerator, click });
  return [
    I('New tab', 'CmdOrCtrl+T', commands.newTab), I('New workspace', 'CmdOrCtrl+N', () => { commands.createWorkspace('New workspace'); }), I('Close tab', 'CmdOrCtrl+W', () => { const { t } = current(); if (t) browser.closeTab(t.id); }), sep,
    { label: `Zoom (${pageExtras(current().t).zoom}%)`, submenu: [I('Zoom in', 'CmdOrCtrl+=', () => zoom(0.5)), I('Zoom out', 'CmdOrCtrl+-', () => zoom(-0.5)), I('Reset zoom', 'CmdOrCtrl+0', () => zoom(0))] },
    I('Full screen', 'F11', () => win.setFullScreen(!win.isFullScreen())), sep,
    P('Bookmarks', 'bookmarks', 'CmdOrCtrl+Shift+O'), I('Bookmark this page', 'CmdOrCtrl+D', commands.bookmark), I(S().settings.marksBar === 'always' ? 'Hide bookmarks bar' : 'Show bookmarks bar', 'CmdOrCtrl+Shift+B', () => commands.set('marksBar', S().settings.marksBar === 'always' ? 'never' : 'always')), P('History', 'history', 'CmdOrCtrl+H'), P('Downloads', 'downloads', 'CmdOrCtrl+J'), P('Extensions', 'extensions'), P('Passwords', 'passwords'), sep,
    P('Clear browsing data', 'settings', 'CmdOrCtrl+Shift+Delete'), I('Print', 'CmdOrCtrl+P', () => wc()?.print({}, () => {})), I('Screenshot', 'CmdOrCtrl+Shift+S', () => attempt(screenshot)), I('Find on page', 'CmdOrCtrl+F', () => { win.webContents.focus(); win.webContents.send('open-find'); }),
    { label: 'More tools', submenu: [I('Save page as…', 'CmdOrCtrl+S', () => wc() && savePage(wc())), P('Import from another browser', 'import'), I('Page tools', 'F12', () => wc()?.toggleDevTools()), P('Agent activity', 'activity'), P('Performance', 'performance', 'Shift+Escape')] }, sep,
    P('This workspace', 'workspace'), P('Agents', 'agents'), I('Assistant panel', 'CmdOrCtrl+Shift+L', () => commands.assistant()), P('Settings', 'settings', 'CmdOrCtrl+,'), I('Check for updates', undefined, () => { openPanel('settings'); updater.check(); }), sep, { role: 'quit', label: 'Close WorkBro' }
  ];
}
function shortcuts() {
  const cycle = (d) => { const { w } = current(); if (!w.tabs.length) return; const i = w.tabs.findIndex((t) => t.id === w.activeTab); commands.selectTab(w.tabs[(i + d + w.tabs.length) % w.tabs.length].id); };
  const I = (label, accelerator, click) => ({ label, accelerator, click });
  Menu.setApplicationMenu(Menu.buildFromTemplate([
    { label: 'Browser', submenu: template() }, { role: 'editMenu' },
    { label: 'Go', submenu: [I('Address bar', 'CmdOrCtrl+L', focusAddress), I('Hide or show sidebar', 'CmdOrCtrl+B', toggleCompact), I('Back', 'Alt+Left', commands.back), I('Forward', 'Alt+Right', commands.forward), I('Reload', 'CmdOrCtrl+R', commands.reload), I('Reload ', 'F5', commands.reload), I('Next tab', 'Ctrl+Tab', () => cycle(1)), I('Previous tab', 'Ctrl+Shift+Tab', () => cycle(-1))] },
    { label: 'Workspaces', submenu: Array.from({ length: 9 }, (_, i) => I(`Workspace ${i + 1}`, `CmdOrCtrl+${i + 1}`, () => { const w = S().workspaces[i]; if (w) selectWs(w.id); })) }
  ]));
}

app.whenReady().then(async () => {
  store = new Store(path.join(app.getPath('userData'), 'workspace-data'));
  for (const [tid, d] of Object.entries(store.load('icons.json', {}))) if (findTab(tid).t) icons.set(tid, d);
  marks = new Marks(store, { changed, open: openMark, edit: (url) => openPanel('bookmarks', url), confirm: async (message, detail, yes) => (await dialog.showMessageBox(win, { type: 'question', message, detail, buttons: [yes, 'Cancel'], defaultId: 1, cancelId: 1 })).response === 0 });
  S().assistantMode ||= S().assistant ? 'claude' : 'chat'; let telling = null;
  const tell = () => { telling ||= setTimeout(() => { telling = null; if (win && !win.isDestroyed()) win.webContents.send('chat', chat.view()); if (!chat.busy) for (const [tid, b] of [...busyTabs]) if (b.builtin && !b.calls) browser.rested(tid); }, 50); };
  chat = new Chat({ store, safe: safeStorage, fetch: (u, o) => net.fetch(u, o), tools: forChat(), changed: tell, run: (name, args) => api.run(helper(), name, args),
    stopWaiting: () => { for (const a of [...approvals.values()]) if (a.agent === helper()?.name) a.done(false); },
    context: () => { const { w, t } = current(), at = levelFor(helper(), { wsId: w.id, tabId: t?.id }); return at === 'none' ? `[The user is in the workspace "${w.name}". You have no access to it; they can change that below the chat.]` : `[The user is looking at: ${t?.url ? `tab_id ${t.id}, "${(t.title || '').slice(0, 150)}", ${t.url.slice(0, 300)}` : 'an empty new tab' + (t ? `, tab_id ${t.id}` : '')}. Workspace "${w.name}", workspace_id ${w.id}. Your access: ${at}. Today is ${new Date().toDateString()}.]`; } });
  nativeTheme.themeSource = S().settings.theme;
  const agentActive = (wc) => [...views].some(([tid, v]) => v.webContents === wc && Date.now() - (agentSeen.get(tid) || 0) < 8000);
  passwords = new Passwords(store); downloads = new Downloads(store, { changed: () => changed(false), notice, agentActive });
  remote = new Remote({ dir: path.join(store.dir, 'tools'), version: app.getVersion(), changed: () => changed(false), setKey: (k) => { const a = S().agents.find((a) => a.web); if (a) { a.keyHash = k; store.save(); } },
    run: (name, args) => { const a = S().agents.find((a) => a.web); if (!a) throw new Error('This connection was removed.'); return api.run(a, name, args); } });
  updater = new Updater({ changed: () => changed(false), beforeInstall: () => store.flush() });
  extensions = new Extensions(store, { sessionFor, changed, hooks: (wid) => ({
    createTab: async (d) => { const t = browser.openTab(wid, loadable(d.url) ? d.url : '', { focus: d.active !== false }); return [ensureView(t.id).webContents, win]; },
    selectTab: (wc) => { for (const [tid, v] of views) if (v.webContents === wc) commands.selectTab(tid); },
    removeTab: (wc) => { for (const [tid, v] of views) if (v.webContents === wc) browser.closeTab(tid); },
    createWindow: async (d) => { const u = [].concat(d.url || [])[0]; browser.openTab(wid, loadable(u) ? u : ''); return win; }
  }) });
  // Messages from web pages. Only a tab's own top page counts, and its address is taken from the browser, not from the page.
  const fromTab = (e) => { for (const [tid, v] of views) if (v.webContents === e.sender && e.senderFrame === e.sender.mainFrame) return { ...findTab(tid), url: e.senderFrame.url }; };
  ipcMain.on('store-install', (e) => { const x = fromTab(e), xid = x?.t && inStore(x.url); if (xid) installFrom(xid, x.w); });
  ipcMain.on('login-form', (e, has) => { const x = fromTab(e); if (x?.t) { has === true ? loginForms.add(x.t.id) : loginForms.delete(x.t.id); changed(false); } });
  ipcMain.on('login-used', (e, d) => { const x = fromTab(e); if (x?.t && S().settings.savePasswords && passwords.offer(x.w.id, x.url, d?.username || '', d?.password)) changed(false); });
  win = new BrowserWindow({ width: 1360, height: 860, minWidth: 720, minHeight: 480, title: 'WorkBro', icon: path.join(__dirname, '../ui/icon.png'), backgroundColor: '#e9ece8', autoHideMenuBar: true,
    webPreferences: { preload: path.join(__dirname, 'preload.js'), sandbox: true, contextIsolation: true } });
  win.webContents.on('will-navigate', (e) => e.preventDefault());
  win.webContents.setWindowOpenHandler(() => ({ action: 'deny' }));
  for (const [name, fn] of Object.entries(commands)) ipcMain.handle(name, (e, ...a) => { if (e.sender !== win.webContents) throw new Error('Not allowed'); return fn(...a); });
  win.on('resize', () => show()); setInterval(() => rest().catch(() => {}), 30000); win.on('closed', () => { win = null; store.flush(true); app.quit(); });
  shortcuts();
  api = createApi({ store, browser, askUser, changed: () => changed(false) });
  try { await api.start(PORT); }
  catch (e) { serverError = e.code === 'EADDRINUSE' ? `Port ${PORT} is already used by another program, so agents can't connect.` : e.message; }
  if (!S().whatsappReset) { // earlier versions may have stored WhatsApp's "update Chrome" page
    await Promise.all(S().workspaces.map((w) => sessionFor(w.id).clearStorageData({ origin: 'https://web.whatsapp.com', storages: ['serviceworkers', 'cachestorage'] }).catch(() => {}))); S().whatsappReset = true; store.save();
  }
  await win.loadFile(path.join(__dirname, '../ui/index.html')); show(); changed(false);
});
app.on('before-quit', () => { remote?.child?.kill(); store?.flush(true); });
