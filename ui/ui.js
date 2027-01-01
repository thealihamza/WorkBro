const $ = (s) => document.querySelector(s), call = wb.call;
let S, panel = null, fresh = null, drawn = '';
// Everything from web pages is added as text, never as HTML.
function h(tag, props = {}, ...kids) {
  const e = document.createElement(tag);
  // Listeners, not onxxx properties: a handler that returns false there would cancel the key press or click.
  for (const [k, v] of Object.entries(props)) typeof v === 'function' ? e.addEventListener(k.slice(2), v) : k in e ? (e[k] = v) : e.setAttribute(k, v);
  e.append(...kids.filter((k) => k != null)); return e;
}
const ws = () => S.workspaces.find((w) => w.id === S.activeWorkspace), tab = () => ws().tabs.find((t) => t.id === ws().activeTab);
const title = (t) => t.title || t.url.replace(/^https?:\/\/(www\.)?/, '') || 'New tab';
const when = (ms) => new Date(ms).toLocaleString([], { month: 'short', day: 'numeric', hour: '2-digit', minute: '2-digit' });

function draw(s) {
  S = s; const w = ws(), t = tab();
  document.documentElement.style.setProperty('--ws', w.color); document.body.classList.toggle('compact', S.compact);
  $('#compact').textContent = S.compact ? '⇥' : '⇤'; $('#compact').title = S.compact ? 'Show sidebar (Ctrl+B)' : 'Hide sidebar (Ctrl+B)';
  $('#back').disabled = !S.canBack; $('#forward').disabled = !S.canForward;
  if (document.activeElement !== $('#address')) $('#address').value = t?.url || '';
  if (document.activeElement !== $('#wsname')) $('#wsname').value = w.name;
  const top = $('#tabs').scrollTop;
  $('#tabs').replaceChildren(...w.tabs.map((t) => h('div', { className: `row tab${t.id === w.activeTab ? ' on' : ''}${t.agent ? ' agent' : ''}${t.loading ? ' loading' : ''}`, role: 'listitem', onauxclick: (e) => e.button === 1 && call('closeTab', t.id) },
    h('button', { className: 'open', title: title(t), onclick: () => { close(); call('selectTab', t.id); } }, h('span', { className: 'ico' }, t.icon ? h('img', { src: t.icon, alt: '' }) : '○'), h('span', { className: 't' }, title(t))),
    h('button', { className: 'x', title: 'Close tab', onclick: () => call('closeTab', t.id) }, '×'))));
  $('#tabs').scrollTop = top;
  $('#switcher').replaceChildren(...S.workspaces.map((x) => { const b = h('button', { title: x.name, className: x.id === w.id ? 'on' : '', onclick: () => call('selectWorkspace', x.id) }, x.name.slice(0, 2)); b.style.setProperty('--c', x.color); return b; }),
    h('button', { title: 'New workspace', onclick: async () => { close(); await call('createWorkspace', 'New workspace'); setTimeout(() => $('#wsname').select(), 60); } }, '+'));
  const ids = S.approvals.map((a) => a.id).join();
  if ($('#approvals').dataset.ids !== ids) { $('#approvals').dataset.ids = ids;
    $('#approvals').replaceChildren(...S.approvals.map((a) => h('div', { className: 'approval' }, h('strong', {}, `${a.agent} is asking to:`), h('p', {}, a.what),
      h('button', { className: 'btn main', onclick: () => call('approve', a.id, true) }, 'Allow once'), ' ', h('button', { className: 'btn', onclick: () => call('approve', a.id, false) }, 'Deny')))); }
  for (const b of document.querySelectorAll('[data-panel]')) b.classList.toggle('on', b.dataset.panel === panel);
  // Redraw the main area only when what it shows has changed, so typing there isn't interrupted.
  const key = JSON.stringify([panel, w.id, w.name, !panel && t?.id, !panel && !t?.url, !panel && t?.error, panel === 'agents' && [S.agents, S.workspaces.map((w) => [w.name, w.tabs.map((t) => [t.id, t.title])]), fresh], panel === 'activity' && S.activity[0], S.serverError]);
  if (key !== drawn) { drawn = key; main(); }
}
function main() {
  const m = $('#main'), y = m.scrollTop;
  if (panel) m.replaceChildren(panels[panel]());
  else if (!tab()?.url) m.replaceChildren(h('div', { className: 'start' }, h('h1', {}, ws().name), h('input', { placeholder: 'Search or enter address', 'aria-label': 'Search', onkeydown: (e) => e.key === 'Enter' && call('go', e.target.value) }), h('p', {}, 'Logins, history and cache stay inside this workspace.')));
  else if (tab().error) m.replaceChildren(h('div', { className: 'start' }, h('h1', {}, "This page didn't open"), h('p', {}, tab().url), h('p', {}, tab().error), h('button', { className: 'btn main', onclick: () => call('reload') }, 'Try again')));
  else m.replaceChildren();
  m.scrollTop = y;
}
const NAMES = { none: 'No access', read: 'Read only', ask: 'Ask me before each action', act: 'Can act, asks for sensitive steps' };
function picker(a, scope, target, value, inherit) {
  const s = h('select', { 'aria-label': 'Access', onchange: (e) => call('grant', a.id, scope, target, e.target.value || null) }, ...(inherit ? [h('option', { value: '' }, inherit)] : []), ...Object.entries(NAMES).map(([v, n]) => h('option', { value: v }, n)));
  s.value = value || ''; return s;
}
const panels = {
  agents() {
    const name = h('input', { placeholder: 'Agent name, for example Claude', 'aria-label': 'Agent name' });
    return h('div', { className: 'panel' }, h('h1', {}, 'Agents'), h('p', {}, 'Each agent starts with no access. Give it the whole environment, a workspace, or a single tab. The most specific choice wins.'),
      S.serverError ? h('p', { className: 'warn' }, S.serverError) : null,
      h('div', { className: 'head' }, name, h('button', { className: 'btn main', onclick: async () => { fresh = await call('addAgent', name.value || 'Claude'); draw(await call('state')); } }, 'Add agent')),
      fresh ? h('div', {}, h('strong', {}, 'Add this to your agent\'s MCP settings. The key is shown only once.'), h('pre', {}, JSON.stringify(fresh, null, 2)), h('button', { className: 'btn', onclick: () => call('copy', JSON.stringify(fresh, null, 2)) }, 'Copy'), ' ', h('button', { className: 'btn', onclick: () => { fresh = null; draw(S); } }, 'Done')) : null,
      ...S.agents.map((a) => h('section', { className: 'agent-box' }, h('header', {}, h('h2', {}, a.name),
        h('button', { className: 'btn', onclick: async () => { fresh = await call('rekeyAgent', a.id); draw(await call('state')); $('#main').scrollTop = 0; } }, 'New key'), h('button', { className: 'btn', onclick: () => call('removeAgent', a.id) }, 'Remove')),
        h('div', { className: 'g' }, h('span', {}, 'Whole environment'), picker(a, 'environment', null, a.grants.environment)),
        ...S.workspaces.flatMap((w) => [h('div', { className: 'g' }, h('span', {}, w.name), picker(a, 'workspaces', w.id, a.grants.workspaces[w.id], 'Same as environment')),
          ...w.tabs.map((t) => h('div', { className: 'g sub' }, h('span', {}, title(t)), picker(a, 'tabs', t.id, a.grants.tabs[t.id], 'Same as workspace')))]))));
  },
  history() {
    const list = h('div'), id = ws().id;
    const fill = async (q) => { const r = await call('history', id, q); list.replaceChildren(...(r.length ? r.map((x) => h('div', { className: 'item' }, h('time', {}, when(x.time)), h('div', {}, h('button', { onclick: () => { close(); call('go', x.url); } }, x.title || x.url), h('small', {}, x.url)))) : [h('p', {}, 'Nothing here yet.')])); };
    fill('');
    return h('div', { className: 'panel' }, h('h1', {}, `History in ${ws().name}`), h('p', {}, 'Other workspaces keep their own history.'),
      h('div', { className: 'head' }, h('input', { placeholder: 'Search history', 'aria-label': 'Search history', oninput: (e) => fill(e.target.value) }), h('button', { className: 'btn', onclick: async () => { await call('clearHistory', id); fill(''); } }, 'Clear history')), list);
  },
  activity: () => h('div', { className: 'panel' }, h('h1', {}, 'Agent activity'), h('p', {}, 'Everything agents did or tried to do.'),
    ...(S.activity.length ? S.activity.map((x) => h('div', { className: 'item' }, h('time', {}, when(x.time)), h('div', {}, `${x.agent}: ${x.action.replace(/_/g, ' ')}`, x.workspace ? ` in ${x.workspace}` : '', x.detail ? h('small', {}, x.detail) : null, x.ok ? null : h('small', { className: 'bad' }, x.error)))) : [h('p', {}, 'No agent has connected yet.')]))
};
function open(p) { panel = p; call('panel', true); draw(S); }
function close() { if (!panel) return; panel = null; fresh = null; call('panel', false); draw(S); }

for (const b of document.querySelectorAll('[data-panel]')) b.onclick = () => panel === b.dataset.panel ? close() : open(b.dataset.panel);
for (const id of ['back', 'forward', 'reload', 'compact']) $('#' + id).onclick = () => call(id);
$('#newtab').onclick = () => { close(); call('newTab'); };
$('#wsdelete').onclick = () => call('deleteWorkspace', S.activeWorkspace);
$('#wsname').onchange = (e) => call('renameWorkspace', S.activeWorkspace, e.target.value);
$('#wsname').addEventListener('keydown', (e) => { if (e.key === 'Enter') e.target.blur(); });
$('#address').onfocus = (e) => e.target.select();
$('#address').onkeydown = (e) => { if (e.key === 'Enter') { const v = e.target.value; e.target.blur(); close(); call('go', v); } if (e.key === 'Escape') { e.target.blur(); draw(S); } };
addEventListener('keydown', (e) => e.key === 'Escape' && close());
wb.onState(draw); wb.onFocusAddress(() => { close(); $('#address').focus(); $('#address').select(); });
const focusStart = async () => { if (panel) close(); draw(await call('state')); $('.start input')?.focus(); };
wb.onFocusStart(focusStart); focusStart();
