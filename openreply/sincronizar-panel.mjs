// Lleva al panel lo que hace OpenReply para goapple.sj: recursos, leads y qué botón tocó cada uno.
// Solo lee de OpenReply. Los logs son públicos: solo cantidades.
import pg from 'pg';
import { load, mutate } from './panel-datos.mjs';
import { huella } from '../scripts/lib-bot.mjs';

const CUENTA = 'goapple.sj';
// Campaña de OpenReply -> recurso que ya existe en el panel.
const RECURSOS = { Encargue: 'goapple-encargue', iPhone: 'goapple-iphone', PS5: 'goapple-play', Xbox: 'goapple-xbox', MacBook: 'goapple-mac', AirPods: 'goapple-airpods' };
const PRUEBAS = ['pruebaor'];

const c = new pg.Client({ connectionString: process.env.DATABASE_URL });
await c.connect();
const cuenta = (await c.query('select id from "InstagramAccount" where username = $1', [CUENTA])).rows[0];
if (!cuenta) throw new Error('La cuenta no está en OpenReply');
const campanas = (await c.query('select id, name, keywords, "dmMessage", "isActive" from "Automation" where "instagramAccountId" = $1', [cuenta.id])).rows
  .filter(a => !PRUEBAS.includes(a.name));
const ids = campanas.map(a => a.id);
const envios = (await c.query(`select "automationId", "commentId", "commenterId", "commenterName", status, "createdAt" at time zone 'UTC' as t from "DmLog" where "automationId" = any($1) and status in ('SENT','FAILED') order by "createdAt"`, [ids])).rows;
const toques = (await c.query(`select id, payload, "createdAt" at time zone 'UTC' as t from "OperationalEvent" where message = 'menu_tap' and payload->>'automationId' = any($1) order by "createdAt"`, [ids])).rows;
await c.end();

const fecha = t => new Date(new Date(t).getTime() - 3 * 3600e3).toISOString().slice(0, 10);
const recursoDe = new Map(campanas.map(a => [a.id, RECURSOS[a.name] || 'or-' + a.id]));

function lead(d, igsid, user, recurso, t, nota) {
  const id = 'bot-' + huella(CUENTA + ':' + igsid);
  const prev = (d.leads ||= {})[id] || {};
  const usuario = user ? '@' + String(user).replace(/^@/, '') : prev.usuario || '';
  d.leads[id] = { ...prev, cuenta: CUENTA, usuario, nombre: prev.nombre || usuario || 'Contacto de Instagram', fecha: prev.fecha || fecha(t),
    origen: prev.origen || 'rec:' + recurso, etapa: prev.etapa || 'nuevo', creado: prev.creado || new Date(t).getTime(),
    ultimo: Math.max(prev.ultimo || 0, new Date(t).getTime()),
    notas: [prev.notas, `${fecha(t)} ${nota}`].filter(Boolean).join('\n') };
}

function aplicar(d) {
  const vistos = (d.orVistos ||= {});
  for (const e of envios) {
    const recurso = recursoDe.get(e.automationId), clave = `${e.automationId}:${e.commentId}:${e.status}`;
    if (vistos[clave]) continue;
    vistos[clave] = 1;
    const nombre = campanas.find(a => a.id === e.automationId).name;
    const como = e.commentId.startsWith('dm:') ? 'escribió' : 'comentó';
    lead(d, e.commenterId, e.commenterName, recurso, e.t, `${como} (${nombre})${e.status === 'FAILED' ? ': NO le llegó el mensaje, escribile vos' : ''}`);
  }
  for (const x of toques) {
    if (vistos[x.id]) continue;
    vistos[x.id] = 1;
    lead(d, x.payload.userId, x.payload.username, recursoDe.get(x.payload.automationId), x.t, 'eligió ' + x.payload.choice.join(' > '));
  }
  for (const a of campanas) {
    const id = recursoDe.get(a.id), prev = (d.recursos ||= {})[id] || {};
    // Los contadores que ya tenía el recurso (del bot anterior) quedan como base.
    const base = prev.base || { enviados: prev.enviados || 0, comentarios: prev.comentarios || 0, dms: prev.dms || 0, botones_tocados: prev.botones_tocados || 0 };
    const ok = envios.filter(e => e.automationId === a.id && e.status === 'SENT');
    const dms = ok.filter(e => e.commentId.startsWith('dm:')).length;
    d.recursos[id] = { ...prev, cuenta: CUENTA, nombre: prev.nombre || a.name, palabra: a.keywords.join(', '), dm: a.dmMessage,
      estado: a.isActive ? 'Activo' : 'Pausado', motor: 'openreply', base, creado: prev.creado || Date.now(),
      enviados: base.enviados + ok.length, dms: base.dms + dms, comentarios: base.comentarios + ok.length - dms,
      botones_tocados: base.botones_tocados + toques.filter(x => x.payload.automationId === a.id).length };
  }
}

const antes = (await load()).data, despues = structuredClone(antes);
aplicar(despues);
if (JSON.stringify(antes) === JSON.stringify(despues)) console.log('Panel al día, sin cambios.');
else {
  await mutate(aplicar);
  console.log(`Panel actualizado: ${campanas.length} recursos, ${envios.length} envíos, ${toques.length} toques.`);
}
