// The bookmarks bar. Each workspace has its own; folders are names such as "Ads / Clients".
const { Menu, nativeImage } = require('electron');
const host = (u) => { try { return new URL(u).host; } catch { return ''; } };
const label = (s) => String(s).slice(0, 60).replace(/&/g, '&&');
const clean = (s) => String(s || '').split('/').map((x) => x.trim()).filter(Boolean).join(' / ').slice(0, 200);

class Marks {
  constructor(store, { changed, open, confirm, edit }) { Object.assign(this, { store, changed, open, confirm, edit, rev: 0, look: 0 }); this.icons = store.load('mark-icons.json', {}); }
  touch() { this.rev++; this.changed(); }
  key(w, url) { return w.id + '|' + host(url); }
  icon(w, url) { return this.icons[this.key(w, url)]; }
  keepIcon(w, url, data) { // remembered only for sites that are bookmarked in this workspace
    const k = this.key(w, url), h = host(url); if (!h || data.length > 20000 || this.icons[k] === data || !w.bookmarks.some((b) => host(b.url) === h)) return;
    this.icons[k] = data; this.look++; this.saveIcons(); this.changed(false);
  }
  saveIcons() { this.store.queue('mark-icons.json', () => this.icons); }
  dropWorkspace(ws) { for (const k of Object.keys(this.icons)) if (k.startsWith(ws + '|')) delete this.icons[k]; this.saveIcons(); }
  add(w, list) { const have = new Set(w.bookmarks.map((b) => b.url)); let n = 0; for (const b of list) if (!have.has(b.url)) { have.add(b.url); w.bookmarks.push(b); n++; } if (n) this.touch(); return n; }
  remove(w, url) { w.bookmarks = w.bookmarks.filter((b) => b.url !== url); this.touch(); }
  change(w, url, { title, folder }) { const b = w.bookmarks.find((b) => b.url === url); if (!b) return; if (typeof title === 'string' && title.trim()) b.title = title.trim().slice(0, 300); if (typeof folder === 'string' && clean(folder) !== (b.folder || '')) { b.folder = clean(folder); if (!b.folder) delete b.folder; w.bookmarks = w.bookmarks.filter((x) => x !== b); const last = b.folder ? w.bookmarks.findLastIndex((x) => x.folder?.split(' / ')[0] === b.folder.split(' / ')[0]) : -1; w.bookmarks.splice(last < 0 ? w.bookmarks.length : last + 1, 0, b); } this.touch(); }
  move(w, url, before) { // onto the bar, in front of another bookmark or at the end
    const b = w.bookmarks.find((b) => b.url === url); if (!b || url === before) return; const rest = w.bookmarks.filter((x) => x !== b), i = before ? rest.findIndex((x) => x.url === before) : -1;
    delete b.folder; rest.splice(i < 0 ? rest.length : i, 0, b); w.bookmarks = rest; this.touch();
  }
  // What the bar shows: single bookmarks and top-level folders, in their saved order.
  bar(w) {
    const out = [], seen = new Set();
    for (const b of w.bookmarks) { const f = b.folder?.split(' / ')[0]; if (!f) out.push({ url: b.url, title: b.title, icon: this.icon(w, b.url) }); else if (!seen.has(f)) { seen.add(f); out.push({ folder: f }); } }
    return out;
  }
  inside(w, folder) { return w.bookmarks.filter((b) => b.folder === folder || b.folder?.startsWith(folder + ' / ')); }
  item(w, b) { let icon; try { const i = nativeImage.createFromDataURL(this.icon(w, b.url)); if (!i.isEmpty()) icon = i.resize({ width: 16, height: 16, quality: 'best' }); } catch {} return { label: label(b.title), icon, click: (_, __, e) => this.open(b.url, e.ctrlKey || e.shiftKey) }; }
  folderItems(w, folder) {
    const out = [], seen = new Set();
    for (const b of this.inside(w, folder)) { if (b.folder === folder) { out.push(this.item(w, b)); continue; } const sub = folder + ' / ' + b.folder.slice(folder.length + 3).split(' / ')[0]; if (!seen.has(sub)) { seen.add(sub); out.push({ label: label(sub.slice(folder.length + 3)), submenu: this.folderItems(w, sub) }); } }
    return out;
  }
  popup(win, items, at) { if (items.length) Menu.buildFromTemplate(items).popup({ window: win, ...(Number.isFinite(at?.x) && { x: Math.round(at.x), y: Math.round(at.y) }) }); }
  openFolder(win, w, folder, at) { const all = this.inside(w, folder); this.popup(win, [...this.folderItems(w, folder), { type: 'separator' }, { label: `Open all in new tabs (${all.length})`, click: () => this.openAll(w, folder) }], at); }
  openRest(win, w, from, at) { this.popup(win, this.bar(w).slice(from).map((x) => x.folder ? { label: label(x.folder), submenu: this.folderItems(w, x.folder) } : this.item(w, x)), at); }
  async openAll(w, folder) { const all = this.inside(w, folder); if (all.length > 10 && !(await this.confirm(`Open ${all.length} tabs?`, 'Opening many tabs at once can slow your PC down.', 'Open all'))) return; for (const b of all) this.open(b.url, true); }
  context(win, w, { url, folder }) {
    const sep = { type: 'separator' };
    if (folder) return this.popup(win, [{ label: 'Open all in new tabs', click: () => this.openAll(w, folder) }, sep, { label: 'Delete folder…', click: async () => { const n = this.inside(w, folder).length; if (await this.confirm(`Delete "${folder}"?`, `This removes ${n} ${n === 1 ? 'bookmark' : 'bookmarks'} from ${w.name}.`, 'Delete')) { const gone = new Set(this.inside(w, folder)); w.bookmarks = w.bookmarks.filter((b) => !gone.has(b)); this.touch(); } } }]);
    const b = w.bookmarks.find((b) => b.url === url); if (!b) return;
    this.popup(win, [{ label: 'Open', click: () => this.open(url) }, { label: 'Open in new tab', click: () => this.open(url, true) }, sep, { label: 'Edit name or folder…', click: () => this.edit(url) }, { label: 'Delete', click: () => this.remove(w, url) }]);
  }
}
// Reads a bookmarks file exported by Edge, Chrome or Firefox, including its folders.
function fromHtml(html) {
  const text = (s) => s.replace(/<[^>]*>/g, '').replace(/&(amp|lt|gt|quot|#39);/g, (_, c) => ({ amp: '&', lt: '<', gt: '>', quot: '"', '#39': "'" })[c]).trim(), out = [], trail = []; let next = null;
  for (const m of html.matchAll(/<h3([^>]*)>(.*?)<\/h3>|<(\/?)dl\b[^>]*>|<a\s[^>]*?href="([^"]+)"[^>]*>(.*?)<\/a>/gis)) {
    if (m[2] !== undefined) next = /personal_toolbar_folder="true"/i.test(m[1]) ? '' : text(m[2]).replace(/\//g, '-');
    else if (m[4] !== undefined) out.push({ url: text(m[4]), title: text(m[5]).slice(0, 300) || text(m[4]), ...(trail.some(Boolean) && { folder: trail.filter(Boolean).join(' / ') }) });
    else if (m[3]) trail.pop(); else { trail.push(next || ''); next = null; }
  }
  return out;
}
module.exports = { Marks, fromHtml };
