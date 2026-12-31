// Responde comentarios y mensajes directos (incluidas respuestas a historias) con palabra clave y envía el recurso en un único mensaje privado (respuesta privada al comentario).
// Lee recursos y el interruptor de datos.enc.json (cifrado con DATA_PASS). Con el interruptor apagado solo informa (modo prueba).
// Los logs son públicos: solo cantidades, nunca nombres, IDs ni textos.
import { parseBotones, rellenar, decidirBoton, huella } from './lib-bot.mjs';
const { DATA_PASS, META_TOKEN, GITHUB_TOKEN, GITHUB_REPOSITORY } = process.env;
for (const [k, v] of Object.entries({ DATA_PASS, META_TOKEN, GITHUB_TOKEN, GITHUB_REPOSITORY })) if (!v) throw new Error('Falta la variable ' + k);
const MAX_ENVIOS = 15, DIA = 864e5;
const FILE = `https://api.github.com/repos/${GITHUB_REPOSITORY}/contents/datos.enc.json`;
const enc = new TextEncoder(), dec = new TextDecoder();
const b64 = u => Buffer.from(u).toString('base64'), unb64 = s => new Uint8Array(Buffer.from(s, 'base64'));
async function key(salt) {
  const base = await crypto.subtle.importKey('raw', enc.encode(DATA_PASS), 'PBKDF2', false, ['deriveKey']);
  return crypto.subtle.deriveKey({ name: 'PBKDF2', salt, iterations: 250000, hash: 'SHA-256' }, base, { name: 'AES-GCM', length: 256 }, false, ['encrypt', 'decrypt']);
}
const gh = (url, opt = {}) => fetch(url, { ...opt, headers: { Accept: 'application/vnd.github+json', Authorization: 'Bearer ' + GITHUB_TOKEN } });
async function load() {
  const r = await gh(FILE + '?t=' + Date.now());
  if (r.status === 404) return { data: {}, sha: null, salt: crypto.getRandomValues(new Uint8Array(16)) };
  if (!r.ok) throw new Error('GitHub ' + r.status + ' al leer.');
  const j = await r.json(), f = JSON.parse(Buffer.from(j.content, 'base64').toString('utf8'));
  try { return { data: JSON.parse(dec.decode(await crypto.subtle.decrypt({ name: 'AES-GCM', iv: unb64(f.iv) }, await key(unb64(f.salt)), unb64(f.ct)))), sha: j.sha, salt: unb64(f.salt) }; }
  catch { throw new Error('DATA_PASS no coincide con la contraseña de los datos.'); }
}
// Lee, aplica el cambio sobre datos frescos y guarda; reintenta ante conflicto.
async function mutate(fn) {
  for (let i = 0; i < 4; i++) {
    const { data, sha, salt } = await load();
    fn(data);
    const iv = crypto.getRandomValues(new Uint8Array(12));
    const ct = await crypto.subtle.encrypt({ name: 'AES-GCM', iv }, await key(salt), enc.encode(JSON.stringify(data)));
    const content = Buffer.from(JSON.stringify({ v: 1, salt: b64(salt), iv: b64(iv), ct: b64(ct) })).toString('base64');
    const w = await gh(FILE, { method: 'PUT', body: JSON.stringify({ message: 'Bot de comentarios', content, ...(sha ? { sha } : {}) }) });
    if (w.ok) return;
    if (w.status !== 409 && w.status !== 422) throw new Error('GitHub ' + w.status + ' al guardar.');
  }
  throw new Error('Conflictos repetidos al guardar.');
}

