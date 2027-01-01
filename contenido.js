/* Contenido orgánico: tablero de ideas, editor para programar y análisis.
   Se carga antes del script de index.html y usa sus utilidades (S, db, cola, esc, int, pct...). */

/* ---------- ideas ---------- */
const ETAPAS = [['idea', 'Ideas'], ['guion', 'Guion'], ['produccion', 'Producción'], ['listo', 'Listo'], ['programado', 'Programado'], ['publicado', 'Publicado']];
const ETAPA_LABEL = Object.fromEntries(ETAPAS);
const FORMATOS = ['Reel', 'Carrusel', 'Post', 'Story'];
let ideaFiltro = 'todos';
const piezaDe = i => i.colaId ? cola.find(c => c.id === i.colaId) : null;
// Si la idea ya está en la cola, su etapa sale de ahí: no hace falta moverla a mano cuando se publica.
function etapaDe(i) {
  const c = piezaDe(i);
  if (c) return c.estado === 'publicado' ? 'publicado' : c.estado === 'pendiente' || c.estado === 'publicando' ? 'programado' : 'listo';
  if (i.colaId && cola.length) return 'listo';
  return ETAPA_LABEL[i.etapa] ? i.etapa : 'idea';
}
function viewIdeas() {
  if (!S.ideas.length) return `<div class="empty"><h3>Todavía no hay ideas</h3><p>Anotá una idea, llevala por guion y producción, y programala desde acá mismo. Cuando se publica, pasa sola a Publicado.</p><button class="primary" data-idea="">+ Nueva idea</button></div>`;
  const pilares = [...new Set(S.ideas.map(i => i.pilar).filter(Boolean))].sort();
  if (ideaFiltro !== 'todos' && !pilares.includes(ideaFiltro)) ideaFiltro = 'todos';
  const lista = S.ideas.filter(i => ideaFiltro === 'todos' || i.pilar === ideaFiltro);
  const chips = pilares.length ? `<div class="chips">${['todos', ...pilares].map(p => `<button class="chip" data-pilar="${esc(p)}" aria-pressed="${ideaFiltro === p}">${p === 'todos' ? 'Todos los temas' : esc(p)}</button>`).join('')}</div>` : '';
  const card = i => {
    const c = piezaDe(i), fallo = c && (c.estado === 'error' || c.estado === 'vencido');
    return `<button class="idea" draggable="true" data-idea="${i.id}"><b>${esc(i.titulo || 'Sin título')}</b>${i.gancho ? `<span class="dim">${esc(i.gancho.slice(0, 90))}</span>` : ''}<span class="idea-meta"><span class="pill">${esc(i.formato || 'Reel')}</span>${i.pilar ? `<span class="pill">${esc(i.pilar)}</span>` : ''}${fallo ? `<span class="pill error">${esc(ESTADO_COLA[c.estado])}</span>` : c ? `<span class="pill ${esc(c.estado)}">${dateLabel(aLocal(c.fecha).slice(0, 10))} · ${aLocal(c.fecha).slice(11)}</span>` : ''}</span></button>`;
  };
  const cols = ETAPAS.map(([k, v]) => {
    const l = lista.filter(i => etapaDe(i) === k).sort((a, b) => n0(b.creado) - n0(a.creado)), ver = k === 'publicado' ? l.slice(0, 8) : l;
    return `<div class="kcol${l.length ? '' : ' vacia'}" data-etapa="${k}"><div class="kcol-h">${v}<span>${l.length}</span></div>${ver.map(card).join('')}</div>`;
  }).join('');
  return `<section class="sec"><div class="sec-head"><h2>Ideas</h2><span class="hint">Tocá una tarjeta para leer el guion completo.</span></div>${chips}<div class="kanban">${cols}</div></section>`;
}

/* ---------- fechas en hora de Argentina (UTC-3 fijo) ---------- */
const aLocal = iso => { const d = new Date(iso); return isNaN(d) ? '' : new Date(d - 3 * 3600e3).toISOString().slice(0, 16); };
const deLocal = v => v + ':00-03:00';
// Primer día desde mañana sin otra pieza programada en esa cuenta, a la hora que mejor te funcionó.
function proximoHueco(cuenta) {
  const ocupados = new Set(cola.filter(c => c.estado === 'pendiente' && c.tipo !== 'historia' && cuentaDe(c) === cuenta).map(c => aLocal(c.fecha).slice(0, 10)));
  for (let n = 1; n < 90; n++) {
    const f = aLocal(Date.now() + n * 864e5).slice(0, 10);
    if (!ocupados.has(f)) return f + 'T' + mejorHora(S.posts.filter(p => cuentaDe(p) === cuenta));
  }
  return aLocal(Date.now() + 864e5);
}
function mejorHora(posts) {
  const g = {};
  posts.forEach(p => { if (p.ts && n0(p.alcance)) (g[aLocal(p.ts).slice(11, 13)] ||= []).push(n0(p.alcance)); });
  const r = Object.entries(g).filter(([, v]) => v.length >= 3).sort((a, b) => mediana(b[1]) - mediana(a[1]))[0];
  return (r ? r[0] : '18') + ':00';
}

