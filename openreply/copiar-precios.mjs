// Copia la lista pública de precios del CRM (solo lectura) a la base de OpenReply, que la usa al responder.
import pg from 'pg';

const { SUPABASE_URL, SUPABASE_ANON_KEY: k, DATABASE_URL } = process.env;
const r = await fetch(`${SUPABASE_URL.replace(/\/$/, '')}/rest/v1/precios_encargue_publicos?select=grupo,producto,precio_usd,orden`, { headers: { apikey: k, Authorization: 'Bearer ' + k } });
if (!r.ok) throw new Error('CRM ' + r.status);
const rows = await r.json();
const c = new pg.Client({ connectionString: DATABASE_URL });
await c.connect();
await c.query('create table if not exists _panel_precios (grupo text, producto text, precio_usd numeric, orden int)');
await c.query('begin');
await c.query('delete from _panel_precios');
for (const x of rows) await c.query('insert into _panel_precios values ($1,$2,$3,$4)', [x.grupo, x.producto, x.precio_usd, x.orden]);
await c.query('commit');
await c.end();
console.log(`Precios copiados a OpenReply: ${rows.length}`);
