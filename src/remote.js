// Web connection: lets Claude's website (or another web assistant) reach WorkBro through a temporary secure Cloudflare link.
// Off until you turn it on. Only one secret address answers; the browser itself and the local agent server are never exposed.
const http = require('http'), crypto = require('crypto'), fs = require('fs'), path = require('path'), { spawn, execFile } = require('child_process');
const { StreamableHTTPServerTransport } = require('@modelcontextprotocol/sdk/server/streamableHttp.js');
const { build, reply, problem } = require('./mcp-tools'), { sha } = require('./store');
const TOOL = 'https://github.com/cloudflare/cloudflared/releases/latest/download/cloudflared-windows-amd64.exe';

// run(name, args) does the work with the web agent's own permissions.
function handler(secretHash, run, version) {
  return async (req, res) => {
    const end = (code) => { res.writeHead(code, { 'content-type': 'text/plain', 'cache-control': 'no-store' }); res.end(); };
    const key = /^\/mcp\/([\w-]{20,100})$/.exec(req.url)?.[1];
    if (!key || !crypto.timingSafeEqual(Buffer.from(sha(key)), Buffer.from(secretHash))) return end(404);
    if (req.method !== 'POST') return end(405);
    let body = ''; try { for await (const c of req) { body += c; if (body.length > 1e6) return end(413); } body = JSON.parse(body); } catch { return end(400); }
    const server = build(async (name, args) => { try { return reply(await run(name, args)); } catch (e) { return problem(e.message); } }, version), t = new StreamableHTTPServerTransport({ sessionIdGenerator: undefined, enableJsonResponse: true });
    res.on('close', () => { t.close(); server.close(); });
    try { await server.connect(t); await t.handleRequest(req, res, body); } catch (e) { console.error('web connection', e.message); if (!res.headersSent) end(500); }
  };
}
class Remote {
  constructor({ dir, run, changed, setKey, version }) { Object.assign(this, { dir, run, changed, setKey, version }); this.state = { step: 'off' }; }
  set(s) { this.state = s; this.changed(); }
  async tool() {
    const file = path.join(this.dir, 'cloudflared.exe');
    // Windows itself confirms the file is intact and signed by Cloudflare. PSModulePath is dropped because a newer PowerShell's value breaks this command.
    const signed = () => new Promise((ok) => {
      const env = { ...process.env, WB_FILE: file }; for (const k of Object.keys(env)) if (k.toLowerCase() === 'psmodulepath') delete env[k];
      const script = "$s = Get-AuthenticodeSignature -LiteralPath $env:WB_FILE; if ($s.Status -eq 'Valid' -and $s.SignerCertificate.GetNameInfo('SimpleName', $false) -eq 'Cloudflare, Inc.') { 'yes' }";
      execFile(path.join(process.env.SystemRoot || 'C:\\Windows', 'System32', 'WindowsPowerShell', 'v1.0', 'powershell.exe'), ['-NoProfile', '-NonInteractive', '-EncodedCommand', Buffer.from(script, 'utf16le').toString('base64')], { env, windowsHide: true }, (e, out) => ok(!e && out.trim() === 'yes'));
    });
    if (fs.existsSync(file) && await signed()) return file;
    this.set({ step: 'downloading' }); fs.mkdirSync(this.dir, { recursive: true });
    const r = await fetch(TOOL); if (!r.ok) throw new Error(`The connection tool could not be downloaded (${r.status}).`);
    fs.writeFileSync(file, Buffer.from(await r.arrayBuffer()));
    if (!(await signed())) { fs.rmSync(file, { force: true }); throw new Error("The downloaded tool is not signed by Cloudflare, so WorkBro deleted it."); }
    return file;
  }
  async start() {
    if (!['off', 'error'].includes(this.state.step)) return;
    if (process.platform !== 'win32') return this.set({ step: 'error', message: 'The web connection works in the Windows app.' });
    const turn = this.turn = {}; this.set({ step: 'starting' });
    try {
      const exe = await this.tool(); if (this.turn !== turn) return; this.set({ step: 'starting' });
      const secret = crypto.randomBytes(32).toString('base64url'); this.setKey(sha(secret));
      const server = this.server = http.createServer(handler(sha(secret), this.run, this.version)); await new Promise((ok, no) => { server.once('error', no); server.listen(0, '127.0.0.1', ok); });
      const child = this.child = spawn(exe, ['tunnel', '--no-autoupdate', '--url', `http://127.0.0.1:${server.address().port}`], { windowsHide: true, stdio: ['ignore', 'ignore', 'pipe'] }); let log = '', url;
      const timer = setTimeout(() => { if (this.turn === turn && this.state.step !== 'on') this.fail('Cloudflare did not answer in time. Try again.'); }, 45000);
      child.stderr.on('data', (d) => { if (url && this.state.step === 'on') return; log = (log + d).slice(-20000); url ||= /https:\/\/(?!api\.)[a-z0-9-]+\.trycloudflare\.com/.exec(log)?.[0]; if (url && /Registered tunnel connection/.test(log) && this.turn === turn) { clearTimeout(timer); this.set({ step: 'on', link: `${url}/mcp/${secret}` }); } });
      child.on('error', (e) => this.turn === turn && this.fail(e.message));
      child.on('exit', () => { clearTimeout(timer); if (this.turn === turn) this.fail('The web connection stopped. Turn it on again to get a new link.'); });
    } catch (e) { if (this.turn === turn) this.fail(e.message); }
  }
  fail(message) { this.stop(); this.set({ step: 'error', message }); }
  stop() { this.turn = null; this.child?.kill(); this.server?.close(); this.server?.closeAllConnections?.(); this.child = this.server = null; this.setKey(sha(crypto.randomBytes(32).toString('hex'))); this.set({ step: 'off' }); }
}
module.exports = { Remote, handler };
