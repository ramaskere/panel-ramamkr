// Trae métricas de Instagram y de Meta Ads y las suma a datos.enc.json (cifrado con la misma contraseña del panel).
// Variables: META_TOKEN, DATA_PASS, GITHUB_TOKEN, GITHUB_REPOSITORY. Opcionales: IG_USER_ID, AD_ACCOUNT_ID.
const { META_TOKEN, DATA_PASS, GITHUB_TOKEN, GITHUB_REPOSITORY } = process.env;
for (const [k, v] of Object.entries({ META_TOKEN, DATA_PASS, GITHUB_TOKEN, GITHUB_REPOSITORY })) if (!v) throw new Error('Falta la variable ' + k);

const FILE = 'datos.enc.json', GRAPH = 'https://graph.facebook.com/v21.0', GH = `https://api.github.com/repos/${GITHUB_REPOSITORY}/contents/${FILE}`;
const enc = new TextEncoder(), dec = new TextDecoder();
const b64 = u8 => Buffer.from(u8).toString('base64'), unb64 = s => new Uint8Array(Buffer.from(s, 'base64'));

async function key(salt) {
  const base = await crypto.subtle.importKey('raw', enc.encode(DATA_PASS), 'PBKDF2', false, ['deriveKey']);
  return crypto.subtle.deriveKey({ name: 'PBKDF2', salt, iterations: 250000, hash: 'SHA-256' }, base, { name: 'AES-GCM', length: 256 }, false, ['encrypt', 'decrypt']);
}
async function encrypt(obj, salt) {
  const iv = crypto.getRandomValues(new Uint8Array(12));
  const ct = await crypto.subtle.encrypt({ name: 'AES-GCM', iv }, await key(salt), enc.encode(JSON.stringify(obj)));
  return JSON.stringify({ v: 1, salt: b64(salt), iv: b64(iv), ct: b64(ct) });
}
async function decrypt(text) {
  const f = JSON.parse(text);
  try { return { data: JSON.parse(dec.decode(await crypto.subtle.decrypt({ name: 'AES-GCM', iv: unb64(f.iv) }, await key(unb64(f.salt)), unb64(f.ct)))), salt: unb64(f.salt) }; }
  catch { throw new Error('DATA_PASS no coincide con la contraseña de los datos.'); }
}

async function graph(path, params = {}) {
  const url = new URL(path.startsWith('http') ? path : `${GRAPH}/${path}`);
  Object.entries(params).forEach(([k, v]) => url.searchParams.set(k, v));
  url.searchParams.set('access_token', META_TOKEN);
  const r = await fetch(url), j = await r.json();
  if (!r.ok) throw new Error(`Meta ${r.status} en ${path}: ${j.error?.message || 'error'}`);
  return j;
}
async function graphAll(path, params) {
  let out = [], j = await graph(path, params);
  for (let i = 0; i < 10; i++) { out = out.concat(j.data || []); if (!j.paging?.next) break; j = await graph(j.paging.next); }
  return out;
}
const num = v => Number(v) || 0;
const day = iso => (iso || '').slice(0, 10);