/* ---------- cola de publicación ---------- */
async function editarCola(fn, message) {
  if (!cfg.token) throw new Error('Falta el token de GitHub. Tocá "Conexión" para agregarlo.');
  for (let i = 0; i < 4; i++) {
    const r = await fetch(`${GH}${cfg.repo}/contents/cola.json?t=${Date.now()}`, { headers: ghHeaders(), cache: 'no-store' });
    if (!r.ok) throw new Error('GitHub respondió ' + r.status + ' al leer la cola.');
    const j = await r.json(), items = fn(JSON.parse(b64utf8(j.content)));
    const w = await fetch(`${GH}${cfg.repo}/contents/cola.json`, { method: 'PUT', headers: ghHeaders(), body: JSON.stringify({ message, sha: j.sha, content: utf8b64(JSON.stringify(items, null, 2) + '\n') }) });
    if (w.ok) { cola = items; return; }
    if (w.status !== 409 && w.status !== 422) throw new Error('GitHub respondió ' + w.status + ' al guardar la cola.');
    await new Promise(ok => setTimeout(ok, 600 * (i + 1)));
  }
  throw new Error('La cola estaba ocupada. Probá de nuevo en un momento.');
}
// Cambia o quita una pieza solo si todavía no empezó a publicarse.
const editarPieza = (id, fn, msg) => editarCola(items => {
  const it = items.find(x => x.id === id);
  if (!it || it.estado !== 'pendiente') throw new Error('Esta pieza ya se publicó o se está publicando.');
  return fn(items, it);
}, msg);
async function subir(ruta, blob) {
  const content = await new Promise((ok, no) => { const f = new FileReader(); f.onload = () => ok(f.result.split(',')[1]); f.onerror = () => no(new Error('No se pudo leer el archivo.')); f.readAsDataURL(blob); });
  const r = await fetch(`${GH}${cfg.repo}/contents/${ruta}`, { method: 'PUT', headers: ghHeaders(), body: JSON.stringify({ message: 'Sube ' + ruta, content }) });
  if (!r.ok) throw new Error('No se pudo subir el archivo (GitHub ' + r.status + ').');
}

