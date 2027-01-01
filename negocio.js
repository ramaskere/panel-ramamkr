/* Pestaña Negocio (GO APPLE). Lee el CRM en el momento, SOLO LECTURA: los datos no se guardan en el repo ni en el navegador.
   La URL y la anon key son públicas por diseño; sin iniciar sesión la base no devuelve filas (RLS).
   Usa del panel: $, esc, int, money, today, kpi, table, S, remote, cola, db, render, setSync. */
const CRM_URL = 'https://irhkgrlmdylrbznzawhr.supabase.co';
const CRM_KEY = 'eyJhbGciOiJIUzI1NiIsInR5cCI6IkpXVCJ9.eyJpc3MiOiJzdXBhYmFzZSIsInJlZiI6ImlyaGtncmxtZHlscmJ6bnphd2hyIiwicm9sZSI6ImFub24iLCJpYXQiOjE3NzUwNTYyMTgsImV4cCI6MjA5MDYzMjIxOH0.EAQaCPxqi-FeBkeCK0AgURl0EvkznhnP6Pnr_vALhcE';
const NEG_SES = 'panel-negocio-sesion', NEG_CUENTA = 'goapple.sj';
let negToken = '', negData = null, negErr = '', negCargando = false, negMes = '', negHora = 0;

const negSesion = () => { try { return localStorage.getItem(NEG_SES) || ''; } catch (e) { return ''; } };
const negGuardar = t => { try { t ? localStorage.setItem(NEG_SES, t) : localStorage.removeItem(NEG_SES); } catch (e) {} };

async function negAuth(tipo, body) {
  const r = await fetch(`${CRM_URL}/auth/v1/token?grant_type=${tipo}`, { method: 'POST', headers: { apikey: CRM_KEY, 'Content-Type': 'application/json' }, body: JSON.stringify(body) });
  const j = await r.json().catch(() => ({}));
  if (!r.ok) throw Object.assign(new Error(r.status === 400 ? (tipo === 'password' ? 'Email o contraseña incorrectos.' : 'La sesión venció. Ingresá de nuevo.') : 'El CRM respondió ' + r.status + '.'), { sesion: r.status === 400 || r.status === 401 });
  negToken = j.access_token; negGuardar(j.refresh_token);
}
// Único acceso a las tablas: siempre GET.
async function negLeer(tabla, columnas) {
  let out = [];
  for (let desde = 0; ; desde += 1000) {
    const r = await fetch(`${CRM_URL}/rest/v1/${tabla}?select=${columnas}&order=${tabla === 'crm_settings' ? 'user_id' : 'id'}&limit=1000&offset=${desde}`, { headers: { apikey: CRM_KEY, Authorization: 'Bearer ' + negToken } });
    if (!r.ok) throw new Error(`No se pudo leer ${tabla} (${r.status}).`);
    const j = await r.json(); out = out.concat(j);
    if (j.length < 1000) return out;
  }
}
async function negCargar() {
  if (negCargando || !negSesion()) return;
  negCargando = true; negErr = '';
  try {
    await negAuth('refresh_token', { refresh_token: negSesion() });
    const [ventas, caja, stock, deudas, leads, vendedores, ajustes] = await Promise.all([
      negLeer('sales', 'id,sale_date,model,quantity,client_name,phone,sale_total,profit,trade_in_value,payment,payment_cash,payment_transfer,payment_card,payment_other,seller_id,commission_amount,commission_paid'),
      negLeer('cash_movements', '*'),
      negLeer('inventory_items', '*'),
      negLeer('pending_receivables', 'id,client_name,concept,amount_pending,due_date,sale_id'),
      negLeer('pipeline_leads', 'id,name,phone,stage,created_at'),
      negLeer('salespeople', 'id,name'),
      negLeer('crm_settings', 'dolar_blue_ars_per_usd')
    ]);
    negData = { ventas, caja, stock, deudas, leads, vendedores, dolar: n0(ajustes[0]?.dolar_blue_ars_per_usd) };
    negHora = Date.now();
  } catch (e) {
    negErr = e.message || 'Sin conexión con el CRM.';
    if (e.sesion) { negGuardar(''); negData = null; }
  }
  negCargando = false;
  if (tab === 'negocio' && !document.querySelector('#form-fijos')) render();
}

