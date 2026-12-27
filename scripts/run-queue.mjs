// Publica lo que esté en cola.json y ya haya llegado a su hora. Cada pieza fue aprobada por Rama al encolarla.
// El panel también escribe en cola.json, así que cada cambio relee la cola y toca solo su pieza.
import { randomUUID } from 'node:crypto';
import { makeApi, publish, publishReel, publishStory } from './lib-ig.mjs';
const { META_TOKEN, GITHUB_TOKEN, GITHUB_REPOSITORY } = process.env;
for (const [k, v] of Object.entries({ META_TOKEN, GITHUB_TOKEN, GITHUB_REPOSITORY })) if (!v) throw new Error('Falta la variable ' + k);
const URL_Q = `https://api.github.com/repos/${GITHUB_REPOSITORY}/contents/cola.json`;
const MAX_ATRASO_H = 6; // si se pasó más de esto, no se publica (queda como "vencido")
const RESERVA = randomUUID();
const gh = (url, opt = {}) => fetch(url, { ...opt, headers: { Accept: 'application/vnd.github+json', Authorization: 'Bearer ' + GITHUB_TOKEN } });

async function read() {
  const r = await gh(URL_Q + '?t=' + Date.now());
  if (r.status === 404) return { items: [], sha: null };
  if (!r.ok) throw new Error('GitHub ' + r.status + ' al leer la cola.');
  const j = await r.json();
  return { items: JSON.parse(Buffer.from(j.content, 'base64').toString('utf8')), sha: j.sha };
}
// Aplica fn a la pieza en la versión más reciente de la cola. Si fn devuelve false no se guarda nada y devuelve null.
async function cambiar(id, fn, msg) {
  for (let i = 1; ; i++) {
    const { items, sha } = await read(), it = items.find(x => x.id === id);
    if (!it || fn(it) === false) return null;
    const content = Buffer.from(JSON.stringify(items, null, 2) + '\n').toString('base64');
    const r = await gh(URL_Q, { method: 'PUT', body: JSON.stringify({ message: msg, content, sha }) });
    if (r.ok) return it;
    if (i >= 5 || (r.status < 500 && r.status !== 409)) throw new Error('GitHub ' + r.status + ' al guardar la cola.');
    console.log('GitHub ' + r.status + ' al guardar la cola, reintento ' + i);
    await new Promise(ok => setTimeout(ok, 3000 * i));
  }
}
const vencida = it => (Date.now() - new Date(it.fecha).getTime()) / 36e5 > MAX_ATRASO_H;
const lista = it => it.estado === 'pendiente' && new Date(it.fecha).getTime() <= Date.now();

const { items } = await read();
const api = makeApi(META_TOKEN);
const due = items.filter(lista);
if (!due.length) { console.log('Nada para publicar.'); process.exit(0); }

let errores = items.filter(i => i.estado === 'error').length;
for (const { id } of due) {
  // Reserva la pieza antes de publicar: evita duplicados y respeta si Rama la canceló o la cambió recién.
  const it = await cambiar(id, x => {
    if (x.estado === 'publicando' && x.reserva === RESERVA) return; // un reintento de esta misma corrida
    if (!lista(x)) return false;
    if (vencida(x)) x.estado = 'vencido'; else { x.estado = 'publicando'; x.reserva = RESERVA; }
  }, 'Cola: tomando ' + id);
  if (!it) { console.log('Ya no está para publicar:', id); continue; }
  if (it.estado === 'vencido') { console.log('Vencido:', id); continue; }
  const fin = {};
  try {
    if (it.tipo === 'historia') { await publishStory(api, (it.imagenes || [])[0] || it.video, it.cuenta); fin.link = ''; } // sin cuenta: la principal
    else if (it.tipo === 'reel') fin.link = await publishReel(api, it.video, it.caption, it.cuenta, it.portada);
    else fin.link = await publish(api, it.imagenes, it.caption, it.cuenta);
    fin.estado = 'publicado'; fin.publicado = new Date().toISOString();
    console.log('Publicado:', id, it.tipo === 'historia' ? '(historia)' : fin.link);
  } catch (e) {
    fin.estado = 'error'; fin.error = e.message.slice(0, 300); errores++;
    console.error('Error en', id + ':', fin.error);
  }
  await cambiar(id, x => { Object.assign(x, fin); delete x.reserva; }, 'Cola: ' + fin.estado + ' ' + id);
}
if (errores) process.exitCode = 1;
