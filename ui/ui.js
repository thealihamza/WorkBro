const $ = (s) => document.querySelector(s), call = wb.call;
let S, panel = null, fresh = null, drawn = '';
// Everything from web pages is added as text, never as HTML.
function h(tag, props = {}, ...kids) {
  const e = document.createElement(tag);
  // Listeners, not onxxx properties: a handler that returns false there would cancel the key press or click.
  for (const [k, v] of Object.entries(props)) typeof v === 'function' ? e.addEventListener(k.slice(2), v) : k in e ? (e[k] = v) : e.setAttribute(k, v);
  e.append(...kids.filter((k) => k != null)); return e;
}
const svg = (name) => { const t = document.createElement('template'); t.innerHTML = `<svg viewBox="0 0 24 24" aria-hidden="true">${Object.hasOwn(ICONS, name) ? ICONS[name] : ''}</svg>`; return t.content.firstChild; }; // only our own icon file, never page content
for (const e of document.querySelectorAll('[data-icon]')) e.prepend(svg(e.dataset.icon));
const ws = () => S.workspaces.find((w) => w.id === S.activeWorkspace), tab = () => ws().tabs.find((t) => t.id === ws().activeTab);
const title = (t) => t.title || t.url.replace(/^https?:\/\/(www\.)?/, '') || 'New tab';
const badge = (w) => w.icon?.startsWith('data:image/') ? h('img', { src: w.icon, alt: '' }) : w.icon?.startsWith('icon:') && Object.hasOwn(ICONS, w.icon.slice(5)) ? svg(w.icon.slice(5)) : w.name.slice(0, 2);
const letter = (t) => { try { return new URL(t.url).hostname.replace(/^www\./, '')[0].toUpperCase(); } catch { return '+'; } };
const when = (ms) => new Date(ms).toLocaleString([], { month: 'short', day: 'numeric', hour: '2-digit', minute: '2-digit' });

