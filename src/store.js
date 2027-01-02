const fs = require('fs'), path = require('path'), crypto = require('crypto');
const id = (p) => p + '_' + crypto.randomBytes(5).toString('hex');
const sha = (s) => crypto.createHash('sha256').update(s).digest('hex');

class Store {
  constructor(dir) {
    this.dir = dir; fs.mkdirSync(path.join(dir, 'history'), { recursive: true });
    this.dirty = new Map();
    this.state = this.load('state.json', null) || this.defaults();
    this.state.settings = { search: 'google', theme: 'system', downloadDir: '', askDownload: false, savePasswords: true, agentShow: true, agentCursor: true, motion: true, sleepAfter: 30, marksBar: 'always', ...this.state.settings };
    this.state.extensions ||= [];
    // Earlier versions used colourful emoji; these are their outline versions.
    const E = { '🏠': 'house', '💼': 'briefcase', '👤': 'user', '👨‍👩‍👧': 'users', '❤️': 'heart', '⭐': 'star', '🔥': 'flame', '🚀': 'rocket', '💡': 'lightbulb', '🎯': 'target', '📌': 'pin', '📅': 'calendar', '📁': 'folder', '📊': 'chart-column', '📈': 'trending-up', '💰': 'coins', '🧾': 'receipt', '🛒': 'shopping-cart', '🛍️': 'shopping-bag', '📦': 'package', '🏢': 'building-2', '🏛️': 'landmark', '🏥': 'hospital', '🎓': 'graduation-cap', '📚': 'book-open', '✏️': 'pencil', '🎨': 'palette', '🖌️': 'paintbrush', '📷': 'camera', '🎬': 'clapperboard', '🎙️': 'mic', '🎧': 'headphones', '🎮': 'gamepad-2', '🌐': 'globe', '💬': 'message-circle', '📣': 'megaphone', '📧': 'mail', '📱': 'smartphone', '💻': 'laptop', '🤖': 'bot', '⚙️': 'settings', '🛠️': 'wrench', '🔒': 'lock', '🧪': 'flask-conical', '🧵': 'scissors', '👗': 'shirt', '🍼': 'baby', '🌱': 'sprout', '✈️': 'plane', '⚽': 'trophy', '☕': 'coffee' };
    for (const w of this.state.workspaces) if (w.icon && !/^(icon:|data:image\/)/.test(w.icon)) { if (E[w.icon]) w.icon = 'icon:' + E[w.icon]; else delete w.icon; }
    for (const w of this.state.workspaces) w.bookmarks ||= [];
    this.activity = this.load('activity.json', []);
    this.hist = {};
  }
  defaults() {
    const a = this.newWorkspace('Personal', '#4f7a5b'), b = this.newWorkspace('Work', '#3f6c9c');
    return { workspaces: [a, b], activeWorkspace: a.id, agents: [], compact: false };
  }
  newWorkspace(name, color) { return { id: id('ws'), name, color, tabs: [], bookmarks: [], activeTab: null }; }
  load(f, fallback) {
    const p = path.join(this.dir, f);
    try { return JSON.parse(fs.readFileSync(p, 'utf8')); }
    catch (e) {
      // Keep a damaged file instead of silently overwriting it.
      if (e.code !== 'ENOENT') { try { fs.renameSync(p, p + '.damaged-' + Date.now()); } catch {} }
      return fallback;
    }
  }
  queue(f, get) {
    this.dirty.set(f, get);
    if (!this.timer) this.timer = setTimeout(() => this.write(), 1000);
  }
  // Normal saving happens in the background, so it never freezes the window.
  async write() {
    clearTimeout(this.timer); this.timer = null; if (this.closed) return;
    if (this.writing) { this.timer = setTimeout(() => this.write(), 200); return; }
    this.writing = new Map(this.dirty); this.dirty.clear();
    for (const [f, get] of this.writing) {
      const p = path.join(this.dir, f);
      try { await fs.promises.writeFile(p + '.tmp', JSON.stringify(get())); if (this.closed) return; if (this.writing.has(f)) fs.renameSync(p + '.tmp', p); else fs.rmSync(p + '.tmp', { force: true }); }
      catch (e) { console.error('Could not save', f, e.message); }
    }
    this.writing = null;
  }
  // When closing, everything still waiting is saved at once.
  flush(closing = false) {
    clearTimeout(this.timer); this.timer = null; if (closing) this.closed = true;
    for (const [f, get] of new Map([...(this.writing || []), ...this.dirty])) {
      const p = path.join(this.dir, f);
      try { fs.writeFileSync(p + '.new', JSON.stringify(get())); fs.renameSync(p + '.new', p); }
      catch (e) { console.error('Could not save', f, e.message); }
    }
    this.dirty.clear();
  }
  save() { this.queue('state.json', () => this.state); }
  history(ws) { return this.hist[ws] ||= this.load(`history/${ws}.json`, []); }
  addHistory(ws, url, title) {
    const h = this.history(ws);
    if (h[0]?.url === url) h[0] = { url, title, time: Date.now() };
    else h.unshift({ url, title, time: Date.now() });
    h.length = Math.min(h.length, 12000);
    this.queue(`history/${ws}.json`, () => this.hist[ws] || h);
  }
  mergeHistory(ws, more) {
    const seen = new Set(), all = [...this.history(ws), ...more].sort((a, b) => b.time - a.time).filter((h) => { const k = h.url + h.time; return !seen.has(k) && seen.add(k); }).slice(0, 12000), added = all.length - this.hist[ws].length;
    this.hist[ws] = all; this.queue(`history/${ws}.json`, () => this.hist[ws]); return Math.max(0, added);
  }
  clearHistory(ws) { this.hist[ws] = []; this.queue(`history/${ws}.json`, () => []); }
  dropHistory(ws) {
    delete this.hist[ws]; this.dirty.delete(`history/${ws}.json`); this.writing?.delete(`history/${ws}.json`);
    fs.rmSync(path.join(this.dir, 'history', ws + '.json'), { force: true });
  }
  log(entry) {
    this.activity.unshift({ time: Date.now(), ...entry });
    this.activity.length = Math.min(this.activity.length, 1000);
    this.queue('activity.json', () => this.activity);
  }
}
module.exports = { Store, id, sha };