/* ---------- archivos ---------- */
const MAX_VIDEO_MB = 45;
const esVideo = f => /^video\//.test(f.type);
async function prepararImagen(file) { // Instagram solo acepta JPEG
  const img = await createImageBitmap(file).catch(() => { throw new Error('No se pudo abrir ' + file.name + '.'); });
  const k = Math.min(1, 1440 / img.width), c = document.createElement('canvas');
  c.width = Math.round(img.width * k); c.height = Math.round(img.height * k);
  const x = c.getContext('2d'); x.fillStyle = '#fff'; x.fillRect(0, 0, c.width, c.height); x.drawImage(img, 0, 0, c.width, c.height);
  return { blob: await new Promise(ok => c.toBlob(ok, 'image/jpeg', .9)), w: c.width, h: c.height };
}
// Control antes de programar: errores (frenan) y avisos (no frenan).
function revisar({ formato, archivos, caption, fecha }) {
  const err = [], av = [], video = archivos.filter(a => a.video), img = archivos.filter(a => !a.video), hist = formato === 'Story';
  if (!archivos.length) err.push('Agregá al menos un archivo.');
  if (formato === 'Reel' && (video.length !== 1 || img.length)) err.push('Un reel lleva un solo video.');
  if (hist && archivos.length > 1) err.push('Cada historia lleva un solo archivo.');
  if (formato === 'Post' && (img.length !== 1 || video.length)) err.push('Un post lleva una sola imagen.');
  if (formato === 'Carrusel' && (video.length || img.length < 2 || img.length > 10)) err.push('Un carrusel lleva de 2 a 10 imágenes.');
  if (!hist && caption.length > 2200) err.push('El texto pasa los 2.200 caracteres.');
  if ((caption.match(/#[\p{L}\p{N}_]+/gu) || []).length > 30) err.push('Instagram admite hasta 30 hashtags.');
  if (!fecha || new Date(deLocal(fecha)) <= new Date()) err.push('Elegí una fecha y hora futuras.');
  if (video.length && fecha && new Date(deLocal(fecha)) - Date.now() < 10 * 60e3) err.push('Los videos necesitan al menos 10 minutos de margen.');
  const r = img.map(a => a.w / a.h);
  if (!hist && r.some(x => x < .745 || x > 1.92)) err.push('Hay una imagen con proporción que Instagram no acepta (de 3:4 a 1,91:1).');
  if (r.some(x => Math.abs(x - r[0]) > .02)) av.push('Las imágenes tienen proporciones distintas: Instagram las recorta como la primera.');
  if (img.some(a => a.w < 1080)) av.push('Hay imágenes de menos de 1080 px de ancho: pueden verse borrosas.');
  if ((hist || formato === 'Reel') && archivos.some(a => a.w && Math.abs(a.w / a.h - 9 / 16) > .03)) av.push('No es vertical 9:16: puede verse con bordes.');
  if (!hist && !caption.trim()) av.push('Va sin texto.');
  if (/—/.test(caption)) av.push('El texto tiene un guion largo.');
  return { err, av };
}

/* ---------- editor ---------- */
function openIdea(id, base = {}) {
  const doc = id ? S.ideas.find(x => x.id === id) || {} : { etapa: 'idea', formato: 'Reel', ...base }, pieza = piezaDe(doc), enCola = pieza && ['pendiente', 'publicando', 'publicado'].includes(pieza.estado);
  const cuenta0 = doc.cuenta || (cuentaSel !== 'todas' ? cuentaSel : LISTA[0]) || '';
  const etapas = ETAPAS.filter(([k]) => k !== 'programado');
  const F = [...cuentaField(),
    ['titulo', 'Tema', 'text', { full: 1, ph: 'Ej: 3 errores al lanzar un curso' }],
    ['formato', 'Formato', 'select', { opts: FORMATOS }], ['pilar', 'Pilar (opcional)', 'text', { ph: 'Ej: Errores comunes' }],
    ...(enCola ? [] : [['etapa', 'Etapa', 'select', { opts: etapas, full: 1 }]]),
    ['gancho', 'Gancho: primera frase', 'text', { full: 1 }], ['guion', 'Guion o slides', 'textarea', { full: 1 }], ['caption', 'Texto del post', 'textarea', { full: 1 }]];
  const programar = enCola
    ? `<div class="prog"><span class="pill ${esc(pieza.estado)}">${esc(ESTADO_COLA[pieza.estado])}</span><span class="hint">${esc(aLocal(pieza.fecha).replace('T', ' · '))}. ${pieza.estado === 'pendiente' ? 'Para cambiarla o cancelarla, abrila desde el Calendario. Lo que edites acá no cambia lo ya programado.' : ''}</span></div>`
    : `<div class="prog"><b>Programar en Instagram</b>${pieza?.error ? `<div class="err">Falló: ${esc(pieza.error)}</div>` : ''}
      <div class="field"><label for="p-files">Imágenes (en orden) o un video</label><input id="p-files" type="file" multiple accept="image/*,video/mp4,video/quicktime"></div><div class="thumbs" id="p-thumbs"></div>
      <div class="field"><label for="p-fecha">Fecha y hora (Argentina)</label><input id="p-fecha" type="datetime-local"></div>
      <div id="p-check" class="hint"></div><button class="primary" type="button" id="p-go">Programar publicación</button><span class="hint">Los archivos y el texto quedan en tu repositorio, que es público.</span></div>`;
  $('#modal-root').innerHTML = `<div class="overlay" id="overlay"><form class="modal wide" id="form" role="dialog" aria-modal="true" aria-label="Idea"><h3>${id ? 'Editar idea' : 'Nueva idea'}</h3>
    <div class="fields">${F.map(f => fieldHtml(f, doc)).join('')}</div><span class="hint" id="p-cuenta"></span>${programar}
    <div class="err" id="err" role="alert"></div>
    <div class="actions"><button class="${enCola ? 'primary' : 'ghost'}" type="submit">Guardar idea</button><button class="ghost" type="button" id="cancel">Cerrar</button><span class="sp"></span>${id ? '<button class="ghost danger" type="button" id="del">Eliminar</button>' : ''}</div></form></div>`;
  document.querySelectorAll('#form select[data-v]').forEach(s => { const v = s.dataset.v; if (v && [...s.options].some(o => o.value === v)) s.value = v; });
  let archivos = [], ocupado = false;
  const liberar = () => archivos.forEach(a => URL.revokeObjectURL(a.url));
  const close = () => { if (ocupado) return; liberar(); $('#modal-root').innerHTML = ''; render(); };
  const val = k => $(`#form [name="${k}"]`)?.value.trim();
  const cuentaForm = () => val('cuenta') || cuenta0;
  const datos = () => { const d = { ...doc }; delete d.id; F.forEach(([k]) => { d[k] = val(k); }); if (!d.cuenta && cuenta0) d.cuenta = cuenta0; if (!id) d.creado = Date.now(); return d; };
  const estado = () => revisar({ formato: val('formato'), archivos, caption: val('caption'), fecha: $('#p-fecha')?.value });
  const go = $('#p-go');
  const refrescar = () => {
    const c = val('caption'); $('#p-cuenta').textContent = `Texto: ${int(c.length)} de 2.200 caracteres`;
    if (!go) return;
    delete go.dataset.armed; go.textContent = 'Programar publicación';
    const { err, av } = estado();
    $('#p-check').innerHTML = archivos.length ? [...err.map(t => `<div class="chk bad">✕ ${esc(t)}</div>`), ...av.map(t => `<div class="chk warn">! ${esc(t)}</div>`), ...(err.length ? [] : ['<div class="chk ok">✓ Listo para programar</div>'])].join('') : '';
  };
  if (go) {
    $('#p-fecha').value = proximoHueco(cuentaForm());
    $('#p-files').onchange = async e => {
      liberar(); archivos = []; $('#err').textContent = '';
      try {
        for (const f of e.target.files) {
          if (esVideo(f)) {
            if (f.size > MAX_VIDEO_MB * 1048576) throw new Error(`El video pesa más de ${MAX_VIDEO_MB} MB. Exportalo más liviano.`);
            const url = URL.createObjectURL(f), v = document.createElement('video');
            await new Promise(ok => { v.onloadedmetadata = v.onerror = ok; v.src = url; });
            archivos.push({ video: true, blob: f, url, w: v.videoWidth, h: v.videoHeight, ext: /quicktime/.test(f.type) ? 'mov' : 'mp4' });
          } else { const p = await prepararImagen(f); archivos.push({ ...p, url: URL.createObjectURL(p.blob), ext: 'jpg' }); }
        }
      } catch (x) { liberar(); archivos = []; e.target.value = ''; $('#err').textContent = x.message; }
      if (!$('#p-thumbs')) return;
      $('#p-thumbs').innerHTML = archivos.map(a => a.video ? `<video src="${a.url}" muted controls></video>` : `<img src="${a.url}" alt="">`).join('');
      refrescar();
    };
    go.onclick = async () => {
      const { err } = estado();
      if (!val('titulo')) err.unshift('Poné un tema.');
      if (err.length) { $('#err').textContent = err[0]; return; }
      const fecha = $('#p-fecha').value, cuenta = cuentaForm(), formato = val('formato');
      if (!go.dataset.armed) { go.dataset.armed = 1; go.textContent = `Confirmar: ${dateLabel(fecha.slice(0, 10))} ${fecha.slice(11)} en @${cuenta}`; return; }
      const botones = document.querySelectorAll('#form button, #form input, #form select, #form textarea');
      const d = datos(); ocupado = true; botones.forEach(b => { b.disabled = true; }); $('#err').textContent = '';
      try {
        const slug = d.titulo.normalize('NFD').replace(/[\u0300-\u036f]/g, '').toLowerCase().replace(/[^a-z0-9]+/g, '-').replace(/^-|-$/g, '').slice(0, 40) || 'pieza';
        const colaId = `${fecha.slice(0, 10)}-${slug}-${Date.now().toString(36).slice(-4)}`, urls = [];
        for (const [n, a] of archivos.entries()) {
          go.textContent = `Subiendo ${n + 1} de ${archivos.length}…`;
          const ruta = `posts/${colaId}/${String(n + 1).padStart(2, '0')}.${a.ext}`;
          await subir(ruta, a.blob);
          const [due, rep] = cfg.repo.split('/');
          urls.push(a.video ? `https://${due}.github.io/${rep}/${ruta}` : `https://raw.githubusercontent.com/${cfg.repo}/main/${ruta}`); // Pages entrega los videos con su tipo correcto
        }
        go.textContent = 'Programando…';
        const pieza = { id: colaId, fecha: deLocal(fecha), imagenes: archivos[0].video ? [] : urls, caption: formato === 'Story' ? '' : d.caption, cuenta, estado: 'pendiente' };
        if (archivos[0].video) pieza.video = urls[0];
        if (formato === 'Story') pieza.tipo = 'historia'; else if (formato === 'Reel') pieza.tipo = 'reel';
        await editarCola(items => [...items, pieza], 'Cola: programa ' + colaId);
        await db.collection('ideas').doc(id || undefined).set({ ...d, etapa: 'listo', colaId });
        ocupado = false; close();
      } catch (x) {
        ocupado = false; if (!$('#form')) return;
        botones.forEach(b => { b.disabled = false; }); refrescar(); $('#err').textContent = 'No se pudo programar: ' + x.message;
      }
    };
  }
  $('#form').addEventListener('input', refrescar);
  $('#form').addEventListener('change', e => { if (e.target.name === 'cuenta' && go) $('#p-fecha').value = proximoHueco(cuentaForm()); if (e.target.id !== 'p-files') refrescar(); });
  refrescar();
  $('#cancel').onclick = close;
  $('#overlay').addEventListener('mousedown', e => { if (e.target.id === 'overlay' && !archivos.length) close(); });
  if (id) $('#del').onclick = async function () {
    if (!this.dataset.armed) { this.dataset.armed = 1; this.textContent = pieza?.estado === 'pendiente' ? 'Confirmar (lo programado sigue)' : 'Confirmar eliminación'; return; }
    try { await db.collection('ideas').doc(id).delete(); close(); } catch (x) { $('#err').textContent = x.message; }
  };
  $('#form').onsubmit = async e => {
    e.preventDefault();
    if (!val('titulo')) { $('#err').textContent = 'Poné un tema.'; return; }
    try { await db.collection('ideas').doc(id || undefined).set(datos()); close(); } catch (x) { $('#err').textContent = 'No se pudo guardar: ' + x.message; }
  };
  $('#form [name="titulo"]').focus();
}

// Acciones de una pieza programada, dentro del detalle del calendario.
const accionesPieza = c => c?.estado !== 'pendiente' ? '' : `<div class="prog"><b>Cambiar lo programado</b><div class="field"><label for="c-fecha">Fecha y hora (Argentina)</label><input id="c-fecha" type="datetime-local" value="${esc(aLocal(c.fecha))}"></div>
  ${c.tipo === 'historia' ? '' : `<div class="field"><label for="c-cap">Texto</label><textarea id="c-cap" rows="6">${esc(c.caption)}</textarea></div>`}<div class="err" id="c-err" role="alert"></div>
  <div class="actions"><button class="primary" type="button" id="c-save">Guardar cambios</button><span class="sp"></span><button class="ghost danger" type="button" id="c-del">Cancelar publicación</button></div></div>`;
function conectarPieza(c) {
  if (!$('#c-save')) return;
  const correr = async (btn, fn) => {
    const txt = btn.textContent; btn.disabled = true; btn.textContent = 'Guardando…';
    try { await fn(); $('#modal-root').innerHTML = ''; render(); }
    catch (x) { btn.disabled = false; btn.textContent = txt; const e = $('#c-err'); if (e) e.textContent = x.message; }
  };
  $('#c-save').onclick = e => {
    const f = $('#c-fecha').value, cap = $('#c-cap')?.value.trim();
    if (!f || new Date(deLocal(f)) <= new Date()) { $('#c-err').textContent = 'Elegí una fecha y hora futuras.'; return; }
    if (cap?.length > 2200) { $('#c-err').textContent = 'El texto pasa los 2.200 caracteres.'; return; }
    correr(e.currentTarget, () => editarPieza(c.id, (items, it) => { it.fecha = deLocal(f); if (cap !== undefined) it.caption = cap; return items; }, 'Cola: cambia ' + c.id));
  };
  $('#c-del').onclick = e => {
    const b = e.currentTarget;
    if (!b.dataset.armed) { b.dataset.armed = 1; b.textContent = 'Confirmar cancelación'; return; }
    correr(b, () => editarPieza(c.id, items => items.filter(x => x.id !== c.id), 'Cola: cancela ' + c.id));
  };
}

/* ---------- análisis ---------- */
let anDias = 30, anFormato = 'todos', anOrden = 'fecha';
const mediana = v => { if (!v.length) return 0; const s = [...v].sort((a, b) => a - b), m = s.length >> 1; return s.length % 2 ? s[m] : (s[m - 1] + s[m]) / 2; };
const interDe = p => n0(p.likes) + n0(p.comentarios) + n0(p.guardados) + n0(p.compartidos);
const valorDe = p => ratio(n0(p.guardados) + n0(p.compartidos), n0(p.alcance)); // guardados y compartidos por persona alcanzada
const diaDe = p => p.ts ? aLocal(p.ts).slice(0, 10) : p.fecha || '';
const suma = (l, k) => l.reduce((s, x) => s + n0(typeof k === 'function' ? k(x) : x[k]), 0);
const dec = (v, d = 1) => Number(v).toLocaleString('es', { maximumFractionDigits: d });
function variacion(a, b) {
  if (!anDias || !b) return '';
  const d = (a - b) / b; return `<span class="${d >= 0 ? 'up' : 'down'}">${d >= 0 ? '▲' : '▼'} ${dec(Math.abs(d) * 100, 0)}%</span> vs. antes`;
}
function rango(dias, atras = 0) { // [desde, hasta] inclusive, sin contar hoy en el período anterior
  if (!dias) return ['0000', '9999'];
  return [addDays(-(dias * (atras + 1)) + 1), addDays(-dias * atras)];
}
const enRango = (f, [a, b]) => f >= a && f <= b;
function diasCuenta() { // suma las cuentas visibles, día por día
  const out = {};
  for (const m of S.metricas) for (const [f, d] of Object.entries(m.dias || {})) { const o = out[f] ||= {}; for (const [k, v] of Object.entries(d)) o[k] = n0(o[k]) + n0(v); }
  return out;
}
const BLOQUES = [['Madrugada', 0, 6], ['Mañana', 6, 12], ['Mediodía', 12, 16], ['Tarde', 16, 20], ['Noche', 20, 24]];
const DIAS_SEM = ['Lun', 'Mar', 'Mié', 'Jue', 'Vie', 'Sáb', 'Dom'];
function horarios(posts) {
  const g = {};
  posts.forEach(p => { if (!p.ts || !n0(p.alcance)) return; const l = aLocal(p.ts), d = (new Date(l + 'Z').getUTCDay() + 6) % 7, h = +l.slice(11, 13), b = BLOQUES.findIndex(x => h >= x[1] && h < x[2]); (g[b + '-' + d] ||= []).push(n0(p.alcance)); });
  return g;
}
function mapaHorarios(posts) {
  const g = horarios(posts), max = Math.max(1, ...Object.values(g).map(mediana));
  if (!Object.keys(g).length) return '<div class="funnel hint">Aparece con la próxima sincronización.</div>';
  const cells = BLOQUES.map(([n, a, z], b) => `<tr><th scope="row">${n}<div class="sub">${a} a ${z} h</div></th>${DIAS_SEM.map((x, d) => { const v = g[b + '-' + d]; return v ? `<td style="--p:${Math.round(10 + mediana(v) / max * 45)}%" title="${x} ${n}: ${v.length} ${v.length === 1 ? 'pieza' : 'piezas'}, alcance típico ${int(Math.round(mediana(v)))}"><b>${int(Math.round(mediana(v)))}</b><div class="sub">${v.length} pz</div></td>` : '<td class="dim">·</td>'; }).join('')}</tr>`).join('');
  return `<div class="tablebox"><table class="heat"><thead><tr><th></th>${DIAS_SEM.map(d => `<th>${d}</th>`).join('')}</tr></thead><tbody>${cells}</tbody></table></div>`;
}
function graficoAlcance(dias, r) {
  const pts = Object.entries(dias).filter(([f, d]) => enRango(f, r) && d.alcance !== undefined).sort();
  if (pts.length < 2) return '<div class="funnel hint">Aparece con la próxima sincronización.</div>';
  const W = 1000, H = 180, max = Math.max(1, ...pts.map(p => p[1].alcance)), x = i => i / (pts.length - 1) * W, y = v => H - v / max * (H - 8);
  const linea = pts.map((p, i) => `${i ? 'L' : 'M'}${x(i).toFixed(1)} ${y(p[1].alcance).toFixed(1)}`).join('');
  return `<div class="funnel"><div class="graf" data-pts="${esc(JSON.stringify(pts.map(([f, d]) => [dateLabel(f), d.alcance, d.perfil])))}"><svg viewBox="0 0 ${W} ${H}" preserveAspectRatio="none" role="img" aria-label="Alcance diario, máximo ${int(max)}"><line x1="0" x2="${W}" y1="${H}" y2="${H}" class="eje"/><line x1="0" x2="${W}" y1="${y(max)}" y2="${y(max)}" class="eje"/><path d="${linea}"/></svg><i class="cruz" hidden></i><div class="tip" hidden></div></div><div class="graf-x"><span>${dateLabel(pts[0][0])}</span><span>Máximo: ${int(max)} por día</span><span>${dateLabel(pts.at(-1)[0])}</span></div></div>`;
}
// Conclusiones con reglas simples. Solo compara grupos de 3 piezas o más.
function conclusiones(posts) {
  const out = [], grupos = {};
  posts.forEach(p => { if (n0(p.alcance)) (grupos[p.formato] ||= []).push(p); });
  const fs = Object.entries(grupos).filter(([, l]) => l.length >= 3);
  if (fs.length > 1) {
    const a = fs.map(([f, l]) => [f, mediana(l.map(p => n0(p.alcance)))]).sort((x, y) => y[1] - x[1]), v = fs.map(([f, l]) => [f, mediana(l.map(valorDe))]).sort((x, y) => y[1] - x[1]);
    out.push(`<b>${esc(a[0][0])}</b> es el formato que más alcanza: ${int(Math.round(a[0][1]))} personas típicas, contra ${int(Math.round(a.at(-1)[1]))} de ${esc(a.at(-1)[0])}.`);
    if (v[0][1] > 0) out.push(`<b>${esc(v[0][0])}</b> es el que más se guarda y comparte: ${pct(v[0][1])} de quienes lo ven.`);
  }
  const h = Object.entries(horarios(posts)).filter(([, v]) => v.length >= 3).sort((a, b) => mediana(b[1]) - mediana(a[1]));
  if (h.length > 1) { const [b, d] = h[0][0].split('-'); out.push(`Tu mejor momento hasta ahora: <b>${DIAS_SEM[d]} a la ${BLOQUES[b][0].toLowerCase()}</b>`.replace('a la mediodía', 'al mediodía') + `, con ${int(Math.round(mediana(h[0][1])))} de alcance típico.`); }
  const reels = posts.filter(p => p.salto !== undefined), salto = mediana(reels.map(p => p.salto));
  if (reels.length >= 3) { const mejor = [...reels].sort((a, b) => a.salto - b.salto)[0]; out.push(`El ${pct(salto)} saltea tus reels al empezar. El gancho que mejor retuvo: <b>${esc(mejor.titulo)}</b> (${pct(mejor.salto)}).`); }
  return out;
}
const ORDEN = { fecha: diaDe, vistas: p => n0(p.vistas), alcance: p => n0(p.alcance), inter: p => ratio(interDe(p), n0(p.alcance)) || 0, valor: p => valorDe(p) || 0, retencion: p => n0(p.segVistos), leads: p => byOrigin('post:' + p.id).leads };
// Publicaciones de Instagram: se ve la pieza en el panel, con el visor oficial.
const embedDe = url => { const m = String(url || '').match(/^https:\/\/(?:www\.)?instagram\.com\/(?:[\w.]+\/)?(p|reel|tv)\/([\w-]+)/); return m ? `https://www.instagram.com/${m[1]}/${m[2]}/embed/` : ''; };
function verPieza(id) {
  const p = S.posts.find(x => x.id === id); if (!p) return;
  $('#modal-root').innerHTML = `<div class="overlay" data-cerrar><div class="modal visor">
    <iframe src="${esc(embedDe(p.url))}" title="${esc(p.titulo || 'Publicación')}" allow="autoplay; encrypted-media; fullscreen"></iframe>
    <span class="hint">${int(p.alcance)} de alcance · ${int(p.guardados)} guardados · ${int(p.compartidos)} compartidos</span>
    <div class="actions"><a class="ir" href="${esc(p.url)}" target="_blank" rel="noopener">Abrir en Instagram ↗</a><button class="ghost" data-edit="posts:${esc(p.id)}">Editar datos</button><button class="ghost" data-cerrar>Cerrar</button></div></div></div>`;
}
document.addEventListener('click', e => {
  const v = e.target.closest('[data-ver]'); if (v) return verPieza(v.dataset.ver);
  if (e.target.matches('[data-cerrar]')) $('#modal-root').innerHTML = '';
});
document.addEventListener('keydown', e => { if (e.key === 'Escape' && document.querySelector('.visor')) $('#modal-root').innerHTML = ''; });

function viewOrganico() {
  if (!S.posts.length) return `<div class="empty"><h3>Sin contenido cargado</h3><p>Tus publicaciones llegan solas desde Instagram cada 6 horas. También podés cargar una a mano.</p><button class="primary" data-new="posts">+ Nuevo contenido</button></div>`;
  const okF = p => anFormato === 'todos' || p.formato === anFormato, r = rango(anDias), ra = rango(anDias, 1);
  const todos = S.posts.filter(okF), act = todos.filter(p => enRango(diaDe(p), r)), ant = anDias ? todos.filter(p => enRango(diaDe(p), ra)) : [];
  const dias = diasCuenta(), dAct = Object.entries(dias).filter(([f]) => enRango(f, r)).map(x => x[1]);
  const vis = suma(dAct, 'vSeg') + suma(dAct, 'vNoSeg'), segs = Object.entries(dias).filter(([, d]) => d.seguidores).sort(), sr = segs.filter(([f]) => enRango(f, r));
  const tasa = l => ratio(suma(l, interDe), suma(l.filter(p => n0(p.alcance)), 'alcance')), conVistas = act.some(p => p.vistas !== undefined);
  const chip = (attr, k, v, on) => `<button class="chip" data-${attr}="${k}" aria-pressed="${on}">${v}</button>`;
  const formatos = [...new Set(S.posts.map(p => p.formato).filter(Boolean))];
  const filtros = `<div class="chips">${[[7, '7 días'], [30, '30 días'], [90, '90 días'], [0, 'Todo']].map(([k, v]) => chip('andias', k, v, anDias === k)).join('')}<span class="sep"></span>${['todos', ...formatos].map(f => chip('anformato', esc(f), f === 'todos' ? 'Todos los formatos' : esc(f), anFormato === f)).join('')}</div>`;
  const med = mediana(act.map(p => n0(p.alcance))), top = act.filter(p => n0(p.alcance) >= med && valorDe(p) > 0).sort((a, b) => valorDe(b) - valorDe(a)).slice(0, 3);
  const concl = conclusiones(todos.filter(p => anDias ? diaDe(p) >= addDays(-90) : true));
  const rows = [...act].sort((a, b) => { const x = ORDEN[anOrden](a), y = ORDEN[anOrden](b); return typeof x === 'string' ? y.localeCompare(x) : y - x; }).map(p => {
    const s = byOrigin('post:' + p.id);
    return `<tr class="click" ${embedDe(p.url) ? `data-ver="${p.id}"` : `data-edit="posts:${p.id}"`}><td class="dim">${dateLabel(diaDe(p))}</td><td class="title">${esc(p.titulo || 'Sin título')}<div class="sub">${esc(p.formato || '')}</div></td><td class="r">${p.vistas === undefined ? '—' : int(p.vistas)}</td><td class="r">${int(p.alcance)}</td><td class="r">${pct(ratio(interDe(p), n0(p.alcance)))}<div class="sub">${int(interDe(p))}</div></td><td class="r">${pct(valorDe(p))}<div class="sub">${int(n0(p.guardados) + n0(p.compartidos))}</div></td><td class="r">${p.segVistos === undefined ? '—' : dec(p.segVistos) + ' s'}${p.salto === undefined ? '' : `<div class="sub">${pct(p.salto)} saltea</div>`}</td><td class="r"><b>${s.leads}</b></td><td class="r">${s.ventas}<div class="sub">${s.ingresos ? money(s.ingresos) : ''}</div></td></tr>`;
  });
  const th = (k, v) => `<button class="orden" data-orden="${k}" aria-pressed="${anOrden === k}">${v}${anOrden === k ? ' ↓' : ''}</button>`;
  return `<section class="sec"><div class="sec-head"><h2>Análisis de contenido</h2><span class="hint">Según fecha de publicación</span></div>${filtros}
    <div class="kpis">${kpi('Publicaciones', int(act.length), variacion(act.length, ant.length))}${kpi('Vistas', conVistas ? int(suma(act, 'vistas')) : '—', conVistas ? variacion(suma(act, 'vistas'), suma(ant, 'vistas')) : '')}${kpi('Alcance típico', int(Math.round(med)), variacion(med, mediana(ant.map(p => n0(p.alcance)))))}${kpi('Interacción', pct(tasa(act)), 'sobre el alcance')}${kpi('Guardados', int(suma(act, 'guardados')), variacion(suma(act, 'guardados'), suma(ant, 'guardados')))}${kpi('Compartidos', int(suma(act, 'compartidos')), variacion(suma(act, 'compartidos'), suma(ant, 'compartidos')))}</div></section>
  <section class="sec"><div class="sec-head"><h2>La cuenta</h2><span class="hint">Todo el perfil, sin el filtro de formato</span></div>
    <div class="kpis">${kpi('Seguidores', segs.length ? int(segs.at(-1)[1].seguidores) : '—', sr.length > 1 ? `${sr.at(-1)[1].seguidores - sr[0][1].seguidores >= 0 ? '+' : ''}${int(sr.at(-1)[1].seguidores - sr[0][1].seguidores)} desde ${dateLabel(sr[0][0])}` : '')}${kpi('Visitas al perfil', dAct.length ? int(suma(dAct, 'perfil')) : '—')}${kpi('Clics al link', dAct.length ? int(suma(dAct, 'clics')) : '—')}${kpi('Vistas de no seguidores', vis ? pct(suma(dAct, 'vNoSeg') / vis) : '—', vis ? 'gente nueva que te ve' : '')}</div>
    <div class="sec-head"><span class="eyebrow">Alcance por día</span></div>${graficoAlcance(dias, r)}</section>
  <div class="two"><section class="sec"><div class="sec-head"><h2>Qué te está funcionando</h2><span class="hint">${anDias ? 'Últimos 90 días' : 'Todo'}</span></div><div class="funnel">${concl.length ? `<ul class="concl">${concl.map(c => `<li>${c}</li>`).join('')}</ul>` : '<span class="hint">Hacen falta al menos 3 piezas por formato para comparar.</span>'}</div></section>
  <section class="sec"><div class="sec-head"><h2>Para repetir</h2><span class="hint">Más guardados y compartidos</span></div><div class="funnel">${top.map(p => `<div class="rep"><div><b>${esc(p.titulo)}</b><div class="sub dim">${esc(p.formato)} · ${pct(valorDe(p))} lo guardó o compartió</div></div><button class="ghost" data-repetir="${p.id}">${cuentaSel === 'goapple.sj' ? 'Repetir' : 'Crear idea'}</button></div>`).join('') || '<span class="hint">Sin piezas destacadas en este período.</span>'}</div></section></div>
  <section class="sec"><div class="sec-head"><h2>Cuándo te rinde más</h2><span class="hint">Alcance típico según día y hora de tus publicaciones</span></div>${mapaHorarios(todos)}</section>
  <section class="sec"><div class="sec-head"><h2>Publicaciones</h2><span class="hint">Tocá una columna para ordenar</span></div>${table([[th('fecha', 'Fecha')], ['Contenido'], [th('vistas', 'Vistas'), 'r'], [th('alcance', 'Alcance'), 'r'], [th('inter', 'Interacción'), 'r'], [th('valor', 'Guard. + comp.'), 'r'], [th('retencion', 'Retención'), 'r'], [th('leads', 'Leads'), 'r'], ['Ventas', 'r']], rows, 'No hay publicaciones en este período.')}</section>`;
}

/* ---------- eventos ---------- */
document.addEventListener('click', e => {
  const t = e.target.closest('[data-idea],[data-pilar],[data-andias],[data-anformato],[data-orden],[data-repetir]'); if (!t) return;
  const d = t.dataset;
  if (d.idea !== undefined) return d.idea ? abrirGrabar(d.idea) : openIdea(null);
  if (d.repetir) { const p = S.posts.find(x => x.id === d.repetir); return p && openIdea(null, { titulo: 'Nueva versión: ' + p.titulo, formato: p.formato, cuenta: cuentaDe(p), guion: 'Basada en: ' + (p.url || p.titulo) }); }
  if (d.pilar) ideaFiltro = d.pilar; else if (d.andias) anDias = +d.andias; else if (d.anformato) anFormato = d.anformato; else anOrden = d.orden;
  render();
});
let arrastrada = null;
document.addEventListener('dragstart', e => { const c = e.target.closest?.('.idea'); if (c) { arrastrada = c.dataset.idea; e.dataTransfer.effectAllowed = 'move'; e.dataTransfer.setData('text/plain', arrastrada); } });
document.addEventListener('dragend', () => { arrastrada = null; document.querySelectorAll('.kcol.sobre').forEach(c => c.classList.remove('sobre')); });
document.addEventListener('dragover', e => {
  const c = arrastrada && e.target.closest?.('.kcol'); if (!c) return;
  e.preventDefault(); document.querySelectorAll('.kcol.sobre').forEach(x => x !== c && x.classList.remove('sobre')); c.classList.add('sobre');
});
document.addEventListener('drop', async e => {
  const c = arrastrada && e.target.closest?.('.kcol'); if (!c) return;
  e.preventDefault();
  const i = S.ideas.find(x => x.id === arrastrada), etapa = c.dataset.etapa; arrastrada = null; c.classList.remove('sobre');
  if (!i || etapaDe(i) === etapa) return;
  if (etapa === 'programado' || ['programado', 'publicado'].includes(etapaDe(i)) && i.colaId) return openIdea(i.id); // programar necesita archivos y fecha
  try { const d = { ...i, etapa }; delete d.id; delete d.colaId; await db.collection('ideas').doc(i.id).set(d); } catch (x) { dbError = x.message; render(); }
});
document.addEventListener('pointermove', e => {
  const g = e.target.closest?.('.graf');
  document.querySelectorAll('.graf').forEach(x => { if (x !== g) x.querySelectorAll('.tip,.cruz').forEach(y => { y.hidden = true; }); });
  if (!g) return;
  const pts = JSON.parse(g.dataset.pts), b = g.getBoundingClientRect(), i = Math.max(0, Math.min(pts.length - 1, Math.round((e.clientX - b.left) / b.width * (pts.length - 1)))), left = i / (pts.length - 1) * 100;
  const tip = g.querySelector('.tip'), cruz = g.querySelector('.cruz');
  tip.innerHTML = `<b>${int(pts[i][1])}</b> de alcance<br><span class="dim">${esc(pts[i][0])} · ${int(pts[i][2])} visitas al perfil</span>`;
  tip.hidden = cruz.hidden = false; cruz.style.left = left + '%'; tip.style.left = left + '%'; tip.style.transform = `translateX(-${left}%)`;
});
