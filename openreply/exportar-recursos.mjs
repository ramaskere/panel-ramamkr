// Copia los recursos de una cuenta a una tabla temporal de la base privada de OpenReply.
// Corre en Actions (DATA_PASS no sale de ahí). No imprime contenido: solo la cantidad.
import { readFile } from 'node:fs/promises';
import pg from 'pg';

const { DATA_PASS, DATABASE_URL } = process.env;
const enc = new TextEncoder(), unb64 = s => Buffer.from(s, 'base64');
const f = JSON.parse(await readFile('datos.enc.json', 'utf8'));
const base = await crypto.subtle.importKey('raw', enc.encode(DATA_PASS), 'PBKDF2', false, ['deriveKey']);
const key = await crypto.subtle.deriveKey({ name: 'PBKDF2', salt: unb64(f.salt), iterations: 250000, hash: 'SHA-256' }, base, { name: 'AES-GCM', length: 256 }, false, ['decrypt']);
const data = JSON.parse(new TextDecoder().decode(await crypto.subtle.decrypt({ name: 'AES-GCM', iv: unb64(f.iv) }, key, unb64(f.ct))));
const recursos = Object.entries(data.recursos || {}).filter(([, r]) => String(r.cuenta || '').toLowerCase() === 'goapple.sj');

const c = new pg.Client({ connectionString: DATABASE_URL });
await c.connect();
await c.query('create table if not exists _panel_recursos (id text primary key, d jsonb not null)');
for (const [id, r] of recursos) await c.query('insert into _panel_recursos values ($1,$2) on conflict (id) do update set d = $2', [id, JSON.stringify(r)]);
await c.end();
console.log(`Recursos copiados: ${recursos.length}`);