/* ---------- Instagram orgánico ---------- */
async function organic(want, previo) {
  let ig;
  {
    let pages = await graphAll('me/accounts', { fields: 'name,instagram_business_account{id,username}' });
    if (!pages.length) {
      const biz = await graphAll('me/businesses', { fields: 'id' }).catch(() => []);
      for (const b of biz) for (const edge of ['owned_pages', 'client_pages']) pages = pages.concat(await graphAll(`${b.id}/${edge}`, { fields: 'name,instagram_business_account{id,username}' }).catch(() => []));
    }
    const accts = pages.map(p => p.instagram_business_account).filter(Boolean);
    const mine = accts.find(a => (a.username || '').toLowerCase() === want);
    ig = mine?.id;
    if (!ig) throw new Error('No encontré esa cuenta de Instagram entre las visibles.');
  }
  console.log('Cuenta de Instagram encontrada.');
  const media = await graphAll(`${ig}/media`, { fields: 'id,caption,media_type,media_product_type,permalink,timestamp,like_count,comments_count', limit: '50' });
  console.log('Publicaciones encontradas:', media.length);
  const docs = {};
  let sinDatos = 0;
  for (const m of media.slice(0, 60)) {
    const v = await insights(m.id, ['views,reach,saved,shares', 'reach,saved,shares']);
    if (!v) sinDatos++;
    const esReel = m.media_product_type === 'REELS';
    const r = esReel ? await insights(m.id, ['ig_reels_avg_watch_time,reels_skip_rate', 'ig_reels_avg_watch_time']) : null;
    const formato = esReel ? 'Reel' : m.media_type === 'CAROUSEL_ALBUM' ? 'Carrusel' : 'Post';
    docs['ig-' + m.id] = {
      metrics: {
        likes: num(m.like_count), comentarios: num(m.comments_count), ts: m.timestamp,
        ...(v ? { alcance: num(v.reach), guardados: num(v.saved), compartidos: num(v.shares) } : {}), // si Meta falla se conservan los números anteriores
        ...(v && v.views !== undefined ? { vistas: num(v.views) } : {}),
        ...(r && r.ig_reels_avg_watch_time !== undefined ? { segVistos: Math.round(num(r.ig_reels_avg_watch_time) / 100) / 10 } : {}), // Meta lo da en milisegundos
        ...(r && r.reels_skip_rate !== undefined ? { salto: num(r.reels_skip_rate) / 100 } : {}) // Meta lo da de 0 a 100
      },
      base: { fecha: day(m.timestamp), formato, titulo: (m.caption || 'Sin texto').split('\n')[0].slice(0, 90), url: m.permalink, meta: true, cuenta: want }
    };
  }
  if (sinDatos) console.warn('Publicaciones sin métricas:', sinDatos);
  const metricas = await cuentaDiaria(ig, previo).catch(e => { console.warn('Sin métricas diarias de la cuenta:', e.message); return null; });
  const con = k => Object.values(docs).filter(d => d.metrics[k] !== undefined).length;
  console.log(`Con vistas: ${con('vistas')}, con retención: ${con('segVistos')}, con salto: ${con('salto')}, días de cuenta: ${Object.values(metricas?.dias || {}).filter(d => d.alcance !== undefined).length}`);
  return { docs, metricas };
}

/* Métricas nuevas: vistas, retención de reels y evolución diaria de la cuenta.
   Enfoque adaptado de Claudegram (MIT, ver TERCEROS.md). */
async function insights(id, opciones) { // prueba cada combinación hasta que Meta acepte una
  for (const metric of opciones) {
    try { return Object.fromEntries((await graph(`${id}/insights`, { metric })).data.map(d => [d.name, d.values?.[0]?.value])); } catch {}
  }
  return null;
}
const DIAS_ATRAS = 28, DIAS_GUARDADOS = 400, ART = 3 * 3600e3; // Argentina es UTC-3 fijo
async function cuentaDiaria(ig, previo = {}) {
  const dias = { ...(previo.dias || {}) }, hoy = new Date(Date.now() - ART).toISOString().slice(0, 10);
  const info = await graph(ig, { fields: 'followers_count' });
  let fallos = 0;
  for (let i = 1; i <= DIAS_ATRAS && fallos < 3; i++) {
    const f = new Date(Date.parse(hoy) - i * 864e5).toISOString().slice(0, 10);
    if (dias[f]?.alcance !== undefined && i > 3) continue; // los últimos 3 días se vuelven a pedir porque Meta los sigue ajustando
    const since = (Date.parse(f) + ART) / 1000, rango = { period: 'day', metric_type: 'total_value', since, until: since + 86400 };
    try {
      const t = Object.fromEntries((await graph(`${ig}/insights`, { metric: 'reach,profile_views,website_clicks', ...rango })).data.map(d => [d.name, num(d.total_value?.value)]));
      const d = { ...dias[f], alcance: num(t.reach), perfil: num(t.profile_views), clics: num(t.website_clicks) };
      const v = await graph(`${ig}/insights`, { metric: 'views', breakdown: 'follow_type', ...rango }).catch(() => null);
      const tv = v?.data?.[0]?.total_value;
      if (tv) {
        d.vistas = num(tv.value);
        for (const r of tv.breakdowns?.[0]?.results || []) {
          if (r.dimension_values?.[0] === 'FOLLOWER') d.vSeg = num(r.value);
          if (r.dimension_values?.[0] === 'NON_FOLLOWER') d.vNoSeg = num(r.value);
        }
      }
      dias[f] = d; fallos = 0;
    } catch (e) { if (!fallos++) console.warn('Un día sin métricas de cuenta:', e.message); }
  }
  dias[hoy] = { ...dias[hoy], seguidores: num(info.followers_count) };
  return { dias: Object.fromEntries(Object.entries(dias).sort().slice(-DIAS_GUARDADOS)), actualizado: Date.now() };
}

