// Runs the real app with a throwaway profile against a local test site.
const { _electron } = require('playwright-core'), http = require('http'), fs = require('fs'), os = require('os'), path = require('path'), assert = require('assert');
const { Client } = require('@modelcontextprotocol/sdk/client/index.js'), { StdioClientTransport } = require('@modelcontextprotocol/sdk/client/stdio.js');
const EXE = process.env.WORKBRO_EXE; // set this to test an installed copy
const root = path.join(__dirname, '..'), PORT = '47999', step = (s) => console.log('ok  ' + s), sleep = (ms) => new Promise((r) => setTimeout(r, ms));
(async () => {
  let posts = 0;
  const site = http.createServer((q, r) => {
    if (q.method === 'POST') posts++;
    const c = (q.headers.cookie || '').match(/user=(\w+)/)?.[1]; const u = new URL(q.url, 'http://x');
    const head = { 'content-type': 'text/html' }; if (u.searchParams.get('login')) head['set-cookie'] = `user=${u.searchParams.get('login')}; Max-Age=9999`;
    r.writeHead(200, head); r.end(`<title>Site ${u.pathname}</title><h1>Hello ${c || 'guest'}</h1><a href="/next">Next page</a><form method=post action=/sent><input name=msg aria-label=Message><input type=password aria-label=Password><button>Send</button></form><a href="/pop" target=_blank>Blank</a>`);
  }).listen(0); await new Promise((r) => site.on('listening', r)); const base = `http://127.0.0.1:${site.address().port}`;
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'wb-'));
  const launch = () => _electron.launch({ executablePath: EXE || require('electron'), args: [...(process.platform === 'linux' ? ['--no-sandbox'] : []), `--user-data-dir=${dir}`, ...(EXE ? [] : [root])], env: { ...process.env, WORKBRO_PORT: PORT } });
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
  await ui.click('#compact'); await sleep(200); assert((await state()).compact && !(await ui.isVisible('#tabs'))); if (process.env.SHOTS) await shot('sidebar-hidden');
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
  for (const h of [{ authorization: 'Bearer nope' }, { authorization: 'Bearer ' + cfg.env.WORKBRO_KEY, origin: 'https://evil.com' }]) assert((await fetch(`http://127.0.0.1:${PORT}/list_workspaces`, { method: 'POST', headers: h, body: '{}' })).status >= 401); step('wrong keys and web pages are refused');
  if (process.env.SHOTS) { await shot('browse'); await ui.click('[data-panel=agents]'); await shot('agents'); await ui.click('[data-panel=activity]'); await shot('activity'); await ui.click('[data-panel=activity]'); }
  r = (await tool('create_workspace', { name: 'Temp' })).j; await Promise.all([tool('delete_workspace', { workspace_id: r.workspace_id }), answer(true)]); assert.equal((await state()).workspaces.length, 2); step('delete asks first');
  await mcp.close(); await app.close(); app = await launch(); ui = await app.firstWindow(); await ui.waitForSelector('.tab');
  s = await state(); assert.equal(s.workspaces[1].tabs.length, 2); await ui$('selectWorkspace', A); await sleep(1200);
  const txt = await app.evaluate(async ({ webContents }) => Promise.all(webContents.getAllWebContents().map((w) => w.executeJavaScript('document.body.innerText')))); assert(txt.some((t) => t.includes('Hello ali'))); step('tabs and logins survive a restart');
  await app.close(); site.close(); fs.rmSync(dir, { recursive: true, force: true }); console.log('all passed'); process.exit(0);
})().catch((e) => { console.error(e); process.exit(1); });
