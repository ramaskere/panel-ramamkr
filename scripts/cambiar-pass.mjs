// Cambia la contraseña de datos.enc.json: descifra con DATA_PASS (la actual) y vuelve a cifrar con NEW_DATA_PASS.
// Las dos contraseñas son secretos del repo que carga Rama: nunca pasan por el chat ni por los inputs del workflow.
// Después de correrlo, Rama pone el mismo valor en DATA_PASS y borra NEW_DATA_PASS.
const { DATA_PASS, NEW_DATA_PASS, GITHUB_TOKEN, GITHUB_REPOSITORY } = process.env;
for (const [k, v] of Object.entries({ DATA_PASS, NEW_DATA_PASS, GITHUB_TOKEN, GITHUB_REPOSITORY })) if (!v) throw new Error('Falta la variable ' + k);
if (NEW_DATA_PASS.length < 8) throw new Error('La contraseña nueva tiene que tener al menos 8 caracteres.');
const GH = `https://api.github.com/repos/${GITHUB_REPOSITORY}/contents/datos.enc.json`;
const enc = new TextEncoder(), dec = new TextDecoder();
const b64 = u => Buffer.from(u).toString('base64'), unb64 = s => new Uint8Array(Buffer.from(s, 'base64'));
async function key(pass, salt) {
  const base = await crypto.subtle.importKey('raw', enc.encode(pass), 'PBKDF2', false, ['deriveKey']);
  return crypto.subtle.deriveKey({ name: 'PBKDF2', salt, iterations: 250000, hash: 'SHA-256' }, base, { name: 'AES-GCM', length: 256 }, false, ['encrypt', 'decrypt']);
}
const gh = (url, opt = {}) => fetch(url, { ...opt, headers: { Accept: 'application/vnd.github+json', Authorization: 'Bearer ' + GITHUB_TOKEN } });

for (let intento = 0; intento < 4; intento++) {
  const r = await gh(GH + '?t=' + Date.now());
  if (!r.ok) throw new Error('GitHub ' + r.status + ' al leer.');
  const j = await r.json(), f = JSON.parse(Buffer.from(j.content, 'base64').toString('utf8'));
  let plano;
  try { plano = await crypto.subtle.decrypt({ name: 'AES-GCM', iv: unb64(f.iv) }, await key(DATA_PASS, unb64(f.salt)), unb64(f.ct)); }
  catch {
    try { await crypto.subtle.decrypt({ name: 'AES-GCM', iv: unb64(f.iv) }, await key(NEW_DATA_PASS, unb64(f.salt)), unb64(f.ct)); console.log('Los datos ya están cifrados con la contraseña nueva. Falta poner ese mismo valor en DATA_PASS.'); process.exit(0); }
    catch { throw new Error('DATA_PASS no abre los datos.'); }
  }
  const data = JSON.parse(dec.decode(plano));
  const salt = crypto.getRandomValues(new Uint8Array(16)), iv = crypto.getRandomValues(new Uint8Array(12));
  const ct = await crypto.subtle.encrypt({ name: 'AES-GCM', iv }, await key(NEW_DATA_PASS, salt), enc.encode(JSON.stringify(data)));
  const content = Buffer.from(JSON.stringify({ v: 1, salt: b64(salt), iv: b64(iv), ct: b64(ct) })).toString('base64');
  const w = await gh(GH, { method: 'PUT', body: JSON.stringify({ message: 'Cambia la contraseña de los datos', content, sha: j.sha }) });
  if (w.ok) { console.log('Listo: datos cifrados con la contraseña nueva. Colecciones: ' + Object.keys(data).length + '. Ahora poné ese mismo valor en DATA_PASS.'); process.exit(0); }
  if (w.status !== 409 && w.status !== 422) throw new Error('GitHub ' + w.status + ' al guardar.');
}
throw new Error('Conflictos repetidos al guardar.');
