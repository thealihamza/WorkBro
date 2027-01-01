const { app, shell, dialog } = require('electron');
const fs = require('fs'), path = require('path');
const { id } = require('./store');
const RISKY = /\.(exe|msi|msix|appx|bat|cmd|com|scr|ps1|vbs|vbe|js|jse|wsf|hta|lnk|reg|jar|cpl|dll|iso|img|vhdx?|url|chm|xll|application)$/i;
class Downloads {
  constructor(store, { changed, notice, agentActive }) { Object.assign(this, { store, changed, notice, agentActive }); this.live = new Map(); this.all = store.load('downloads.json', []); for (const d of this.all) if (d.state === 'progressing') d.state = 'interrupted'; }
  save() { this.store.queue('downloads.json', () => this.all); this.changed(); }
  dir() { const d = this.store.state.settings.downloadDir; return d && fs.existsSync(d) ? d : app.getPath('downloads'); }
  free(name) { const { name: n, ext } = path.parse(path.basename(name || 'download')); let f = path.join(this.dir(), n + ext); for (let i = 1; fs.existsSync(f) || [...this.live.values()].some((x) => x.getSavePath() === f); i++) f = path.join(this.dir(), `${n} (${i})${ext}`); return f; }
  attach(session, ws) {
    session.on('will-download', (e, item, wc) => {
      const target = this.free(item.getFilename());
      // Downloads an agent may have started always show the Save dialog, so nothing lands on disk unseen.
      if (this.store.state.settings.askDownload || this.agentActive(wc)) item.setSaveDialogOptions({ defaultPath: target }); else item.setSavePath(target);
      const d = { id: id('dl'), ws, name: path.basename(target), path: target, url: item.getURL().slice(0, 2000), state: 'progressing', got: 0, total: item.getTotalBytes(), time: Date.now() };
      this.live.set(d.id, item); this.all.unshift(d); this.all.length = Math.min(this.all.length, 300); this.save();
      let last = 0;
      item.on('updated', () => { if (Date.now() - last < 300) return; last = Date.now(); d.got = item.getReceivedBytes(); d.total = item.getTotalBytes(); this.changed(); });
      item.once('done', (e, state) => { d.state = state; d.got = item.getReceivedBytes(); d.path = item.getSavePath() || d.path; d.name = path.basename(d.path); this.live.delete(d.id); this.save(); this.notice(state === 'completed' ? `Downloaded ${d.name}` : `Download stopped: ${d.name}`, 'downloads'); });
    });
  }
  find(i) { return this.all.find((d) => d.id === i); }
  cancel(i) { this.live.get(i)?.cancel(); }
  reveal(i) { const d = this.find(i); if (d) shell.showItemInFolder(d.path); }
  async open(i, win) {
    const d = this.find(i); if (d?.state !== 'completed') return;
    if (RISKY.test(d.path)) { const r = await dialog.showMessageBox(win, { type: 'warning', message: `Open "${d.name}"?`, detail: 'This kind of file can change your computer. Only open it if you trust where it came from.', buttons: ['Open', 'Cancel'], defaultId: 1, cancelId: 1 }); if (r.response) return; }
    const err = await shell.openPath(d.path); if (err) this.notice(err);
  }
  clear() { this.all = this.all.filter((d) => d.state === 'progressing'); this.save(); }
  dropWorkspace(ws) { this.all = this.all.filter((d) => d.ws !== ws); this.save(); }
}
module.exports = { Downloads };