/* ---------- Meta Ads ---------- */
const OBJ = { OUTCOME_LEADS: 'Leads', OUTCOME_SALES: 'Ventas', OUTCOME_TRAFFIC: 'Tráfico', OUTCOME_AWARENESS: 'Alcance', OUTCOME_ENGAGEMENT: 'Mensajes', MESSAGES: 'Mensajes' };
async function ads() {
  let act = process.env.AD_ACCOUNT_ID;
  if (!act) {
    let a = await graphAll('me/adaccounts', { fields: 'id,name' });
    if (!a.length) {
      const biz = await graphAll('me/businesses', { fields: 'id' }).catch(() => []);
      for (const b of biz) for (const edge of ['owned_ad_accounts', 'client_ad_accounts']) a = a.concat(await graphAll(`${b.id}/${edge}`, { fields: 'id,name' }).catch(() => []));
    }
    act = a[0]?.id; if (!act) throw new Error('No encontré una cuenta publicitaria.'); }
  if (!act.startsWith('act_')) act = 'act_' + act;
  const camps = await graphAll(`${act}/campaigns`, { fields: 'id,name,status,effective_status,objective,start_time', limit: '100' });
  const ins = await graphAll(`${act}/insights`, { level: 'campaign', fields: 'campaign_id,spend,impressions,clicks', date_preset: 'maximum', limit: '500' });
  const byId = Object.fromEntries(ins.map(i => [i.campaign_id, i]));
  const docs = {};
  for (const c of camps) {
    const i = byId[c.id] || {};
    docs['meta-' + c.id] = {
      metrics: { gasto: num(i.spend), impresiones: num(i.impressions), clics: num(i.clicks), estado: c.effective_status === 'ACTIVE' ? 'Activa' : c.effective_status === 'PAUSED' ? 'Pausada' : 'Finalizada' },
      base: { nombre: c.name, objetivo: OBJ[c.objective] || 'Leads', inicio: day(c.start_time), meta: true }
    };
  }
  return docs;
}

/* ---------- Guardar en el repo ---------- */
const gh = (url, opt = {}) => fetch(url, { ...opt, headers: { Accept: 'application/vnd.github+json', Authorization: 'Bearer ' + GITHUB_TOKEN, ...(opt.headers || {}) } });
async function readData() {
  const r = await gh(GH + '?t=' + Date.now());
  if (r.status === 404) return { data: { posts: {}, camps: {}, leads: {} }, sha: null, salt: crypto.getRandomValues(new Uint8Array(16)) };
  if (!r.ok) throw new Error('GitHub ' + r.status + ' al leer los datos.');
  const j = await r.json(), d = await decrypt(Buffer.from(j.content, 'base64').toString('utf8'));
  return { data: { posts: {}, camps: {}, leads: {}, ...d.data }, sha: j.sha, salt: d.salt };
}
function upsert(col, incoming) {
  for (const [id, { metrics, base }] of Object.entries(incoming)) col[id] = col[id] ? { ...col[id], ...metrics } : { ...base, ...metrics, creado: Date.now() };
}

const { data: d0 } = await readData();
const cuentas = (d0.config?.cuentas?.lista || [process.env.IG_USERNAME || 'ramaruiz.ads']).map(x => String(x).toLowerCase());
const settle = p => p.then(value => ({ status: 'fulfilled', value }), reason => ({ status: 'rejected', reason }));
const orgs = [];
for (const c of cuentas) orgs.push(await settle(organic(c, d0.metricas?.[c])));
const adv = await settle(ads());
const todos = [...orgs, adv];
todos.forEach((r, i) => { if (r.status === 'rejected') console.error((i < orgs.length ? `Orgánico (cuenta ${i + 1} de ${orgs.length})` : 'Ads') + ':', r.reason.message); });
if (todos.every(r => r.status === 'rejected')) process.exit(1);
const org = { value: Object.assign({}, ...orgs.filter(r => r.status === 'fulfilled').map(r => r.value.docs)) };

for (let intento = 0; intento < 3; intento++) {
  const { data, sha, salt } = await readData();
  upsert(data.posts, org.value);
  orgs.forEach((r, i) => { if (r.value?.metricas) (data.metricas ||= {})[cuentas[i]] = { cuenta: cuentas[i], ...r.value.metricas }; });
  if (adv.status === 'fulfilled') upsert(data.camps, adv.value);
  const body = { message: 'Sincroniza métricas de Meta', content: Buffer.from(await encrypt(data, salt)).toString('base64'), ...(sha ? { sha } : {}) };
  const r = await gh(GH, { method: 'PUT', body: JSON.stringify(body) });
  if (r.ok) { console.log(`Listo: ${Object.keys(org.value || {}).length} contenidos, ${Object.keys(adv.value || {}).length} campañas.`); process.exit(0); }
  if (r.status !== 409 && r.status !== 422) throw new Error('GitHub ' + r.status + ' al guardar.');
}
throw new Error('No se pudo guardar por conflictos repetidos.');
