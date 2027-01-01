const assert = require('assert'), http = require('http'), { handler } = require('../src/remote'), { sha } = require('../src/store');
const { Client } = require('@modelcontextprotocol/sdk/client/index.js'), { StreamableHTTPClientTransport } = require('@modelcontextprotocol/sdk/client/streamableHttp.js');
(async () => {
  const secret = 'k'.repeat(43), calls = [], s = http.createServer(handler(sha(secret), async (n, a) => { calls.push([n, a]); if (n === 'read_page') throw new Error('No tab with that id is available to you.'); return [{ name: 'Work' }]; }, '1.0.0'));
  await new Promise((r) => s.listen(0, '127.0.0.1', r)); const base = `http://127.0.0.1:${s.address().port}`;
  for (const [p, m, code] of [['/', 'POST', 404], ['/mcp/' + 'x'.repeat(43), 'POST', 404], ['/list_workspaces', 'POST', 404], ['/.well-known/oauth-protected-resource', 'GET', 404], ['/mcp/' + secret, 'GET', 405]]) assert.equal((await fetch(base + p, { method: m, body: m === 'POST' ? '{}' : undefined })).status, code, p);
  const c = new Client({ name: 't', version: '1' }); await c.connect(new StreamableHTTPClientTransport(new URL(`${base}/mcp/${secret}`)));
  assert((await c.listTools()).tools.length >= 13); assert.equal(JSON.parse((await c.callTool({ name: 'list_workspaces', arguments: {} })).content[0].text)[0].name, 'Work');
  assert((await c.callTool({ name: 'read_page', arguments: { tab_id: 'x' } })).isError); assert((await c.callTool({ name: 'open_tab', arguments: { url: 5 } })).isError); assert.equal(calls.length, 2);
  await c.close(); s.close(); s.closeAllConnections(); console.log('web connection: ok'); process.exit(0);
})().catch((e) => { console.error(e); process.exit(1); });