const G = 'https://graph.facebook.com/v21.0';
async function g(path, method = 'GET', params = {}, token = META_TOKEN) {
  const body = new URLSearchParams({ ...params, access_token: token });
  const r = method === 'GET' ? await fetch(`${G}/${path}?${body}`) : await fetch(`${G}/${path}`, { method, body });
  const j = await r.json();
  return { ok: r.ok, status: r.status, j };
}
const norm = t => (t || '').normalize('NFD').replace(/[̀-ͯ]/g, '').toLowerCase();
// Una letra de diferencia (sustitución, falta o sobra), sin tocar palabras cortas.
const lev1 = (a, b) => {
  if (a === b) return true;
  if (Math.abs(a.length - b.length) > 1) return false;
  let i = 0; while (i < a.length && i < b.length && a[i] === b[i]) i++;
  if (a.length === b.length) return a.slice(i + 1) === b.slice(i + 1);
  const [c, l] = a.length < b.length ? [a, b] : [b, a];
  return c.slice(i) === l.slice(i + 1);
};
// El campo "palabra" admite varias claves separadas por coma o por línea. Se ignoran mayúsculas, tildes, letras repetidas 3+ veces,
// plural con "s", y una letra de error en claves de una sola palabra de 5 o más letras. Las frases deben coincidir exactas.
const claves = r => String(r.palabra || '').split(/[,\n]/).map(x => norm(x).replace(/\s+/g, ' ').trim()).filter(Boolean);
const coincide = (rec, texto) => {
  const t = norm(texto).replace(/(.)\1{2,}/g, '$1').replace(/\s+/g, ' ');
  const tokens = t.split(/[^a-z0-9]+/).filter(Boolean);
  return claves(rec).some(k => {
    if (k.includes(' ')) return new RegExp('(^|[^a-z0-9])' + k.replace(/[.*+?^${}()|[\]\\]/g, '\\$&') + '($|[^a-z0-9])').test(t);
    if (tokens.some(w => w === k || w === k + 's')) return true;
    return k.length >= 5 && tokens.some(w => lev1(w, k));
  });
};

const { data } = await load();
// El interruptor es por cuenta (data.config.auto.cuentas[cuenta]); si esa cuenta no tiene un valor propio
// todavía, se usa data.config.auto.activo (el interruptor global de antes) como valor de respaldo.
const autoFor = cuenta => {
  const a = data.config?.auto || {};
  if (a.cuentas && Object.prototype.hasOwnProperty.call(a.cuentas, cuenta)) return !!a.cuentas[cuenta];
  return !!a.activo;
};
const recursos = Object.entries(data.recursos || {}).map(([id, r]) => ({ id, ...r })).filter(r => r.estado === 'Activo' && r.palabra && r.dm);
console.log(`Recursos activos: ${recursos.length}`);
if (!recursos.length) process.exit(0);
const cuentas = (data.config?.cuentas?.lista || [process.env.IG_USERNAME || 'ramaruiz.ads']).map(x => String(x).toLowerCase());
const cuentaDe = r => String(r.cuenta || cuentas[0]).toLowerCase();

// Precios por encargue desde el CRM (vista pública de solo lectura), se leen una vez por corrida.
// {precios} = lista del grupo del recurso (campo "precios"); {precio:Producto} = un precio. Nunca se inventa un precio.
let preciosRows = [];
if (process.env.SUPABASE_URL && process.env.SUPABASE_ANON_KEY) {
  const k = process.env.SUPABASE_ANON_KEY;
  const r = await fetch(`${process.env.SUPABASE_URL.replace(/\/$/, '')}/rest/v1/precios_encargue_publicos?select=grupo,producto,precio_usd&order=orden.asc,producto.asc`, { headers: { apikey: k, Authorization: 'Bearer ' + k } }).catch(() => null);
  preciosRows = r && r.ok ? await r.json() : [];
  console.log(r && r.ok ? `Precios del CRM: ${preciosRows.length} en ${new Set(preciosRows.map(x => x.grupo)).size} grupos` : `Precios del CRM: sin acceso (${r ? r.status : 'sin conexión'})`);
}
const fechaArt = () => new Date(Date.now() - 3 * 3600e3).toISOString().slice(0, 10);
// Lead en el panel: todo el que pregunta en goapple.sj, y en otras cuentas solo quien entra a un flujo con botones.
const CUENTAS_CON_LEADS = ['goapple.sj'];
const registraLead = (cuenta, btns) => btns.length > 0 || CUENTAS_CON_LEADS.includes(cuenta);
function anotarLead(d, cuenta, igsid, user, rec, nota, origen) {
  const id = 'bot-' + huella(cuenta + ':' + igsid);
  const prev = (d.leads ||= {})[id] || {};
  const u = user ? '@' + String(user).replace(/^@/, '') : prev.usuario || '';
  d.leads[id] = { ...prev, cuenta, nombre: prev.nombre || u || 'Contacto de Instagram', usuario: u, fecha: prev.fecha || fechaArt(), origen: prev.origen || origen || 'rec:' + rec.id,
    etapa: prev.etapa || 'nuevo', notas: [prev.notas, `${fechaArt()} bot: ${nota}`].filter(Boolean).join('\n'), creado: prev.creado || Date.now() };
}

