// Exporta datos.enc.json descifrado con DATA_PASS y vuelto a cifrar con una llave pública RSA (input LLAVE, en base64).
// Solo quien tiene la llave privada (en la compu de Rama, fuera de git) puede abrir el archivo. En los logs solo cantidades.
import { publicEncrypt, randomBytes, createCipheriv, constants } from 'node:crypto';
import { writeFileSync } from 'node:fs';
const { DATA_PASS, GITHUB_TOKEN, GITHUB_REPOSITORY, LLAVE } = process.env;
for (const [k, v] of Object.entries({ DATA_PASS, GITHUB_TOKEN, GITHUB_REPOSITORY, LLAVE })) if (!v) throw new Error('Falta la variable ' + k);
const pem = Buffer.from(LLAVE, 'base64').toString('utf8');
if (!pem.includes('BEGIN PUBLIC KEY')) throw new Error('La llave no es una llave pública.');
const enc = new TextEncoder(), dec = new TextDecoder(), unb64 = s => new Uint8Array(Buffer.from(s, 'base64'));
const r = await fetch(`https://api.github.com/repos/${GITHUB_REPOSITORY}/contents/datos.enc.json?t=${Date.now()}`, { headers: { Accept: 'application/vnd.github+json', Authorization: 'Bearer ' + GITHUB_TOKEN } });
if (!r.ok) throw new Error('GitHub ' + r.status + ' al leer.');
const f = JSON.parse(Buffer.from((await r.json()).content, 'base64').toString('utf8'));
const base = await crypto.subtle.importKey('raw', enc.encode(DATA_PASS), 'PBKDF2', false, ['deriveKey']);
const key = await crypto.subtle.deriveKey({ name: 'PBKDF2', salt: unb64(f.salt), iterations: 250000, hash: 'SHA-256' }, base, { name: 'AES-GCM', length: 256 }, false, ['decrypt']);
let plano;
try { plano = Buffer.from(await crypto.subtle.decrypt({ name: 'AES-GCM', iv: unb64(f.iv) }, key, unb64(f.ct))); }
catch { throw new Error('DATA_PASS no abre los datos.'); }
const data = JSON.parse(dec.decode(plano));
const k = randomBytes(32), iv = randomBytes(12), c = createCipheriv('aes-256-gcm', k, iv);
const ct = Buffer.concat([c.update(plano), c.final()]);
const kEnc = publicEncrypt({ key: pem, padding: constants.RSA_PKCS1_OAEP_PADDING, oaepHash: 'sha256' }, k);
writeFileSync('export.json', JSON.stringify({ v: 1, k: kEnc.toString('base64'), iv: iv.toString('base64'), tag: c.getAuthTag().toString('base64'), ct: ct.toString('base64') }));
console.log('Exportado y cifrado. ' + Object.entries(data).map(([n, v]) => n + ': ' + (v && typeof v === 'object' ? Object.keys(v).length : 1)).join(', '));
