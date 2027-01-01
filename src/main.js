const { app, BrowserWindow, WebContentsView, Menu, ipcMain, session, dialog, clipboard } = require('electron');
const path = require('path'), crypto = require('crypto');
const { Store, id, sha } = require('./store');
const { createApi } = require('./server');
const { LEVELS, safeUrl } = require('./access');

const PORT = Number(process.env.WORKBRO_PORT || 47821);
const SIDEBAR = 268, RAIL = 50, GAP = 8;
const COLORS = ['#4f7a5b', '#3f6c9c', '#a8623a', '#7a5a96', '#a24b5e', '#3d7f83', '#8a7432'];

if (!app.requestSingleInstanceLock()) app.quit();
app.on('second-instance', () => { if (win) { win.restore(); win.focus(); } });

let win, store, panel = false, serverError = null;
const views = new Map();      // tabId -> WebContentsView
const loading = new Set(), icons = new Map(), errors = new Map(), agentSeen = new Map();
const approvals = new Map();

const S = () => store.state;
const wsOf = (wid) => S().workspaces.find((w) => w.id === wid);
const find = (tid) => { for (const w of S().workspaces) { const t = w.tabs.find((t) => t.id === tid); if (t) return { w, t }; } return {}; };
const current = () => { const w = wsOf(S().activeWorkspace); return { w, t: w?.tabs.find((t) => t.id === w.activeTab) }; };

// ---------- Telling the sidebar what changed ----------
let queued = false;
function changed(save = true) {
  if (save) store.save();
  if (queued) return; queued = true;
  setImmediate(() => { queued = false; if (win && !win.isDestroyed()) win.webContents.send('state', snapshot()); });
}
function snapshot() {
  const { t } = current(), nav = t && views.get(t.id)?.webContents.navigationHistory;
  return {
    workspaces: S().workspaces.map((w) => ({ ...w, tabs: w.tabs.map((t) => ({ ...t, icon: icons.get(t.id), error: errors.get(t.id), loading: loading.has(t.id), agent: Date.now() - (agentSeen.get(t.id) || 0) < 4000 })) })),
    activeWorkspace: S().activeWorkspace, compact: S().compact && !approvals.size, canBack: !!nav?.canGoBack(), canForward: !!nav?.canGoForward(),
    agents: S().agents.map(({ keyHash, ...a }) => a), activity: store.activity.slice(0, 200),
    approvals: [...approvals.values()].map(({ id, agent, what }) => ({ id, agent, what })), serverError, port: PORT
  };
}

