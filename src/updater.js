// Updates from this project's GitHub Releases. Looks for a new version by itself, but downloads and installs only when you press the button.
const { app } = require('electron');
class Updater {
  constructor({ changed, beforeInstall }) {
    this.state = { step: 'idle' }; this.changed = changed; this.beforeInstall = beforeInstall;
    if (!app.isPackaged || process.platform !== 'win32') { this.state = { step: 'off' }; return; }
    const u = this.u = require('electron-updater').autoUpdater; u.autoDownload = false; u.autoInstallOnAppQuit = false; u.allowDowngrade = false; u.logger = null;
    u.on('update-available', (i) => this.set({ step: 'available', version: i.version }));
    u.on('update-not-available', () => this.set({ step: 'latest' }));
    u.on('download-progress', (p) => this.set({ step: 'downloading', version: this.state.version, percent: Math.round(p.percent) }));
    u.on('update-downloaded', (i) => this.set({ step: 'ready', version: i.version }));
    u.on('error', (e) => this.set({ step: 'error', message: /404|authentication token|releases\.atom/i.test(e.message) ? 'No public releases were found. While the GitHub repo is private, WorkBro cannot download updates.' : /ERR_|ENOTFOUND|ETIMEDOUT|ECONN/.test(e.message) ? 'Could not reach GitHub. Check your internet connection.' : 'The update did not work: ' + e.message.split('\n')[0].slice(0, 200) }));
    setTimeout(() => this.check(true), 8000); setInterval(() => this.check(true), 6 * 3600e3).unref?.();
  }
  set(s) { if (this.quiet && s.step === 'error') s = { step: 'idle' }; this.state = s; this.changed(); }
  async check(quiet = false) {
    if (!this.u || ['checking', 'downloading', 'ready'].includes(this.state.step)) return;
    if (quiet && this.state.step === 'available') return;
    this.quiet = quiet; if (!quiet) this.set({ step: 'checking' }); await this.u.checkForUpdates().catch(() => {});
  }
  async download() { if (this.state.step !== 'available') return; this.quiet = false; this.set({ step: 'downloading', version: this.state.version, percent: 0 }); await this.u.downloadUpdate().catch(() => {}); }
  install() { if (this.state.step !== 'ready') return; this.beforeInstall(); this.u.quitAndInstall(true, true); }
}
module.exports = { Updater };