/* ---------- cálculos (mismas reglas que el CRM) ---------- */
const sum = (l, f) => l.reduce((s, x) => s + n0(f(x)), 0);
const gananciaVenta = v => n0(v.profit) + n0(v.trade_in_value) - (v.seller_id ? n0(v.commission_amount) : 0);
function cobrado(v) {
  const pagado = n0(v.payment_cash) + n0(v.payment_transfer) + n0(v.payment_card) + n0(v.payment_other), total = n0(v.sale_total);
  const debe = sum(negData.deudas.filter(d => d.sale_id === v.id), d => Math.max(0, n0(d.amount_pending)));
  if (debe > 0.009) {
    const resto = Math.max(0, Math.round((total - debe) * 100) / 100);
    if (pagado > 0.009 && Math.abs(pagado - total) <= 0.02 && resto < pagado - 0.02) return resto;
    if (pagado > 0.009 && pagado <= resto + 0.05) return Math.min(pagado, total > 0 ? total : pagado);
    return resto;
  }
  if (pagado > 0.009) return total > 0 ? Math.min(pagado, total) : pagado;
  return /cuota de la casa/i.test(v.payment || '') ? 0 : total;
}
// Gasto operativo = egresos a reserva o técnico (sin comisiones). La reposición de equipos no es gasto.
function esOperativo(c) {
  if (c.movement_type !== 'egreso') return false;
  const concepto = String(c.concept || '');
  if (concepto.startsWith('[[total]] ') || concepto.startsWith('COMISION_VENTA:')) return false;
  const destino = c.reparto_dest || (c.egreso_kind === 'restock' ? 'restock' : 'reserva');
  return destino === 'reserva' || destino === 'tecnico';
}
function mesSumar(mes, n) { const [y, m] = mes.split('-').map(Number), d = new Date(Date.UTC(y, m - 1 + n, 1)); return d.toISOString().slice(0, 7); }
const mesNombre = (mes, corto) => new Date(mes + '-15T12:00:00').toLocaleDateString('es', corto ? { month: 'short' } : { month: 'long', year: 'numeric' });
const diasDelMes = mes => { const [y, m] = mes.split('-').map(Number); return new Date(y, m, 0).getDate(); };
function resumenMes(mes, hastaDia = 31) {
  const en = f => String(f || '').slice(0, 7) === mes && Number(String(f).slice(8, 10)) <= hastaDia;
  const ventas = negData.ventas.filter(v => en(v.sale_date)), caja = negData.caja.filter(c => en(c.movement_date));
  const ingresos = sum(caja.filter(c => c.movement_type === 'ingreso'), c => c.amount), egresos = sum(caja.filter(c => c.movement_type === 'egreso'), c => c.amount);
  return { ventas, unidades: sum(ventas, v => v.quantity), vendido: sum(ventas, v => v.sale_total), ganancia: sum(ventas, gananciaVenta),
    gastos: sum(caja.filter(esOperativo), c => c.amount), caja: sum(ventas, cobrado) + ingresos - egresos };
}

/* ---------- gastos fijos (se guardan cifrados en el panel) ---------- */
const fijosTexto = () => (S.config.find(c => c.id === 'fijos') || {}).texto || '';
function fijos() {
  return fijosTexto().split('\n').map(l => {
    const m = l.trim().match(/^(.*?)[:\s]\s*(US\$|U\$S|USD|\$)?\s*([\d.,]+)\s*(usd|ars|pesos)?$/i);
    if (!m) return null;
    let monto = Number(m[3].replace(/\./g, '').replace(',', '.'));
    const pesos = m[2] === '$' && !/usd/i.test(m[4] || '') || /ars|pesos/i.test(m[4] || '');
    if (pesos) monto = negData?.dolar ? monto / negData.dolar : NaN;
    return Number.isFinite(monto) ? { nombre: m[1].replace(/:$/, '').trim(), monto, pesos } : null;
  }).filter(Boolean);
}

/* ---------- gráficos ---------- */
const negCard = (titulo, sub, cuerpo) => `<div class="card"><h3>${titulo}</h3><span class="hint">${sub}</span>${cuerpo}</div>`;
function negBarras(etiquetas, valores) {
  const W = 420, top = 22, base = 140, max = Math.max(...valores.map(Math.abs), 1), s = W / valores.length, alto = base - top;
  return `<svg viewBox="0 0 ${W} 165" role="img"><line x1="0" x2="${W}" y1="${base}" y2="${base}" stroke="var(--line)"/>` + valores.map((v, i) => {
    const h = alto * Math.max(v, 0) / max, x = i * s + s * .28, w = s * .44;
    return `<rect class="m" x="${x}" y="${base - h}" width="${w}" height="${h}" rx="3"><title>${etiquetas[i]}: ${money(v)}</title></rect><text class="v" x="${x + w / 2}" y="${base - h - 6}" text-anchor="middle">${int(Math.round(v))}</text><text x="${x + w / 2}" y="${base + 15}" text-anchor="middle">${etiquetas[i]}</text>`;
  }).join('') + '</svg>';
}
function negLinea(valores, dias, meta) {
  if (!valores.length) return '<span class="hint">Sin datos todavía.</span>';
  const W = 420, L = 46, T = 10, B = 140, max = Math.max(...valores, meta || 0, 1) * 1.1;
  const X = i => L + (W - L - 8) * i / Math.max(dias - 1, 1), Y = v => B - (B - T) * Math.max(v, 0) / max;
  return `<svg viewBox="0 0 ${W} 165" role="img">` + [0, max / 2, max].map(g => `<line x1="${L}" x2="${W - 8}" y1="${Y(g)}" y2="${Y(g)}" stroke="var(--line)"/><text x="${L - 5}" y="${Y(g) + 4}" text-anchor="end">${int(Math.round(g))}</text>`).join('')
    + (meta ? `<line x1="${L}" x2="${W - 8}" y1="${Y(meta)}" y2="${Y(meta)}" stroke="var(--muted)" stroke-width="2" stroke-dasharray="5 4"/>` : '')
    + `<polyline fill="none" stroke="var(--accent)" stroke-width="2" points="${valores.map((v, i) => X(i) + ',' + Y(v)).join(' ')}"/>`
    + valores.map((v, i) => `<circle cx="${X(i)}" cy="${Y(v)}" r="5" fill="transparent"><title>Día ${i + 1}: ${int(Math.round(v))}</title></circle>`).join('')
    + [1, 10, 20, dias].map(d => `<text x="${X(d - 1)}" y="155" text-anchor="middle">${d}</text>`).join('') + '</svg>';
}
function negHbar(filas) {
  if (!filas.length) return '<span class="hint">Sin datos este mes.</span>';
  const max = Math.max(...filas.map(f => f[1]), 1);
  return filas.map(([l, v, t]) => `<div class="hb"><span>${esc(l)}</span><span><i style="width:${v / max * 100}%"></i></span><span>${t ?? int(v)}</span></div>`).join('');
}