async function procesar(want) {
const auto = autoFor(want);
const recs = recursos.filter(r => cuentaDe(r) === want);
console.log(`Modo: ${auto ? 'automático' : 'prueba (no envía)'} | recursos de esta cuenta: ${recs.length}`);
if (!recs.length) { console.log('Sin recursos activos en esta cuenta.'); return; }
const pages = (await g('me/accounts', 'GET', { fields: 'id,access_token,instagram_business_account{id,username}' })).j.data || [];
const page = pages.find(p => (p.instagram_business_account?.username || '').toLowerCase() === want);
if (!page) { console.log('No encontré la página vinculada a esta cuenta.'); return; }
const tk = page.access_token || META_TOKEN, ig = page.instagram_business_account.id;
const own0 = new Set([ig, page.id]);
async function enviar(recipient, text, botones = []) {
  const qr = botones.map((b, i) => ({ content_type: 'text', title: b.titulo, payload: 'b' + i }));
  const intento = async message => {
    const body = { recipient: JSON.stringify(recipient), message: JSON.stringify(message) };
    let r = await g(`${page.id}/messages`, 'POST', body, tk);
    if (!r.ok) r = await g(`${ig}/messages`, 'POST', body);
    return r;
  };
  let r = await intento(qr.length ? { text, quick_replies: qr } : { text });
  if (!r.ok && qr.length) { console.log('Botones rechazados, se manda sin botones:', falla(r)); r = await intento({ text }); }
  return r;
}
// Un campo con varias líneas se interpreta como variantes: se elige una al azar.
const elegir = t => { const l = String(t || '').split('\n').map(x => x.trim()).filter(Boolean); return l.length ? l[Math.floor(Math.random() * l.length)] : ''; };
// Mensaje del recurso: saludo (variable) + mensaje con precios + pregunta. null si falta un precio pedido.
function mensaje(rec) {
  const dm = rellenar(rec.dm, preciosRows, String(rec.precios || '').trim());
  return dm === null ? null : [elegir(rec.saludos), dm, rec.pregunta].filter(Boolean).join('\n\n');
}
// Abre (o reabre) el flujo de botones de una persona después de mandarle el recurso.
const abrirFlujo = (d, quien, rec, pr, texto) => { (d.contactos ||= {})[quien] = { recurso: rec.id, ts: Date.now(), ultimoBot: { id: pr.j.message_id || '', huella: huella(texto) }, tocados: [] }; };
const falla = r => `error ${r.status} (código ${r.j.error?.code}/${r.j.error?.error_subcode || '-'}): ${r.j.error?.message}`;

/* 1. Comentarios nuevos con palabra clave */
const atendidos = data.atendidos || {};
const media = (await g(`${ig}/media`, 'GET', { fields: 'id', limit: '10' }, tk)).j.data || [];
let leidos = 0, coinciden = 0, enviados = 0, bloqueados = 0;
// Si OpenReply atiende los comentarios de esta cuenta (ver openreply/README.md), acá solo quedan los mensajes directos.
const otroMotor = (process.env.MOTOR_OPENREPLY || '').toLowerCase() === want;
for (const m of otroMotor ? [] : media) {
  const c = await g(`${m.id}/comments`, 'GET', { fields: 'id,text,timestamp,username', limit: '50' }, tk);
  for (const x of c.j.data || []) {
    leidos++;
    if (atendidos[x.id] || (x.username || '').toLowerCase() === want || Date.now() - new Date(x.timestamp) > 7 * DIA) continue;
    const rec = recs.find(r => coincide(r, x.text) && (!r.post || r.post === 'post:ig-' + m.id));
    if (!rec) continue;
    coinciden++;
    if (!auto) continue;
    if (/\[LINK\]/i.test(rec.dm)) { bloqueados++; continue; }
    if (enviados >= MAX_ENVIOS) continue;
    const primero = mensaje(rec); // un solo mensaje: saludo (variable), recurso y, si hay, la pregunta al final
    if (primero === null) { console.log('Falta un precio en el CRM: no se manda.'); continue; }
    const btns = parseBotones(rec.botones);
    const pr = await enviar({ comment_id: x.id }, primero, btns);
    if (!pr.ok) {
      console.log('Respuesta privada falló:', falla(pr));
      await mutate(d => { (d.atendidos ||= {})[x.id] = { recurso: rec.id, estado: 'error', ts: Date.now() }; });
      continue;
    }
    const textoPublico = elegir(rec.respuesta);
    if (textoPublico) { const pub = await g(`${x.id}/replies`, 'POST', { message: textoPublico }, tk); if (!pub.ok) console.log('Respuesta pública falló:', falla(pub)); }
    const sid = pr.j.recipient_id;
    await mutate(d => {
      (d.atendidos ||= {})[x.id] = { recurso: rec.id, estado: 'entregado', sid, user: x.username || '', ts: Date.now() };
      const r = d.recursos[rec.id]; r.comentarios = (r.comentarios || 0) + 1; r.enviados = (r.enviados || 0) + 1;
      if (btns.length && sid) abrirFlujo(d, want + ':' + sid, rec, pr, primero);
      if (sid && registraLead(want, btns)) anotarLead(d, want, sid, x.username, rec, `comentó "${String(x.text).slice(0, 60)}" en un post (${rec.nombre || rec.id})`, (d.posts || {})['ig-' + m.id] ? 'post:ig-' + m.id : '');
    });
    enviados++;
  }
}
console.log(`Comentarios leídos: ${leidos} | con palabra clave: ${coinciden} | respuestas enviadas: ${enviados}${bloqueados ? ' | sin enviar por [LINK] pendiente: ' + bloqueados : ''}`);

/* 2. Mensajes directos con palabra clave (incluye respuestas a historias) */
// Solo mensajes de las últimas 24 h (ventana de Meta), una vez por persona cada 24 h, y solo si la cuenta no contestó después (respuesta manual).
const dmRecs = recs.filter(r => !r.post);
const conv = await g(`${page.id}/conversations`, 'GET', { platform: 'instagram', fields: 'messages.limit(10){id,message,from,created_time}', limit: '25' }, tk);
if (!conv.ok) { console.log('Mensajes directos: sin acceso,', falla(conv)); return; }
const dmAt = data.atendidosDm || {};
let dmLeidos = 0, dmCoinciden = 0, dmEnviados = 0;
let btnEnviados = 0, pausados = 0;
const esPropio = x => own0.has(x.from?.id) || (x.from?.username || '').toLowerCase() === want;
for (const cv of conv.j.data || []) {
  const msgs = cv.messages?.data || []; // del más nuevo al más viejo
  // Flujo de botones abierto con esta persona: responder el botón que tocó, una sola vez por botón; pausa si contestaste a mano.
  const otro = msgs.find(x => !esPropio(x))?.from;
  const qn = otro?.id ? want + ':' + otro.id : '';
  const est = qn && (data.contactos || {})[qn];
  const recF = est && recs.find(r => r.id === est.recurso);
  if (recF) {
    const botones = parseBotones(recF.botones);
    const dec = decidirBoton({ estado: est, msgs, esPropio, botones, ahora: Date.now(), atendidos: dmAt, DIA });
    if (dec.accion === 'pausar') { pausados++; await mutate(d => { if (d.contactos?.[qn]) d.contactos[qn].pausado = true; }); continue; }
    if (dec.accion === 'responder') {
      dmCoinciden++;
      if (!auto || enviados + dmEnviados + btnEnviados >= MAX_ENVIOS) continue;
      const texto = rellenar(dec.boton.respuesta, preciosRows, String(recF.precios || '').trim(), false);
      if (texto === null) {
        console.log('Falta un precio en el CRM para un botón: queda para responder a mano.');
        await mutate(d => { (d.atendidosDm ||= {})[dec.msg.id] = { recurso: recF.id, estado: 'sin-precio', ts: Date.now() }; });
        continue;
      }
      const resto = botones.filter(b => b.titulo !== dec.boton.titulo && !(est.tocados || []).includes(b.titulo));
      const pr = await enviar({ id: otro.id }, texto, resto);
      await mutate(d => {
        (d.atendidosDm ||= {})[dec.msg.id] = { recurso: recF.id, estado: pr.ok ? 'entregado' : 'error', boton: dec.boton.titulo, ts: Date.now() };
        if (!pr.ok) return;
        const c = (d.contactos ||= {})[qn] || {};
        d.contactos[qn] = { ...c, ts: Date.now(), ultimoBot: { id: pr.j.message_id || '', huella: huella(texto) }, tocados: [...(c.tocados || []), dec.boton.titulo] };
        anotarLead(d, want, otro.id, otro.username, recF, 'tocó ' + dec.boton.titulo);
        const r = d.recursos[recF.id]; if (r) r.botones_tocados = (r.botones_tocados || 0) + 1;
      });
      if (!pr.ok) { console.log('Respuesta de botón falló:', falla(pr)); continue; }
      btnEnviados++;
      continue;
    }
  }
  const corte = msgs.findIndex(esPropio);
  const entrantes = corte === -1 ? msgs : msgs.slice(0, corte);
  for (const x of entrantes) {
    dmLeidos++;
    if (dmAt[x.id]) break; // lo anterior de esta conversación ya fue atendido
    if (!x.message || Date.now() - new Date(x.created_time) > DIA) continue;
    const rec = dmRecs.find(r => coincide(r, x.message));
    if (!rec) continue;
    dmCoinciden++;
    const quien = want + ':' + x.from?.id;
    if (Date.now() - ((data.dmPersonas || {})[quien] || 0) < DIA) break; // una respuesta por persona cada 24 h
    if (!auto || /\[LINK\]/i.test(rec.dm) || enviados + dmEnviados >= MAX_ENVIOS) continue;
    const texto = mensaje(rec);
    if (texto === null) { console.log('Falta un precio en el CRM: no se manda.'); continue; }
    const btns = parseBotones(rec.botones);
    const pr = await enviar({ id: x.from.id }, texto, btns);
    await mutate(d => {
      (d.atendidosDm ||= {})[x.id] = { recurso: rec.id, estado: pr.ok ? 'entregado' : 'error', ts: Date.now() };
      if (pr.ok) {
        (d.dmPersonas ||= {})[quien] = Date.now(); const r = d.recursos[rec.id]; r.enviados = (r.enviados || 0) + 1; r.dms = (r.dms || 0) + 1;
        if (btns.length) abrirFlujo(d, quien, rec, pr, texto);
        if (registraLead(want, btns)) anotarLead(d, want, x.from.id, x.from.username, rec, `escribió "${String(x.message).slice(0, 60)}" (${rec.nombre || rec.id})`);
      }
    });
    if (!pr.ok) { console.log('Mensaje directo falló:', falla(pr)); continue; }
    dmEnviados++;
    break; // una respuesta por conversación
  }
}
console.log(`Mensajes directos leídos: ${dmLeidos} | con palabra clave o botón: ${dmCoinciden} | respuestas enviadas: ${dmEnviados} | botones respondidos: ${btnEnviados}${pausados ? ' | flujos pausados por respuesta manual: ' + pausados : ''}`);
}
let n = 0;
for (const c of cuentas) { console.log(`Cuenta ${++n} de ${cuentas.length}`); await procesar(c).catch(e => console.log('Error:', e.message)); }
