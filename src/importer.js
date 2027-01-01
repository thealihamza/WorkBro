// Copies bookmarks and history from Edge, Chrome or Brave profiles on this computer. Only reads; never changes the other browser.
// Passwords are not read here: those browsers lock them to themselves, so they come in through an exported CSV file.
const fs = require('fs'), os = require('os'), path = require('path');
const BROWSERS = { edge: ['Edge', 'Microsoft/Edge/User Data'], chrome: ['Chrome', 'Google/Chrome/User Data'], brave: ['Brave', 'BraveSoftware/Brave-Browser/User Data'] };
const json = (f) => JSON.parse(fs.readFileSync(f, 'utf8')), web = (u) => /^https?:\/\//i.test(u || '');
const base = (b) => process.env.LOCALAPPDATA && BROWSERS[b] && path.join(process.env.LOCALAPPDATA, BROWSERS[b][1]);

function profiles() {
  return Object.keys(BROWSERS).flatMap((b) => {
    try {
      return Object.entries(json(path.join(base(b), 'Local State')).profile.info_cache).filter(([dir]) => path.basename(dir) === dir && fs.existsSync(path.join(base(b), dir)))
        .map(([dir, i]) => ({ id: `${b}:${dir}`, browser: BROWSERS[b][0], name: String(i.name || dir), account: String(i.user_name || '') }));
    } catch { return []; }
  });
}
function folder(id) { if (!profiles().some((p) => p.id === id)) throw new Error('That browser profile was not found.'); const [b, ...d] = id.split(':'); return path.join(base(b), d.join(':')); }
function bookmarks(id) {
  const f = path.join(folder(id), 'Bookmarks'), out = []; if (!fs.existsSync(f)) return out;
  const walk = (n, trail) => { if (n.type === 'url') { if (web(n.url)) out.push({ url: n.url, title: String(n.name || n.url).slice(0, 300), folder: trail.join(' / ').slice(0, 200) }); } else for (const c of n.children || []) walk(c, c.type === 'folder' ? [...trail, c.name] : trail); };
  for (const r of Object.values(json(f).roots || {})) if (r?.children) walk(r, []); return out;
}
function history(id, limit = 5000) {
  const from = path.join(folder(id), 'History'); if (!fs.existsSync(from)) return [];
  const { DatabaseSync } = require('node:sqlite'), tmp = fs.mkdtempSync(path.join(os.tmpdir(), 'workbro-')), to = path.join(tmp, 'History'); let db;
  try {
    for (const x of ['', '-wal', '-journal']) if (fs.existsSync(from + x)) fs.copyFileSync(from + x, to + x); // a copy, because the browser may be using the original
    db = new DatabaseSync(to);
    return db.prepare('SELECT url, title, (last_visit_time / 1000 - 11644473600000) AS time FROM urls WHERE hidden = 0 AND last_visit_time > 0 ORDER BY last_visit_time DESC LIMIT ?').all(limit).filter((h) => web(h.url)).map((h) => ({ url: h.url, title: h.title || h.url, time: h.time }));
  } catch (e) { throw new Error(/EBUSY|EPERM|EACCES|lock/i.test(e.message) ? 'The history is in use. Close that browser completely and try again.' : 'The history could not be read: ' + e.message); }
  finally { try { db?.close(); } catch {} fs.rmSync(tmp, { recursive: true, force: true }); }
}
module.exports = { profiles, bookmarks, history };