/* ---------- Instagram: sale de los datos del panel, no necesita el CRM ---------- */
const delNegocio = col => Object.entries(remote.data[col] || {}).map(([id, v]) => ({ id, ...v })).filter(x => String(x.cuenta || '').toLowerCase() === NEG_CUENTA);
const diaArt = f => { const d = new Date(f); return isNaN(d) ? '' : new Date(d - 3 * 3600e3).toISOString().slice(0, 10); };
const ultimaNota = l => String(l.notas || '').trim().split('\n').pop();
const fallo = l => /NO le llegó/.test(ultimaNota(l));
const ultimoMov = l => (ultimaNota(l).match(/^\d{4}-\d\d-\d\d/) || [l.fecha || ''])[0];
const negBloque = (t, h, c) => `<section class="sec"><div class="sec-head"><h2>${t}</h2><span class="hint">${h}</span></div>${c}</section>`;
const negCuadros = l => `<div class="kpis">${l.map(x => kpi(...x)).join('')}</div>`;

function negInstagram() {
  const hoy = diaArt(Date.now());
  const leads = delNegocio('leads');
  const pend = leads.filter(l => (l.etapa || 'nuevo') === 'nuevo' || l.etapa === 'contactado' && l.contestado && n0(l.ultimo) > l.contestado).sort((a, b) => fallo(b) - fallo(a) || ultimoMov(b).localeCompare(ultimoMov(a)));
  const deHoy = pend.filter(l => ultimoMov(l) === hoy).length, rotos = pend.filter(fallo).length;
  const fila = l => {
    const u = String(l.usuario || '').replace(/^@/, '');
    return `<tr><td class="title">${esc(l.usuario || l.nombre || 'Sin nombre')}<div class="sub">${esc(ultimaNota(l) || originName(l.origen))}</div></td><td class="r">${fallo(l) ? '<span class="down">No le llegó</span>' : dateLabel(ultimoMov(l))}</td><td class="r">${/^[\w.]+$/.test(u) ? `<a href="https://ig.me/m/${u}" target="_blank" rel="noopener">Abrir chat</a> ` : ''}<button class="ghost" data-neg="contestado" data-id="${esc(l.id)}">Ya contesté</button></td></tr>`;
  };
  const porContestar = negBloque(`Por contestar (${int(pend.length)})`, '<a href="https://www.instagram.com/direct/inbox/" target="_blank" rel="noopener">Abrir la bandeja</a>',
    table([['Quién'], ['Cuándo', 'r'], ['', 'r']], pend.map(fila), 'No queda nadie por contestar.')
    + `<span class="hint">Son los leads nuevos y los que volvieron a escribir. Los mensajes que no pasan por el bot miralos en la bandeja.</span>`);

  const recursos = delNegocio('recursos').sort((a, b) => n0(b.enviados) - n0(a.enviados));
  const bot = negBloque('Qué rinde el bot', 'Acumulado por campaña', table([['Campaña'], ['Comentarios', 'r'], ['DMs', 'r'], ['Enviados', 'r'], ['Tocaron botón', 'r'], ['Personas', 'r']], recursos.map(r => {
    const suyos = leads.filter(l => l.origen === 'rec:' + r.id);
    return `<tr><td class="title">${esc(r.nombre || r.id)}<div class="sub">${esc(r.estado || '')}</div></td><td class="r">${int(r.comentarios)}</td><td class="r">${int(r.dms)}</td><td class="r">${int(r.enviados)}</td><td class="r">${int(r.botones_tocados)}</td><td class="r">${int(suyos.length)}</td></tr>`;
  }), 'Todavía no hay campañas.'));

  const piezas = cola.filter(c => String(c.cuenta || '').toLowerCase() === NEG_CUENTA).sort((a, b) => new Date(a.fecha) - new Date(b.fecha));
  const pendientes = piezas.filter(c => c.estado === 'pendiente' || c.estado === 'publicando');
  const semana = [0, 1, 2, 3, 4, 5, 6].map(n => diaArt(Date.now() + n * 864e5));
  const vacios = semana.filter(d => !pendientes.concat(piezas.filter(c => c.estado === 'publicado')).some(c => c.tipo !== 'historia' && diaArt(c.fecha) === d)).length;
  const errores = piezas.filter(c => (c.estado === 'error' || c.estado === 'vencido') && Date.now() - new Date(c.fecha) < 14 * 864e5);
  const paraHoy = pendientes.filter(c => diaArt(c.fecha) === hoy).length;
  const ideas = delNegocio('ideas'), etapas = ETAPAS.slice(0, 4).map(([k, v]) => [v, ideas.filter(i => etapaDe(i) === k).length]);
  const proximas = pendientes.filter(c => semana.includes(diaArt(c.fecha)));
  const diasIg = Object.entries(remote.data.metricas?.[NEG_CUENTA]?.dias || {}).sort();
  const conSeg = diasIg.filter(x => x[1].seguidores), seg = conSeg.at(-1)?.[1].seguidores;
  const delBot = leads.filter(l => String(l.origen || '').startsWith('rec:'));
  const semanaAtras = diaArt(Date.now() - 6 * 864e5), nuevos = delBot.filter(l => String(l.fecha || '') >= semanaAtras).length;
  const total = k => sum(recursos, r => r[k]);
  const numeros = negCuadros([
    ['Por contestar', pend.length ? `<span class="down">${int(pend.length)}</span>` : '0', `${deHoy} de hoy${rotos ? ` · ${rotos} sin mensaje` : ''}`],
    ['Personas que consultaron', int(delBot.length), `${int(nuevos)} nuevas en 7 días`],
    ['Mensajes del bot', int(total('enviados')), `${int(total('comentarios'))} por comentario · ${int(total('dms'))} por DM`],
    ['Tocaron un botón', int(total('botones_tocados')), 'Eligieron una opción del menú']]);
  const resumen = negCuadros([
    ['Sale hoy', int(paraHoy), `${int(proximas.length)} en 7 días`],
    ['Días sin posteo', vacios ? `<span class="down">${int(vacios)}</span>` : '0', vacios ? 'Programá contenido' : 'Semana cubierta'],
    ['Fallaron', errores.length ? `<span class="down">${errores.length}</span>` : '0', errores.length ? 'Revisalas en Calendario' : 'Nada para revisar'],
    ['Seguidores', seg ? int(seg) : '—', conSeg.length > 1 ? `${seg - conSeg[0][1].seguidores >= 0 ? '+' : ''}${int(seg - conSeg[0][1].seguidores)} en el período` : '']]);
  return { numeros, porContestar, bot, resumen };
}

