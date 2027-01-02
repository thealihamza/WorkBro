// The assistant in the side panel. Answers are shown as text and simple formatting, never as HTML.
let C = null, setup = false;
const inline = (text) => text.split(/(\*\*[^*]+\*\*|`[^`]+`|\[[^\]]+\]\(https?:\/\/[^\s)]+\))/g).filter(Boolean).map((p) => {
  if (p.startsWith('**') && p.length > 4) return h('strong', {}, p.slice(2, -2)); if (p.startsWith('`') && p.length > 2) return h('code', {}, p.slice(1, -1));
  const l = /^\[([^\]]+)\]\((https?:\/\/[^\s)]+)\)$/.exec(p); return l ? h('a', { title: l[2], onclick: () => call('openUrl', l[2]) }, l[1]) : p;
});
function rich(text) {
  const out = []; let list = null, para = [];
  const end = () => { if (para.length) out.push(h('p', {}, ...para.flatMap((l, i) => i ? [h('br'), ...inline(l)] : inline(l)))); para = []; list = null; };
  text.split(/```/).forEach((block, i) => {
    if (i % 2) { end(); return out.push(h('pre', {}, h('code', {}, block.replace(/^[\w-]*\n/, '').trimEnd()))); }
    for (const line of block.split('\n')) {
      const b = /^\s*(?:[-*•]|(\d+)[.)])\s+(.*)/.exec(line), t = /^#{1,6}\s+(.*)/.exec(line);
      if (t) { end(); out.push(h('h4', {}, ...inline(t[1]))); } else if (b) { const tag = b[1] ? 'ol' : 'ul'; if (!list || list.tagName.toLowerCase() !== tag) { end(); list = h(tag, b[1] ? { start: Number(b[1]) } : {}); out.push(list); } list.append(h('li', {}, ...inline(b[2]))); } else if (!line.trim()) end(); else { if (list) end(); para.push(line); }
    } end();
  }); return out;
}
const pieces = new Map(); let shownItems = null;
function drawChat(v) {
  C = v; const log = $('#chatlog'), low = log.scrollHeight - log.scrollTop - log.clientHeight < 60, ready = !!v.provider;
  $('#chatform').hidden = setup || !ready; $('#chatfoot').hidden = setup || !ready; $('#chatgo').replaceChildren(svg(v.busy ? 'square' : 'arrow-up')); $('#chatgo').title = v.busy ? 'Stop' : 'Send';
  if (setup || !ready) { if (shownItems !== 'setup') { shownItems = 'setup'; log.replaceChildren(setupForm(v)); } return; }
  if (!v.items.length) { shownItems = 'hello'; log.replaceChildren(h('div', { className: 'hello' }, h('h3', {}, 'What can I do for you?'), h('p', {}, 'I can read the page you are on and work in your tabs. Anything like sending, posting or paying waits for your OK.'), ...['Summarise this page', 'What tabs do I have open?', 'Find the contact details on this page'].map((t) => h('button', { className: 'btn', onclick: () => call('chatSend', t) }, t)))); return; }
  if (shownItems !== 'items' || log.children.length > v.items.length + 1) { shownItems = 'items'; pieces.clear(); log.replaceChildren(); }
  log.querySelector('.thinking')?.remove();
  v.items.forEach((m, i) => {
    const key = m.text + '|' + (m.failed || ''); let p = pieces.get(i); if (p?.key === key) return; if (!p) { p = { el: h('div', { className: m.role === 'assistant' ? 'answer' : m.role }) }; pieces.set(i, p); log.append(p.el); } p.key = key;
    if (m.role === 'assistant') p.el.replaceChildren(...rich(m.text)); else { p.el.textContent = m.failed ? `${m.text}: ${m.failed}` : m.text; p.el.classList.toggle('failed', !!m.failed); }
  });
  if (v.busy && v.items.at(-1)?.role !== 'assistant') log.append(h('div', { className: 'thinking' }, 'Thinking…')); if (low || v.items.at(-1)?.role === 'user') log.scrollTop = log.scrollHeight;
  drawChatFoot();
}
function setupForm(v) {
  const first = v.services.find((s) => !s.ready) || v.services[0], pick = h('select', { 'aria-label': 'Service' }, ...v.services.map((s) => h('option', { value: s.id }, s.name + (s.ready ? ' (connected)' : ''))));
  const key = h('input', { type: 'password', placeholder: 'Paste your API key', 'aria-label': 'API key', autocomplete: 'off' }), base = h('input', { placeholder: 'https://…/v1', 'aria-label': 'Service address' }), where = h('label', {}, 'Service address (must be OpenAI-compatible)', base), get = h('button', { className: 'btn', type: 'button' }, 'Get a key'), drop = h('button', { className: 'btn', type: 'button' }, 'Remove key'), use = h('button', { className: 'btn', type: 'button' }, 'Use this one'), bad = h('p', { className: 'bad' });
  const go = h('button', { className: 'btn main', type: 'submit' }, 'Connect'), now = () => v.services.find((s) => s.id === pick.value), leave = () => { setup = false; shownItems = null; call('chat').then(drawChat); };
  const show = () => { const s = now(); where.hidden = s.id !== 'custom'; base.value = s.base; get.hidden = !s.keys; drop.hidden = use.hidden = !s.ready; bad.textContent = v.problem; };
  pick.value = v.provider || first.id; pick.onchange = show; get.onclick = () => call('openUrl', now().keys); drop.onclick = async () => { await call('aiForget', pick.value); leave(); }; use.onclick = async () => { await call('aiUse', pick.value); leave(); }; show();
  return h('form', { className: 'setup', onsubmit: async (e) => { e.preventDefault(); go.disabled = true; go.textContent = 'Checking…'; bad.textContent = ''; const why = await call('aiConnect', pick.value, key.value, base.value); go.disabled = false; go.textContent = 'Connect'; if (why) bad.textContent = why; else leave(); } },
    h('h3', {}, 'Connect an AI'), h('p', {}, 'Use your own account at DeepSeek, OpenAI or another compatible service. They charge you for what you use, separately from a ChatGPT or DeepSeek chat account.'),
    h('label', {}, 'Service', pick), where, h('label', {}, 'API key', key), h('div', { className: 'two' }, go, use, get, drop, v.provider ? h('button', { className: 'btn', type: 'button', onclick: leave }, 'Back') : null), bad,
    h('p', {}, 'Your key is encrypted for your Windows account. When the assistant reads a page, the text of that page is sent to the service you choose. It starts with access to the workspace you are in, and you can change that below the chat.'));
}
let models = null, modelsFor = null, footKey = '';
drawChatFoot = async () => {
  if (!C?.provider || !S) return; if (modelsFor !== C.provider) { modelsFor = C.provider; models = null; call('aiModels').then((m) => { models = m || []; footKey = ''; drawChatFoot(); }); }
  const key = JSON.stringify([C.provider, C.model, models, S.helper, ws().name]); if (key === footKey) return; footKey = key;
  const list = [...new Set([C.model, ...(models || [])])].filter(Boolean), m = h('select', { title: 'Model', 'aria-label': 'Model', onchange: (e) => call('aiModel', e.target.value) }, ...list.map((x) => h('option', { value: x }, x))); m.value = C.model;
  const a = h('select', { title: `What the assistant may do in ${ws().name}`, 'aria-label': 'Access', onchange: (e) => call('grant', S.helper.id, 'workspaces', S.activeWorkspace, e.target.value) }, ...Object.entries({ none: 'No access', read: 'Read only', ask: 'Ask before each action', act: 'Can act' }).map(([v, n]) => h('option', { value: v }, `${ws().name}: ${n}`))); if (S.helper) a.value = S.helper.access;
  $('#chatfoot').replaceChildren(m, a);
};
const box = $('#chattext'), grow = () => { box.style.height = 'auto'; box.style.height = Math.min(160, box.scrollHeight) + 'px'; };
const sendChat = () => { if (C?.busy) return call('chatStop'); const t = box.value.trim(); if (!t) return; box.value = ''; grow(); call('chatSend', t); };
box.oninput = grow; box.addEventListener('keydown', (e) => { if (e.key === 'Enter' && !e.shiftKey && !e.isComposing) { e.preventDefault(); if (!C?.busy) sendChat(); } });
$('#chatform').addEventListener('submit', (e) => { e.preventDefault(); sendChat(); });
$('#chatnew').onclick = () => { setup = false; shownItems = null; call('chatNew'); box.focus(); }; $('#chatset').onclick = () => { setup = !setup; shownItems = null; drawChat(C); };
for (const b of document.querySelectorAll('[data-mode]')) b.onclick = () => call('assistantMode', b.dataset.mode);
wb.onChat(drawChat); wb.onAsk((text) => { box.value = `About this text: "${text}"\n\n`; grow(); box.focus(); box.setSelectionRange(box.value.length, box.value.length); }); call('chat').then(drawChat);
