// Lectura y escritura de datos.enc.json (mismo formato que usa el panel).
const enc = new TextEncoder(), dec = new TextDecoder();
const b64 = u => Buffer.from(u).toString('base64'), unb64 = s => new Uint8Array(Buffer.from(s, 'base64'));
const url = () => `https://api.github.com/repos/${process.env.GITHUB_REPOSITORY}/contents/datos.enc.json`;
const gh = (u, opt = {}) => fetch(u, { ...opt, headers: { Accept: 'application/vnd.github+json', Authorization: 'Bearer ' + process.env.GITHUB_TOKEN } });
async function key(salt) {
  const base = await crypto.subtle.importKey('raw', enc.encode(process.env.DATA_PASS), 'PBKDF2', false, ['deriveKey']);
  return crypto.subtle.deriveKey({ name: 'PBKDF2', salt, iterations: 250000, hash: 'SHA-256' }, base, { name: 'AES-GCM', length: 256 }, false, ['encrypt', 'decrypt']);
}
export async function load() {
  const r = await gh(url() + '?t=' + Date.now());
  if (!r.ok) throw new Error('GitHub ' + r.status + ' al leer.');
  const j = await r.json(), f = JSON.parse(Buffer.from(j.content, 'base64').toString('utf8'));
  const data = JSON.parse(dec.decode(await crypto.subtle.decrypt({ name: 'AES-GCM', iv: unb64(f.iv) }, await key(unb64(f.salt)), unb64(f.ct))));
  return { data, sha: j.sha, salt: unb64(f.salt) };
}
export async function mutate(fn) {
  for (let i = 0; i < 4; i++) {
    const { data, sha, salt } = await load();
    fn(data);
    const iv = crypto.getRandomValues(new Uint8Array(12));
    const ct = await crypto.subtle.encrypt({ name: 'AES-GCM', iv }, await key(salt), enc.encode(JSON.stringify(data)));
    const content = Buffer.from(JSON.stringify({ v: 1, salt: b64(salt), iv: b64(iv), ct: b64(ct) })).toString('base64');
    const w = await gh(url(), { method: 'PUT', body: JSON.stringify({ message: 'OpenReply: leads y contadores', content, sha }) });
    if (w.ok) return;
    if (w.status !== 409 && w.status !== 422) throw new Error('GitHub ' + w.status + ' al guardar.');
  }
  throw new Error('Conflictos repetidos al guardar.');
}