/* ---------- cobros ---------- */
// Número para wa.me. Los celulares argentinos van con 549 adelante, sin 0 ni 15.
function negTelefono(t) {
  let n = String(t || '').replace(/\D/g, '').replace(/^00/, '');
  if (n.startsWith('54')) n = n.slice(2).replace(/^9/, '');
  n = n.replace(/^0/, '');
  if (n.length === 12) n = n.replace(/^(\d{2,4})15/, '$1');
  return n.length === 10 ? '549' + n : '';
}
const negNombre = t => String(t || '').trim().toLowerCase().replace(/\s+/g, ' ');
// Una fila por persona: lo vencido o que vence en los próximos 7 días, sumado.
function negCobros() {
  const hoy = today(), limite = addDays(7), personas = new Map();
  let despues = 0, sinFecha = 0;
  for (const d of negData.deudas) {
    const monto = n0(d.amount_pending); if (monto <= 0.009) continue;
    if (!d.due_date) sinFecha += monto;
    else if (d.due_date > limite) { despues += monto; continue; }
    const clave = negNombre(d.client_name) + (d.due_date ? (d.due_date <= hoy ? '|vencido' : '|pronto') : '|sinfecha');
    const p = personas.get(clave) || { nombre: String(d.client_name || 'Sin nombre').trim(), monto: 0, fecha: '', conceptos: new Set(), telefono: '' };
    p.monto += monto;
    if (d.due_date && (!p.fecha || d.due_date < p.fecha)) p.fecha = d.due_date;
    if (d.concept) p.conceptos.add(String(d.concept).trim());
    const mismo = x => negNombre(x) === negNombre(d.client_name);
    p.telefono ||= negTelefono(negData.ventas.find(v => v.id === d.sale_id)?.phone)
      || negTelefono(negData.ventas.find(v => v.phone && mismo(v.client_name))?.phone)
      || negTelefono(negData.leads.find(l => l.phone && mismo(l.name))?.phone);
    personas.set(clave, p);
  }
  const lista = [...personas.values()].sort((a, b) => (a.fecha || '9999').localeCompare(b.fecha || '9999'));
  return { lista, despues, sinFecha };
}
function negMensaje(p) {
  const hoy = today(), dia = p.fecha ? new Date(p.fecha + 'T12:00:00').toLocaleDateString('es', { day: 'numeric', month: 'numeric' }) : '';
  const cuando = !p.fecha ? 'que quedó pendiente' : p.fecha < hoy ? `que venció el ${dia}` : p.fecha === hoy ? 'que vence hoy' : `que vence el ${dia}`;
  const nombre = p.nombre.split(' ')[0];
  return `Hola ${nombre}, ¿cómo estás? Te escribo de GO APPLE por el saldo de ${money(p.monto)} ${cuando}. ${p.fecha && p.fecha > hoy ? '¿Te queda bien pagarlo ese día?' : '¿Cuándo lo podés pasar?'}`;
}
function negVistaCobros() {
  const { lista, despues, sinFecha } = negCobros(), hoy = today();
  const dias = f => Math.round((new Date(hoy) - new Date(f)) / 864e5);
  const filas = lista.map(p => `<tr><td class="title">${esc(p.nombre)}<div class="sub">${esc([...p.conceptos].join(' · ').slice(0, 90))}</div></td><td class="r">${money(p.monto)}</td><td class="r">${!p.fecha ? '<span class="dim">Sin fecha</span>' : p.fecha < hoy ? `<span class="down">${dias(p.fecha)} días vencido</span>` : p.fecha === hoy ? '<span class="down">Vence hoy</span>' : dateLabel(p.fecha)}<div class="sub">${p.fecha && p.fecha < hoy ? dateLabel(p.fecha) : ''}</div></td><td class="r">${p.telefono ? negLink(`https://wa.me/${p.telefono}?text=${encodeURIComponent(negMensaje(p))}`, 'WhatsApp') : '<span class="dim">Sin teléfono</span>'}</td></tr>`);
  const vencido = lista.filter(p => p.fecha && p.fecha <= hoy);
  return negCuadros([
    ['Vencido o vence hoy', money(sum(vencido, p => p.monto)), `${vencido.length} ${vencido.length === 1 ? 'persona' : 'personas'}`],
    ['Próximos 7 días', money(sum(lista.filter(p => p.fecha > hoy), p => p.monto)), 'Avisales antes'],
    ['Más adelante', money(despues), 'No aparece en la lista'],
    ['Sin fecha', money(sinFecha), 'Ponéles fecha en el CRM']])
    + table([['Quién'], ['Debe', 'r'], ['Vence', 'r'], ['', 'r']], filas, 'No hay cobros para hacer.')
    + `<span class="hint">WhatsApp abre el mensaje escrito; lo mandás vos. Cuando te paguen, marcalo en el CRM y desaparece de acá.</span>`;
}

/* ---------- vista ---------- */
function negLogin() {
  return `<form class="setup" id="neg-login"><h2>Conectar el CRM de GO APPLE</h2>
    <p>Usá tu usuario del CRM. El panel solo lee: no modifica nada. La contraseña no se guarda.</p>
    <div class="field"><label for="neg-mail">Email</label><input id="neg-mail" type="email" autocomplete="username" required></div>
    <div class="field"><label for="neg-pass">Contraseña del CRM</label><input id="neg-pass" type="password" autocomplete="current-password" required></div>
    <div class="err" role="alert">${esc(negErr)}</div>
    <div class="actions"><button class="primary" type="submit">Conectar</button></div></form>`;
}
// Inicio: solo números. Listas y gráficos viven en el detalle de cada área.
let negArea = '';
const negParte = (t, botones) => `<div class="sec-head parte"><h2>${t}</h2><span class="botones">${botones}</span></div>`;
const negIr = (area, texto) => `<button class="ghost" data-neg="area" data-area="${area}">${texto}</button>`;
const OPENREPLY = 'https://openreply-goapple.vercel.app/dashboard';
const CRM_WEB = 'https://ramaskere.github.io/go-apple-sistema/';
const negLink = (url, texto) => `<a class="ir" href="${url}" target="_blank" rel="noopener">${texto} ↗</a>`;
function viewNegocio() {
  const ig = negInstagram();
  const volver = negIr('', '← Volver al inicio');
  const detalle = {
    plata: () => negParte('Negocio', volver) + negCrm(true),
    cobros: () => negParte('Cobros para hoy', volver + negLink(CRM_WEB, 'Abrir CRM')) + (negData ? negVistaCobros() : negCrm(false)),
    instagram: () => negParte('Instagram', volver) + ig.numeros + ig.porContestar + ig.bot
  }[negArea];
  if (detalle) return `<div class="neg">${detalle()}</div>`;
  negMes = '';
  const area = (t, botones, c) => `<section class="area">${negParte(t, botones)}${c}</section>`;
  return `<div class="neg inicio">${area('Negocio', negIr('plata', 'Gráficos') + negLink(CRM_WEB, 'Abrir CRM'), negCrm(false))}<div class="dos">${area('Instagram', negIr('instagram', 'Lista') + negLink(OPENREPLY, 'Abrir OpenReply'), ig.numeros)}${area('Contenido', '<button class="ghost" data-tab="organico">Ver orgánico →</button>', ig.resumen)}</div></div>`;
}
function negCrm(completo) {
  const sin = html => html;
  if (!negSesion()) return sin(negCuadros([['Facturación', '—', 'Del mes'], ['Ganancia', '—', 'Del mes'], ['Ventas', '—', 'Del mes'], ['Caja del mes', '—', 'Cobrado menos egresos']])
    + negCuadros([['Falta para los fijos', '—', 'Conectá el CRM']]) + negLogin());
  if (!negData) {
    if (!negErr) { negCargar(); return sin('<p class="hint">Leyendo el CRM…</p>'); }
    return sin(`<div class="empty"><h3>No se pudo leer el CRM</h3><p>${esc(negErr)}</p><div class="actions"><button class="primary" data-neg="recargar">Reintentar</button><button class="ghost" data-neg="salir">Desconectar</button></div></div>`);
  }
  const hoy = today(), actual = hoy.slice(0, 7);
  negMes ||= actual;
  const enCurso = negMes === actual, dias = diasDelMes(negMes), dia = enCurso ? Number(hoy.slice(8)) : dias;
  const m = resumenMes(negMes), ant = resumenMes(mesSumar(negMes, -1), enCurso ? dia : 31);
  const delta = (a, b) => b > 0 ? `<span class="${a >= b ? 'up' : 'down'}">${a >= b ? '+' : ''}${Math.round((a - b) / b * 100)}% vs. mes anterior</span>` : 'Sin mes anterior';
  const lista = fijos(), total = sum(lista, f => f.monto), falta = total - m.ganancia, queda = -falta;
  const porVenta = m.unidades ? m.ganancia / m.unidades : 0;

  // Ganancia acumulada por día y día en que se cubrieron los fijos
  const acum = []; let a = 0;
  for (let d = 1; d <= dia; d++) { a += sum(m.ventas.filter(v => Number(v.sale_date.slice(8, 10)) === d), gananciaVenta); acum.push(a); }
  const diaCubierto = total ? acum.findIndex(v => v >= total) + 1 : 0;

  let hero;
  if (!total) hero = `<div class="hero"><span class="eyebrow">Objetivo del mes: pagar los fijos</span><div class="big">Cargá tus gastos fijos</div><span class="hint">Alquiler, agua, luz, sueldos. Con eso se calcula cuánto falta.</span><div class="actions"><button class="primary" data-neg="fijos">Cargar fijos</button></div></div>`;
  else hero = `<div class="hero"><span class="eyebrow">Objetivo de ${mesNombre(negMes)}: pagar los fijos (${money(total)})</span>
    <div class="big num">${falta <= 0 ? `<span class="up">Cubiertos</span> <span class="dim sub">el día ${diaCubierto}</span>` : `Faltan ${money(falta)} <span class="dim sub">${porVenta ? `≈ ${Math.ceil(falta / porVenta)} ventas` : ''}</span>`}</div>
    <div class="track"><div class="fill" style="width:${Math.max(0, Math.min(100, m.ganancia / total * 100))}%${falta <= 0 ? ';background:var(--good)' : ''}"></div></div>
    <div class="row"><span>Ganancia de las ventas: <b>${money(m.ganancia)}</b></span><span>Fijos: <b>${money(total)}</b></span>${falta <= 0 ? `<span>Te queda: <b class="up">${money(queda)}</b></span>` : enCurso && dias > dia ? `<span><b>${money(falta / (dias - dia))}</b> por día en los ${dias - dia} que quedan</span>` : ''}${porVenta ? `<span>Promedio por venta: <b>${money(porVenta)}</b></span>` : ''}</div></div>`;

  const conStock = negData.stock.filter(i => n0(i.stock) > 0), vendibles = conStock.filter(i => !i.category || i.category === 'usado' || i.category === 'nuevo');
  const hace = (f, n) => f && Date.now() - new Date(f) > n * 864e5;
  const parados = vendibles.filter(i => hace(i.created_at, 45)), tecnico = conStock.filter(i => i.flag_tecnico);
  const sinCosto = vendibles.filter(i => !n0(i.cost)).length;
  const deben = negData.deudas.filter(d => n0(d.amount_pending) > 0.009), vencidas = deben.filter(d => d.due_date && d.due_date < hoy);
  const sinContactar = negData.leads.filter(l => l.stage === 'nuevo');
  const leadsMes = negData.leads.filter(l => String(l.created_at).slice(0, 7) === negMes);
  const interesados = leadsMes.filter(l => ['interesado', 'plan_canje', 'cita', 'cobrando', 'venta'].includes(l.stage)).length;
  const ganados = leadsMes.filter(l => l.stage === 'venta').length;
  const impagas = negData.ventas.filter(v => v.seller_id && !v.commission_paid);

  const pendientes = [
    ['urg', sinContactar.length, 'Leads del CRM sin contactar'],
    ['urg', vencidas.length, `Cobros vencidos (${money(sum(vencidas, d => d.amount_pending))})`],
    ['med', tecnico.length, `Equipos en servicio técnico${tecnico.filter(i => hace(i.tech_in_at, 7)).length ? `, ${tecnico.filter(i => hace(i.tech_in_at, 7)).length} hace más de 7 días` : ''}`],
    ['med', parados.length, `Equipos parados hace más de 45 días (${money(sum(parados, i => n0(i.cost) * i.stock))})`]];

  const meses = [-5, -4, -3, -2, -1, 0].map(n => mesSumar(negMes, n)), hist = meses.map(x => resumenMes(x));
  const modelos = {}; m.ventas.forEach(v => modelos[v.model] = (modelos[v.model] || 0) + n0(v.quantity));
  const porVendedor = negData.vendedores.map(s => [s.name, sum(m.ventas.filter(v => v.seller_id === s.id), v => v.quantity)]).filter(x => x[1]).sort((x, y) => y[1] - x[1]);

  if (!completo) {
    const avance = total ? Math.max(0, Math.min(100, m.ganancia / total * 100)) : 0;
    const editar = `<button class="enlace" data-neg="fijos">${total ? 'Editar' : 'Cargar fijos'}</button>`;
    return `${negCuadros([
      ['Facturación', money(m.vendido), delta(m.vendido, ant.vendido)],
      ['Ganancia', money(m.ganancia), delta(m.ganancia, ant.ganancia)],
      ['Ventas', int(m.unidades), m.unidades ? `Ticket ${money(m.vendido / m.unidades)}` : ''],
      ['Caja del mes', money(m.caja), 'Cobrado menos egresos']])}
    ${negCuadros([
      ['Falta para los fijos', !total ? '—' : falta <= 0 ? '<span class="up">Cubiertos</span>' : money(falta), `${total ? `<span class="barra"><i style="width:${avance}%"></i></span>de ${money(total)} · ` : ''}${editar}`],
      ['Cobros vencidos', vencidas.length ? `<span class="down">${int(vencidas.length)}</span>` : '0', `${money(sum(vencidas, d => d.amount_pending))} · <button class="enlace" data-neg="area" data-area="cobros">Ver a quién cobrar</button>`],
      ['En servicio técnico', int(tecnico.length), 'Equipos'],
      ['Parados +45 días', int(parados.length), money(sum(parados, i => n0(i.cost) * i.stock))]])}`;
  }

  const html = `
  <div class="cal-head"><button class="ghost" data-neg="antes" aria-label="Mes anterior">←</button><h2>${mesNombre(negMes)}</h2><button class="ghost" data-neg="despues" aria-label="Mes siguiente" ${enCurso ? 'disabled' : ''}>→</button><span class="hint">CRM leído ${new Date(negHora).toLocaleTimeString('es', { hour: '2-digit', minute: '2-digit' })}</span><button class="ghost" data-neg="recargar">Actualizar</button><button class="ghost" data-neg="salir">Desconectar CRM</button></div>
  ${negErr ? `<div class="err">${esc(negErr)}</div>` : ''}
  ${negCuadros([
    ['Facturación', money(m.vendido), delta(m.vendido, ant.vendido)],
    ['Ganancia', money(m.ganancia), delta(m.ganancia, ant.ganancia)],
    ['Ventas', int(m.unidades), m.unidades ? `Ticket ${money(m.vendido / m.unidades)}` : ''],
    ['Caja del mes', money(m.caja), 'Cobrado menos egresos']])}
  ${hero}
  ${negBloque('Plata', enCurso ? `Al día ${dia}` : 'Mes completo', negCuadros([
    ['Gastos en Caja', money(m.gastos), 'Sin reposición'],
    ['Te deben', money(sum(deben, d => d.amount_pending)), vencidas.length ? `<span class="down">${money(sum(vencidas, d => d.amount_pending))} vencido</span>` : 'Nada vencido'],
    ['Stock a costo', money(sum(conStock, i => n0(i.cost) * i.stock)), sinCosto ? `<span class="down">${sinCosto} sin costo cargado</span>` : `${int(sum(conStock, i => i.stock))} unidades`],
    ['Stock a precio venta', money(sum(conStock, i => n0(i.price) * i.stock)), 'Si vendés todo']]))}
  ${negBloque('Publicidad y leads', 'Leads del pipeline del CRM', negCuadros([
    ['Inversión en ads', '—', 'Falta conectar la cuenta publicitaria'],
    ['ROAS', '—', 'Necesita ads y origen de cada venta'],
    ['Leads del mes', int(leadsMes.length), `${int(interesados)} interesados`],
    ['Conversión', leadsMes.length ? Math.round(ganados / leadsMes.length * 100) + '%' : '—', `${ganados} de ${leadsMes.length} leads`]]))}
  ${negBloque('Para hacer hoy', '', `<div class="todo">${pendientes.map(([c, n, t]) => `<div class="${c}"><b class="num">${n}</b><span>${t}</span></div>`).join('')}</div>`)}
  ${negBloque('Cómo venimos', 'Gráficos', `<div class="two">
    ${negCard('Ganancia acumulada del mes', total ? 'Punteada: tus gastos fijos' : 'US$', negLinea(acum, dias, total))}
    ${negCard('Ganancia de ventas por mes', 'US$', negBarras(meses.map(x => mesNombre(x, 1)), hist.map(x => x.ganancia)))}
    ${negCard('Vendido por mes', 'US$', negBarras(meses.map(x => mesNombre(x, 1)), hist.map(x => x.vendido)))}
    ${negCard('De lead a venta', mesNombre(negMes), negHbar(leadsMes.length ? [['Leads', leadsMes.length], ['Interesados', interesados], ['Ventas', ganados]] : []))}
    ${negCard('Lo que más sale', mesNombre(negMes), negHbar(Object.entries(modelos).sort((x, y) => y[1] - x[1]).slice(0, 6)))}
    ${negCard('Vendedores', `Comisiones sin pagar: ${money(sum(impagas, v => v.commission_amount))}`, negHbar(porVendedor))}
  </div>`)}
  ${negBloque('Gastos fijos del mes', '<button class="ghost" data-neg="fijos">Editar</button>', `<div class="todo">${lista.map(f => `<div class="par"><span>${esc(f.nombre)}${f.pesos ? ' <span class="dim">(en pesos, al blue del CRM)</span>' : ''}</span><span class="num">${money(f.monto)}</span></div>`).join('') || '<div class="par"><span class="dim">Sin fijos cargados.</span></div>'}</div>`)}`;
  return html;
}

function negFormFijos() {
  $('#modal-root').innerHTML = `<div class="overlay"><form class="modal" id="form-fijos"><h3>Gastos fijos por mes</h3>
    <span class="hint">Uno por línea. Sin signo o con US$ son dólares; con $ son pesos (al blue del CRM).</span>
    <div class="field"><textarea id="fijos-texto" rows="8" placeholder="Alquiler: $ 600000&#10;Agua: $ 15000&#10;Internet: 20">${esc(fijosTexto())}</textarea></div>
    <div class="err" role="alert"></div>
    <div class="actions"><button class="primary" type="submit">Guardar</button><button class="ghost" type="button" data-neg="cerrar">Cancelar</button></div></form></div>`;
}
document.addEventListener('click', e => {
  if (e.target.closest('[data-tab="negocio"]')) negArea = '';
  const b = e.target.closest('[data-neg]'); if (!b) return;
  const a = b.dataset.neg;
  if (a === 'fijos') return negFormFijos();
  if (a === 'area') { negArea = b.dataset.area; render(); window.scrollTo(0, 0); return; }
  if (a === 'cerrar') { $('#modal-root').innerHTML = ''; return; }
  if (a === 'contestado') {
    if (db) db.collection('leads').doc(b.dataset.id).update({ etapa: 'contactado', contestado: Date.now() }).catch(err => { dbError = err.message; render(); });
    return;
  }
  if (a === 'antes') negMes = mesSumar(negMes, -1);
  if (a === 'despues') negMes = mesSumar(negMes, 1);
  if (a === 'salir') { negGuardar(''); negData = null; negToken = ''; negErr = ''; }
  if (a === 'recargar') { negErr = ''; negCargar(); }
  render();
});
document.addEventListener('submit', async e => {
  if (e.target.id === 'neg-login') {
    e.preventDefault();
    const boton = e.target.querySelector('button'); boton.disabled = true; negErr = '';
    try { await negAuth('password', { email: $('#neg-mail').value.trim(), password: $('#neg-pass').value }); }
    catch (err) { negErr = err.message || 'Sin conexión con el CRM.'; }
    render();
  }
  if (e.target.id === 'form-fijos') {
    e.preventDefault();
    try {
      if (!db) throw new Error('Primero conectá el panel.');
      await db.collection('config').doc('fijos').set({ cuenta: NEG_CUENTA, texto: $('#fijos-texto').value.trim() });
      $('#modal-root').innerHTML = ''; render();
    } catch (err) { e.target.querySelector('.err').textContent = err.message; }
  }
});
document.addEventListener('visibilitychange', () => { if (document.visibilityState === 'visible' && tab === 'negocio' && negData && Date.now() - negHora > 60000) negCargar(); });
