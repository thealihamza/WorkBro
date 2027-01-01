// Windows only: the installed app finds version 99.0.0 on a local server, downloads it, restarts and keeps its data.
const { _electron } = require('playwright-core'), http = require('http'), fs = require('fs'), path = require('path'), assert = require('assert'), cp = require('child_process');
const home = path.join(process.env.LOCALAPPDATA, 'Programs', 'WorkBro'), exe = path.join(home, 'WorkBro.exe'), next = path.join(__dirname, '..', 'dist-next'), sleep = (ms) => new Promise((r) => setTimeout(r, ms));
const version = () => { try { return cp.execFileSync('powershell', ['-NoProfile', '-Command', `(Get-Item '${exe}').VersionInfo.ProductVersion`]).toString().trim(); } catch { return ''; } };
(async () => {
  const files = http.createServer((q, r) => { const f = path.join(next, path.basename(decodeURIComponent(q.url.split('?')[0]))); if (!fs.existsSync(f)) { r.writeHead(404); return r.end(); } r.writeHead(200, { 'content-length': fs.statSync(f).size }); fs.createReadStream(f).pipe(r); });
  await new Promise((r) => files.listen(0, '127.0.0.1', r));
  fs.writeFileSync(path.join(home, 'resources', 'app-update.yml'), `provider: generic\nurl: http://127.0.0.1:${files.address().port}\nupdaterCacheDirName: workbro-updater\n`);
  const before = version(); assert(before && !before.startsWith('99'), before);
  const app = await _electron.launch({ executablePath: exe }), ui = await app.firstWindow(); await ui.waitForSelector('#switcher button');
  await ui.evaluate(() => wb.call('createWorkspace', 'Kept')); await sleep(800);
  const agent = cp.spawn(exe, [path.join(home, 'resources', 'app.asar', 'src', 'mcp.js')], { env: { ...process.env, ELECTRON_RUN_AS_NODE: '1' }, stdio: 'pipe' }); agent.on('error', () => {}); // Claude's connector may be running during an update
  await ui.click('.nav #menu', { trial: true }); await ui.evaluate(() => wb.call('update', 'check')); await ui.click('#cards >> text=Update now', { timeout: 30000 }); await ui.waitForSelector('#cards >> text=Restart and update', { timeout: 120000 }); console.log('ok  update found and downloaded');
  ui.click('#cards >> text=Restart and update').catch(() => {});
  for (let i = 0; i < 90 && !version().startsWith('99'); i++) await sleep(2000);
  assert(version().startsWith('99'), 'still ' + version()); console.log(`ok  updated from ${before} to ${version()}`);
  let running = ''; for (let i = 0; i < 20 && !running.includes('WorkBro.exe'); i++) { await sleep(1500); running = cp.execSync('tasklist').toString(); } assert(running.includes('WorkBro.exe')); console.log('ok  the app reopened by itself');
  const state = JSON.parse(fs.readFileSync(path.join(process.env.APPDATA, 'WorkBro', 'workspace-data', 'state.json'), 'utf8')); assert(state.workspaces.some((w) => w.name === 'Kept')); console.log('ok  workspaces were kept'); process.exit(0);
})().catch((e) => { console.error(e); process.exit(1); });
