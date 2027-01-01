// Started by Claude desktop (or any MCP client). Passes tool calls to the running WorkBro.
const { StdioServerTransport } = require('@modelcontextprotocol/sdk/server/stdio.js');
const { build, reply, problem } = require('./mcp-tools');
const KEY = process.env.WORKBRO_KEY, PORT = process.env.WORKBRO_PORT || 47821;
async function call(name, args) {
  let r;
  try { r = await fetch(`http://127.0.0.1:${PORT}/${name}`, { method: 'POST', headers: { authorization: `Bearer ${KEY}` }, body: JSON.stringify(args) }); }
  catch { return problem('WorkBro is not running. Ask the user to open it.'); }
  const j = await r.json(); return j.error ? problem(j.error) : reply(j.result);
}
build(call, require('../package.json').version).connect(new StdioServerTransport());
