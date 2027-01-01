const assert = require('assert'), { decide, clickKind, safeUrl } = require('../src/access');
const a = (environment, workspaces = {}, tabs = {}) => ({ grants: { environment, workspaces, tabs } });
const T = { wsId: 'w', tabId: 't' };
assert.equal(decide(a('none'), 'read', T), 'deny');
assert.equal(decide(a('act', { w: 'none' }), 'read', T), 'deny');         // workspace block beats environment
assert.equal(decide(a('none', {}, { t: 'read' }), 'read', T), 'allow');   // single shared tab
assert.equal(decide(a('none', {}, { t: 'read' }), 'act', T), 'deny');
assert.equal(decide(a('none', { w: 'ask' }), 'act', T), 'ask');
assert.equal(decide(a('act'), 'act', T), 'allow');
assert.equal(decide(a('act'), 'sensitive', T), 'ask');                    // sensitive always asks
assert.equal(clickKind({ tag: 'button', label: 'Post now' }), 'sensitive');
assert.equal(clickKind({ tag: 'button', label: '' }), 'sensitive');
assert.equal(clickKind({ tag: 'button', label: 'Next page' }), 'act');
assert(!safeUrl('file:///c:/x') && !safeUrl('javascript:1') && safeUrl('https://a.com'));
console.log('access rules: ok');
// Old emoji icons become outline icons.
const fs = require('fs'), path = require('path'), dir = fs.mkdtempSync(path.join(require('os').tmpdir(), 'wbs-'));
fs.writeFileSync(path.join(dir, 'state.json'), JSON.stringify({ workspaces: [{ id: 'a', icon: '🏠', tabs: [] }, { id: 'b', icon: '🦄', tabs: [] }, { id: 'c', icon: 'data:image/png;base64,x', tabs: [] }], agents: [] }));
const w = new (require('../src/store').Store)(dir).state.workspaces; assert.deepEqual(w.map((x) => x.icon), ['icon:house', undefined, 'data:image/png;base64,x']); fs.rmSync(dir, { recursive: true }); console.log('icon migration: ok');
