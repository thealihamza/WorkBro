// Downloads an extension from the Chrome Web Store, checks that it is signed with the key its ID is made from, and unpacks it.
const crypto = require('crypto'), zlib = require('zlib'), fs = require('fs'), path = require('path');
const MAX_FILE = 200e6, MAX_TOTAL = 500e6, MAX_FILES = 20000;
const bad = (m) => { throw new Error(m); };

function fields(buf) { // just enough protobuf: length-delimited fields
  const out = []; let i = 0;
  const num = () => { let v = 0, m = 1, b; do { if (i >= buf.length || m > 2 ** 42) bad('damaged header'); b = buf[i++]; v += (b & 127) * m; m *= 128; } while (b & 128); return v; };
  while (i < buf.length) { const tag = num(), type = tag % 8; if (type === 0) num(); else if (type === 2) { const n = num(); if (i + n > buf.length) bad('damaged header'); out.push([Math.floor(tag / 8), buf.subarray(i, i + n)]); i += n; } else bad('damaged header'); }
  return out;
}
const first = (f, n) => f.find(([k]) => k === n)?.[1];
const idOf = (b) => [...b.toString('hex')].map((c) => String.fromCharCode(97 + parseInt(c, 16))).join('');

function verify(buf, wantId) {
  if (buf.length < 16 || buf.toString('latin1', 0, 4) !== 'Cr24' || buf.readUInt32LE(4) !== 3) bad('not a Chrome extension file');
  const end = 12 + buf.readUInt32LE(8); if (end > buf.length) bad('file is incomplete');
  const head = fields(buf.subarray(12, end)), signed = first(head, 10000), zip = buf.subarray(end); if (!signed) bad('not signed');
  const crxId = first(fields(signed), 1); if (!crxId || crxId.length !== 16 || idOf(crxId) !== wantId) bad('the file is for a different extension');
  const size = Buffer.alloc(4); size.writeUInt32LE(signed.length);
  const data = [Buffer.from('CRX3 SignedData\0', 'latin1'), size, signed, zip];
  for (const [n, proof] of head) {
    if (n !== 2 && n !== 3) continue;
    const p = fields(proof), key = first(p, 1), sig = first(p, 2); if (!key || !sig) continue;
    if (!crypto.createHash('sha256').update(key).digest().subarray(0, 16).equals(crxId)) continue;
    const v = crypto.createVerify('sha256'); for (const d of data) v.update(d);
    if (v.verify(crypto.createPublicKey({ key, format: 'der', type: 'spki' }), sig)) return { zip, key };
  }
  bad('the signature is not valid');
}
function unzip(zip, dir) {
  let e = zip.length - 22; while (e >= 0 && zip.readUInt32LE(e) !== 0x06054b50) e--; if (e < 0) bad('damaged archive');
  const count = zip.readUInt16LE(e + 10), root = path.resolve(dir); let at = zip.readUInt32LE(e + 16), total = 0; if (count > MAX_FILES) bad('too many files');
  for (let i = 0; i < count; i++) {
    if (zip.readUInt32LE(at) !== 0x02014b50) bad('damaged archive');
    const method = zip.readUInt16LE(at + 10), packed = zip.readUInt32LE(at + 20), n = zip.readUInt16LE(at + 28), name = zip.toString('utf8', at + 46, at + 46 + n), local = zip.readUInt32LE(at + 42);
    at += 46 + n + zip.readUInt16LE(at + 30) + zip.readUInt16LE(at + 32);
    const file = path.resolve(root, name); if (/[\0:\\]/.test(name) || !file.startsWith(root + path.sep)) { if (file === root) continue; bad('unsafe file name'); }
    if (name.endsWith('/')) { fs.mkdirSync(file, { recursive: true }); continue; }
    const start = local + 30 + zip.readUInt16LE(local + 26) + zip.readUInt16LE(local + 28), raw = zip.subarray(start, start + packed);
    const body = method === 0 ? raw : method === 8 ? zlib.inflateRawSync(raw, { maxOutputLength: MAX_FILE }) : bad('unsupported compression');
    if ((total += body.length) > MAX_TOTAL) bad('too large');
    fs.mkdirSync(path.dirname(file), { recursive: true }); fs.writeFileSync(file, body); // always a plain file, never a link
  }
}
function unpack(buf, xid, dir) {
  const { zip, key } = verify(buf, xid); fs.rmSync(dir, { recursive: true, force: true }); fs.mkdirSync(dir, { recursive: true });
  try {
    unzip(zip, dir); const f = path.join(dir, 'manifest.json'), m = JSON.parse(fs.readFileSync(f, 'utf8').replace(/^\uFEFF/, ''));
    m.key = key.toString('base64'); fs.writeFileSync(f, JSON.stringify(m, null, 2)); // keeps the Web Store ID
    fs.rmSync(path.join(dir, '_metadata'), { recursive: true, force: true });
  } catch (e) { fs.rmSync(dir, { recursive: true, force: true }); throw e; }
  return dir;
}
async function download(xid, dir) {
  const q = new URLSearchParams({ response: 'redirect', acceptformat: 'crx2,crx3', prodversion: process.versions.chrome, x: `id=${xid}&uc` });
  const r = await fetch('https://clients2.google.com/service/update2/crx?' + q); if (!r.ok || r.status === 204) bad(r.status === 204 ? 'the Web Store has no version for this browser' : 'the Web Store answered ' + r.status);
  return unpack(Buffer.from(await r.arrayBuffer()), xid, dir);
}
module.exports = { unpack, download, idOf };
