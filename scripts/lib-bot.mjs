// Funciones puras del bot de mensajes (sin red): botones, precios y memoria por persona.
import { createHash } from 'node:crypto';

export const norm = t => (t || '').normalize('NFD').replace(/[̀-ͯ]/g, '').toLowerCase();
const plano = t => norm(t).replace(/[^a-z0-9]+/g, ' ').trim();
export const huella = t => createHash('sha256').update(plano(t)).digest('hex').slice(0, 16);

// Campo "botones" del recurso: una línea por botón, "Título | respuesta". En la respuesta, \n escrito a mano es un salto de línea.
// Meta admite hasta 13 botones de hasta 20 caracteres.
export function parseBotones(txt) {
  return String(txt || '').split('\n').map(l => l.trim()).filter(l => l.includes('|')).slice(0, 13).map(l => {
    const i = l.indexOf('|');
    return { titulo: l.slice(0, i).trim().slice(0, 20), respuesta: l.slice(i + 1).trim().replace(/\\n/g, '\n') };
  }).filter(b => b.titulo && b.respuesta);
}

// La persona tocó un botón si su mensaje es el título (sin importar mayúsculas, tildes ni signos) o lo contiene como frase.
export function botonTocado(botones, texto) {
  const t = plano(texto);
  if (!t) return null;
  return botones.find(b => plano(b.titulo) === t) || botones.find(b => plano(b.titulo).length >= 4 && (' ' + t + ' ').includes(' ' + plano(b.titulo) + ' ')) || null;
}

const usd = n => 'USD ' + Number(n).toLocaleString('es-AR', { maximumFractionDigits: 2 });
// Completa {precios} (lista del grupo del recurso), {precios:Grupo} y {precio:Producto} con los precios del CRM.
// Si falta algún precio pedido devuelve null: el mensaje no se manda (nunca un precio inventado).
// Sin {precios} en el texto, la lista del grupo se agrega al final solo si agregarLista (el primer mensaje, no los botones).
// {precios} sin datos se quita y el resto del mensaje sale igual (comportamiento anterior).
export function rellenar(texto, rows, grupo, agregarLista = true) {
  let falta = false;
  const lista = g => rows.filter(r => norm(r.grupo) === norm(g)).map(r => `▪️ ${r.producto}: ${usd(r.precio_usd)}`).join('\n');
  let out = String(texto || '')
    .replace(/\{precio:([^}]+)\}/g, (_, p) => { const r = rows.find(x => plano(x.producto) === plano(p)); if (!r) falta = true; return r ? usd(r.precio_usd) : ''; })
    .replace(/\{precios:([^}]+)\}/g, (_, g) => { const l = lista(g); if (!l) falta = true; return l; });
  if (out.includes('{precios}')) out = out.replace('{precios}', grupo ? lista(grupo) : '');
  else if (agregarLista && grupo && lista(grupo)) out = [out, lista(grupo)].filter(Boolean).join('\n\n');
  return falta ? null : out.replace(/\n{3,}/g, '\n\n').trim();
}

// Decide qué hacer con una conversación que tiene un flujo de botones abierto.
// estado: { recurso, ts, ultimoBot: {id, huella}, tocados: [] }  msgs: del más nuevo al más viejo.
// Devuelve { accion: 'nada' | 'pausar' | 'responder', boton, msg }.
export function decidirBoton({ estado, msgs, esPropio, botones, ahora, atendidos, DIA }) {
  if (!estado || estado.pausado || ahora - estado.ts > DIA) return { accion: 'nada' };
  const idx = msgs.findIndex(esPropio);
  if (idx !== -1) {
    const m = msgs[idx];
    const esDelBot = (estado.ultimoBot?.id && m.id === estado.ultimoBot.id) || (estado.ultimoBot?.huella && huella(m.message) === estado.ultimoBot.huella);
    if (!esDelBot) return { accion: 'pausar' }; // contestaste a mano: el bot no se mete más en esta conversación
  }
  const entrantes = idx === -1 ? msgs : msgs.slice(0, idx);
  for (const m of entrantes) {
    if (atendidos[m.id] || !m.message || ahora - new Date(m.created_time) > DIA) continue;
    const b = botonTocado(botones, m.message);
    if (!b) continue;
    if ((estado.tocados || []).includes(b.titulo)) return { accion: 'nada' }; // ese botón ya se respondió: no repetir
    return { accion: 'responder', boton: b, msg: m };
  }
  return { accion: 'nada' };
}