// ---------- Workspaces: each one has its own storage partition ----------
const ready = new Set();
function sessionFor(wid) {
  const s = session.fromPartition('persist:' + wid);
  if (!ready.has(wid)) {
    ready.add(wid);
    const quiet = new Set(['fullscreen', 'clipboard-sanitized-write', 'pointerLock']), asked = new Map();
    const NAMES = { media: 'use your camera or microphone', geolocation: 'know your location', notifications: 'show notifications', 'clipboard-read': 'read your clipboard', 'display-capture': 'share your screen' };
    s.setPermissionCheckHandler((wc, p, origin) => quiet.has(p) || asked.get(origin.replace(/\/$/, '') + p) === true);
    s.setPermissionRequestHandler(async (wc, p, done, d) => {
      if (quiet.has(p)) return done(true);
      if (!NAMES[p]) return done(false);
      let origin; try { origin = new URL(d.requestingUrl || wc.getURL()).origin; } catch { return done(false); }
      if (!asked.has(origin + p)) {
        const r = await dialog.showMessageBox(win, { message: `${origin} wants to ${NAMES[p]}.`, detail: `Workspace: ${wsOf(wid)?.name}`, buttons: ['Allow', 'Block'], defaultId: 1, cancelId: 1 });
        asked.set(origin + p, r.response === 0);
      }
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
    store.dropHistory(wid); show(); changed();
    const s = sessionFor(wid); await s.clearStorageData(); await s.clearCache(); await s.clearAuthCache();
  },
  openTab(wid, url = '', { focus = true } = {}) {
    const w = wsOf(wid), t = { id: id('tab'), url, title: url ? '' : 'New tab' };
    w.tabs.push(t); if (focus || !w.activeTab) w.activeTab = t.id;
    if (url) { const v = ensureView(t.id); v.webContents.loadURL(url).catch(() => {}); }
    show(); changed(); return t;
  },
  closeTab(tid) {
    const { w, t } = find(tid); if (!t) return;
    const i = w.tabs.indexOf(t); w.tabs.splice(i, 1); dropView(tid);
    for (const a of S().agents) delete a.grants.tabs[tid];
    if (w.activeTab === tid) w.activeTab = (w.tabs[i] || w.tabs[i - 1])?.id || null;
    show(); changed();
  },
  navigate(tid, url) {
    const { t } = find(tid); if (!t || !safeUrl(url)) return;
    const v = ensureView(tid); errors.delete(tid); t.url = url; v.webContents.loadURL(url).catch(() => {}); show(); changed();
  },
  back(tid) { const h = views.get(tid)?.webContents.navigationHistory; if (h?.canGoBack()) h.goBack(); },
  async contents(tid) {
    const { t } = find(tid); if (!t?.url) throw new Error('This tab is empty. Use navigate first.');
    if (!views.has(tid)) { ensureView(tid).webContents.loadURL(t.url).catch(() => {}); await this.settled(tid); }
    return views.get(tid).webContents;
  },
  // Wait for loading to finish, but never longer than 20 seconds.
  async settled(tid, pause = 250) {
    await new Promise((r) => setTimeout(r, pause));
    for (let i = 0; i < 200 && views.get(tid)?.webContents.isLoadingMainFrame(); i++) await new Promise((r) => setTimeout(r, 100));
  },
  markAgent(tid) { agentSeen.set(tid, Date.now()); changed(false); setTimeout(() => changed(false), 4100); }
};

// ---------- Tabs ----------
function ensureView(tid) {
  if (views.has(tid)) return views.get(tid);
  const { w } = find(tid), sess = sessionFor(w.id);
  const v = new WebContentsView({ webPreferences: { session: sess, sandbox: true, contextIsolation: true, nodeIntegration: false } });
  const wc = v.webContents; views.set(tid, v);
  v.setVisible(false); v.setBorderRadius(10); win.contentView.addChildView(v); v.setBounds(area());
  const upd = (o) => { const { t } = find(tid); if (t) { Object.assign(t, o); changed(); } };
  const visited = () => { const u = wc.getURL(); if (!safeUrl(u)) return; upd({ url: u }); store.addHistory(w.id, u, wc.getTitle()); };
  wc.on('did-navigate', () => { icons.delete(tid); if (safeUrl(wc.getURL()) && errors.delete(tid)) show(); visited(); });
  wc.on('did-navigate-in-page', (e, u, main) => main && visited());
  wc.on('page-title-updated', (e, title) => { upd({ title }); const h = store.history(w.id)[0]; if (h?.url === wc.getURL()) h.title = title; });
  wc.on('did-start-loading', () => { loading.add(tid); changed(false); });
  wc.on('did-stop-loading', () => { loading.delete(tid); changed(false); });
  wc.on('did-fail-load', (e, code, desc, url, main) => { if (main && code !== -3) { errors.set(tid, desc); upd({ url, title: "Page didn't open" }); show(); } });
  wc.on('render-process-gone', () => upd({ title: 'This tab crashed. Press Ctrl+R.' }));
  wc.on('page-favicon-updated', async (e, list) => {
    try { // fetched with the workspace's own session, so sites can't link workspaces through it
      const u = list.find((u) => /^(https?|data):/.test(u)); if (!u) return;
      if (u.startsWith('data:')) { if (u.length < 2e5) icons.set(tid, u); }
      else { const r = await sess.fetch(u), type = r.headers.get('content-type') || '', b = Buffer.from(await r.arrayBuffer()); if (r.ok && type.startsWith('image/') && b.length < 2e5) icons.set(tid, `data:${type.split(';')[0]};base64,${b.toString('base64')}`); }
      changed(false);
    } catch {}
  });
  wc.on('will-navigate', (d) => { if (!safeUrl(d.url)) d.preventDefault(); });
  wc.on('context-menu', (e, p) => {
    const m = [];
    if (safeUrl(p.linkURL)) m.push({ label: 'Open link in new tab', click: () => browser.openTab(w.id, p.linkURL, { focus: false }) }, { label: 'Copy link', click: () => clipboard.writeText(p.linkURL) }, { type: 'separator' });
    if (p.isEditable) m.push({ role: 'cut' }, { role: 'copy' }, { role: 'paste' }); else if (p.selectionText) m.push({ role: 'copy' });
    m.push({ label: 'Back', enabled: wc.navigationHistory.canGoBack(), click: () => wc.navigationHistory.goBack() }, { label: 'Reload', click: () => wc.reload() });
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
    if (safeUrl(url) && wsOf(wid)) browser.openTab(wid, url, { focus: disposition !== 'background-tab' });
    return { action: 'deny' };
  });
  wc.on('did-create-window', (child) => popups(child.webContents, wid));
}
function dropView(tid) {
  const v = views.get(tid); views.delete(tid); icons.delete(tid); errors.delete(tid); loading.delete(tid);
  if (v) { win.contentView.removeChildView(v); v.webContents.close(); }
}
function area() {
  const [w, h] = win.getContentSize(), x = S().compact && !approvals.size ? RAIL : SIDEBAR;
  return { x, y: GAP, width: Math.max(100, w - x - GAP), height: Math.max(100, h - GAP * 2) };
}
function show() {
  const { t } = current();
  if (t?.url && !views.has(t.id)) ensureView(t.id).webContents.loadURL(t.url).catch(() => {}); // saved tabs load when first opened
  for (const [tid, v] of views) { const on = tid === t?.id && !panel && !!t.url && !errors.has(tid); v.setBounds(area()); v.setVisible(on); }
}
function toUrl(text) {
  text = text.trim();
  if (/^https?:\/\//i.test(text)) return text;
  if (/^(localhost|127\.0\.0\.1)(:\d+)?(\/|$)/.test(text)) return 'http://' + text;
  if (/^[^\s/]+\.[a-z]{2,}(:\d+)?([/?#]|$)/i.test(text)) return 'https://' + text;
  return 'https://www.google.com/search?q=' + encodeURIComponent(text);
}

// ---------- Approvals ----------
function askUser(agent, what) {
  return new Promise((resolve) => {
    const a = { id: id('ok'), agent: agent.name, what, done: (v) => { clearTimeout(timer); if (approvals.delete(a.id)) { resolve(v); show(); changed(false); } } };
    const timer = setTimeout(() => a.done(false), 120000);
    approvals.set(a.id, a); show(); changed(false); win.flashFrame(true);
  });
}

// ---------- Commands from the sidebar ----------
const focusAddress = () => { if (S().compact) toggleCompact(); win.webContents.focus(); win.webContents.send('focus-address'); };
const toggleCompact = () => { S().compact = !S().compact; show(); changed(); };
const selectWs = (wid) => { if (wsOf(wid)) { S().activeWorkspace = wid; show(); changed(); } };
const newKey = (a) => { const k = 'wb_' + crypto.randomBytes(24).toString('hex'); a.keyHash = sha(k); return k; };
// WorkBro.exe doubles as the Node runtime for the connector, so agents need nothing else installed.
const config = (a, key) => ({ mcpServers: { workbro: { command: process.execPath, args: [path.join(__dirname, 'mcp.js')], env: { ELECTRON_RUN_AS_NODE: '1', WORKBRO_KEY: key, ...(PORT !== 47821 && { WORKBRO_PORT: String(PORT) }) } } } });
const commands = {
  state: () => snapshot(),
  selectWorkspace: selectWs,
  createWorkspace: (name) => { const w = browser.createWorkspace(String(name || 'New workspace').slice(0, 60)); selectWs(w.id); },
  renameWorkspace: (wid, name) => browser.renameWorkspace(wid, String(name).slice(0, 60)),
  deleteWorkspace: async (wid) => {
    const r = await dialog.showMessageBox(win, { type: 'warning', message: `Delete "${wsOf(wid)?.name}"?`, detail: 'Its tabs, logins, cache and history will be permanently removed.', buttons: ['Delete', 'Cancel'], defaultId: 1, cancelId: 1 });
    if (r.response === 0) await browser.deleteWorkspace(wid).catch((e) => dialog.showMessageBox(win, { message: e.message }));
  },
  newTab: () => { browser.openTab(S().activeWorkspace); win.webContents.focus(); win.webContents.send('focus-start'); },
  selectTab: (tid) => { const { w } = find(tid); if (w) { w.activeTab = tid; show(); changed(); } },
  closeTab: (tid) => browser.closeTab(tid),
  go: (text) => { if (!String(text).trim()) return; const { w, t } = current(), u = toUrl(String(text)); if (t) browser.navigate(t.id, u); else browser.openTab(w.id, u); views.get(current().t.id)?.webContents.focus(); },
  back: () => { const { t } = current(); if (t) browser.back(t.id); },
  forward: () => { const { t } = current(), h = t && views.get(t.id)?.webContents.navigationHistory; if (h?.canGoForward()) h.goForward(); },
  reload: () => { const { t } = current(); if (!t?.url) return; if (errors.has(t.id)) browser.navigate(t.id, t.url); else views.get(t.id)?.webContents.reload(); },
  compact: toggleCompact,
  panel: (open) => { panel = !!open; show(); },
  history: (wid, q = '') => store.history(wid).filter((h) => (h.url + h.title).toLowerCase().includes(String(q).toLowerCase())).slice(0, 300),
  clearHistory: (wid) => store.clearHistory(wid),
  addAgent: (name) => { const a = { id: id('agent'), name: String(name || 'Claude').slice(0, 40), grants: { environment: 'none', workspaces: {}, tabs: {} } }; const k = newKey(a); S().agents.push(a); changed(); return config(a, k); },
  rekeyAgent: (aid) => { const a = S().agents.find((a) => a.id === aid); if (!a) return; const k = newKey(a); changed(); return config(a, k); },
  removeAgent: (aid) => { S().agents = S().agents.filter((a) => a.id !== aid); changed(); },
  grant: (aid, scope, target, level) => {
    const a = S().agents.find((a) => a.id === aid); if (!a || (level && !LEVELS.includes(level))) return;
    if (scope === 'environment') a.grants.environment = level || 'none';
    else if (scope === 'workspaces' || scope === 'tabs') { if (level) a.grants[scope][target] = level; else delete a.grants[scope][target]; }
    changed();
  },
  approve: (aid, yes) => approvals.get(aid)?.done(yes === true),
  copy: (text) => clipboard.writeText(String(text))
};

function menu() {
  const cycle = (d) => { const { w } = current(); if (!w.tabs.length) return; const i = w.tabs.findIndex((t) => t.id === w.activeTab); commands.selectTab(w.tabs[(i + d + w.tabs.length) % w.tabs.length].id); };
  const wc = () => { const { t } = current(); return t && views.get(t.id)?.webContents; };
  const zoom = (d) => { const c = wc(); if (c) c.setZoomLevel(d ? c.getZoomLevel() + d : 0); };
  const I = (label, accelerator, click) => ({ label, accelerator, click });
  Menu.setApplicationMenu(Menu.buildFromTemplate([
    { label: 'Browser', submenu: [I('New tab', 'CmdOrCtrl+T', commands.newTab), I('Close tab', 'CmdOrCtrl+W', () => { const { t } = current(); if (t) browser.closeTab(t.id); }),
      I('Address bar', 'CmdOrCtrl+L', focusAddress), I('Hide or show sidebar', 'CmdOrCtrl+B', toggleCompact), { role: 'quit' }] },
    { role: 'editMenu' },
    { label: 'Go', submenu: [I('Back', 'Alt+Left', commands.back), I('Forward', 'Alt+Right', commands.forward), I('Reload', 'CmdOrCtrl+R', commands.reload), I('Next tab', 'Ctrl+Tab', () => cycle(1)), I('Previous tab', 'Ctrl+Shift+Tab', () => cycle(-1)),
      I('Zoom in', 'CmdOrCtrl+=', () => zoom(0.5)), I('Zoom out', 'CmdOrCtrl+-', () => zoom(-0.5)), I('Reset zoom', 'CmdOrCtrl+0', () => zoom(0)), I('Page tools', 'F12', () => wc()?.toggleDevTools())] },
    { label: 'Workspaces', submenu: Array.from({ length: 9 }, (_, i) => I(`Workspace ${i + 1}`, `CmdOrCtrl+${i + 1}`, () => { const w = S().workspaces[i]; if (w) selectWs(w.id); })) }
  ]));
}

app.whenReady().then(async () => {
  store = new Store(path.join(app.getPath('userData'), 'workspace-data'));
  win = new BrowserWindow({ width: 1360, height: 860, minWidth: 720, minHeight: 480, title: 'WorkBro', icon: path.join(__dirname, '../ui/icon.png'), backgroundColor: '#e9ece8', autoHideMenuBar: true,
    webPreferences: { preload: path.join(__dirname, 'preload.js'), sandbox: true, contextIsolation: true } });
  win.webContents.on('will-navigate', (e) => e.preventDefault());
  win.webContents.setWindowOpenHandler(() => ({ action: 'deny' }));
  for (const [name, fn] of Object.entries(commands)) ipcMain.handle(name, (e, ...a) => { if (e.sender !== win.webContents) throw new Error('Not allowed'); return fn(...a); });
  win.on('resize', show); win.on('closed', () => { win = null; store.flush(); app.quit(); });
  menu();
  try { await createApi({ store, browser, askUser, changed: () => changed(false) }).start(PORT); }
  catch (e) { serverError = e.code === 'EADDRINUSE' ? `Port ${PORT} is already used by another program, so agents can't connect.` : e.message; }
  await win.loadFile(path.join(__dirname, '../ui/index.html')); show(); changed(false);
});
app.on('before-quit', () => store?.flush());
