// Runs the real app with a throwaway profile against a local test site.
const { _electron } = require('playwright-core'), http = require('http'), fs = require('fs'), os = require('os'), path = require('path'), assert = require('assert');
const { Client } = require('@modelcontextprotocol/sdk/client/index.js'), { StdioClientTransport } = require('@modelcontextprotocol/sdk/client/stdio.js');
const EXE = process.env.WORKBRO_EXE; // set this to test an installed copy
const root = path.join(__dirname, '..'), PORT = '47999', step = (s) => console.log('ok  ' + s), sleep = (ms) => new Promise((r) => setTimeout(r, ms));
(async () => {
  let posts = 0;
  const site = http.createServer((q, r) => {
    if (q.method === 'POST') posts++;
    if (q.url === '/file') { r.writeHead(200, { 'content-type': 'application/octet-stream', 'content-disposition': 'attachment; filename="report.txt"' }); return r.end('hello file'); }
    const c = (q.headers.cookie || '').match(/user=(\w+)/)?.[1]; const u = new URL(q.url, 'http://x');
    const head = { 'content-type': 'text/html' }; const ico = u.pathname === '/icon' ? `<link rel=icon href="data:image/svg+xml,%3Csvg xmlns='http://www.w3.org/2000/svg' viewBox='0 0 9 9'%3E%3Crect width='9' height='9' fill='red'/%3E%3C/svg%3E">` : ''; if (u.searchParams.get('login')) head['set-cookie'] = `user=${u.searchParams.get('login')}; Max-Age=9999`;
    r.writeHead(200, head); r.end(`${ico}<title>Site ${u.pathname}</title><h1>Hello ${c || 'guest'}</h1><a href="/next">Next page</a><form method=post action=/sent><input name=msg aria-label=Message><input type=password aria-label=Password><button>Send</button></form><a href="/pop" target=_blank>Blank</a>`);
  }).listen(0); await new Promise((r) => site.on('listening', r)); const base = `http://127.0.0.1:${site.address().port}`;
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'wb-'));
  const launch = () => _electron.launch({ colorScheme: 'no-override', executablePath: EXE || require('electron'), args: [...(process.platform === 'linux' ? ['--no-sandbox'] : []), `--user-data-dir=${dir}`, ...(EXE ? [] : [root])], env: { ...process.env, WORKBRO_PORT: PORT } });
  let app = await launch(), ui = await app.firstWindow(); await ui.waitForSelector('#switcher button');
  const ui$ = (n, ...a) => ui.evaluate(([n, a]) => wb.call(n, ...a), [n, a]), state = () => ui$('state');
  let s = await state(); const [A, B] = s.workspaces.map((w) => w.id);
  const views = () => app.evaluate(({ BrowserWindow }) => BrowserWindow.getAllWindows().length);

  const shot = async (n) => { await sleep(500); const f = path.join(process.env.SHOTS, n + '.png'), run = require('child_process').execFileSync;
    if (process.platform === 'win32') run('powershell', ['-NoProfile', '-Command', `Add-Type -A System.Windows.Forms,System.Drawing; $b=[Windows.Forms.Screen]::PrimaryScreen.Bounds; $i=New-Object Drawing.Bitmap $b.Width,$b.Height; [Drawing.Graphics]::FromImage($i).CopyFromScreen(0,0,0,0,$i.Size); $i.Save('${f}')`]);
    else run('import', ['-window', 'root', f]);  };
  // Typed like a person, because calling the app's functions directly once hid a bug that blocked typing.
  await sleep(500); await ui.keyboard.type('hello'); assert.equal(await ui.inputValue('.start input'), 'hello'); step('start box is focused and accepts typing');
  await ui.click('#wsname'); await ui.keyboard.press('End'); await ui.keyboard.type(' two'); await ui.keyboard.press('Enter'); await sleep(200); assert.equal((await state()).workspaces[0].name, 'Personal two'); step('workspace can be renamed by typing');
  await ui.click('#compact'); await sleep(200); assert((await state()).compact && !(await ui.isVisible('#address'))); if (process.env.SHOTS) await shot('sidebar-hidden');
  await ui.click('#compact'); await sleep(200); assert(!(await state()).compact && await ui.isVisible('#tabs')); step('sidebar hides and comes back with the same button');
  await ui.click('.start input'); await ui.keyboard.press('ControlOrMeta+a'); await ui.keyboard.type('127.0.0.1:9'); await ui.keyboard.press('Enter'); await ui.waitForSelector('text=This page didn\'t open'); step('a page that fails to load says so');
  await ui.click('#address'); await ui.keyboard.type(base + '/'); await ui.keyboard.press('Enter'); await sleep(900); assert.equal((await state()).workspaces[0].tabs[0].title, 'Site /'); step('address bar opens a typed address');
  await ui$('go', base + '/?login=ali'); await sleep(900); await ui$('go', base + '/'); await sleep(700);
  await ui$('selectWorkspace', B); await ui$('go', base + '/'); await sleep(900);
  s = await state(); const tA = s.workspaces[0].tabs[0].id, tB = s.workspaces[1].tabs[0].id;
  assert.equal(await views(), 1); step('two workspaces share one window');

  const cfg = (await ui$('addAgent', 'Claude')).mcpServers.workbro;
  const mcp = new Client({ name: 't', version: '1' }); await mcp.connect(new StdioClientTransport({ command: cfg.command, args: cfg.args, env: { ...process.env, ...cfg.env } }));
  const tool = async (name, a = {}) => { const r = await mcp.callTool({ name, arguments: a }); return { bad: !!r.isError, t: r.content[0].text, j: r.isError ? null : JSON.parse(r.content[0].text) }; };
  const ag = (await state()).agents[0].id;
  assert.deepEqual((await tool('list_workspaces')).j, []); assert((await tool('read_page', { tab_id: tA })).bad); step('new agent sees nothing');
  await ui$('grant', ag, 'tabs', tA, 'read'); let r = await tool('list_workspaces'); assert.equal(r.j.length, 1); assert.equal(r.j[0].tabs.length, 1);
  assert((await tool('navigate', { tab_id: tA, url: base + '/x' })).bad); assert((await tool('open_tab', { workspace_id: A, url: base })).bad); step('single shared tab is read-only');
  await ui$('grant', ag, 'environment', null, 'act'); await ui$('grant', ag, 'tabs', tA, null);
  const pA = await tool('read_page', { tab_id: tA }), pB = await tool('read_page', { tab_id: tB });
  assert(pA.j.text.includes('Hello ali')); assert(pB.j.text.includes('Hello guest')); step('logins are isolated between workspaces (read from a background tab)');
  const hA = (await tool('get_history', { workspace_id: A })).j, hB = (await tool('get_history', { workspace_id: B })).j; assert(hA.length >= 2 && hB.length === 1); step('history is separate');
  const el = (p, l) => p.j.elements.find((e) => e.label === l).ref;
  r = await tool('click', { tab_id: tB, ref: el(pB, 'Next page') }); assert(r.j.url.endsWith('/next'), r.t); step('agent clicks a normal link');
  let p = await tool('read_page', { tab_id: tB }); r = await tool('type_text', { tab_id: tB, ref: el(p, 'Message'), text: 'hi' }); assert(!r.bad, r.t);
  r = await tool('type_text', { tab_id: tB, ref: el(p, 'Password'), text: 'x' }); assert(r.bad); step('agent cannot fill a password');
  const answer = async (yes) => { await ui.waitForSelector('.approval'); if (process.env.SHOTS && yes) await shot('approval'); await ui.click(yes ? '.approval .main' : '.approval .btn:not(.main)'); };
  [r] = await Promise.all([tool('click', { tab_id: tB, ref: el(p, 'Send') }), answer(false)]); assert(r.bad && posts === 0); step('Send waits for approval; Deny blocks it');
  [r] = await Promise.all([tool('click', { tab_id: tB, ref: el(p, 'Send') }), answer(true)]); assert(!r.bad && posts === 1, r.t); step('Allow once sends it');
  assert((await tool('navigate', { tab_id: tB, url: 'file:///etc/passwd' })).bad); step('local files are blocked');
  p = await tool('read_page', { tab_id: tB }); await tool('click', { tab_id: tB, ref: el(p, 'Blank') }); await sleep(500); assert.equal((await state()).workspaces[1].tabs.length, 2); assert.equal(await views(), 1); step('new-window links open as tabs in the same workspace');
  r = await mcp.callTool({ name: 'screenshot', arguments: { tab_id: tA } }); assert(r.content[0].type === 'image' && r.content[0].data.length > 2000, JSON.stringify(r).slice(0, 200)); step('agent can see a background tab'); assert(!(await tool('scroll', { tab_id: tB })).bad);

  // ---- browser features ----
  const evalTab = (url, code) => app.evaluate(async ({ webContents }, [url, code]) => webContents.getAllWebContents().find((w) => w.getURL().startsWith(url)).executeJavaScript(code, true), [url, code]);
  const dialogs = (response) => app.evaluate(({ dialog }, response) => { dialog.showMessageBox = async () => ({ response }); }, response);
  const until = async (fn, what) => { for (let i = 0; i < 60; i++) { try { if (await fn()) return; } catch {} await sleep(150); } throw new Error('Timed out: ' + what); };
  const openMenu = (name) => app.evaluate(({ BrowserWindow }, n) => BrowserWindow.getAllWindows()[0].webContents.send('open-panel', n), name);
  const dl = fs.mkdtempSync(path.join(os.tmpdir(), 'wbdl-')); await app.evaluate(({ dialog }, d) => { dialog.showOpenDialog = async () => ({ canceled: false, filePaths: [d] }); }, dl); await ui$('chooseDownloadDir');
  const labels = await app.evaluate(({ Menu }) => Menu.getApplicationMenu().items[0].submenu.items.map((i) => i.label)); for (const l of ['Bookmarks', 'History', 'Downloads', 'Extensions', 'Passwords', 'Print', 'Screenshot', 'Find on page', 'Settings']) assert(labels.includes(l), l); step('menu has the browser options');
  await ui$('selectWorkspace', B); await ui$('openUrl', base + '/shop'); await sleep(700);
  await ui.click('#star'); await openMenu('bookmarks'); await ui.waitForSelector('text=Bookmarks in Work'); assert(await ui.isVisible('text=Site /shop') && !(await state()).workspaces[0].bookmarks.length); step('bookmarks are saved per workspace');
  await openMenu('settings'); await ui.selectOption('select[aria-label=search]', 'duckduckgo'); await ui.selectOption('select[aria-label=theme]', 'dark'); await sleep(200); s = await state(); assert(s.settings.search === 'duckduckgo' && s.settings.theme === 'dark' && await ui.evaluate(() => matchMedia('(prefers-color-scheme: dark)').matches)); if (process.env.SHOTS) await shot('settings-dark'); await ui$('set', 'theme', 'light'); step('search engine and appearance can be changed');
  await ui.keyboard.press('Escape'); await sleep(8200); // wait until the tab no longer counts as agent-controlled
  await evalTab(base + '/shop', `location.href='/file'`).catch(() => {}); await until(async () => (await state()).downloads[0]?.state === 'completed', 'download'); assert.equal(fs.readFileSync(path.join(dl, 'report.txt'), 'utf8'), 'hello file'); step('downloads are saved and listed');
  await app.evaluate(({ BrowserWindow }) => BrowserWindow.getAllWindows()[0].webContents.send('open-find')); await ui.waitForSelector('#findtext'); await ui.keyboard.type('Hello'); await until(async () => (await state()).find?.count === 1, 'find'); await ui.click('#findclose'); step('find on page counts matches');
  await ui$('openUrl', base + '/icon'); await until(async () => (await state()).workspaces[1].tabs.at(-1).icon, 'favicon'); const many = (await state()).workspaces[1].tabs.length; await ui$('compact'); await sleep(300);
  assert.equal(await ui.locator('#tabs .open:visible').count(), many); assert(await ui.isVisible('#tabs .on img') && await ui.isVisible('#tabs .letter') && !(await ui.isVisible('#tabs .t'))); if (process.env.SHOTS) await shot('strip');
  await ui.click('#tabs .open >> nth=0'); await sleep(300); s = (await state()).workspaces[1]; assert.equal(s.activeTab, s.tabs[0].id); await ui$('compact'); step('the hidden sidebar shows a button with an icon for every tab');
  await ui.click('#wsicon'); await ui.waitForSelector('.emojis'); await ui.click('.emojis button >> nth=1'); await ui.click('.swatches button >> nth=4'); await sleep(200); s = await state(); assert(s.workspaces[1].icon === '💼' && s.workspaces[1].color === s.colors[4]);
  await app.evaluate(({ dialog }, f) => { dialog.showOpenDialog = async () => ({ canceled: false, filePaths: [f] }); }, path.join(root, 'build', 'icon.png')); await ui$('pickWorkspaceIcon', A); await until(async () => (await state()).workspaces[0].icon?.startsWith('data:image/png'), 'logo'); assert(await ui.isVisible('#switcher img') && await ui.isVisible('#switcher .emoji')); if (process.env.SHOTS) await shot('workspace-icon');
  await ui.keyboard.press('Escape'); step('workspaces can have an emoji or a logo, and a colour');
  const ext = path.join(dir, 'ext'); fs.mkdirSync(ext); fs.writeFileSync(path.join(ext, 'manifest.json'), JSON.stringify({ manifest_version: 3, name: 'Test Ext', version: '1.0', permissions: ['storage', 'tabs'], action: { default_popup: 'p.html' }, background: { service_worker: 'bg.js' }, content_scripts: [{ matches: ['<all_urls>'], js: ['c.js'] }] }));
  fs.writeFileSync(path.join(ext, 'bg.js'), 'chrome.runtime.onMessage.addListener((m,s,r)=>{r("pong")})'); fs.writeFileSync(path.join(ext, 'c.js'), 'chrome.runtime.sendMessage("ping").then(r=>document.documentElement.dataset.ext=r)'); fs.writeFileSync(path.join(ext, 'p.html'), '<h3 id=h>popup</h3><script src=p.js></script>'); fs.writeFileSync(path.join(ext, 'p.js'), 'chrome.tabs.query({active:true,currentWindow:true}).then(t=>h.textContent="tab "+t[0].url)');
  await dialogs(0); await app.evaluate(({ dialog }, d) => { dialog.showOpenDialog = async () => ({ canceled: false, filePaths: [d] }); }, ext); await ui$('loadUnpacked'); await ui$('openUrl', base + '/ext'); await until(async () => (await evalTab(base + '/ext', 'document.documentElement.dataset.ext')) === 'pong', 'extension script'); step('an extension runs on pages and talks to its background script');
  await ui$('selectWorkspace', A); await ui$('openUrl', base + '/noext'); await sleep(900); assert.equal(await evalTab(base + '/noext', 'document.documentElement.dataset.ext'), undefined); step('the extension stays out of other workspaces');
  await ui$('selectWorkspace', B); await ui.click('#exts button'); await until(() => app.evaluate(async ({ webContents }, b) => { const w = webContents.getAllWebContents().find((w) => w.getURL().endsWith('/p.html')); return !!w && (await w.executeJavaScript('h.textContent')) === 'tab ' + b + '/ext'; }, base), 'popup'); step('the extension button opens its popup, which sees the current tab');
  const xid = (await state()).extensions[0].id; await app.evaluate(({ BrowserWindow }) => BrowserWindow.getAllWindows().find((w) => w.webContents.getURL().endsWith('/p.html'))?.destroy());
  if (process.platform === 'linux') await app.evaluate(({ safeStorage }) => safeStorage.setUsePlainTextEncryption(true)); // the test machine has no keyring
  await ui$('openUrl', base + '/login'); await sleep(900); await evalTab(base + '/login', `document.forms[0].msg.value='ali@x.com'; document.querySelector('[type=password]').value='S3cret!'; document.querySelector('form button').click()`); await ui.waitForSelector('text=Save the password for'); if (process.env.SHOTS) await shot('save-password');
  assert(!JSON.stringify(await state()).includes('S3cret!')); await ui.click('#cards .main'); await ui$('openUrl', base + '/login2'); await ui.waitForSelector('text=Fill in a saved login'); await ui.click('#cards .btn'); await until(async () => (await evalTab(base + '/login2', `document.forms[0].msg.value+'|'+document.querySelector('[type=password]').value`)) === 'ali@x.com|S3cret!', 'fill'); step('a login is offered, saved and filled in');
  await sleep(600); assert(process.platform === 'linux' || !fs.readdirSync(path.join(dir, 'workspace-data')).some((f) => f.endsWith('.json') && fs.readFileSync(path.join(dir, 'workspace-data', f), 'utf8').includes('S3cret!'))); const t2 = (await state()).workspaces[1].tabs.at(-1).id; r = await tool('read_page', { tab_id: t2 }); assert(!r.bad && !r.t.includes('S3cret!')); step('agents and saved files never contain the password');
  await ui$('selectWorkspace', A); await ui$('openUrl', base + '/login3'); await sleep(900); assert.equal((await state()).logins.length, 0); await ui$('selectWorkspace', B); step('saved logins stay in their workspace');
  if (process.env.WEB_STORE) { // needs the internet, so it only runs when asked
    await ui$('installExtension', 'https://chromewebstore.google.com/detail/dark-reader/eimadpbcbfnmbkopoojfekhnkhdbieeh'); const x = (await state()).extensions.find((x) => x.id === 'eimadpbcbfnmbkopoojfekhnkhdbieeh'); console.log(x && !x.failed ? `ok  installed ${x.name} ${x.version} from the Chrome Web Store` : 'WEB STORE INSTALL FAILED: ' + JSON.stringify((await state()).note));
    if (x) { await ui$('openUrl', base + '/dark'); await sleep(4000); console.log('info Dark Reader active on page: ' + await evalTab(base + '/dark', `document.documentElement.hasAttribute('data-darkreader-mode') || !!document.querySelector('.darkreader')`)); await ui$('toggleExtension', x.id, B, false); await app.evaluate(({ dialog }) => { dialog.showMessageBox = async () => ({ response: 0 }); }); await ui$('removeExtension', x.id); }
  }
  await ui$('toggleExtension', xid, B, true); if (process.env.SHOTS) for (const n of ['extensions', 'downloads', 'passwords', 'bookmarks']) { await openMenu(n); await shot(n); } await ui.keyboard.press('Escape');
  for (const h of [{ authorization: 'Bearer nope' }, { authorization: 'Bearer ' + cfg.env.WORKBRO_KEY, origin: 'https://evil.com' }]) assert((await fetch(`http://127.0.0.1:${PORT}/list_workspaces`, { method: 'POST', headers: h, body: '{}' })).status >= 401); step('wrong keys and web pages are refused');
  if (process.env.SHOTS) { await shot('browse'); await ui.click('[data-panel=agents]'); await shot('agents'); await ui.click('[data-panel=activity]'); await shot('activity'); await ui.click('[data-panel=activity]'); }
  r = (await tool('create_workspace', { name: 'Temp' })).j; await Promise.all([tool('delete_workspace', { workspace_id: r.workspace_id }), answer(true)]); assert.equal((await state()).workspaces.length, 2); step('delete asks first');
  await mcp.close(); await app.close(); app = await launch(); ui = await app.firstWindow(); await ui.waitForSelector('.tab');
  s = await state(); assert(s.workspaces[1].tabs.length > 2 && s.extensions.length === 1 && s.workspaces[1].bookmarks.length === 1 && s.settings.search === 'duckduckgo'); assert(s.workspaces[1].tabs.some((t) => t.icon) && s.workspaces[0].icon && s.workspaces[1].icon);  await ui$('selectWorkspace', A); await sleep(1200);
  const txt = await app.evaluate(async ({ webContents }) => Promise.all(webContents.getAllWebContents().map((w) => w.executeJavaScript('document.body.innerText')))); assert(txt.some((t) => t.includes('Hello ali'))); step('tabs and logins survive a restart');
  await app.close(); site.close(); fs.rmSync(dir, { recursive: true, force: true }); console.log('all passed'); process.exit(0);
})().catch((e) => { console.error(e); process.exit(1); });
