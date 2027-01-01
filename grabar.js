/* Modo grabar: el guion completo en letra grande, pensado para leerlo desde el celular.
   Tocar una tarjeta de Ideas abre esta vista; "Editar" lleva al formulario de siempre. */
let grabarId = null, grabarLuz = null, grabarLetra = +localStorage.getItem('grabar-letra') || 24;

const grabarLista = () => S.ideas.filter(i => etapaDe(i) !== 'publicado' && (cuentaSel === 'todas' || cuentaDe(i) === cuentaSel) && (ideaFiltro === 'todos' || i.pilar === ideaFiltro))
  .sort((a, b) => n0(b.creado) - n0(a.creado));

function partirGuion(texto) {
  const r = { datos: {}, lineas: [] };
  for (const cruda of String(texto || '').split('\n')) {
    const l = cruda.trim(); let m;
    if (!l) continue;
    if ((m = l.match(/^(A quién|Qué se graba|Headline|Subheadline):\s*(.*)$/))) r.datos[m[1]] = m[2];
    else if ((m = l.match(/^CTA:\s*(.*)$/))) r.lineas.push({ quien: 'CTA', partes: [m[1]] });
    else if ((m = l.match(/^([A-ZÁÉÍÓÚÑ]{2,}(?: \([^)]*\))?):\s*(.*)$/))) r.lineas.push({ quien: m[1], partes: [m[2]] });
    else if (r.lineas.length) r.lineas[r.lineas.length - 1].partes.push(l);
    else r.lineas.push({ quien: '', partes: [l] });
  }
  return r;
}

// Lo que falta completar ([PRECIO 15], [GB]) se marca para que no se lea en cámara.
const grabarTexto = t => esc(t).replace(/\[[^\]]+\]/g, x => `<mark>${x}</mark>`);

function abrirGrabar(id) {
  const i = S.ideas.find(x => x.id === id); if (!i) return;
  grabarId = id;
  const lista = grabarLista(), n = lista.findIndex(x => x.id === id), { datos, lineas } = partirGuion(i.guion);
  const titular = datos.Headline || i.gancho || '', grabado = ['listo', 'programado', 'publicado'].includes(etapaDe(i));
  const linea = l => {
    const clase = l.quien === 'CTA' ? 'cta' : /^(VOS|RAMA|VOZ)/.test(l.quien) ? 'vos' : 'otro';
    return `<div class="g-linea ${clase}">${l.quien ? `<span class="g-quien">${esc(l.quien)}</span>` : ''}${l.partes.map(p => `<p>${grabarTexto(p)}</p>`).join('')}</div>`;
  };
  $('#modal-root').innerHTML = `<div class="grabar" role="dialog" aria-modal="true" aria-label="Guion" style="--letra:${grabarLetra}px">
    <div class="g-barra"><button type="button" data-g="cerrar" aria-label="Cerrar">✕</button><span>${n >= 0 ? `${n + 1} de ${lista.length}` : ''}</span>
      <span class="sp"></span><button type="button" data-g="menos" aria-label="Letra más chica">A−</button><button type="button" data-g="mas" aria-label="Letra más grande">A+</button><button type="button" data-g="editar">Editar</button></div>
    <div class="g-cuerpo"><div class="g-in">
      <div class="g-tema">${esc(i.titulo || 'Sin título')}</div>
      ${titular ? `<div class="g-pantalla"><span class="g-quien">En pantalla</span><h2>${grabarTexto(titular)}</h2>${datos.Subheadline ? `<p>${grabarTexto(datos.Subheadline)}</p>` : ''}</div>` : ''}
      ${datos['Qué se graba'] ? `<div class="g-nota"><b>Qué se graba:</b> ${grabarTexto(datos['Qué se graba'])}</div>` : ''}
      ${lineas.length ? lineas.map(linea).join('') : '<p class="g-nota">Esta idea todavía no tiene guion.</p>'}
      <div class="g-aviso" role="alert"></div>
    </div></div>
    <div class="g-pie"><button type="button" data-g="antes" ${n > 0 ? '' : 'disabled'}>← Anterior</button>
      <button type="button" data-g="grabado" class="g-ok" ${grabado ? 'disabled' : ''}>${grabado ? 'Grabado ✓' : 'Ya lo grabé'}</button>
      <button type="button" data-g="despues" ${n >= 0 && n < lista.length - 1 ? '' : 'disabled'}>Siguiente →</button></div></div>`;
  document.body.style.overflow = 'hidden';
  // La pantalla no se apaga mientras se lee.
  if (!grabarLuz) navigator.wakeLock?.request('screen').then(w => { grabarLuz = w; w.addEventListener('release', () => { grabarLuz = null; }); }).catch(() => {});
}

function cerrarGrabar() {
  grabarId = null; grabarLuz?.release(); grabarLuz = null;
  document.body.style.overflow = ''; $('#modal-root').innerHTML = ''; render();
}

document.addEventListener('click', async e => {
  const b = e.target.closest('.grabar [data-g]'); if (!b) return;
  const a = b.dataset.g, lista = grabarLista(), n = lista.findIndex(x => x.id === grabarId);
  if (a === 'cerrar') cerrarGrabar();
  else if (a === 'editar') { const id = grabarId; cerrarGrabar(); openIdea(id); }
  else if (a === 'antes') abrirGrabar(lista[n - 1]?.id);
  else if (a === 'despues') abrirGrabar(lista[n + 1]?.id);
  else if (a === 'mas' || a === 'menos') {
    grabarLetra = Math.min(40, Math.max(18, grabarLetra + (a === 'mas' ? 3 : -3)));
    localStorage.setItem('grabar-letra', grabarLetra); $('.grabar').style.setProperty('--letra', grabarLetra + 'px');
  } else if (a === 'grabado') {
    const { id, ...d } = lista[n] || {}; if (!id) return;
    b.disabled = true; b.textContent = 'Guardando…';
    try { await db.collection('ideas').doc(id).set({ ...d, etapa: 'listo' }); b.textContent = 'Grabado ✓'; }
    catch (x) { b.disabled = false; b.textContent = 'Ya lo grabé'; $('.g-aviso').textContent = 'No se pudo guardar: ' + x.message; }
  }
});
document.addEventListener('keydown', e => { if (e.key === 'Escape' && $('.grabar')) cerrarGrabar(); });