let finding = null; const was = {};
// Rebuild a part of the sidebar only when its data changed.
function same(sel, data, build) { const k = JSON.stringify(data ?? null); if (was[sel] !== k) { was[sel] = k; $(sel).replaceChildren(...build(data).filter(Boolean)); } }
// ---- Bookmarks bar ----
let marksShown, marksWidth = [], dragged = null;
async function drawMarks(w, t) {
  const on = S.bar.mode === 'always' || (S.bar.mode === 'newtab' && !t?.url), key = [w.id, S.bar.rev, S.bar.look].join(); $('#marks').hidden = !on;
  if (!on || key === marksShown) return; marksShown = key; const list = await call('marks'); if (marksShown !== key) return;
  const shown = list.slice(0, 80), at = (e) => { const r = e.currentTarget.getBoundingClientRect(); return { x: r.left, y: r.bottom + 4 }; };
  const clear = () => { for (const e of document.querySelectorAll('.drop,.into')) e.classList.remove('drop', 'into'); };
  $('#marklist').replaceChildren(...(list.length ? shown.map((b) => {
    const el = h('button', { className: 'mark', title: b.folder || `${b.title}\n${b.url}`, draggable: !b.folder,
      onclick: (e) => b.folder ? call('markFolder', b.folder, at(e)) : (close(), call('openMark', b.url, e.ctrlKey || e.shiftKey)), onauxclick: (e) => { if (e.button === 1 && !b.folder) call('openMark', b.url, true); },
      oncontextmenu: (e) => { e.preventDefault(); e.stopPropagation(); call('markMenu', { url: b.url, folder: b.folder }); },
      ondragstart: (e) => { dragged = b.url; e.dataTransfer.setData('text/uri-list', b.url); e.dataTransfer.effectAllowed = 'move'; }, ondragend: () => { dragged = null; clear(); },
      ondragover: (e) => { if (!dragged || dragged === b.url) return; e.preventDefault(); e.stopPropagation(); clear(); el.classList.add(b.folder ? 'into' : 'drop'); },
      ondrop: (e) => { if (!dragged) return; e.preventDefault(); e.stopPropagation(); clear(); b.folder ? call('editBookmark', dragged, { folder: b.folder }) : call('moveBookmark', dragged, b.url); }
    }, h('span', { className: 'ico' }, b.folder ? svg('folder') : b.icon ? h('img', { src: b.icon, alt: '' }) : h('span', { className: 'letter' }, letter(b))), h('span', { className: 'name' }, b.folder || b.title)); return el;
  }) : [h('span', { className: 'hint' }, 'Press the star to add a page here, or '), h('button', { className: 'mark', onclick: () => open('import') }, 'import your bookmarks')]));
  marksWidth = [...$('#marklist').children].map((e) => { e.hidden = false; return e.offsetWidth + 2; }); fitMarks();
}
// Bookmarks that don't fit go behind the arrow at the end.
function fitMarks() {
  const room = $('#marks').clientWidth, all = marksWidth.reduce((a, b) => a + b, 0); let used = 0, n = 0; const limit = all <= room ? room : room - 34;
  while (n < marksWidth.length && used + marksWidth[n] <= limit) used += marksWidth[n++];
  [...$('#marklist').children].forEach((e, i) => { if (e.hidden !== i >= n) e.hidden = i >= n; }); $('#markrest').hidden = n >= marksWidth.length; $('#markrest').dataset.from = n;
}
new ResizeObserver(() => marksWidth.length && fitMarks()).observe($('#marks'));
$('#markrest').onclick = (e) => { const r = e.currentTarget.getBoundingClientRect(); call('markRest', $('#markrest').dataset.from, { x: r.left, y: r.bottom + 4 }); };
$('#marks').oncontextmenu = (e) => { e.preventDefault(); call('marksBarMenu'); };
$('#marks').ondragover = (e) => { if (dragged) e.preventDefault(); }; $('#marks').ondrop = (e) => { if (dragged) { e.preventDefault(); call('moveBookmark', dragged, null); } };
// Movement, unless it is switched off here or in Windows.
const EASE = 'cubic-bezier(.5,1,.89,1)';
const move = (el, frames, ms = 180) => S.motion ? el.animate(frames, { duration: ms, easing: EASE }).finished.catch(() => {}) : Promise.resolve();
// Each tab keeps its own row, and only the rows that changed are touched.
const rows = new Map(); let shownWs;
function makeRow(id) {
  const ico = h('span', { className: 'ico' }), text = h('span', { className: 't' }), button = h('button', { className: 'open', onclick: () => { close(); call('selectTab', id); } }, ico, text);
  const el = h('div', { className: 'row tab', role: 'listitem', onauxclick: (e) => e.button === 1 && call('closeTab', id), oncontextmenu: (e) => { e.preventDefault(); call('tabMenu', id); } }, button, h('button', { className: 'x', title: 'Close tab', onclick: () => call('closeTab', id) }, svg('x')));
  return { el, ico, text, button, key: '' };
}
function drawTabs(w) {
  const box = $('#tabs'), turn = shownWs !== w.id, before = S.workspaces.findIndex((x) => x.id === shownWs), now = S.workspaces.indexOf(w); shownWs = w.id;
  if (turn) { rows.clear(); box.replaceChildren(); }
  const open = new Set(w.tabs.map((t) => t.id));
  for (const [id, r] of rows) if (!open.has(id)) { rows.delete(id); r.el.inert = true; r.el.classList.add('gone'); move(r.el, [{ height: '34px', opacity: 1 }, { height: '0px', opacity: 0 }]).then(() => r.el.remove()); }
  for (const t of w.tabs) {
    let r = rows.get(t.id); if (!r) { rows.set(t.id, r = makeRow(t.id)); box.append(r.el); if (!turn) { move(r.el, [{ height: '0px', opacity: 0 }, { height: '34px', opacity: 1 }]); r.el.scrollIntoView({ block: 'nearest' }); } }
    const name = title(t), key = JSON.stringify([name, t.icon, t.id === w.activeTab, t.agent, t.loading, t.asleep, letter(t)]); if (r.key === key) continue; r.key = key;
    r.el.className = `row tab${t.id === w.activeTab ? ' on' : ''}${t.agent ? ' agent' : ''}${t.loading ? ' loading' : ''}${t.asleep ? ' asleep' : ''}`;
    r.text.textContent = name; r.button.title = t.asleep ? `${name} (sleeping)` : name; r.button.setAttribute('aria-label', name); r.ico.replaceChildren(t.icon ? h('img', { src: t.icon, alt: '' }) : h('span', { className: 'letter' }, letter(t)));
  }
  if (turn && before >= 0) move(box, [{ opacity: 0, transform: `translateX(${now > before ? 14 : -14}px)` }, { opacity: 1, transform: 'none' }]);
}
let drawChatFoot; // set by chat.js
function draw(s) {
  S = s; const w = ws(), t = tab();
  document.documentElement.style.setProperty('--ws', w.color); document.body.classList.toggle('compact', S.compact); document.body.classList.toggle('still', !S.motion); document.body.classList.toggle('working', !!t?.agent); document.body.classList.toggle('web', !panel && !!t?.url && !t.error);
  document.documentElement.style.setProperty('--assist', S.assistant ? S.assistant + 8 + 'px' : '0px'); if (S.assistant) document.documentElement.style.setProperty('--aw', S.assistant + 'px'); document.body.classList.toggle('assist', !!S.assistant); document.body.classList.toggle('claude', S.assistantMode === 'claude'); for (const b of document.querySelectorAll('[data-mode]')) b.classList.toggle('on', b.dataset.mode === S.assistantMode); drawChatFoot?.(); $('#assistant').classList.toggle('on', !!S.assistant);
  $(S.compact ? '#topnote' : '#sidenote').append($('#note'));
  $('#compact').title = S.compact ? 'Show sidebar (Ctrl+B)' : 'Hide sidebar (Ctrl+B)';
  $('#back').disabled = !S.canBack; $('#forward').disabled = !S.canForward;
  if (document.activeElement !== $('#address')) $('#address').value = t?.url || '';
  if (document.activeElement !== $('#wsname')) $('#wsname').value = w.name;
  drawTabs(w); drawMarks(w, t);
  same('#wsicon', [w.icon, w.name.slice(0, 2)], () => [badge(w)]);
  same('#switcher', S.workspaces.map((x) => [x.id, x.name, x.icon, x.color]), () => [...S.workspaces.map((x) => { const b = h('button', { title: `${x.name} (right-click to change its icon)`, 'aria-label': x.name, onclick: () => call('selectWorkspace', x.id), oncontextmenu: (e) => { e.preventDefault(); call('workspaceMenu', x.id); } }, badge(x)); b.dataset.ws = x.id; b.style.setProperty('--c', x.color); return b; }),
    h('button', { title: 'New workspace', onclick: async () => { close(); await call('createWorkspace', 'New workspace'); await open('workspace'); $('.panel input')?.select(); } }, svg('plus'))]);
  for (const b of $('#switcher').children) b.classList.toggle('on', b.dataset.ws === w.id);
  $('#star').classList.toggle('on', S.bookmarked); $('#star').hidden = !t?.url;
  $('#findcount').textContent = S.find ? `${S.find.at} of ${S.find.count}` : '';
  if (finding && finding !== t?.id) { finding = null; $('#find').hidden = true; }
  same('#exts', S.extensions.filter((x) => x.on.includes(w.id)).map((x) => [x.id, x.name, x.icon]), (list) => list.map(([id, name, icon]) => h('button', { title: name, 'aria-label': name, onclick: (e) => { const r = e.currentTarget.getBoundingClientRect(); call('pressExtension', id, { x: Math.round(r.x), y: Math.round(r.y), width: Math.round(r.width), height: Math.round(r.height) }); } }, icon ? h('img', { src: icon, alt: '' }) : name[0])));
  same('#cards', [S.storeItem, S.logins, S.loginOffer, w.name, ['available', 'downloading', 'ready'].includes(S.update.step) && S.update], ([item, logins, offer, , up]) => [
    up ? h('div', { className: 'card' }, h('p', {}, updateText(up)), updateButton(up)) : '',
    item ? h('div', { className: 'card' }, item.on ? 'This extension is on in this workspace.' : h('button', { className: 'btn main', onclick: () => call('installExtension', item.id) }, `Add extension to ${w.name}`)) : '',
    logins.length ? h('div', { className: 'card' }, h('p', {}, 'Fill in a saved login'), ...logins.map((l) => h('button', { className: 'btn', onclick: () => call('fillLogin', l.id) }, l.username || 'Saved password'))) : '',
    offer ? (() => { const user = h('input', { value: offer.username, placeholder: 'Username or email', 'aria-label': 'Username' }); return h('div', { className: 'card' }, h('p', {}, `${offer.update ? 'Update' : 'Save'} the password for ${offer.origin.replace(/^https?:\/\//, '')} in ${w.name}?`), user, h('button', { className: 'btn main', onclick: () => call('answerLogin', true, user.value) }, offer.update ? 'Update' : 'Save'), ' ', h('button', { className: 'btn', onclick: () => call('answerLogin', false) }, 'Not now')); })() : '']);
  same('#note', S.note, (n) => n ? [h('button', { onclick: () => n.open && open(n.open) }, n.text)] : []);
  const ids = S.approvals.map((a) => a.id).join();
  if ($('#approvals').dataset.ids !== ids) { $('#approvals').dataset.ids = ids;
    $('#approvals').replaceChildren(...S.approvals.map((a) => h('div', { className: 'approval' }, h('strong', {}, `${a.agent} is asking to:`), h('p', {}, a.what),
      h('button', { className: 'btn main', onclick: () => call('approve', a.id, true) }, 'Allow once'), ' ', h('button', { className: 'btn', onclick: () => call('approve', a.id, false) }, 'Deny')))); }
  for (const b of document.querySelectorAll('[data-panel]')) b.classList.toggle('on', b.dataset.panel === panel);
  // Redraw the main area only when what it shows has changed, so typing there isn't interrupted.
  const key = JSON.stringify([panel, w.id, w.name, !panel && t?.id, !panel && !t?.url, !panel && t?.error, panel === 'agents' && [S.agents, S.workspaces.map((w) => [w.name, w.tabs.map((t) => [t.id, t.title])]), fresh, S.remote], panel === 'activity' && S.activity[0], panel === 'bookmarks' && [S.bar.rev, detail], panel === 'workspace' && [w.icon, w.color], panel === 'downloads' && S.downloads, panel === 'extensions' && [S.extensions, S.workspaces.map((x) => [x.id, x.name])], panel === 'settings' && [S.settings, S.update], S.serverError]);
  if (key !== drawn) { drawn = key; main(); }
}
// The page sits below the toolbar, which grows when it shows a question.
const fit = () => { document.documentElement.style.setProperty('--top', $('#top').getBoundingClientRect().height + 'px'); return call('top', $('#top').getBoundingClientRect().height); };
new ResizeObserver(fit).observe($('#top'));
let lastView;
function main() {
  const m = $('#main'), y = m.scrollTop, view = [panel, ws().id, tab()?.id].join(), fresh = view !== lastView; lastView = view;
  if (panel) m.replaceChildren(panels[panel]());
  else if (!tab()?.url) m.replaceChildren(h('div', { className: 'start' }, h('h1', {}, ws().name), h('input', { placeholder: 'Search or enter address', 'aria-label': 'Search', onkeydown: (e) => e.key === 'Enter' && call('go', e.target.value) }), h('p', {}, 'Logins, history and cache stay inside this workspace.'), ws().bookmarks ? null : h('button', { className: 'btn', onclick: () => open('import') }, 'Import from Edge or Chrome')));
  else if (tab().error) m.replaceChildren(h('div', { className: 'start' }, h('h1', {}, "This page didn't open"), h('p', {}, tab().url), h('p', {}, tab().error), h('button', { className: 'btn main', onclick: () => call('reload') }, 'Try again')));
  else m.replaceChildren();
  m.scrollTop = fresh ? 0 : y; if (fresh && m.firstChild) move(m.firstChild, [{ opacity: 0, transform: 'translateY(8px)' }, { opacity: 1, transform: 'none' }]);
}
const updateText = (u) => ({ idle: 'WorkBro looks for updates by itself.', off: 'Updates work in the installed Windows app.', checking: 'Checking…', latest: 'You have the latest version.', available: `WorkBro ${u.version} is available.`, downloading: `Downloading WorkBro ${u.version}: ${u.percent}%`, ready: `WorkBro ${u.version} is ready. Your tabs will come back after the restart.`, error: u.message })[u.step];
const updateButton = (u) => u.step === 'available' ? h('button', { className: 'btn main', onclick: () => call('update', 'download') }, 'Update now') : u.step === 'ready' ? h('button', { className: 'btn main', onclick: () => call('update', 'install') }, 'Restart and update') : ['off', 'checking', 'downloading'].includes(u.step) ? '' : h('button', { className: 'btn', onclick: () => call('update', 'check') }, 'Check for updates');
const size = (b) => b > 1e9 ? (b / 1e9).toFixed(1) + ' GB' : b > 1e6 ? (b / 1e6).toFixed(1) + ' MB' : Math.ceil(b / 1e3) + ' KB';
const check = (name, on, fn) => h('label', {}, h('input', { type: 'checkbox', checked: on, onchange: (e) => fn(e.target.checked) }), name);
const link = (text, url) => h('button', { style: 'padding:0;text-align:left', onclick: () => { close(); call('openUrl', url); } }, text);
const NAMES = { none: 'No access', read: 'Read only', ask: 'Ask me before each action', act: 'Can act, asks for sensitive steps' };
function picker(a, scope, target, value, inherit) {
  const s = h('select', { 'aria-label': 'Access', onchange: (e) => call('grant', a.id, scope, target, e.target.value || null) }, ...(inherit ? [h('option', { value: '' }, inherit)] : []), ...Object.entries(NAMES).map(([v, n]) => h('option', { value: v }, n)));
  s.value = value || ''; return s;
}
function webConnect() {
  const r = S.remote, on = r.step === 'on', busy = { downloading: 'Downloading the connection tool…', starting: 'Creating your link…' }[r.step];
  const field = on && h('input', { value: r.link, readOnly: true, 'aria-label': 'Connector link', onfocus: (e) => e.target.select() });
  return h('ol', { className: 'steps' },
    h('li', {}, h('button', { className: 'btn', onclick: () => call('assistant', 'connectors') }, 'Open Claude'), ' Sign in to your Claude account in the panel on the right. You only do this once.'),
    h('li', {}, on ? 'Your connector link is ready. Treat it like a password.' : busy || h('button', { className: 'btn main', onclick: () => call('remote', true) }, 'Turn on the web connection'), r.step === 'error' ? h('p', { className: 'bad' }, r.message) : null,
      on ? h('div', { className: 'linkbox' }, field, h('button', { className: 'btn main', onclick: () => call('copy', r.link) }, 'Copy link'), h('button', { className: 'btn', onclick: () => call('remote', false) }, 'Turn off')) : null),
    h('li', {}, 'In Claude, go to Customize, then Connectors. Add a custom connector, name it WorkBro, and paste the link. If Claude asks about sign-in, choose No sign-in.'),
    h('li', {}, 'Below, choose what “Claude on the web” may use. Then start a new chat in the panel and ask about your tabs.'),
    h('li', {}, 'The link changes each time you turn this on, so replace it in Claude after restarting WorkBro.'));
}
function markRow(b) {
  const row = h('div', { className: 'set' }), view = () => { row.classList.remove('editing'); row.replaceChildren(h('div', {}, link(b.title, b.url), h('small', {}, b.url)), h('button', { className: 'btn', onclick: edit }, 'Edit'), h('button', { className: 'btn', onclick: () => call('removeBookmark', b.url) }, 'Remove')); };
  function edit() {
    const name = h('input', { value: b.title, 'aria-label': 'Name' }), folder = h('input', { value: b.folder || '', placeholder: 'Folder (empty: on the bar)', 'aria-label': 'Folder' }), save = () => { detail = null; call('editBookmark', b.url, { title: name.value, folder: folder.value }); view(); };
    for (const i of [name, folder]) i.addEventListener('keydown', (e) => { if (e.key === 'Enter') save(); if (e.key === 'Escape') { e.stopPropagation(); view(); } });
    row.classList.add('editing'); row.replaceChildren(h('div', { className: 'form', style: 'margin:0' }, name, folder), h('button', { className: 'btn main', onclick: save }, 'Save'), h('button', { className: 'btn', onclick: view }, 'Cancel')); requestAnimationFrame(() => name.select());
  }
  detail === b.url ? edit() : view(); return row;
}
const panels = {
  agents() {
    const name = h('input', { placeholder: 'Agent name, for example Claude', 'aria-label': 'Agent name' });
    return h('div', { className: 'panel' }, h('h1', {}, 'Agents'), h('p', {}, 'Each agent starts with no access. Give it the whole environment, a workspace, or a single tab. The most specific choice wins.'),
      h('h2', { className: 'sec' }, 'Claude in the browser'), webConnect(),
      h('details', { open: !!fresh }, h('summary', {}, 'Claude desktop app and other agents on this computer'),
      S.serverError ? h('p', { className: 'warn' }, S.serverError) : null,
      h('div', { className: 'head' }, name, h('button', { className: 'btn main', onclick: async () => { fresh = await call('addAgent', name.value || 'Claude'); draw(await call('state')); } }, 'Add agent')),
      fresh ? h('div', {}, h('strong', {}, 'Add this to your agent\'s MCP settings. The key is shown only once.'), h('pre', {}, JSON.stringify(fresh, null, 2)), h('button', { className: 'btn', onclick: () => call('copy', JSON.stringify(fresh, null, 2)) }, 'Copy'), ' ', h('button', { className: 'btn', onclick: () => { fresh = null; draw(S); } }, 'Done')) : null),
      S.agents.length ? h('h2', { className: 'sec' }, 'What each agent may use') : null,
      ...S.agents.map((a) => h('section', { className: 'agent-box' }, h('header', {}, h('h2', {}, a.name),
        a.web || a.builtin ? null : h('button', { className: 'btn', onclick: async () => { fresh = await call('rekeyAgent', a.id); draw(await call('state')); $('#main').scrollTop = 0; } }, 'New key'), a.builtin ? null : h('button', { className: 'btn', onclick: () => call('removeAgent', a.id) }, 'Remove')),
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
  performance() {
    const sum = h('p', {}, 'Measuring…'), list = h('div'), mb = (kb) => `${Math.round(kb / 1024).toLocaleString()} MB`;
    const fill = async () => { const m = await call('memory'); sum.textContent = `WorkBro is using ${mb(m.total)}. Your PC has ${(m.free / 2 ** 30).toFixed(1)} GB free of ${(m.installed / 2 ** 30).toFixed(0)} GB.`;
      list.replaceChildren(...m.tabs.map((t) => h('div', { className: 'set' }, h('div', {}, t.title, h('small', {}, t.workspace)), h('span', {}, t.kb === null ? 'Sleeping' : mb(t.kb)), t.kb === null || t.shown ? '' : h('button', { className: 'btn', onclick: async () => { await call('sleepTab', t.id); fill(); } }, 'Put to sleep')))); };
    fill(); const timer = setInterval(() => list.isConnected && !document.hidden ? fill() : list.isConnected || clearInterval(timer), 3000);
    return h('div', { className: 'panel' }, h('h1', {}, 'Performance'), sum, h('div', { className: 'head' }, h('button', { className: 'btn main', onclick: async () => { await call('freeMemory'); fill(); } }, 'Free up memory now'), h('button', { className: 'btn', onclick: () => open('settings') }, 'Sleep settings')), list,
      h('p', { style: 'margin-top:18px' }, 'Tabs from the same website can share memory, so their numbers may overlap.'));
  },
  workspace() {
    const w = ws(), set = (o) => call('styleWorkspace', w.id, o), big = h('div', { className: 'bigicon' }, badge(w)); big.style.background = w.color;
    const grid = h('div', { className: 'icons' }), fill = (q = '') => grid.replaceChildren(...WORKSPACE_ICONS.filter((n) => n.replace(/-/g, ' ').includes(q.trim().toLowerCase())).map((n) => h('button', { title: n.replace(/-/g, ' ').replace(/ \d+$/, ''), 'aria-label': n, className: w.icon === 'icon:' + n ? 'on' : '', onclick: () => set({ icon: 'icon:' + n }) }, svg(n)))); fill();
    const own = h('input', { placeholder: 'Find an icon', 'aria-label': 'Find an icon', oninput: (e) => fill(e.target.value) });
    const name = h('input', { value: w.name, 'aria-label': 'Name', onchange: (e) => call('renameWorkspace', w.id, e.target.value) });
    return h('div', { className: 'panel' }, h('div', { className: 'wshead' }, big, h('div', {}, h('h1', {}, w.name), h('p', {}, 'Right-click a workspace button at any time to come back here.'))),
      h('h2', { className: 'sec' }, 'Name'), h('div', { className: 'form' }, name),
      h('h2', { className: 'sec' }, 'Icon'), h('div', { className: 'form' }, h('button', { className: 'btn main', onclick: () => call('pickWorkspaceIcon', w.id) }, 'Upload a logo'), own, w.icon ? h('button', { className: 'btn', onclick: () => set({ icon: null }) }, 'Use letters instead') : null),
      grid,
      h('h2', { className: 'sec' }, 'Colour'), h('div', { className: 'swatches' }, ...S.colors.map((c, i) => { const b = h('button', { 'aria-label': `Colour ${i + 1}`, className: c === w.color ? 'on' : '', onclick: () => set({ color: c }) }); b.style.background = c; return b; })));
  },
  bookmarks() {
    if (detail) setTimeout(() => $('.editing')?.scrollIntoView({ block: 'center' }), 60);
    const list = h('div'), id = ws().id;
    const fill = async (q) => { const r = await call('bookmarks', q), groups = Object.groupBy(r, (b) => b.folder || ''); if (ws().id !== id) return;
      list.replaceChildren(...(r.length ? Object.entries(groups).flatMap(([f, items]) => [f ? h('h2', { className: 'sec' }, f) : '', ...items.map((b) => markRow(b))]) : [h('p', {}, 'Nothing here yet. Press Ctrl+D or the star to bookmark a page.')])); };
    fill('');
    return h('div', { className: 'panel' }, h('h1', {}, `Bookmarks in ${ws().name}`), h('p', {}, 'Other workspaces keep their own bookmarks.'),
      h('div', { className: 'head' }, h('input', { placeholder: 'Search bookmarks', 'aria-label': 'Search bookmarks', oninput: (e) => fill(e.target.value) }), h('button', { className: 'btn', onclick: () => open('import') }, 'Import from Edge or Chrome'), h('button', { className: 'btn', onclick: () => call('importBookmarks') }, 'Import HTML file')), list);
  },
  import() {
    const list = h('div', {}, h('p', {}, 'Looking for browsers…')), what = { bookmarks: true, history: true };
    call('browserProfiles').then((all) => list.replaceChildren(...(all.length ? all.map((p) => {
      const to = h('select', { 'aria-label': `Workspace for ${p.name}` }, h('option', { value: 'new' }, 'New workspace'), ...S.workspaces.map((w) => h('option', { value: w.id }, w.name)));
      return h('div', { className: 'set' }, h('div', {}, `${p.browser}: ${p.name}`, p.account ? h('small', {}, p.account) : null), to, h('button', { className: 'btn main', onclick: async (e) => { const b = e.target; b.disabled = true; b.textContent = 'Importing…'; const ok = await call('importBrowser', p.id, to.value, what); b.textContent = ok ? 'Imported' : 'Import'; b.disabled = !!ok; } }, 'Import'));
    }) : [h('p', {}, 'No Edge, Chrome or Brave profiles were found on this computer.')])));
    return h('div', { className: 'panel' }, h('h1', {}, 'Import from another browser'), h('p', {}, 'Choose which workspace each browser profile goes into. Your other browser is not changed.'),
      h('div', { className: 'checks', style: 'margin-bottom:12px' }, check('Bookmarks', true, (on) => { what.bookmarks = on; }), check('History (latest 5,000 pages)', true, (on) => { what.history = on; })), list,
      h('h2', { className: 'sec' }, 'Passwords'), h('p', {}, `Edge and Chrome lock saved passwords to themselves, so they need one extra step. In that browser, open Passwords from the menu, find Export passwords in its settings, and save the CSV file. Then import it here into ${ws().name}. Delete the file afterwards, because anyone can read it.`),
      h('p', {}, h('button', { className: 'btn', onclick: () => call('importPasswords') }, `Import passwords file into ${ws().name}`)),
      h('h2', { className: 'sec' }, 'What can\'t be moved'), h('p', {}, 'Signed-in sessions, so sign in again once in each workspace. Add extensions again from the Chrome Web Store.'));
  },
  downloads: () => h('div', { className: 'panel' }, h('h1', {}, 'Downloads'), h('p', {}, `Files are saved in ${S.settings.downloadDir}.`),
    S.downloads.length ? h('div', { className: 'head' }, h('button', { className: 'btn', onclick: () => call('download', 'clear') }, 'Clear list')) : h('p', {}, 'Nothing downloaded yet.'),
    ...S.downloads.map((d) => h('div', { className: 'set' }, h('div', {}, d.name, h('small', {}, `${{ progressing: d.total ? `${size(d.got)} of ${size(d.total)}` : size(d.got), completed: size(d.got), cancelled: 'Cancelled', interrupted: 'Stopped' }[d.state]} · ${when(d.time)}`), d.state === 'progressing' && d.total ? h('progress', { max: d.total, value: d.got }) : null),
      ...(d.state === 'progressing' ? [h('button', { className: 'btn', onclick: () => call('download', 'cancel', d.id) }, 'Cancel')] : d.state === 'completed' ? [h('button', { className: 'btn', onclick: () => call('download', 'open', d.id) }, 'Open'), h('button', { className: 'btn', onclick: () => call('download', 'reveal', d.id) }, 'Show in folder')] : [])))),
  extensions() {
    const url = h('input', { placeholder: 'Chrome Web Store link', 'aria-label': 'Chrome Web Store link' });
    return h('div', { className: 'panel' }, h('h1', {}, 'Extensions'), h('p', {}, 'Open an extension in the Chrome Web Store and press Add to WorkBro at the bottom right, or paste its link here. Many simple extensions work. Ones that need a side panel or browser control, such as Claude in Chrome, do not.'),
      h('div', { className: 'form' }, url, h('button', { className: 'btn main', onclick: () => call('installExtension', url.value) }, `Add to ${ws().name}`), h('button', { className: 'btn', onclick: () => { close(); call('openUrl', 'https://chromewebstore.google.com/'); } }, 'Open Web Store'), h('button', { className: 'btn', onclick: () => call('loadUnpacked') }, 'Load from folder')),
      ...S.extensions.map((x) => h('div', { className: 'set' }, x.icon ? h('img', { src: x.icon, alt: '' }) : null, h('div', {}, `${x.name} ${x.version}`, h('small', {}, x.description), x.failed ? h('small', { className: 'bad' }, x.failed) : null,
        h('div', { className: 'checks' }, ...S.workspaces.map((w) => check(w.name, x.on.includes(w.id), (on) => call('toggleExtension', x.id, w.id, on))))), h('button', { className: 'btn', onclick: () => { close(); call('extensionOptions', x.id); } }, 'Options'), h('button', { className: 'btn', onclick: () => call('removeExtension', x.id) }, 'Remove'))));
  },
  passwords() {
    const list = h('div'), site = h('input', { placeholder: 'Website', 'aria-label': 'Website' }), user = h('input', { placeholder: 'Username or email', 'aria-label': 'Username or email' }), pass = h('input', { type: 'password', placeholder: 'Password', 'aria-label': 'Password' });
    const fill = async () => { const r = await call('passwords'); list.replaceChildren(r.available ? '' : h('p', { className: 'warn' }, 'Encryption is not available on this computer, so passwords cannot be saved.'), ...r.list.map((p) => { const v = h('small', {}, p.username || 'No username'); let seen = false;
      return h('div', { className: 'set' }, h('div', {}, p.origin.replace(/^https?:\/\//, ''), v), h('button', { className: 'btn', onclick: async (e) => { seen = !seen; v.textContent = seen ? `${p.username}   ${await call('showPassword', p.id)}` : p.username || 'No username'; e.target.textContent = seen ? 'Hide' : 'Show'; } }, 'Show'), h('button', { className: 'btn', onclick: () => call('copyPassword', p.id) }, 'Copy'), h('button', { className: 'btn', onclick: async (e) => { if (e.target.textContent !== 'Really delete?') return void (e.target.textContent = 'Really delete?'); await call('removePassword', p.id); fill(); } }, 'Delete')); })); };
    fill();
    return h('div', { className: 'panel' }, h('h1', {}, `Passwords in ${ws().name}`), h('p', {}, 'Encrypted for your Windows account, and never available to agents. Anyone using your Windows account can see them here. To bring yours over, export them from Edge as a CSV file.'),
      h('div', { className: 'form' }, site, user, pass, h('button', { className: 'btn main', onclick: async () => { await call('addPassword', site.value, user.value, pass.value); pass.value = ''; fill(); } }, 'Save'), h('button', { className: 'btn', onclick: async () => { await call('importPasswords'); fill(); } }, 'Import from file')), list);
  },
  settings() {
    const s = S.settings, what = { history: true, cache: true, cookies: false }, row = (name, hint, ...control) => h('div', { className: 'set' }, h('div', {}, name, hint ? h('small', {}, hint) : null), ...control);
    const choose = (key, opts) => { const e = h('select', { 'aria-label': key, onchange: (e) => call('set', key, e.target.value) }, ...Object.entries(opts).map(([v, n]) => h('option', { value: v }, n))); e.value = s[key]; return e; };
    return h('div', { className: 'panel' }, h('h1', {}, 'Settings'), h('p', {}, `WorkBro ${S.version}`),
      row('Updates', updateText(S.update), updateButton(S.update)),
      row('Search engine', 'Used when you type words in the address bar', choose('search', { google: 'Google', bing: 'Bing', duckduckgo: 'DuckDuckGo', brave: 'Brave Search', ecosia: 'Ecosia' })),
      row('Appearance', '', choose('theme', { system: 'Same as Windows', light: 'Light', dark: 'Dark' })),
      row('Bookmarks bar', 'Ctrl+Shift+B shows or hides it', choose('marksBar', { always: 'Always show', newtab: 'Only on a new tab', never: 'Hide' })),
      row('Put unused tabs to sleep', 'Frees memory. Tabs playing sound, in a call, used by an agent or holding unsaved typing stay awake, and so does WhatsApp.', choose('sleepAfter', { 15: 'After 15 minutes', 30: 'After 30 minutes', 60: 'After 1 hour', 120: 'After 2 hours', 0: 'Never' })),
      row(check('Smooth animations', s.motion, (on) => call('set', 'motion', on)), ''),
      row('Download folder', s.downloadDir, h('button', { className: 'btn', onclick: () => call('chooseDownloadDir') }, 'Change')),
      row(check('Ask where to save each download', s.askDownload, (on) => call('set', 'askDownload', on)), ''), row(check('Let agents bring tabs to the front', s.agentShow, (on) => call('set', 'agentShow', on)), ''), row(check('Show what agents do on the page', s.agentCursor, (on) => call('set', 'agentCursor', on)), 'A pointer with the agent\'s name. The glowing border always shows.'), row(check('Offer to save passwords', s.savePasswords, (on) => call('set', 'savePasswords', on)), ''),
      h('h2', { className: 'sec' }, `Clear browsing data in ${ws().name}`), h('div', { className: 'checks' }, check('History', true, (on) => { what.history = on; }), check('Cached files', true, (on) => { what.cache = on; }), check('Cookies and site data (signs you out)', false, (on) => { what.cookies = on; })), h('p', { style: 'margin-top:12px' }, h('button', { className: 'btn', onclick: () => call('clearData', what) }, 'Clear data…')),
      h('h2', { className: 'sec' }, 'More'), h('div', { className: 'form' }, ...['agents', 'extensions', 'passwords', 'bookmarks', 'downloads', 'history', 'import', 'performance'].map((p) => h('button', { className: 'btn', onclick: () => open(p) }, p[0].toUpperCase() + p.slice(1)))));
  },
  activity: () => h('div', { className: 'panel' }, h('h1', {}, 'Agent activity'), h('p', {}, 'Everything agents did or tried to do.'),
    ...(S.activity.length ? S.activity.map((x) => h('div', { className: 'item' }, h('time', {}, when(x.time)), h('div', {}, `${x.agent}: ${x.action.replace(/_/g, ' ')}`, x.workspace ? ` in ${x.workspace}` : '', x.detail ? h('small', {}, x.detail) : null, x.ok ? null : h('small', { className: 'bad' }, x.error)))) : [h('p', {}, 'No agent has connected yet.')]))
};
let detail = null;
async function open(p, about) { panel = p; detail = typeof about === 'string' ? about : null; const s = await call('panel', p); if (panel === p) draw(s); }
function openFind() { if (!tab()?.url) return; close(); finding = tab().id; $('#find').hidden = false; $('#findtext').focus(); $('#findtext').select(); }
function closeFind() { finding = null; $('#find').hidden = true; call('find', ''); }
function close() { if (!panel) return; panel = null; fresh = null; call('panel', false); draw(S); }

for (const b of document.querySelectorAll('[data-panel]')) b.onclick = () => panel === b.dataset.panel ? close() : open(b.dataset.panel);
for (const id of ['back', 'forward', 'reload', 'compact']) $('#' + id).onclick = () => call(id);
$('#assistant').onclick = () => call('assistant');
$('#menu').onclick = () => call('menu'); $('#star').onclick = () => call('bookmark');
$('#findtext').oninput = (e) => { call('find', e.target.value); };
$('#findtext').addEventListener('keydown', (e) => { if (e.key === 'Enter') call('find', e.target.value, e.shiftKey); if (e.key === 'Escape') closeFind(); });
$('#findnext').onclick = () => call('find', $('#findtext').value); $('#findprev').onclick = () => call('find', $('#findtext').value, true); $('#findclose').onclick = closeFind;
wb.onClosePanel(close); wb.onOpenPanel(open); wb.onOpenFind(openFind);
$('#wsicon').onclick = () => open('workspace');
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
