const $ = (s) => document.querySelector(s);
const NOMBRES = { Passed: 'Pasó', Failed: 'Falló', Blocked: 'Bloqueado', Retest: 'Por repetir', Untested: 'Sin probar' };
const SIGNOS = { Passed: '✓', Failed: '✕', Blocked: '!', Retest: '↻', Untested: '' };
const ESTADOS = Object.keys(NOMBRES);
const PRIORIDAD = { Critical: 'Crítica', High: 'Alta', Medium: 'Media', Low: 'Baja' };
const VISTAS = { inicio: 'Inicio', conversaciones: 'Conversaciones', casos: 'Casos', ejecucion: 'Ejecuciones', reglas: 'Reglas de negocio', documentos: 'Documentos', config: 'Configuración' };
let E = null; // estado completo que envía el servidor
let vista = VISTAS[location.hash.slice(1)] ? location.hash.slice(1) : 'inicio';
let borrador = '', configSucia = false, modulo = 'todos', lector = null;
const eleccion = { corrida: '', plantilla: '' };
const filtros = { modulo: '', cliente: '', dias: '' };
const abiertos = new Set();
let bajar = false, editando = false, panel = false;
let J = { lista: [], conectado: null, error: '', cargando: false, vista: 0 }; // historias de Jira
let buscando = '', soloJira = 4, temaRegla = 0;

function h(tag, props, ...hijos) {
  const el = document.createElement(tag);
  for (const [k, v] of Object.entries(props ?? {})) {
    if (v == null || v === false) continue;
    if (k.startsWith('on')) el.addEventListener(k.slice(2), v);
    else if (k === 'clase') el.className = v;
    else if (k in el && !['list', 'form'].includes(k)) el[k] = v;
    else el.setAttribute(k, v === true ? '' : v);
  }
  el.append(...hijos.flat(Infinity).filter((x) => x != null && x !== false));
  return el;
}

function svg(caja, trazos, clase) {
  const NS = 'http://www.w3.org/2000/svg', el = document.createElementNS(NS, 'svg');
  el.setAttribute('viewBox', caja); el.setAttribute('aria-hidden', 'true'); if (clase) el.setAttribute('class', clase);
  for (const t of trazos) { const p = document.createElementNS(NS, 'path'); p.setAttribute('d', t.replace(/^v:/, '')); if (t.startsWith('v:')) p.setAttribute('class', 'v'); el.append(p); }
  return el;
}

/* Texto con formato, siempre como nodos: nada de lo que escriba el agente se interpreta como HTML. */
function enLinea(t) {
  const r = []; let i = 0;
  for (const m of t.matchAll(/`([^`]+)`|\*\*(.+?)\*\*|\[([^\]]+)\]\((https?:\/\/[^\s)]+)\)/g)) {
    r.push(t.slice(i, m.index)); i = m.index + m[0].length;
    r.push(m[1] ? h('code', {}, m[1]) : m[2] ? h('strong', {}, enLinea(m[2])) : h('a', { href: m[4], target: '_blank', rel: 'noreferrer' }, m[3]));
  }
  r.push(t.slice(i)); return r;
}
function md(texto) {
  const L = texto.replace(/\r/g, '').split('\n'), out = [];
  const especial = /^(#{1,4} |\s*[-*] |\s*\d+\. |```|\|)/;
  for (let i = 0; i < L.length;) {
    const l = L[i];
    if (!l.trim()) { i++; continue; }
    if (l.startsWith('```')) { const b = []; i++; while (i < L.length && !L[i].startsWith('```')) b.push(L[i++]); i++; out.push(h('pre', {}, h('code', {}, b.join('\n')))); continue; }
    const t = /^(#{1,4}) (.*)/.exec(l);
    if (t) { out.push(h(`h${Math.min(3, t[1].length)}`, {}, enLinea(t[2]))); i++; continue; }
    if (l.startsWith('|') && /^\|[\s:|-]+\|?\s*$/.test(L[i + 1] ?? '')) {
      const celdas = (s) => s.trim().replace(/^\||\|$/g, '').split('|').map((c) => c.trim());
      const cab = celdas(l), filas = []; i += 2;
      while (L[i]?.startsWith('|')) filas.push(celdas(L[i++]));
      out.push(h('div', { clase: 'tabla' }, h('table', {}, h('thead', {}, h('tr', {}, cab.map((c) => h('th', {}, enLinea(c))))), h('tbody', {}, filas.map((f) => h('tr', {}, f.map((c) => h('td', {}, enLinea(c)))))))));
      continue;
    }
    const li = /^\s*(?:([-*])|\d+\.) (.*)/.exec(l);
    if (li) {
      const items = [];
      while (i < L.length) { const m = /^\s*(?:[-*]|\d+\.) (.*)/.exec(L[i]); if (m) items.push(m[1]); else if (L[i].trim() && /^\s/.test(L[i])) items[items.length - 1] += ' ' + L[i].trim(); else break; i++; }
      out.push(h(li[1] ? 'ul' : 'ol', {}, items.map((x) => { const c = /^\[([ x])\] (.*)/.exec(x); return h('li', {}, c ? [c[1] === 'x' ? '☑ ' : '☐ ', enLinea(c[2])] : enLinea(x)); }))); continue;
    }
    const p = [l]; i++;
    while (i < L.length && L[i].trim() && !especial.test(L[i])) p.push(L[i++]);
    out.push(h('p', {}, p.flatMap((x, n) => (n ? [h('br'), ...enLinea(x)] : enLinea(x)))));
  }
  return h('div', { clase: 'md' }, out);
}

function avisar(texto, error) {
  const el = texto && h('div', { clase: `toast ${error ? 'error' : ''}` }, !error && svg('0 0 24 24', ['M5 12.500l4.500 4.500L19 7.500'], 'visto'), h('span', {}, texto), cruz(() => avisar('')));
  $('#aviso').replaceChildren(...(el ? [el] : []));
  if (el && !error) cerrarEn(el, 4000, () => { if (el.isConnected) avisar(''); });
}
async function pedir(accion, datos = {}) {
  const r = await fetch(`/api/${accion}`, { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(datos) });
  const j = await r.json();
  if (!r.ok) throw new Error(j.error);
  return j;
}
async function intentar(boton, fn) {
  if (boton) boton.disabled = true;
  try { avisar(''); return await fn(); }
  catch (e) { avisar(e instanceof TypeError ? 'La app no responde. Revisa que la ventana de Iniciar.cmd siga abierta.' : e.message, true); }
  finally { if (boton) boton.disabled = false; }
}
async function cargar() { E = await (await fetch('/api/estado')).json(); }

function ir(v) { editando = false; panel = false; if (vista === 'config' && v !== 'config') configSucia = false; vista = v; history.replaceState(null, '', `#${v}`); avisar(''); pintar(); }
/** Abre el panel del agente con un texto listo para completar. */
function escribir(texto) { borrador = texto; abrirPanel(); const t = $('#mensaje'); t.value = texto; t.focus(); t.setSelectionRange(texto.length, texto.length); }
/** Le envía una tarea al agente, sin que haya que escribir nada. */
const encargar = (boton, texto, historia = reClave().exec(texto)?.[0]) => intentar(boton, async () => { await pedir('mensaje', { texto, historia }); await refrescar(); abrirPanel(); });
function abrirPanel() { panel = true; bajar = true; pintarPanel(); }

const MENU = {
  inicio: ['M4 11l8-7 8 7v9h-5v-6H9v6H4z'], conversaciones: ['M4 5h16v11H11l-5 4v-4H4z'], casos: ['M4 6h2', 'M4 12h2', 'M4 18h2', 'M10 6h10', 'M10 12h10', 'M10 18h10'],
  ejecucion: ['M4 20V11', 'M10 20V5', 'M16 20v-7', 'M2 20h20'], reglas: ['M5 4h11a3 3 0 0 1 3 3v13H8a3 3 0 0 1-3-3z', 'M9 9h6', 'M9 13h6'],
  documentos: ['M6 3h8l5 5v13H6z', 'M14 3v5h5'], config: ['M4 7h9', 'M19 7h1', 'M4 17h1', 'M11 17h9', 'M16 4.500v5', 'M8 14.500v5'],
};

/* ---------- Categorías ---------- */
const plano = (ns, padre = null, nivel = 0) => (ns ?? []).flatMap((x) => [{ ...x, padre, nivel }, ...plano(x.hijos, x.id, nivel + 1)]);
const nodoDe = (eje, id) => plano(E.datos.categorias[eje]).find((x) => x.id === id);
function raiz(eje, id) { let x = nodoDe(eje, id); while (x?.padre) x = nodoDe(eje, x.padre); return x?.id; }
const rama = (eje, id) => { const x = nodoDe(eje, id); return x ? [x.id, ...plano(x.hijos).map((h2) => h2.id)] : []; };
const nombreCompleto = (eje, id) => { const p = []; let x = nodoDe(eje, id); while (x) { p.unshift(x.nombre); x = x.padre && nodoDe(eje, x.padre); } return p.join(', '); };
/** Módulo donde se muestra un caso: con más de uno, va a Transversales. */
function moduloDe(clase) {
  const m = [...new Set((clase?.modulos ?? []).map((id) => raiz('modulos', id)))];
  return !m.length ? 'sin' : m.length > 1 || m[0] === 'transversal' ? 'transversal' : m[0];
}
const tituloDe = (d) => d.titulo || d.tituloHistoria || d.historia;
const tituloHistoria = (clave) => { const d = E.datos.casos.find((x) => x.historia === clave) ?? E.datos.ejecuciones.find((x) => x.historia === clave); return d ? tituloDe(d) : clave; };
const etiqueta = (estado, texto = NOMBRES[estado]) => h('span', { clase: `estado ${estado}` }, texto);
const fechaLarga = (f) => new Date(f).toLocaleDateString('es', { day: 'numeric', month: 'long' });
/* Un feature reúne casos de una o varias historias de Jira. */
const llaveDe = (s) => String(s ?? '').normalize('NFD').replace(/[\u0300-\u036f]/g, '').toLowerCase().replace(/[^a-z0-9]+/g, '-');
const nacioEn = (id) => /^(.+)-\d+$/.exec(id)?.[1] ?? '';
const featureDeHistoria = (clave) => { const d = E.datos.casos.find((x) => x.historia === clave); return (d && (Object.entries(d.features).find(([id]) => nacioEn(id) === clave) ?? Object.entries(d.features)[0])?.[1]) || tituloHistoria(clave); };
/** Todos los casos sin repetir, con su feature, su clasificación y sus corridas, de la más reciente a la más antigua. */
function todos() {
  const m = new Map();
  for (const d of E.datos.casos) for (const c of d.casos) {
    const ya = m.get(c.id);
    if (ya) { ya.docs.push(d); if (nacioEn(c.id) === d.historia) Object.assign(ya, { c, d }); } else m.set(c.id, { c, d, docs: [d], clase: d.clases[c.id], modulo: moduloDe(d.clases[c.id]), feature: d.features[c.id] || tituloDe(d), corridas: [], ultimo: null });
  }
  for (const x of E.datos.ejecuciones) for (const r of x.resultados) {
    let t = m.get(r.id);
    if (!t) { const clase = { modulos: [], clientes: [] }; m.set(r.id, (t = { c: { id: r.id, titulo: r.titulo, testrailCaseId: r.testrailCaseId }, d: null, docs: [], clase, modulo: 'sin', feature: tituloDe(x), corridas: [], ultimo: null })); }
    t.corridas.push({ r, x }); if (!t.ultimo && r.estado !== 'Untested') t.ultimo = { r, x };
  }
  return [...m.values()];
}
function porFeature(lista) {
  const g = new Map();
  for (const t of lista) { const k = llaveDe(t.feature); if (!g.has(k)) g.set(k, { k, nombre: t.feature, casos: [] }); g.get(k).casos.push(t); }
  return [...g.values()];
}
/** Clave del proyecto de Jira que está en Configuración. */
const proyecto = () => E.datos.config.jira.proyecto;
const reClave = () => new RegExp(`\\b${proyecto()}-\\d+`, 'i');
const numeroEscrito = (s) => new RegExp(`^(?:${proyecto()}-?)?(\\d{1,6})$`, 'i').exec(s.trim())?.[1];
const enlaceJira = (clave) => (E.datos.config.jira.url && /^[A-Z][A-Z0-9_]*-\d+$/.test(clave) ? h('a', { href: `${E.datos.config.jira.url}/browse/${clave}`, target: '_blank', rel: 'noreferrer' }, clave) : clave);
const estadoDe = (t) => t.ultimo?.r.estado ?? 'Untested';
const contar = (lista) => Object.fromEntries(ESTADOS.map((s) => [s, lista.filter((t) => estadoDe(t) === s).length]));
const plural = (n, uno, varios) => `${n} ${n === 1 ? uno : varios}`;

/* ---------- Marco: menú y alerta de aprobación ---------- */
const probados = (x) => x.resumen.total - x.resumen.Untested;
const conteo = (x) => ['Passed', 'Failed', 'Blocked', 'Retest'].filter((s) => x.resumen[s]).map((s) => `${NOMBRES[s]}: ${x.resumen[s]}`).join(', ');
/* Una alerta cerrada no vuelve, salvo que los casos cambien. */
const claveAlerta = (d) => `${d.archivo}|${d.aprobacion}|${JSON.stringify(d.casos.map(({ testrailCaseId, ...c }) => c))}`;
let cerradas = []; try { cerradas = JSON.parse(localStorage.getItem('alertasCerradas')) ?? []; } catch { /* sin almacenamiento: solo dura mientras la página esté abierta */ }
function cerrarAlerta(d) {
  cerradas = [...cerradas, claveAlerta(d)].slice(-50);
  try { localStorage.setItem('alertasCerradas', JSON.stringify(cerradas)); } catch { /* igual se cierra en esta página */ }
  pintarMarco();
}
const porAprobar = () => E.datos.casos.filter((d) => d.aprobacion !== 'aprobado' && !d.problemas.length);
/** Cierra solo a los ms indicados. Espera mientras la persona tiene el cursor encima o está en otra ventana. */
function cerrarEn(el, ms, cerrar) {
  let quedan = ms, antes = Date.now();
  const reloj = setInterval(() => {
    const ahora = Date.now();
    if (!el.isConnected) return clearInterval(reloj);
    if (!document.hidden && !el.matches(':hover, :focus-within')) quedan -= ahora - antes;
    antes = ahora;
    if (quedan <= 0) { clearInterval(reloj); cerrar(); }
  }, 100);
}
const cruz = (al) => h('button', { clase: 'cruz', 'aria-label': 'Cerrar', onclick: al }, svg('0 0 24 24', ['M6 6l12 12', 'M18 6L6 18']));
let alertaVisible = null;
function pintarAlerta() {
  const d = vista === 'casos' || panel ? null : porAprobar().find((x) => !cerradas.includes(claveAlerta(x)));
  const clave = d ? claveAlerta(d) : null;
  if (clave === alertaVisible) return; // ya está en pantalla: no reinicia el tiempo
  alertaVisible = clave;
  if (!d) return $('#alerta').replaceChildren();
  const n = d.casos.length, cerrar = () => cerrarAlerta(d);
  const el = h('div', { clase: 'toast' }, svg('0 0 24 24', ['M5 12.500l4.500 4.500L19 7.500'], 'visto'), h('button', { clase: 'enlace', onclick: () => { cerrarAlerta(d); modulo = 'todos'; abiertos.add(`f:${llaveDe(Object.values(d.features)[0] ?? '')}`); ir('casos'); } }, `${tituloDe(d)}: ${n === 1 ? '1 caso' : `${n} casos`} por aprobar`), cruz(cerrar));
  $('#alerta').replaceChildren(el);
  cerrarEn(el, 2000, cerrar);
}
function pintarMarco() {
  $('#subtitulo').textContent = E.datos.config.proyecto || '';
  $('#nav').replaceChildren(...Object.entries(VISTAS).map(([k, n]) => h('button', { 'aria-current': k === vista ? 'page' : null, onclick: () => ir(k) }, svg('0 0 24 24', MENU[k]), n, k === 'casos' && porAprobar().length ? h('span', { clase: 'punto', role: 'img', 'aria-label': 'Hay casos por aprobar' }) : null)));
  pintarPerfil();
  pintarAlerta();
}
/** Franja de cada pantalla, con dos formas de fondo. */
function franja(titulo, sub, ...hijos) {
  const NS = 'http://www.w3.org/2000/svg', el = document.createElementNS(NS, 'svg');
  el.setAttribute('viewBox', '0 0 420 218'); el.setAttribute('aria-hidden', 'true');
  for (const [d, c] of [['M420 -40V218H176A150 150 0 0 1 300 30A150 150 0 0 1 420 -40z', 'honda'], ['M420 128V218H306A96 96 0 0 1 420 128z', 'acento']]) { const p = document.createElementNS(NS, 'path'); p.setAttribute('d', d); p.setAttribute('class', c); el.append(p); }
  const dentro = hijos.filter(Boolean);
  return h('header', { clase: 'franja' }, el, h('div', { clase: 'franja-titulo' }, h('h1', {}, titulo), sub && h('p', {}, sub)), dentro.length > 0 && h('div', { clase: 'franja-acciones' }, dentro));
}
const nombreDoc = (d) => d.d.replace(/\.docx$/i, '').replace(`${d.e.historia} `, `${d.e.historia}, `).replace('EVIDENCIAS DE PRUEBAS', 'Evidencias de pruebas');
const contenido = (...hijos) => h('div', { clase: 'pantalla' }, hijos);
const puedeSalir = () => !E.chat.trabajando || confirm('El agente está trabajando. Si cambias de conversación, se detendrá. ¿Continuar?');

/* ---------- Perfil de quien usa la app en esta laptop ---------- */
const CARGOS = ['QA Engineer', 'QA Lead', 'Analista de QA', 'Product Owner', 'Desarrollador', 'Admin'];
const iniciales = (n) => n.split(/\s+/).filter(Boolean).slice(0, 2).map((x) => x[0].toUpperCase()).join('') || '?';
const retrato = (p) => (p.foto ? h('img', { clase: 'retrato', src: `/foto?v=${p.foto}`, alt: '' }) : h('span', { clase: 'retrato', 'aria-hidden': 'true' }, iniciales(p.nombre)));
function pintarPerfil() {
  const p = E.perfil, b = $('#perfil');
  b.replaceChildren(retrato(p), h('span', {}, h('strong', {}, p.nombre || 'Completa tu perfil'), p.nombre ? p.cargo : 'Nombre, foto y cargo'));
  b.title = 'Editar perfil'; b.onclick = abrirPerfil;
}
function abrirPerfil() {
  const p = E.perfil, dlg = $('#fichaPerfil'), otro = p.cargo && !CARGOS.includes(p.cargo);
  let foto; // undefined: no cambia, null: se quita, texto: nueva
  const nombre = h('input', { type: 'text', value: p.nombre, maxLength: 60, required: true, autocomplete: 'name' });
  const libre = h('input', { type: 'text', value: otro ? p.cargo : '', maxLength: 60, hidden: !otro, 'aria-label': 'Escribe el cargo', placeholder: 'Escribe el cargo' });
  const cargo = h('select', { onchange: () => { libre.hidden = cargo.value !== ''; if (!libre.hidden) libre.focus(); } }, CARGOS.map((c) => h('option', { value: c, selected: c === p.cargo }, c)), h('option', { value: '', selected: otro }, 'Otro'));
  const marco = h('div', { clase: 'marco-foto' }, retrato(p)), error = h('p', { clase: 'mal', role: 'alert' });
  const quitar = h('button', { type: 'button', clase: 'suave', hidden: !p.foto, onclick: () => { foto = null; quitar.hidden = true; marco.replaceChildren(retrato({ ...p, nombre: nombre.value, foto: '' })); } }, 'Quitar foto');
  const archivo = h('input', { type: 'file', accept: 'image/*', hidden: true, onchange: async () => {
    const f = archivo.files[0]; archivo.value = ''; if (!f) return;
    try { // recorta un cuadrado al centro y la reduce antes de guardarla
      const m = await createImageBitmap(f), l = Math.min(m.width, m.height), c = h('canvas', { width: 256, height: 256, clase: 'retrato' });
      c.getContext('2d').drawImage(m, (m.width - l) / 2, Math.max(0, (m.height - l) / 3), l, l, 0, 0, 256, 256);
      foto = c.toDataURL('image/jpeg', 0.88).split(',')[1]; marco.replaceChildren(c); quitar.hidden = false; error.textContent = '';
    } catch { error.textContent = 'No pude abrir esa imagen. Prueba con una foto JPG o PNG.'; }
  } });
  dlg.replaceChildren(h('form', { onsubmit: async (ev) => { ev.preventDefault(); ev.submitter.disabled = true; try { await pedir('perfil', { nombre: nombre.value, cargo: cargo.value || libre.value, ...(foto !== undefined && { foto }) }); dlg.close(); await refrescar(); avisar('Perfil guardado.'); } catch (e) { error.textContent = e.message; ev.submitter.disabled = false; } } },
    h('h2', { id: 'tituloPerfil' }, 'Tu perfil'), h('div', { clase: 'fila' }, marco, h('button', { type: 'button', clase: 'suave', onclick: () => archivo.click() }, 'Elegir foto'), quitar, archivo),
    h('label', { clase: 'campo' }, h('span', {}, 'Nombre'), nombre), h('label', { clase: 'campo' }, h('span', {}, 'Cargo'), cargo), libre, error,
    h('div', { clase: 'fila' }, h('button', { type: 'submit' }, 'Guardar perfil'), h('button', { type: 'button', clase: 'suave', onclick: () => dlg.close() }, 'Cancelar'))));
  dlg.showModal();
}

/* ---------- Conversación ---------- */
function nodoEventos(eventos) {
  const out = [];
  for (let i = 0; i < eventos.length; i++) {
    const e = eventos[i];
    if (e.tipo === 'accion') { /* el avance se ve en los casos, no paso por paso */
    } else if (e.tipo === 'persona') out.push(h('div', { clase: 'persona' }, e.texto));
    else if (e.tipo === 'agente') out.push(md(e.texto));
    else if (e.tipo === 'respuestas') out.push(h('div', { clase: 'respuestas' }, md(e.texto)));
    else if (e.tipo === 'nota') out.push(h('p', { clase: 'tenue' }, e.texto));
    else out.push(h('p', { clase: `nota ${e.tipo === 'error' ? 'error' : ''}` }, e.texto));
  }
  return out;
}
function solicitud(p) {
  if (p.nodo) return p.nodo;
  const responder = (ev, d) => intentar(ev.submitter ?? ev.currentTarget, () => pedir('responder', { id: p.id, ...d }));
  if (p.clase === 'permiso') {
    const motivo = h('input', { type: 'text', placeholder: 'Opcional: qué debería hacer en su lugar', 'aria-label': 'Motivo para no permitir' });
    return (p.nodo = h('section', { clase: 'solicitud' }, h('h2', {}, `¿Permites esto? ${p.titulo}`), p.comando ? h('div', { clase: 'campo' }, h('span', {}, 'Comando que se ejecutará'), h('pre', {}, p.detalle)) : h('details', {}, h('summary', {}, 'Ver el detalle'), h('pre', {}, p.detalle)), motivo,
      h('div', { clase: 'fila' }, h('button', { onclick: (ev) => responder(ev, { permitir: true }) }, 'Permitir'), p.recordar && h('button', { clase: 'suave', title: `Permite ${p.recordar} hasta cerrar esta conversación`, onclick: (ev) => responder(ev, { permitir: true, recordar: true }) }, 'Permitir en toda la conversación'), h('button', { clase: 'suave', onclick: (ev) => responder(ev, { permitir: false, motivo: motivo.value }) }, 'No permitir')),
      p.recordar && h('p', { clase: 'tenue chico' }, `"En toda la conversación" incluye ${p.recordar}.`)));
  }
  const directa = p.preguntas.length === 1 && !p.preguntas[0].multiSelect;
  const grupos = p.preguntas.map((q, n) => {
    if (directa) {
      const otra = h('input', { type: 'text', placeholder: 'O escribe tu respuesta', 'aria-label': `Otra respuesta: ${q.question}` });
      return { q, leer: () => otra.value.trim(), nodo: h('fieldset', {}, h('legend', {}, q.question), h('div', { clase: `elegir ${q.options.some((o) => o.description) ? 'larga' : ''}` }, q.options.map((o) => h('button', { type: 'button', clase: 'respuesta', onclick: (ev) => responder(ev, { respuestas: { [q.question]: o.label } }) }, h('strong', {}, o.label), o.description && h('small', {}, o.description)))), h('div', { clase: 'escrita' }, otra, h('button', { type: 'submit', clase: 'claro' }, 'Responder'))) };
    }
    const tipo = q.multiSelect ? 'checkbox' : 'radio';
    const otra = h('input', { type: 'text', placeholder: 'Escribe tu respuesta', 'aria-label': `Otra respuesta: ${q.question}`, oninput: () => { otraMarca.checked = !!otra.value || otraMarca.checked; } });
    const otraMarca = h('input', { type: tipo, name: `q${n}`, 'aria-label': 'Otra respuesta' });
    const ops = q.options.map((o) => ({ o, i: h('input', { type: tipo, name: `q${n}` }) }));
    return { q, leer: () => [...ops.filter((x) => x.i.checked).map((x) => x.o.label), ...(otraMarca.checked && otra.value.trim() ? [otra.value.trim()] : [])].join(', '),
      nodo: h('fieldset', {}, h('legend', {}, q.question), q.multiSelect && h('p', { clase: 'tenue chico' }, 'Puedes elegir varias.'), ops.map(({ o, i }) => h('label', { clase: 'opcion' }, i, h('span', {}, o.label, o.description && h('small', {}, o.description)))), h('div', { clase: 'opcion' }, otraMarca, otra)) };
  });
  return (p.nodo = h('form', { clase: 'solicitud', onsubmit: (ev) => {
    ev.preventDefault();
    const r = Object.fromEntries(grupos.map((g) => [g.q.question, g.leer()]));
    if (Object.values(r).some((v) => !v)) return avisar(directa ? 'Escribe tu respuesta o elige una opción.' : 'Falta responder una pregunta. Si no lo sabes, escríbelo en "Escribe tu respuesta".', true);
    responder(ev, { respuestas: r });
  } }, !directa && h('h2', {}, 'El agente necesita saber'), grupos.map((g) => g.nodo), !directa && h('div', {}, h('button', { type: 'submit' }, 'Responder'))));
}
/* ---------- Historias de Jira ---------- */
async function traerHistorias() {
  if (J.cargando) return;
  J.cargando = true; J.error = ''; pintarHistorias();
  try { const r = await fetch('/api/historias'), j = await r.json(); if (!r.ok) throw new Error(j.error); J.lista = j.lista; J.conectado = j.conectado; }
  catch (e) { J.error = e instanceof TypeError ? 'La app no responde. Revisa que la ventana de Iniciar.cmd siga abierta.' : e.message; J.conectado = true; }
  J.cargando = false; J.vista = Date.now(); pintarHistorias();
}
const pintarHistorias = () => { document.querySelectorAll('.historias').forEach((n) => n.replaceWith(n.dataset.lugar === 'inicio' ? columnasHistorias() : listaHistorias())); };

const conectarJira = () => h('div', { clase: 'panel conectar' }, h('h2', {}, 'Conecta Jira para ver tus historias'), h('ol', {}, h('li', {}, 'Crea un token en ', h('a', { href: 'https://id.atlassian.com/manage-profile/security/api-tokens', target: '_blank', rel: 'noreferrer' }, 'tu cuenta de Atlassian'), '.'), h('li', {}, 'Abre el archivo .env con el Bloc de notas y agrega dos líneas: ', h('code', {}, 'JIRA_USER=tu correo'), ' y ', h('code', {}, 'JIRA_TOKEN=el token'), '.'), h('li', {}, 'En ', h('button', { clase: 'enlace', onclick: () => ir('config') }, 'Configuración'), ', escribe la dirección de tu Jira y la clave del proyecto.'), h('li', {}, 'Guarda todo y presiona Ya lo hice.')), h('div', { clase: 'fila' }, h('button', { onclick: traerHistorias }, 'Ya lo hice')), h('p', { clase: 'tenue' }, 'Mientras tanto, escribe arriba la clave de una historia para empezar.'));
/** En qué va una historia, según sus casos, su última corrida y sus documentos. */
function avance(clave) {
  const d = E.datos.casos.find((x) => x.historia === clave), aprobado = d?.aprobacion === 'aprobado', total = d?.casos.length ?? 0;
  const x = E.datos.ejecuciones.find((y) => y.historia === clave && !(d?.fechaAprobacion && d.fechaAprobacion > y.inicio)) ?? null;
  const cargados = d ? d.casos.filter((c) => c.testrailCaseId).length : 0, n = x ? probados(x) : 0, m = x?.resumen.total ?? total, completa = !!x && n === m, docs = x?.alDia ? x.documentos : [];
  const pasos = [['Entender', !!d], ['Casos', aprobado, total ? String(total) : ''], ['TestRail', aprobado && total > 0 && cargados === total, aprobado ? `${cargados} de ${total}` : ''], ['Ejecución', completa, x ? `${n} de ${m}` : ''], ['Tu revisión', !!x && (x.conforme || docs.length > 0)], ['Documento', docs.length > 0]];
  const modo = !d ? '' : !aprobado ? 'casos' : !x ? 'registro' : !completa ? 'corrida' : docs.length ? 'documento' : x.conforme ? 'conforme' : 'resultados';
  const mia = E.chat.historia === clave;
  const [texto, tono] = mia && E.chat.pendientes.length ? ['Te espera una pregunta', 'Blocked'] : { casos: d?.problemas.length ? ['Corrigiendo casos', ''] : ['Casos por aprobar', 'Blocked'], registro: [cargados < total ? `En TestRail ${cargados} de ${total}` : 'Lista para ejecutar', 'Retest'], corrida: [`Probando ${n} de ${m}`, 'Retest'], resultados: ['Resultados por revisar', 'Blocked'], conforme: ['Falta el documento', 'Retest'], documento: ['Finalizada', 'Passed'] }[modo] ?? (mia && E.chat.trabajando ? ['Leyendo la historia', 'Retest'] : ['', '']);
  return { d, x, pasos, modo, texto, tono, cargados, total };
}
function empezar(boton, i) {
  if (empezada(i.clave)) return intentar(boton, async () => { await pedir('ubicar', { historia: i.clave }); await refrescar(); abrirPanel(); });
  const nombre = i.titulo ? `${i.clave}: ${i.titulo}` : i.clave;
  encargar(boton, i.lista === false ? `Diseña los casos de prueba de la historia ${nombre}. Todavía está en desarrollo, así que no los ejecutes.` : `Prueba la historia ${nombre}. Léela en Jira, pregúntame lo que no esté claro y muéstrame los casos antes de registrarlos en TestRail.`, i.clave);
}
const tareasDe = (i) => [...new Set((i.tareas ?? []).map((t) => t.nombre.toLowerCase().replace(/\b(qa|uat|pr|ts|dp|cta)\b/g, (x) => x.toUpperCase())))];
/** Ya se trabajó en ella: tiene casos o una conversación. */
const empezada = (clave) => E.datos.casos.some((d) => d.historia === clave) || E.chat.historia === clave || E.historial.some((c) => c.historia === clave);
function filaHistoria(i) {
  const a = avance(i.clave), previa = empezada(i.clave);
  const tareas = tareasDe(i);
  return h('li', { clase: 'historia-jira' }, h('div', {}, h('span', { clase: 'clave' }, i.url ? h('a', { href: i.url, target: '_blank', rel: 'noreferrer', title: 'Abrir en Jira' }, i.clave) : i.clave, i.estado && h('span', {}, i.estado), ['Crítico', 'Alta'].includes(i.prioridad) && h('span', {}, `Prioridad ${i.prioridad === 'Alta' ? 'alta' : 'crítica'}`)), previa ? h('button', { clase: 'enlace titulo-historia', title: 'Abrir su conversación', onclick: (ev) => empezar(ev.currentTarget, i) }, i.titulo || 'Historia que escribiste') : h('strong', {}, i.titulo || 'Historia que escribiste'), tareas.length > 0 && h('small', {}, `Te toca: ${tareas.join(', ')}`)),
    a.texto && etiqueta(a.tono || 'Untested', a.texto),
    a.modo === 'documento' ? h('button', { clase: 'suave', onclick: () => abrirDocumento({ e: a.x, d: a.x.documentos[0] }) }, 'Ver documento')
      : h('button', { clase: previa || i.lista === false ? 'claro' : '', onclick: (ev) => empezar(ev.currentTarget, i) }, previa ? 'Continuar' : i.lista === false ? 'Diseñar casos' : 'Empezar'));
}
function listaHistorias() { // la que se ve en la ventana del agente
  const lugar = 'ventana', caja = h('section', { clase: 'historias', 'data-lugar': lugar });
  const q = buscando.trim().toLowerCase(), clave = numeroEscrito(q), pasa = (i) => !q || `${i.clave} ${i.titulo}`.toLowerCase().includes(q);
  const vistas = J.lista.filter(pasa), listas = vistas.filter((i) => i.lista), futuras = vistas.filter((i) => !i.lista);
  const campo = h('input', { type: 'search', value: buscando, placeholder: `Busca por título o escribe la clave, como ${proyecto()}-123`, 'aria-label': 'Buscar una historia', oninput: () => { buscando = campo.value; const p = campo.selectionStart; pintarHistorias(); const n = document.querySelector(`.historias[data-lugar=${lugar}] input[type=search]`); n.focus(); n.setSelectionRange(p, p); } });
  caja.append(h('div', { clase: 'buscador' }, campo, J.conectado && h('button', { clase: 'suave', disabled: J.cargando, onclick: traerHistorias }, J.cargando ? 'Buscando en Jira' : 'Actualizar')));
  if (J.error) caja.append(h('p', { clase: 'nota error' }, J.error));
  if (J.conectado === false) caja.append(conectarJira());
  const grupo = (titulo, items, n = items.length, color = '') => items.length > 0 && h('div', { clase: 'grupo-jira' }, h('h2', { clase: color }, titulo), h('ul', {}, items.slice(0, n).map(filaHistoria)), items.length > n && h('button', { clase: 'suave', onclick: () => { soloJira = 999; pintarHistorias(); } }, `Ver ${items.length - n} más`));
  if (clave && !J.lista.some((i) => i.clave === `${proyecto()}-${clave}`)) caja.append(grupo('Por clave', [{ clave: `${proyecto()}-${clave}`, lista: true }]));
  caja.append(...[grupo('Listas para probar', listas, undefined, 'listas'), grupo('Pendientes, todavía en desarrollo', futuras, q ? undefined : soloJira, 'futuras')].filter(Boolean));
  if (J.conectado && !J.error && !vistas.length && !clave) caja.append(h('p', { clase: 'tenue' }, J.cargando ? 'Buscando tus historias en Jira.' : q ? 'Ninguna historia pendiente coincide. Escribe su clave completa para probarla igual.' : 'No tienes historias pendientes de pruebas en Jira.'));
  return caja;
}
/** Todas las historias que se conocen: las de Jira y las que ya tienen casos aquí. */
function historiasConocidas() {
  const m = new Map(J.lista.map((i) => [i.clave, i]));
  for (const d of E.datos.casos) if (!m.has(d.historia)) m.set(d.historia, { clave: d.historia, titulo: d.titulo, lista: true, url: E.datos.config.jira.url && /^[A-Z][A-Z0-9_]*-\d+$/.test(d.historia) ? `${E.datos.config.jira.url}/browse/${d.historia}` : '' });
  return [...m.values()];
}
const claveEscrita = () => numeroEscrito(buscando);
function columnasHistorias() {
  const q = buscando.trim().toLowerCase(), clave = claveEscrita(), todas = historiasConocidas();
  const vistas = todas.filter((i) => !q || `${i.clave} ${i.titulo}`.toLowerCase().includes(q)), grupos = { listas: [], curso: [], finales: [], futuras: [] };
  if (clave && !todas.some((i) => i.clave === `${proyecto()}-${clave}`)) vistas.unshift({ clave: `${proyecto()}-${clave}`, lista: true, titulo: 'Historia que escribiste' });
  for (const i of vistas) grupos[avance(i.clave).modo === 'documento' ? 'finales' : empezada(i.clave) ? 'curso' : i.lista ? 'listas' : 'futuras'].push(i);
  const item = (i) => {
    const a = avance(i.clave), previa = empezada(i.clave), fin = a.modo === 'documento', tareas = tareasDe(i), titulo = i.titulo || i.clave;
    const sub = fin ? `${a.x.resumen.Passed} de ${plural(a.x.resumen.total, 'caso pasó', 'casos pasaron')}` : previa ? a.texto || 'Conversación abierta' : tareas.length ? `${tareas.join(', ')[0].toUpperCase()}${tareas.join(', ').slice(1)}` : i.estado || '';
    return h('li', {}, i.url ? h('a', { href: i.url, target: '_blank', rel: 'noreferrer', title: 'Abrir en Jira' }, i.clave) : h('b', {}, i.clave),
      previa ? h('button', { clase: 'enlace titulo-historia', title: 'Abrir su conversación', onclick: (ev) => empezar(ev.currentTarget, i) }, titulo) : h('strong', {}, titulo),
      sub && h('small', { clase: previa && a.tono === 'Blocked' ? 'te-toca' : '' }, sub),
      h('div', { clase: 'pie-historia' }, fin ? [h('span', { clase: 'finalizada' }, svg('0 0 24 24', ['M5 12.500l4.500 4.500L19 7.500']), 'Finalizada'), h('button', { clase: 'texto', onclick: () => abrirDocumento({ e: a.x, d: a.x.documentos[0] }) }, 'Ver documento')]
        : [previa && h('span', { clase: 'avance', role: 'img', 'aria-label': `Etapa: ${a.pasos.find(([, ok]) => !ok)?.[0] ?? 'Documento'}` }, a.pasos.map(([, ok], k) => h('i', { clase: ok ? 'hecha' : k === a.pasos.findIndex(([, o]) => !o) ? 'actual' : '' }))), h('button', { clase: `texto ${!previa && i.lista === false ? 'gris' : ''}`, onclick: (ev) => empezar(ev.currentTarget, i) }, previa ? 'Continuar' : i.lista === false ? 'Diseñar casos' : 'Empezar')]));
  };
  const columna = (clase, titulo, items, vacio) => { const n = q ? items.length : soloJira; return h('div', { clase: `columna ${clase}` }, h('h2', {}, titulo), items.length ? h('ul', {}, items.slice(0, n).map(item)) : h('p', { clase: 'tenue' }, vacio), items.length > n && h('button', { clase: 'texto', onclick: () => { soloJira = 999; pintarHistorias(); } }, `Ver ${items.length - n} más`)); };
  return h('section', { clase: 'historias', 'data-lugar': 'inicio' }, J.error && h('p', { clase: 'nota error' }, J.error), J.conectado === false && conectarJira(),
    q && !vistas.length ? h('p', { clase: 'tenue' }, 'Ninguna historia coincide. Escribe su clave completa para probarla igual, o presiona Enter para pedírselo al agente.')
      : h('div', { clase: 'columnas' }, columna('verde', 'Listas para probar', grupos.listas, J.cargando ? 'Buscando en Jira.' : 'Ninguna por ahora.'), columna('azul', 'En curso', grupos.curso, 'Ninguna por ahora.'), columna('final', 'Finalizadas', grupos.finales, 'Aquí quedan las que ya tienen documento.'), columna('naranja', 'En desarrollo', grupos.futuras, J.cargando ? 'Buscando en Jira.' : 'Ninguna por ahora.')));
}
/** Lo que se escribe en Inicio y no es una historia va al agente, en su propia conversación. */
function pedirAlAgente(boton) {
  const texto = buscando.trim(); if (!texto) return;
  const clave = claveEscrita(), i = clave && (historiasConocidas().find((x) => x.clave === `${proyecto()}-${clave}`) ?? { clave: `${proyecto()}-${clave}`, lista: true });
  buscando = '';
  if (i) return empezar(boton, i);
  if (E.chat.trabajando) return escribir(texto);
  intentar(boton, async () => { if (E.chat.eventos.length && !reClave().test(texto)) await pedir('nueva'); await pedir('mensaje', { texto, historia: reClave().exec(texto)?.[0].toUpperCase() }); await refrescar(); abrirPanel(); });
}
function vistaInicio() {
  const falta = [!E.datos.config.portalUrl && 'la dirección del portal', !E.datos.config.testrail.projectId && 'el proyecto de TestRail'].filter(Boolean);
  const estado = historiasConocidas().map((i) => (avance(i.clave).modo === 'documento' ? 'fin' : empezada(i.clave) ? 'curso' : i.lista ? 'lista' : '')), nl = estado.filter((x) => x === 'lista').length, nc = estado.filter((x) => x === 'curso').length;
  const campo = h('input', { type: 'search', id: 'buscaInicio', value: buscando, placeholder: 'Busca una historia o pídele algo al agente', 'aria-label': 'Buscar una historia o pedirle algo al agente', autocomplete: 'off', oninput: () => { buscando = campo.value; pedirB.hidden = !buscando.trim(); pintarHistorias(); } });
  const pedirB = h('button', { type: 'submit', clase: 'blanco', hidden: !buscando.trim() }, 'Pedírselo al agente');
  return [franja(E.perfil.nombre ? `Hola, ${E.perfil.nombre.split(' ')[0]}` : 'Hola', nl + nc ? `Tienes ${[nl && plural(nl, 'historia lista para probar', 'historias listas para probar'), nc && `${nc} en curso`].filter(Boolean).join(' y ')}` : 'Elige una historia y el agente la lee en Jira',
    h('form', { clase: 'busca-inicio', role: 'search', onsubmit: (ev) => { ev.preventDefault(); pedirAlAgente(pedirB); } }, h('label', { clase: 'campo-busca' }, svg('0 0 24 24', ['M11 4a7 7 0 1 0 0 14 7 7 0 0 0 0-14z', 'M16 16l4.500 4.500']), campo), pedirB, J.conectado && h('button', { type: 'button', clase: 'velo', onclick: traerHistorias }, 'Actualizar'))),
  contenido(!E.cuenta.conectado && h('p', { clase: 'nota error' }, 'No hay una sesión de Claude. Cierra la app y ábrela otra vez con Iniciar.cmd.'),
    falta.length > 0 && h('p', { clase: 'nota' }, `Antes de probar, completa ${falta.join(' y ')} en `, h('button', { clase: 'enlace', onclick: () => ir('config') }, 'Configuración'), '.'),
    columnasHistorias())];
}

/* ---------- Ventana del agente ---------- */
const listasParaUsar = () => E.datos.plantillas.filter((p) => / preparada\.docx$/i.test(p));
/** La plantilla quedó con datos de otra historia: el agente la corrige y genera el documento. */
const prepararOtraVez = (p, x) => encargar(null, `La plantilla "${p}" tiene datos fijos de otra historia. Prepárala otra vez desde el original, usando marcas, y genera el documento de ${x.historia} para la corrida ${x.dir}, de corrido. Ya estoy de acuerdo con los resultados.`, x.historia);
/** Da el visto bueno a los resultados y genera el documento. */
const darConforme = (x) => (ev) => { const b = ev.currentTarget; intentar(b, async () => {
  if (!x.conforme) await pedir('conforme', { dir: x.dir });
  const listas = listasParaUsar(), p = listas.length === 1 ? listas[0] : listas.includes(eleccion.plantilla) ? eleccion.plantilla : null;
  if (!p) { await refrescar(); return encargar(null, `Revisé los resultados de ${x.historia} y estoy de acuerdo. Genera el documento de la corrida ${x.dir} con ${listas.length || E.datos.plantillas.length ? 'la plantilla de evidencias' : 'nuestra plantilla'}, de corrido.`, x.historia); }
  b.textContent = 'Generando el documento';
  const r = await pedir('documento', { plantilla: p, dir: x.dir });
  if (/PREPARAR:/.test(r.texto)) { await refrescar(); return prepararOtraVez(p, x); }
  if (!r.ok) throw new Error(r.texto.replace(/^ERROR: /, ''));
  await refrescar(); const y = E.datos.ejecuciones.find((e) => e.dir === x.dir); if (y?.documentos.length) abrirDocumento({ e: y, d: y.documentos[0] });
}); };
/** Si la historia sigue en desarrollo, los casos se registran pero no se ejecutan. */
const aprobar = (boton, d) => intentar(boton, async () => { await pedir('aprobar', { archivo: d.archivo, ejecutar: J.lista.find((i) => i.clave === d.historia)?.lista !== false }); await refrescar(); abrirPanel(); });
/** Aviso de que el caso ya existe, para no registrarlo dos veces en TestRail. */
function avisoParecido(d, k) {
  const y = d.parecidos[k.id]?.[0], ajeno = nacioEn(k.id) !== d.historia;
  if (ajeno) return h('small', { clase: 'reutilizado' }, `Ya existía${k.testrailCaseId ? ` como C${k.testrailCaseId}` : ''}. Se vuelve a usar el mismo.`);
  if (k.parecido) return h('small', { clase: 'se-parece' }, `En TestRail hay uno parecido: ${k.parecido}`);
  return y && h('small', { clase: 'se-parece' }, `Se parece a "${y.titulo}"${y.testrail ? ` (C${y.testrail})` : ''}. `, h('button', { clase: 'enlace', onclick: (ev) => intentar(ev.currentTarget, async () => { await pedir('reutilizar', { archivo: d.archivo, id: k.id, existente: y.id }); await refrescar(); }) }, 'Usar el que ya existe'));
}
/** Lado derecho: los casos, lo que espera a la persona y lo que ve el agente. */
function ladoDerecho(c, a) {
  const { d, x, modo } = a, res = new Map((x?.resultados ?? []).map((r) => [r.id, r])), sigue = modo === 'corrida' && c.trabajando ? x.resultados.find((r) => r.estado === 'Untested')?.id : modo === 'registro' && c.trabajando ? d.casos.find((k) => !k.testrailCaseId)?.id : null;
  const fila = (k) => {
    const r = res.get(k.id), est = r?.estado ?? 'Untested', conResultado = est !== 'Untested';
    const sub = conResultado && modo !== 'corrida' ? r.comentario : [PRIORIDAD[k.prioridad] && modo === 'casos' ? `Prioridad ${PRIORIDAD[k.prioridad].toLowerCase()}, ${plural(k.pasos?.length ?? 0, 'paso', 'pasos')}` : '', k.testrailCaseId ? `C${k.testrailCaseId}${conResultado ? (r.sincronizado ? ', resultado en TestRail' : ', falta cargar el resultado') : ' en TestRail'}` : ''].filter(Boolean).join('. ');
    const fotos = modo === 'resultados' ? (r?.evidencias ?? []).filter((e) => /\.(png|jpe?g)$/i.test(e)) : [];
    return h('li', { clase: k.id === sigue ? 'sigue' : '' }, h('i', { clase: `marca-estado ${est}` }, SIGNOS[est]), h('div', {}, h('button', { clase: 'caso-lado', title: 'Ver el caso', onclick: () => abrirCaso(d, k) }, k.titulo), sub && h('small', {}, sub), modo === 'casos' && avisoParecido(d, k), conResultado && !c.trabajando && h('button', { clase: 'enlace repetir', 'aria-label': `Volver a correr: ${k.titulo}`, onclick: (ev) => encargar(ev.currentTarget, `Vuelve a correr el caso ${k.id}: ${k.titulo}.`, d.historia) }, 'Volver a correr'), fotos.length > 0 && h('div', { clase: 'fotos' }, fotos.slice(0, 4).map((e) => h('button', { 'aria-label': 'Ampliar la captura', onclick: () => ver(urlArchivo(x.dir, e)) }, h('img', { src: urlArchivo(x.dir, e), alt: '' }))))));
  };
  const casosVistos = d ? d.casos.filter((k) => !x || modo === 'casos' || res.has(k.id)) : [];
  const titulo = { casos: d?.aprobacion === 'cambio' ? 'Los casos cambiaron' : 'Revisa los casos', registro: 'Casos aprobados', corrida: `${x ? probados(x) : 0} de ${plural(x?.resumen.total ?? 0, 'caso', 'casos')}`, resultados: 'Revisa los resultados', conforme: 'Resultados aprobados', documento: 'Resultados' }[modo];
  const ayuda = { casos: 'Abre un caso para leerlo o corregirlo. No se registra nada en TestRail hasta que los apruebes.', resultados: `${conteo(x ?? { resumen: {} })}. Si algo no cuadra, díselo al agente.` }[modo];
  const listas = listasParaUsar();
  const cual = (modo === 'resultados' || modo === 'conforme') && listas.length > 1 && h('label', { clase: 'campo' }, h('span', {}, 'Plantilla'), h('select', { onchange: (ev) => { eleccion.plantilla = ev.target.value; } }, listas.map((p) => h('option', { value: p, selected: p === eleccion.plantilla }, p.replace(/ preparada\.docx$/i, '')))));
  if (cual && !listas.includes(eleccion.plantilla)) eleccion.plantilla = listas[0];
  const botones = { casos: d && h('button', { disabled: d.problemas.length > 0, onclick: (ev) => aprobar(ev.currentTarget, d) }, 'Aprobar y registrar en TestRail'),
    registro: !c.trabajando && h('button', { onclick: (ev) => encargar(ev.currentTarget, a.cargados < a.total ? `Continúa con ${d.historia}: registra en TestRail los casos que faltan.` : `Ejecuta los casos de ${d.historia}.`, d.historia) }, a.cargados < a.total ? 'Seguir registrando' : 'Ejecutar los casos'),
    corrida: !c.trabajando && h('button', { onclick: (ev) => encargar(ev.currentTarget, `Continúa la ejecución de ${x.historia} con los casos que faltan.`, x.historia) }, 'Continuar'),
    resultados: x && h('button', { disabled: c.trabajando, onclick: darConforme(x) }, 'Estoy de acuerdo, generar documento'), conforme: x && h('button', { disabled: c.trabajando, onclick: darConforme(x) }, 'Generar documento'),
    documento: x?.documentos.length > 0 && x.documentos.slice(0, 1).map((doc) => [h('span', { clase: 'nombre-doc' }, doc.replace(/\.docx$/i, '')), h('button', { onclick: () => abrirDocumento({ e: x, d: doc }) }, 'Ver documento')]) }[modo];
  const repetibles = !!x && !c.trabajando && ['resultados', 'conforme', 'documento'].includes(modo), fallidos = (x?.resultados ?? []).filter((r) => ['Failed', 'Blocked', 'Retest'].includes(r.estado)).map((r) => r.id);
  const faltan = ['resultados', 'conforme', 'documento'].includes(modo) ? x.resultados.filter((r) => !r.sincronizado).length : 0;
  const cargar3 = faltan > 0 && !c.trabajando && h('button', { clase: 'suave', onclick: (ev) => encargar(ev.currentTarget, `Carga en TestRail lo que falta de ${x.historia}: los casos sin número y los resultados de la última corrida. No vuelvas a ejecutar los casos.`, x.historia) }, `Cargar en TestRail ${plural(faltan, 'resultado', 'resultados')}`);
  return h('div', { clase: 'lado' }, h('div', { clase: 'lado-cuerpo', id: 'lado' }, titulo && h('h3', {}, titulo), ayuda && h('p', { clase: 'tenue chico' }, ayuda), d?.problemas.length > 0 && h('p', { clase: 'nota error' }, `El agente debe corregir: ${d.problemas.join('; ')}`), casosVistos.length > 0 && h('ul', { clase: 'casos-lado' }, casosVistos.map(fila)),
    repetibles && h('div', { clase: 'fila' }, fallidos.length > 0 && fallidos.length < x.resultados.length && h('button', { clase: 'suave', onclick: (ev) => encargar(ev.currentTarget, `Vuelve a correr los casos de ${x.historia} que no pasaron: ${fallidos.join(', ')}.`, x.historia) }, 'Repetir los que fallaron'), h('button', { clase: 'suave', onclick: (ev) => encargar(ev.currentTarget, `Vuelve a correr todos los casos de ${x.historia}.`, x.historia) }, 'Repetir todos')),
    c.captura && ['', 'registro', 'corrida'].includes(modo) && h('div', { clase: 'mirada' }, h('span', {}, 'Lo que ve el agente'), h('button', { 'aria-label': 'Ampliar lo que ve el agente', onclick: () => ver(`/captura?v=${c.captura}`) }, h('img', { src: `/captura?v=${c.captura}`, alt: 'Última captura que tomó el agente' })))),
    (botones || cual || cargar3 || c.trabajando) && h('div', { clase: 'lado-pie' }, cual, botones, cargar3, c.trabajando && h('button', { clase: 'detener', onclick: (ev) => intentar(ev.currentTarget, () => pedir('detener')) }, 'Detener')));
}
const etapas = (a) => { const i = a.pasos.findIndex(([, ok]) => !ok); return h('ol', { clase: 'etapas' }, a.pasos.map(([n, ok, det], k) => h('li', { clase: ok ? 'hecha' : k === i ? 'actual' : '', 'aria-current': k === i ? 'step' : null }, h('i', {}, ok ? '✓' : ''), h('span', {}, n, det && h('small', {}, det))))); };

/** Barra de abajo y ventana del agente: se abre desde cualquier sección. */
function pintarPanel() {
  const c = E.chat, pide = c.pendientes.length, b = $('#abrirAgente'), a = c.historia ? avance(c.historia) : null;
  document.title = `${pide ? `(${pide}) ` : ''}${VISTAS[vista]} | Agente de QA`;
  const pregunta = pide && (c.pendientes[0].preguntas?.[0].question ?? c.pendientes[0].titulo);
  b.hidden = panel; b.className = pide ? 'pide' : '';
  b.classList.toggle('activo', !pide && c.trabajando); b.title = pide ? String(pregunta) : 'Abrir la conversación con el agente';
  b.replaceChildren(svg('0 0 24 24', ['M4 5h16v11H11l-5 4v-4H4z', 'M9 10.500l2 2 4-4']), h('span', {}, pide ? 'Te espera una pregunta' : c.trabajando ? a?.texto || 'Trabajando' : 'Abrir chat'));
  const cont = $('#panel'), abre = panel && cont.hidden; cont.hidden = !panel; $('#fondo').hidden = !panel;
  for (const n of document.querySelectorAll('body > aside, body > main')) n.inert = panel;
  pintarAlerta();
  if (!panel) return cont.replaceChildren();
  const viejo = $('#hilo'), pegado = bajar || !viejo || viejo.scrollHeight - viejo.scrollTop - viejo.clientHeight < 80, antes = viejo?.scrollTop, antesLado = $('#lado')?.scrollTop;
  const activo = document.activeElement, foco = activo?.id === 'mensaje' && [activo.selectionStart, activo.selectionEnd], enSolicitud = activo?.closest?.('.solicitud') ? activo : null, enBusca = activo?.type === 'search' && cont.contains(activo) && activo.selectionStart;
  const hilo = h('div', { clase: 'hilo', id: 'hilo' }), vacia = !c.eventos.length && !c.trabajando;
  if (vacia) hilo.append(listaHistorias());
  else {
    hilo.append(...nodoEventos(c.eventos), ...(c.parcial ? [md(c.parcial)] : []), ...c.pendientes.map(solicitud));
    if (c.trabajando && !pide) { const u = c.eventos.at(-1); hilo.append(h('p', { clase: 'trabajando' }, u?.tipo === 'accion' ? u.texto : 'Trabajando')); }
  }
  const caja = h('textarea', { id: 'mensaje', rows: 1, value: borrador, placeholder: c.trabajando ? 'Agrega una indicación' : vacia ? 'O escríbele lo que necesitas' : 'Escribe al agente', 'aria-label': 'Mensaje para el agente', oninput: () => { borrador = caja.value; }, onkeydown: (ev) => { if (ev.key === 'Enter' && !ev.shiftKey && !ev.isComposing) { ev.preventDefault(); form.requestSubmit(); } } });
  const form = h('form', { onsubmit: (ev) => { ev.preventDefault(); const t = caja.value.trim(); if (t) intentar(null, async () => { await pedir('mensaje', { texto: t }); borrador = ''; bajar = true; if ($('#mensaje')) $('#mensaje').value = ''; }); } }, caja, h('button', { type: 'submit', clase: 'subir', 'aria-label': 'Enviar' }, svg('0 0 24 24', ['M12 19V5', 'M6 11l6-6 6 6'])));
  const lado = !vacia && (a?.d || c.captura) && ladoDerecho(c, a ?? avance(''));
  const titulo = vacia ? 'Elige una historia' : c.historia ? (E.datos.casos.find((x) => x.historia === c.historia)?.titulo || J.lista.find((i) => i.clave === c.historia)?.titulo || c.historia) : c.titulo;
  cont.classList.toggle('con-lado', !!lado);
  cont.replaceChildren(h('header', {}, h('div', {}, h('h2', { id: 'tituloPanel' }, titulo), !vacia && c.historia && titulo !== c.historia && h('span', { clase: 'tenue' }, c.historia)), !vacia && h('button', { clase: 'suave', onclick: (ev) => intentar(ev.currentTarget, async () => { if (!puedeSalir()) return; borrador = ''; buscando = ''; await pedir('nueva'); await refrescar(); }) }, 'Otra historia'), cruz(cerrarPanel)),
    !vacia && a ? etapas(a) : '', h('div', { clase: 'cuerpo-panel' }, h('div', { clase: 'charlando' }, hilo, h('div', { clase: 'redactar' }, form, !lado && c.trabajando && h('button', { clase: 'detener', onclick: (ev) => intentar(ev.currentTarget, () => pedir('detener')) }, 'Detener'))), lado || ''));
  const alSolicitar = bajar; bajar = false;
  hilo.scrollTop = vacia ? antes ?? 0 : pegado ? hilo.scrollHeight : antes;
  if (antesLado && $('#lado')) $('#lado').scrollTop = antesLado;
  const t = alSolicitar && hilo.querySelector('.solicitud'); if (t) hilo.scrollTop = Math.min(hilo.scrollTop, hilo.scrollTop + t.getBoundingClientRect().top - hilo.getBoundingClientRect().top - 20);
  if (foco) { caja.focus(); caja.setSelectionRange(...foco); } else if (enSolicitud) enSolicitud.focus(); else if (typeof enBusca === 'number') { const n = cont.querySelector('input[type=search]'); n?.focus(); n?.setSelectionRange(enBusca, enBusca); } else if (abre) caja.focus();
}
function cerrarPanel() { panel = false; pintarPanel(); $('#abrirAgente').focus(); }

/* ---------- Leer y corregir un caso ---------- */
function abrirCaso(d, k) {
  const dlg = $('#fichaCaso'), error = h('p', { clase: 'mal', role: 'alert' });
  const copia = (k.pasos ?? []).map((p, origen) => ({ origen, accion: p.accion, esperado: p.esperado }));
  const area = (valor, nombre, al) => { const t = h('textarea', { rows: 1, value: valor ?? '', 'aria-label': nombre, oninput: () => al?.(t.value) }); return t; };
  const titulo = area(k.titulo, 'Título'), pre = area(k.precondiciones, 'Precondiciones'), datos = area(k.datos, 'Datos');
  const prioridad = h('select', {}, Object.entries(PRIORIDAD).map(([v, t]) => h('option', { value: v, selected: v === k.prioridad }, t)));
  const filas = h('ol', { clase: 'pasos-editar' });
  const dibujar = (foco) => { filas.replaceChildren(...copia.map((p, i) => h('li', {}, h('label', {}, h('span', {}, 'Acción'), area(p.accion, `Acción del paso ${i + 1}`, (v) => { p.accion = v; })), h('label', {}, h('span', {}, 'Resultado esperado'), area(p.esperado, `Resultado esperado del paso ${i + 1}`, (v) => { p.esperado = v; })), copia.length > 1 && h('button', { type: 'button', clase: 'cruz', title: 'Quitar este paso', 'aria-label': `Quitar el paso ${i + 1}`, onclick: () => { copia.splice(i, 1); dibujar(); } }, svg('0 0 24 24', ['M6 6l12 12', 'M18 6L6 18']))))); if (foco) filas.lastElementChild.querySelector('textarea').focus(); };
  dibujar();
  const guardar = async (accion, extra, boton) => { boton.disabled = true; try { await pedir(accion, { archivo: d.archivo, id: k.id, ...extra }); dlg.close(); await refrescar(); avisar(accion === 'quitarCaso' ? 'Caso quitado.' : d.aprobacion === 'aprobado' ? 'Caso guardado. Apruébalo otra vez para actualizarlo en TestRail.' : 'Caso guardado.'); } catch (e) { error.textContent = e.message; boton.disabled = false; } };
  dlg.replaceChildren(h('form', { onsubmit: (ev) => { ev.preventDefault(); guardar('guardarCaso', { caso: { titulo: titulo.value, prioridad: prioridad.value, precondiciones: pre.value, datos: datos.value, pasos: copia } }, ev.submitter); } },
    h('header', {}, h('h2', { id: 'tituloCaso' }, `Caso ${k.id}`), cruz(() => dlg.close())),
    h('div', { clase: 'cuerpo' }, h('label', { clase: 'campo' }, h('span', {}, 'Título'), titulo), h('div', { clase: 'dos' }, h('label', { clase: 'campo' }, h('span', {}, 'Prioridad'), prioridad), h('div', { clase: 'campo' }, h('span', {}, 'Regla que comprueba'), h('p', {}, k.regla))), h('label', { clase: 'campo' }, h('span', {}, 'Precondiciones'), pre), h('label', { clase: 'campo' }, h('span', {}, 'Datos'), datos),
      h('h3', {}, 'Pasos'), filas, h('div', {}, h('button', { type: 'button', clase: 'suave', onclick: () => { copia.push({ accion: '', esperado: '' }); dibujar(true); } }, 'Agregar un paso'))), error,
    h('footer', { clase: 'fila entre' }, h('div', { clase: 'fila' }, h('button', { type: 'submit' }, 'Guardar cambios'), h('button', { type: 'button', clase: 'suave', onclick: () => { dlg.close(); escribir(`En el caso ${k.id}, cambia `); } }, 'Pedírselo al agente')), d.casos.length > 1 && h('button', { type: 'button', clase: 'suave quitar', onclick: (ev) => { if (confirm(`¿Quitar el caso "${k.titulo}"?${k.testrailCaseId ? ` En TestRail seguirá existiendo como C${k.testrailCaseId}.` : ''}`)) guardar('quitarCaso', {}, ev.currentTarget); } }, 'Quitar caso'))));
  dlg.showModal(); dlg.querySelector('.cuerpo').scrollTop = 0;
}
/** Conversaciones agrupadas por el feature del que tratan. */
function vistaConversaciones() {
  const lista = E.historial, grupos = new Map();
  for (const c of lista) { const k = c.historia ? featureDeHistoria(c.historia) : ''; if (!grupos.has(k)) grupos.set(k, []); grupos.get(k).push(c); }
  const abrir = (c) => (ev) => intentar(ev.currentTarget, async () => { if (c.id !== E.chat.id) { if (!puedeSalir()) return; await pedir('abrir', { id: c.id }); } abrirPanel(); });
  const nueva = h('button', { clase: 'blanco', onclick: (ev) => intentar(ev.currentTarget, async () => { if (E.chat.eventos.length) { if (!puedeSalir()) return; borrador = ''; await pedir('nueva'); } abrirPanel(); $('#mensaje').focus(); }) }, 'Nueva conversación');
  const aviso = (c) => c.id === E.chat.id && (E.chat.pendientes.length ? etiqueta('Blocked', 'Te espera una pregunta') : E.chat.trabajando ? etiqueta('Retest', 'Trabajando') : etiqueta('Retest', 'Abierta'));
  const cuando = (f) => { const d = new Date(f); return d.toDateString() === new Date().toDateString() ? `Hoy, ${d.toLocaleTimeString('es', { hour: 'numeric', minute: '2-digit' })}` : fechaLarga(f); };
  return [franja('Conversaciones', 'Agrupadas por lo que se probó', nueva),
    contenido(lista.length ? [...grupos].sort(([a], [b2]) => !a - !b2).map(([k, cs]) => h('section', { clase: 'grupo-lineas' }, h('h2', {}, k || 'Otras conversaciones'), h('ul', { clase: 'lineas' }, cs.map((c) => h('li', {}, h('button', { clase: 'charla', onclick: abrir(c) }, h('span', {}, c.titulo || 'Sin título'), aviso(c), h('span', { clase: 'tenue' }, cuando(c.fecha))))))))
      : h('p', { clase: 'tenue' }, 'Aquí quedarán tus conversaciones con el agente, agrupadas por lo que se probó.'))];
}
/** Sección que se abre y se cierra, con el título en azul y sus botones siempre a la vista. */
function desplegable(id, titulo, sub, botones, contenido, abierto, dibujo) {
  if (abierto && !abiertos.has(`!${id}`)) abiertos.add(id);
  const ve = abiertos.has(id);
  return h('section', { clase: 'feature', id }, h('div', { clase: 'feature-cab' }, h('button', { clase: 'feature-titulo', 'aria-expanded': String(ve), onclick: () => { if (ve) { abiertos.delete(id); abiertos.add(`!${id}`); } else { abiertos.add(id); abiertos.delete(`!${id}`); } pintar(); } }, svg('0 0 24 24', ['M9 5l7 7-7 7'], 'galon'), dibujo, h('span', {}, h('strong', {}, titulo), sub)), botones && h('div', { clase: 'fila' }, botones)), ve && h('div', { clase: 'feature-cuerpo' }, contenido));
}

/* ---------- Casos ---------- */
/** Fila de un caso. Solo hay uno abierto a la vez: al abrir otro, el anterior se cierra. */
let casoAbierto = null;
function verCaso(id) {
  casoAbierto = id; editando = false; pintar();
  const fila = id && document.getElementById(id); if (!fila) return;
  fila.querySelector('summary').focus({ preventScroll: true });
  const caja = $('#vista').getBoundingClientRect(), y = fila.getBoundingClientRect(); // al cerrar uno largo de arriba, este no se pierde de vista
  if (y.top < caja.top + 24 || y.top > caja.bottom - 220) $('#vista').scrollTop += y.top - caja.top - 40;
}
function cerrarCaso(id) {
  casoAbierto = null; editando = false; pintar();
  const fila = document.getElementById(id); if (!fila) return;
  fila.querySelector('summary').focus({ preventScroll: true });
  const caja = $('#vista').getBoundingClientRect(), y = fila.getBoundingClientRect();
  if (y.top < caja.top + 24) $('#vista').scrollTop += y.top - caja.top - 120;
}
const plegable = (id, resumen, ...detalle) => {
  const ve = casoAbierto === id;
  return h('details', { clase: 'caso', id, open: ve }, h('summary', { onclick: (ev) => { ev.preventDefault(); if (ve) cerrarCaso(id); else verCaso(id); } }, svg('0 0 24 24', ['M9 5l7 7-7 7'], 'galon'), resumen),
    ve && h('div', { clase: 'detalle' }, detalle, h('div', { clase: 'cerrar-caso' }, h('button', { clase: 'suave', onclick: () => cerrarCaso(id) }, svg('0 0 24 24', ['M6 15l6-6 6 6']), 'Cerrar caso'))));
};
const def = (pares) => h('dl', {}, pares.filter(([, v]) => v).flatMap(([k, v]) => [h('dt', {}, k), h('dd', {}, v)]));
const pasos = (c) => (c.pasos ?? []).length > 0 && h('div', { clase: 'pasos-caso' }, h('b', {}, ''), h('b', {}, 'Pasos'), h('b', {}, 'Resultado esperado'), c.pasos.map((p, i) => [h('i', {}, String(i + 1)), h('span', {}, p.accion), h('span', { clase: 'tenue' }, p.esperado)]));
function arbolCasillas(eje, marcadas) {
  return h('fieldset', {}, h('legend', {}, eje === 'modulos' ? 'Módulos' : 'Tipo de cliente'), plano(E.datos.categorias[eje]).map((x) => { const i = h('input', { type: 'checkbox', value: x.id, checked: marcadas.includes(x.id) }); return h('label', { clase: `casilla n${x.nivel}` }, i, x.nombre); }));
}
function clasificador(t) {
  const caja = h('div', { clase: 'clasificador' });
  const texto = [...t.clase.modulos.map((id) => nombreCompleto('modulos', id)), ...t.clase.clientes.map((id) => nombreCompleto('clientes', id))];
  const cerrado = () => caja.replaceChildren(def([['Clasificación', texto.length ? texto.join('\n') : 'Sin clasificar'], ['Asignada por', t.clase.por === 'persona' ? t.clase.usuario || E.perfil.nombre || 'Completa tu perfil para ver tu nombre' : t.clase.por === 'agente' ? 'El agente' : '']]), h('div', { clase: 'fila' }, h('button', { clase: 'suave', onclick: abrir }, 'Cambiar clasificación'), h('button', { clase: 'suave', onclick: () => abrirCaso(t.d, t.c) }, 'Corregir el caso')));
  const abrir = () => {
    const ejes = { modulos: arbolCasillas('modulos', t.clase.modulos), clientes: arbolCasillas('clientes', t.clase.clientes) };
    const leer = (e) => [...ejes[e].querySelectorAll('input:checked')].map((i) => i.value);
    editando = true;
    caja.replaceChildren(h('p', { clase: 'tenue chico' }, 'Si marcas más de un módulo, el caso se muestra en Transversales.'), h('div', { clase: 'dos' }, ejes.modulos, ejes.clientes),
      h('div', { clase: 'fila' }, h('button', { onclick: (ev) => intentar(ev.currentTarget, async () => { await pedir('clasificar', { id: t.c.id, modulos: leer('modulos'), clientes: leer('clientes') }); editando = false; await cargar2(); const n = todos().find((y) => y.c.id === t.c.id); if (modulo !== 'todos') modulo = n.modulo; pintar(); avisar(`${t.c.id} ahora está en ${n.modulo === 'sin' ? 'Sin clasificar' : nodoDe('modulos', n.modulo).nombre}.`); }) }, 'Guardar clasificación'), h('button', { clase: 'suave', onclick: () => { editando = false; cerrado(); } }, 'Cancelar')));
  };
  cerrado();
  return caja;
}
const enlaces = (l) => h('span', { clase: 'enlaces' }, [...new Set(l)].map(enlaceJira));
const filaCaso = (t, grupo) => {
  const s = estadoDe(t), c = t.c, mods = [...new Set(t.clase.modulos.map((id) => raiz('modulos', id)))].filter((m) => m !== 'transversal');
  const tema = t.clase.modulos.filter((id) => id !== 'transversal' && raiz('modulos', id) === 'transversal').map((id) => nodoDe('modulos', id).nombre);
  const donde = t.modulo === 'transversal' ? [...tema, ...mods.map((m) => nodoDe('modulos', m).nombre)].join(', ') : '';
  return plegable(`c:${grupo}:${c.id}`, [h('span', {}, c.titulo, donde && h('small', {}, donde)), h('span', { clase: 'estado-y-repetir' }, t.d.aprobacion === 'aprobado' || t.ultimo ? etiqueta(s) : etiqueta('Untested', 'Por aprobar'), t.docs.some((d) => d.aprobacion === 'aprobado') && recorrer(c, t.ultimo?.x ?? t.d, t.ultimo ? 'Volver a correr' : 'Correr'))],
    def([['Regla', c.regla], ['Prioridad', PRIORIDAD[c.prioridad] ?? c.prioridad], ['Se prueba en', (c.metodos ?? []).join(', ')], ['Precondiciones', c.precondiciones], ['Datos', c.datos], ['TestRail', c.testrailCaseId && `C${c.testrailCaseId}`], ['Historia de Jira', enlaces(t.docs.map((d) => d.historia))], ['Id', c.id]]), h('div', { clase: 'ficha' }, pasos(c)), clasificador(t));
};
const ultimaVez = (g) => g.casos.map((t) => t.ultimo?.r.fecha ?? t.ultimo?.x.inicio ?? '').sort().at(-1) ?? '';
/** Correr un feature completo, aunque sus casos vengan de varias historias. */
function botonesFeature(nombre, casos) {
  const listos = casos.filter((t) => t.docs.some((d) => d.aprobacion === 'aprobado')), docs = [...new Set(listos.flatMap((t) => t.docs))], corridos = casos.some((t) => t.ultimo), fallos = listos.filter((t) => ['Failed', 'Blocked', 'Retest'].includes(estadoDe(t)));
  if (!listos.length) return null;
  const historia = listos.flatMap((t) => t.corridas).sort((a, b) => b.x.inicio.localeCompare(a.x.inicio))[0]?.x.historia ?? docs[0].historia;
  const boton = (texto, orden, clase = 'suave') => h('button', { clase, disabled: E.chat.trabajando, title: E.chat.trabajando ? 'El agente está trabajando' : null, onclick: (ev) => encargar(ev.currentTarget, orden, historia) }, texto);
  return [fallos.length > 0 && fallos.length < listos.length && boton('Correr los que fallaron', `Vuelve a correr los casos de "${nombre}" que no pasaron: ${fallos.map((t) => t.c.id).join(', ')}.`, 'texto'),
    boton(corridos ? 'Volver a correr todos' : 'Correr', docs.length === 1 && docs[0].casos.length === listos.length ? `${corridos ? 'Vuelve a correr' : 'Corre'} todos los casos de ${historia} (casos/${docs[0].archivo}).` : `${corridos ? 'Vuelve a correr' : 'Corre'} todos los casos del feature "${nombre}", una sola vez cada uno, aunque vengan de varias historias.`)];
}
/** Cambia el nombre del feature. Si ya existe otro con ese nombre, se unen. */
function cambiarFeature(g, casos) {
  const caja = h('div', { clase: 'cambiar-feature' }), cerrado = () => caja.replaceChildren(h('button', { clase: 'suave', onclick: abrir }, 'Cambiar feature'));
  const abrir = () => {
    editando = true;
    const otros = porFeature(todos()).filter((x) => x.k !== g.k).map((x) => x.nombre), campo = h('input', { type: 'text', value: g.nombre, maxLength: 80, 'aria-label': 'Nombre del feature' });
    campo.setAttribute('list', 'featuresUsados');
    caja.replaceChildren(h('form', { clase: 'fila', onsubmit: (ev) => { ev.preventDefault(); intentar(ev.submitter, async () => { const k = llaveDe(campo.value); await pedir('feature', { historias: [...new Set(casos.map((t) => (E.datos.casos.some((d) => d.historia === nacioEn(t.c.id)) ? nacioEn(t.c.id) : t.d.historia)))], nombre: campo.value }); editando = false; abiertos.add(`f:${k}`); await refrescar(); avisar(otros.some((o) => llaveDe(o) === k) ? 'Los dos features quedaron unidos.' : 'Nombre guardado.'); }); } },
      campo, h('datalist', { id: 'featuresUsados' }, otros.map((o) => h('option', { value: o }))), h('button', { type: 'submit' }, 'Guardar'), h('button', { type: 'button', clase: 'suave', onclick: () => { editando = false; cerrado(); } }, 'Cancelar')), h('small', { clase: 'tenue' }, 'Si eliges uno que ya existe, se unen.'));
    campo.focus(); campo.select();
  };
  cerrado(); return caja;
}
/** Historias que todavía muestran su título de Jira, porque nadie les puso el nombre del feature. */
function avisoFeatures() {
  const n = E.datos.casos.filter((d) => d.casos.length && !d.conFeature).length;
  return n > 0 && h('div', { clase: 'fila entre nota' }, h('p', {}, n === 1 ? 'Una historia todavía se agrupa por su título de Jira.' : `${n} historias todavía se agrupan por su título de Jira.`), h('button', { disabled: E.chat.trabajando, onclick: (ev) => encargar(ev.currentTarget, 'Ponle el nombre de su feature a las historias que no lo tienen, según lo que prueban sus casos. Las que prueben lo mismo van en un mismo feature. No cambies nada en TestRail.') }, n === 1 ? 'Pedir que la agrupe' : 'Pedir que las agrupe'));
}
/** Casos de un feature, separados por tipo de cliente. Cada caso sale una sola vez, aunque tenga varios tipos. */
function porCliente(lista, id) {
  const orden = plano(E.datos.categorias.clientes).map((x) => x.id), grupos = new Map();
  const nombre = (ids) => {
    const r = new Map();
    for (const x of ids) { const n = nodoDe('clientes', x), p = n.padre ? nodoDe('clientes', n.padre).nombre : ''; if (!r.has(p)) r.set(p, []); r.get(p).push(p ? n.nombre.toLowerCase() : n.nombre); }
    return [...r].map(([p, l]) => (p ? `${p}: ${l.join(', ')}` : l.join(', '))).join('. ');
  };
  for (const t of lista) { const ids = [...t.clase.clientes].sort((a, b) => orden.indexOf(a) - orden.indexOf(b)), k = ids.join('|'); if (!grupos.has(k)) grupos.set(k, { ids, casos: [] }); grupos.get(k).casos.push(t); }
  const pos = (g) => (g.ids.length ? orden.indexOf(g.ids[0]) : 999);
  return [...grupos].sort(([, a], [, b]) => pos(a) - pos(b) || a.ids.length - b.ids.length).map(([k, g]) => h('div', { clase: 'grupo' }, (g.ids.length > 0 || grupos.size > 1) && h('h4', {}, g.ids.length ? nombre(g.ids) : 'Sin tipo de cliente'), g.casos.map((t) => filaCaso(t, `${id}-${k || 'sin'}`))));
}
const resumenEstados = (lista) => { const n = contar(lista); return h('div', { clase: 'estados' }, ESTADOS.filter((s) => n[s]).map((s) => etiqueta(s, `${NOMBRES[s]}: ${n[s]}`))); };
function vistaCasos() {
  const acciones = [h('button', { clase: 'blanco', onclick: () => escribir(`Diseña los casos de prueba de la historia ${proyecto()}-`) }, 'Diseñar casos'), h('button', { clase: 'velo', onclick: abrirEditor }, 'Editar categorías')];
  if (!E.datos.casos.length) return [franja('Casos de prueba', 'Aún no hay casos', ...acciones), contenido(h('p', { clase: 'tenue' }, 'Pídele al agente que diseñe los de una historia. Aparecerán aquí, agrupados por lo que se prueba.'))];
  const lista = todos().filter((t) => t.d), mods = [{ id: 'todos', nombre: 'Todos' }, ...E.datos.categorias.modulos, ...(lista.some((t) => t.modulo === 'sin') ? [{ id: 'sin', nombre: 'Sin clasificar' }] : [])];
  if (!mods.some((m) => m.id === modulo)) modulo = 'todos';
  const elegido = mods.find((m) => m.id === modulo), suyos = lista.filter((t) => modulo === 'todos' || t.modulo === modulo);
  const pideAprobar = (g) => [...new Set(g.casos.flatMap((t) => t.docs))].filter((d) => d.aprobacion !== 'aprobado');
  const rotos = modulo === 'todos' ? E.datos.casos.filter((d) => d.problemas.length && !d.casos.length) : [];
  const grupos = porFeature(suyos).sort((a, b) => !!pideAprobar(b).length - !!pideAprobar(a).length || ultimaVez(b).localeCompare(ultimaVez(a)) || a.nombre.localeCompare(b.nombre));
  const feature = (g) => {
    const espera = pideAprobar(g), completo = lista.filter((t) => llaveDe(t.feature) === g.k), corridos = g.casos.some((t) => t.ultimo);
    return desplegable(`f:${g.k}`, g.nombre, [plural(g.casos.length, 'caso', 'casos'), corridos ? `última corrida el ${fechaLarga(ultimaVez(g))}` : 'sin correr'].join(', '), espera.length < new Set(completo.flatMap((t) => t.docs)).size && botonesFeature(g.nombre, completo), [
      espera.map((d) => (d.problemas.length ? h('div', { clase: 'nota error' }, h('p', {}, `El agente debe corregir esto antes de que apruebes los casos de ${d.historia}:`), h('ul', {}, d.problemas.map((p) => h('li', {}, p))))
        : h('div', { clase: 'nota fila entre' }, h('p', {}, d.aprobacion === 'cambio' ? `Los casos de ${d.historia} cambiaron después de tu aprobación.` : `${plural(d.casos.length, 'caso', 'casos')} de ${d.historia} por aprobar.`), h('button', { onclick: (ev) => aprobar(ev.currentTarget, d) }, 'Aprobar y registrar en TestRail')))),
      h('div', { clase: 'fila entre' }, resumenEstados(g.casos), h('div', { clase: 'fila' }, corridos && h('button', { clase: 'suave', onclick: () => abrirEjecucion(g.nombre) }, 'Ver ejecuciones'), cambiarFeature(g, completo))), porCliente(g.casos, g.k)], grupos.length === 1 || espera.length > 0, anillo(completo, g.nombre));
  };
  return [franja('Casos de prueba', `${plural(lista.length, 'caso', 'casos')} en ${plural(porFeature(lista).length, 'feature', 'features')}, sin repetir`, ...acciones), contenido(
    h('div', { clase: 'pestanas', role: 'group', 'aria-label': 'Filtrar por módulo del portal' }, mods.map((m) => h('button', { 'aria-pressed': m.id === modulo ? 'true' : 'false', title: plural(m.id === 'todos' ? lista.length : lista.filter((t) => t.modulo === m.id).length, 'caso', 'casos'), onclick: () => { modulo = m.id; pintar(); } }, m.nombre))),
    modulo === 'transversal' && h('p', { clase: 'tenue' }, 'Casos que aplican a más de un módulo o a pasos comunes de todos los flujos.'),
    modulo === 'sin' && h('div', { clase: 'fila entre nota' }, h('p', {}, 'El agente puede proponer dónde va cada uno. Después puedes corregirlo.'), h('button', { onclick: (ev) => encargar(ev.currentTarget, 'Clasifica los casos que están sin clasificar, por módulo y tipo de cliente, según su historia de Jira, su título y su sección en TestRail.') }, 'Pedir que los clasifique')),
    avisoFeatures(),
    rotos.map((d) => h('p', { clase: 'nota error' }, `No pude leer los casos de ${d.historia}: ${d.problemas.join('; ')}`)),
    grupos.length ? grupos.map(feature) : h('div', { clase: 'sin-casos' }, h('p', { clase: 'tenue' }, `${elegido.nombre} todavía no tiene casos.`), h('button', { clase: 'suave', onclick: () => escribir(`Diseña los casos de prueba de ${elegido.nombre} para la historia ${proyecto()}-`) }, 'Diseñar casos')))];
}

/* Editor de categorías: trabaja sobre una copia y guarda todo junto. */
function abrirEditor() {
  const copia = structuredClone(E.datos.categorias), dlg = $('#editor');
  const usos = (eje, id) => todos().filter((t) => t.clase[eje].some((c) => rama(eje, id).includes(c))).length;
  const dibujar = (foco) => {
    const lista = (eje, nodos, nivel) => h('ul', { clase: 'arbol' }, nodos.map((x, i) => {
      const campo = h('input', { type: 'text', value: x.nombre, maxLength: 60, 'aria-label': 'Nombre de la categoría', oninput: () => { x.nombre = campo.value; } });
      if (x === foco) setTimeout(() => { campo.focus(); campo.select(); });
      return h('li', {}, h('div', { clase: 'rama' }, campo,
        nivel < 2 && h('button', { type: 'button', clase: 'suave', onclick: () => { const y = { nombre: '', hijos: [] }; (x.hijos ??= []).push(y); dibujar(y); } }, 'Agregar dentro'),
        x.id !== 'transversal' && h('button', { type: 'button', clase: 'suave quitar', onclick: () => { const u = x.id ? usos(eje, x.id) : 0; if (u && !confirm(`${plural(u, 'caso usa', 'casos usan')} "${x.nombre}" o lo que contiene. ${nivel ? 'Pasarán a la categoría de arriba.' : 'Quedarán sin esa categoría.'} ¿Eliminarla?`)) return; nodos.splice(i, 1); dibujar(); } }, 'Eliminar')),
      x.fuente && h('small', { clase: 'tenue' }, `La agregó el agente por ${x.fuente}`), (x.hijos ?? []).length > 0 && lista(eje, x.hijos, nivel + 1));
    }));
    const eje = (e, titulo, ayuda, boton) => h('section', {}, h('h3', {}, titulo), h('p', { clase: 'tenue chico' }, ayuda), lista(e, copia[e], 0), h('button', { type: 'button', clase: 'suave', onclick: () => { const y = { nombre: '', hijos: [] }; copia[e].push(y); dibujar(y); } }, boton));
    const arriba = dlg.querySelector('.cuerpo')?.scrollTop ?? 0, error = h('p', { clase: 'mal', role: 'alert' });
    dlg.replaceChildren(h('form', { onsubmit: async (ev) => { ev.preventDefault(); ev.submitter.disabled = true; try { await pedir('categorias', copia); dlg.close(); await refrescar(); avisar('Categorías guardadas.'); } catch (e) { error.textContent = e.message; ev.submitter.disabled = false; } } },
      h('h2', { id: 'tituloEditor' }, 'Editar categorías'), h('div', { clase: 'cuerpo dos' }, eje('modulos', 'Módulos', 'Los productos del portal y los temas comunes.', 'Agregar módulo'), eje('clientes', 'Tipos de cliente', 'Quién recorre el flujo.', 'Agregar tipo de cliente')),
      error, h('div', { clase: 'fila' }, h('button', { type: 'submit' }, 'Guardar categorías'), h('button', { type: 'button', clase: 'suave', onclick: () => dlg.close() }, 'Cancelar'))));
    dlg.querySelector('.cuerpo').scrollTop = arriba;
  };
  dibujar(); dlg.showModal();
}

/* ---------- Ejecuciones ---------- */
const urlArchivo = (dir, f) => `/archivo?ruta=${encodeURIComponent(`${dir}/${f}`)}`;
/** Aprobados sobre el total. Solo llega a 100% cuando pasaron todos. */
const porcentaje = (n, total) => (!total ? 0 : n.Passed ? Math.max(1, Math.floor((n.Passed / total) * 100)) : 0);
const conPorcentaje = (n, total, nombre) => h('span', { clase: 'con-porcentaje' }, barra(n, total, nombre), h('b', { title: `${n.Passed} de ${total} pasaron` }, `${porcentaje(n, total)}%`));
/** Dice en palabras qué separa a la barra del 100%. */
const queFalta = (n) => { const l = [n.Failed && plural(n.Failed, 'falló', 'fallaron'), n.Blocked && plural(n.Blocked, 'está bloqueado', 'están bloqueados'), n.Retest && `${n.Retest} por repetir`, n.Untested && `${n.Untested} sin probar`].filter(Boolean); return l.length ? l.join(', ').replace(/, ([^,]*)$/, ' y $1') : 'No falta nada'; };
/** Nombre de la conexión y su servidor. */
const baseDe = (r, x) => { const b = r.base || x.base, s = b && E.datos.config.baseDatos.conexiones[b]?.servidoresPermitidos?.join(', '); return b ? `${b}${s ? ` (${s})` : ''}` : 'Sin registrar'; };
const lectura = (n) => ESTADOS.filter((s) => n[s]).map((s) => `${NOMBRES[s]} ${n[s]}`).join(', ') || 'sin casos';
/** Barra de un solo color: lo aprobado sobre el total. */
const barra = (n, total, nombre) => { const lleno = h('span', { clase: 'lleno' }); lleno.style.width = `${total ? (n.Passed / total) * 100 : 0}%`; return h('span', { clase: 'barra', role: 'img', 'aria-label': `${nombre}: ${lectura(n)}`, title: lectura(n) }, lleno); };
/** Anillo de un feature, con un tramo unido por cada estado y el porcentaje aprobado al centro. */
function anillo(lista, nombre) {
  const n = contar(lista), total = lista.length, NS = 'http://www.w3.org/2000/svg', el = document.createElementNS(NS, 'svg'), largo = 2 * Math.PI * 23; let va = 0;
  el.setAttribute('viewBox', '0 0 54 54'); el.setAttribute('aria-hidden', 'true');
  for (const s of ESTADOS) {
    if (!n[s]) continue;
    const c = document.createElementNS(NS, 'circle'), t = (n[s] / total) * largo;
    for (const [k, v] of Object.entries({ cx: 27, cy: 27, r: 23, class: s, 'stroke-dasharray': `${t} ${largo - t}`, 'stroke-dashoffset': -va })) c.setAttribute(k, v);
    el.append(c); va += t;
  }
  return h('span', { clase: 'anillo', role: 'img', 'aria-label': `${nombre}: ${porcentaje(n, total)}% aprobado. ${lectura(n)}`, title: lectura(n) }, el, h('span', {}, `${porcentaje(n, total)}%`));
}
function tablero(xs) {
  const cat = E.datos.categorias, desde = filtros.dias ? Date.now() - filtros.dias * 864e5 : 0;
  const enPeriodo = (x) => new Date(x.inicio).getTime() >= desde;
  const pasa = (t) => (!filtros.modulo || t.modulo === filtros.modulo) && (!filtros.cliente || t.clase.clientes.some((c) => rama('clientes', filtros.cliente).includes(c))) && (!desde || (t.ultimo && enPeriodo(t.ultimo.x)));
  // Los casos que todavía no se aprueban no cuentan: nadie espera que estén probados
  const lista = todos().filter((t) => !t.d || t.ultimo || t.docs.some((d) => d.aprobacion === 'aprobado')).filter(pasa), n = contar(lista), probadosN = lista.length - n.Untested;
  const probadosF = lista.filter((t) => t.corridas.some((k) => enPeriodo(k.x)));
  const elegir = (k, nombre, ops) => h('label', { clase: 'filtro' }, h('span', {}, nombre), h('select', { onchange: (ev) => { filtros[k] = ev.target.value; pintar(); } }, ops.map(([v, t]) => h('option', { value: v, selected: String(filtros[k]) === String(v) }, t))));
  const filas = (grupos) => { const g = grupos.map(([nombre, l]) => [nombre, l, contar(l)]).filter(([, l]) => l.length); return g.length ? h('div', { clase: 'filas' }, g.map(([nombre, l, c]) => [h('span', {}, nombre), h('span', { clase: 'tenue' }, c.Untested === l.length ? 'Sin probar' : `${c.Passed} de ${l.length} ${c.Passed === 1 ? 'pasó' : 'pasaron'}`), conPorcentaje(c, l.length, nombre)])) : h('p', { clase: 'tenue' }, 'No hay casos con estos filtros.'); };
  const atencion = lista.filter((t) => ['Failed', 'Blocked', 'Retest'].includes(estadoDe(t))), sinCargar = lista.filter((t) => t.ultimo && !t.ultimo.r.sincronizado).length;
  const total = lista.length;
  return [franja(!probadosN ? 'Ejecuciones' : `${n.Passed} de ${plural(total, 'caso pasó', 'casos pasaron')}`, !probadosN ? 'Todavía no hay casos probados con estos filtros' : queFalta(n), total > 0 && conPorcentaje(n, total, 'Todos los casos')), contenido(
    avisoFeatures(), sinCargar > 0 && h('p', { clase: 'tenue' }, `${plural(sinCargar, 'resultado falta', 'resultados faltan')} por cargar en TestRail.`),
    h('section', {}, h('div', { clase: 'cabeza' }, h('h2', {}, 'Features'), h('div', { clase: 'filtros' }, elegir('modulo', 'Módulo', [['', 'Todos los módulos'], ...cat.modulos.map((m) => [m.id, m.nombre]), ['sin', 'Sin clasificar']]), elegir('cliente', 'Tipo de cliente', [['', 'Todos los clientes'], ...plano(cat.clientes).map((x) => [x.id, nombreCompleto('clientes', x.id)])]), elegir('dias', 'Período', [['', 'Todo el período'], [7, 'Últimos 7 días'], [30, 'Últimos 30 días']]))), probadosF.length ? porFeature(probadosF).sort((a, b) => ultimaVez(b).localeCompare(ultimaVez(a))).map((g, _, l) => featureCorrido(g, l.length === 1)) : h('p', { clase: 'tenue' }, 'Nada en este período.')),
    atencion.length > 0 && h('section', {}, h('h2', {}, 'Necesitan atención'), h('ul', { clase: 'lista' }, atencion.map((t) => h('li', { clase: 'con-repetir' }, h('button', { clase: 'pendiente', onclick: () => abrirEjecucion(t.feature, t.c.id) }, h('i', { clase: `marca-estado ${estadoDe(t)}` }, SIGNOS[estadoDe(t)]), h('span', {}, h('strong', {}, t.c.titulo), t.ultimo.r.comentario), etiqueta(estadoDe(t))), recorrer(t.ultimo.r, t.ultimo.x))))),
    h('div', { clase: 'dos resumenes' }, h('section', {}, h('h2', {}, 'Por módulo'), filas([...cat.modulos.map((m) => [m.nombre, lista.filter((t) => t.modulo === m.id)]), ['Sin clasificar', lista.filter((t) => t.modulo === 'sin')]])),
      h('section', {}, h('h2', {}, 'Por tipo de cliente'), filas([...plano(cat.clientes).map((x) => [x.nivel ? `${nodoDe('clientes', x.padre).nombre}: ${x.nombre.toLowerCase()}` : x.nombre, lista.filter((t) => t.clase.clientes.includes(x.id))]), ['Sin tipo de cliente', lista.filter((t) => !t.clase.clientes.length)]]))))];
}
/** Un feature con el último resultado de cada caso. Los datos de Jira y del test run se ven al abrir el caso. */
function featureCorrido(g, solo) {
  const n = contar(g.casos), hechos = g.casos.length - n.Untested, completo = todos().filter((t) => llaveDe(t.feature) === g.k);
  const sub = `${n.Passed} de ${g.casos.length} ${n.Passed === 1 ? 'pasó' : 'pasaron'}${hechos ? `, última corrida el ${fechaLarga(ultimaVez(g))}` : ''}`;
  return desplegable(`e:${g.k}`, g.nombre, sub, botonesFeature(g.nombre, completo), g.casos.map(casoCorrido), solo, anillo(g.casos, g.nombre));
}
function casoCorrido(t) {
  const { r, x } = t.ultimo ?? t.corridas[0], probando = t.corridas[0].r.estado === 'Untested' && E.chat.trabajando, anteriores = t.corridas.filter((k) => k.x !== x && k.r.estado !== 'Untested');
  const intentos = r.historial.length > 1 ? r.historial.map((i) => NOMBRES[i.estado]).join(', ') : '';
  return plegable(`r:${t.c.id}`, [h('span', {}, t.c.titulo), h('span', { clase: 'estado-y-repetir' }, probando ? etiqueta('Retest', 'Por correr') : etiqueta(r.estado), r.estado !== 'Untested' && recorrer(r, x))],
    r.comentario && h('p', { clase: 'tenue' }, r.comentario),
    h('div', { clase: `datos-caso ${r.evidencias.length ? 'con-capturas' : ''}` }, h('div', { clase: 'ficha' }, def([['Historia de Jira', h('span', {}, enlaceJira(x.historia), x.tituloHistoria && x.tituloHistoria !== t.feature && ` ${x.tituloHistoria}`)], ['Ambiente', `${x.ambiente}${x.version ? `, versión ${x.version}` : ''}`], ['Base de datos', baseDe(r, x)], ['Fecha', new Date(r.fecha ?? x.inicio).toLocaleString('es', { dateStyle: 'long', timeStyle: 'short' })], ['Test run', x.testrailRunId ? `R${x.testrailRunId}` : 'Todavía sin asociar'], ['Caso en TestRail', t.c.testrailCaseId ? `C${t.c.testrailCaseId}` : 'Todavía sin registrar'], ['Resultado', r.estado === 'Untested' ? '' : r.sincronizado ? 'Cargado en TestRail' : 'Falta cargarlo en TestRail'], ['Intentos', intentos]])),
      r.evidencias.length > 0 && h('div', { clase: 'evidencias' }, r.evidencias.map((f) => (/\.(png|jpe?g)$/i.test(f) ? h('button', { 'aria-label': `Ampliar ${f}`, onclick: () => ver(urlArchivo(x.dir, f)) }, h('img', { src: urlArchivo(x.dir, f), alt: `Evidencia de ${t.c.titulo}`, loading: 'lazy' })) : h('a', { href: urlArchivo(x.dir, f) }, f.split('/').pop()))))),
    r.estado === 'Untested' && h('p', { clase: 'tenue' }, 'Todavía no se ha probado.'),
    ((t.c.pasos ?? []).length > 0 || anteriores.length > 0) && h('div', { clase: 'ficha' }, pasos(t.c), anteriores.length > 0 && h('div', { clase: 'previas' }, h('b', {}, anteriores.length === 1 ? 'Corrida anterior' : 'Corridas anteriores'), h('ul', { clase: 'anteriores' }, anteriores.map((k) => h('li', {}, etiqueta(k.r.estado), h('span', {}, `${fechaLarga(k.r.fecha ?? k.x.inicio)}, ${k.x.ambiente}${k.x.version ? ` ${k.x.version}` : ''}`), enlaceJira(k.x.historia), k.r.comentario && h('span', { clase: 'tenue' }, k.r.comentario)))))));
}
/** Botón junto al estado. Está dentro de una fila que se despliega, por eso no deja pasar el clic. */
const recorrer = (r, x, texto = 'Volver a correr') => h('button', { clase: 'texto recorrer', disabled: E.chat.trabajando, title: E.chat.trabajando ? 'El agente está trabajando' : 'Probar solo este caso', 'aria-label': `${texto}: ${r.titulo}`, onclick: (ev) => { ev.preventDefault(); ev.stopPropagation(); encargar(ev.currentTarget, `${texto === 'Correr' ? 'Corre' : 'Vuelve a correr'} el caso ${r.id}: ${r.titulo}.`, x.historia); } }, texto);
function abrirEjecucion(feature, caso) {
  const k = `e:${llaveDe(feature)}`; abiertos.add(k); abiertos.delete(`!${k}`); if (caso) casoAbierto = `r:${caso}`;
  Object.assign(filtros, { modulo: '', cliente: '', dias: '' }); ir('ejecucion');
  document.getElementById(caso ? `r:${caso}` : k)?.scrollIntoView({ block: caso ? 'center' : 'start' });
}
function vistaEjecucion() {
  const xs = E.datos.ejecuciones;
  if (!xs.length) return [franja('Ejecuciones', 'Aún no se ha corrido nada', h('button', { clase: 'blanco', onclick: () => ir('casos') }, 'Ver casos')), contenido(h('p', { clase: 'tenue' }, 'Cuando apruebes los casos de una historia, el agente los probará y verás aquí el resultado de cada feature.'))];
  return tablero(xs);
}
function ver(src) { $('#visor img').src = src; $('#visor').showModal(); }

/* ---------- Reglas, documentos y configuración ---------- */
/** Separa las reglas por tema, según los títulos del archivo. */
const temas = () => E.datos.reglas.split(/^## /m).slice(1).map((t) => { const [titulo, ...resto] = t.split('\n'); return { titulo: titulo.trim(), texto: resto.join('\n').trim() }; });
function cuerpoReglas(texto) {
  const partes = texto.split(/\n{2,}/).filter((p) => p.trim());
  return partes.map((p) => {
    const filas = p.split('\n').filter((l) => l.startsWith('|'));
    if (filas.length > 2 && /^\|\s*(Regla|Pregunta)\s*\|\s*[^|]+\|\s*$/i.test(filas[0])) return h('ul', { clase: 'lineas reglas' }, filas.slice(2).map((l) => { const [regla, fuente] = l.replace(/^\||\|\s*$/g, '').split(/\s*\|\s*/).map((x) => x.trim()); return h('li', {}, h('span', {}, enLinea(regla)), h('span', { clase: 'fuente' }, /^[A-Z][A-Z0-9_]*-\d+$/.test(fuente) ? enlaceJira(fuente) : fuente)); }));
    const lineas = p.trim().split('\n'), casillas = lineas.map((l) => /^[-*] \[( |x)\] (.*)$/i.exec(l));
    if (casillas.every(Boolean)) return h('ul', { clase: 'lineas reglas' }, casillas.map(([, hecha, texto]) => h('li', {}, h('span', { clase: hecha === ' ' ? '' : 'tenue' }, enLinea(texto)), hecha !== ' ' && etiqueta('Passed', 'Respondida'))));
    const m = /^(Regresión|Cuidado|Ojo):\s*/i.exec(p);
    return m ? h('div', { clase: 'ficha' }, h('b', {}, 'Cuidado al probar'), h('p', {}, enLinea((p[m[0].length] ?? '').toUpperCase() + p.slice(m[0].length + 1)))) : md(p);
  });
}
function vistaReglas() {
  const lista = temas(); if (temaRegla >= lista.length) temaRegla = 0;
  const t = lista[temaRegla];
  return [franja('Reglas de negocio', 'Lo que el agente consulta antes de diseñar casos', h('button', { clase: 'blanco', onclick: () => escribir('Hazme las preguntas abiertas de las reglas de negocio, una ronda a la vez, y guarda mis respuestas.') }, 'Responder preguntas abiertas')),
    contenido(t ? h('div', { clase: 'por-tema' }, h('div', { clase: 'temas', role: 'group', 'aria-label': 'Temas' }, lista.map((x, i) => h('button', { 'aria-pressed': i === temaRegla ? 'true' : 'false', onclick: () => { temaRegla = i; pintar(); } }, x.titulo))),
      h('section', {}, h('div', { clase: 'cabeza' }, h('h2', {}, t.titulo), h('button', { clase: 'texto', onclick: () => escribir(`Agrega esta regla de negocio en "${t.titulo}": `) }, 'Agregar una regla')), cuerpoReglas(t.texto))) : md(E.datos.reglas))];
}
const urlPdf = (d, descargar) => `/pdf?dir=${encodeURIComponent(d.e.dir)}&documento=${encodeURIComponent(d.d)}${descargar ? '&descargar=1' : ''}`;
async function convertir(boton, d) { const t = boton.textContent; boton.textContent = 'Preparando'; try { await pedir('pdf', { dir: d.e.dir, documento: d.d }); } finally { boton.textContent = t; } }
const descargar = (d) => (ev) => { const b = ev.currentTarget; intentar(b, async () => { await convertir(b, d); const a = h('a', { href: urlPdf(d, true), download: d.d.replace(/\.docx$/i, '.pdf') }); document.body.append(a); a.click(); a.remove(); }); };
/** Muestra el Word tal como está, sin crear todavía el PDF. */
function abrirDocumento(d) {
  const dlg = $('#lector'), previo = `/vista?dir=${encodeURIComponent(d.e.dir)}&documento=${encodeURIComponent(d.d)}`;
  dlg.replaceChildren(h('header', {}, h('div', { clase: 'titulo-doc' }, h('h2', { id: 'tituloLector' }, featureDeHistoria(d.e.historia)), h('span', {}, nombreDoc(d))), h('div', { clase: 'fila' }, h('button', { clase: 'claro mini', onclick: descargar(d) }, 'Descargar PDF'), h('button', { clase: 'mini simple', onclick: () => { dlg.close(); intentar(null, async () => { await pedir('ubicar', { historia: d.e.historia }); await refrescar(); escribir(`En el documento de ${d.e.historia}, cambia `); }); } }, 'Pedir un cambio'), cruz(() => dlg.close()))), h('iframe', { src: previo, title: d.d }));
  dlg.showModal();
}
function vistaDocumentos() {
  const xs = E.datos.ejecuciones, docs = xs.flatMap((e) => e.documentos.map((d) => ({ e, d })));
  const lista = E.datos.plantillas, bases = lista.filter((p) => !/ preparada\.docx$/i.test(p) || !lista.includes(p.replace(/ preparada\.docx$/i, '.docx'))), preparada = (p) => (/ preparada\.docx$/i.test(p) ? p : lista.find((q) => q === p.replace(/\.docx$/i, ' preparada.docx')));
  const archivo = h('input', { type: 'file', hidden: true, accept: '.docx,.xlsx,.pdf', 'aria-label': 'Elegir plantilla', onchange: () => {
    const f = archivo.files[0]; if (!f) return;
    intentar(null, async () => {
      if (f.size > 20e6) throw new Error('El archivo es demasiado grande (máximo 20 MB)');
      const b64 = await new Promise((ok, mal) => { const l = new FileReader(); l.onload = () => ok(l.result.split(',')[1] ?? ''); l.onerror = mal; l.readAsDataURL(f); });
      await pedir('plantilla', { nombre: f.name, contenido: b64 }); await refrescar(); avisar(`Plantilla "${f.name}" agregada.`);
    });
  } });
  const words = bases.filter((p) => /\.docx$/i.test(p));
  const deCual = h('select', { onchange: () => { eleccion.corrida = deCual.value; } }, xs.map((x) => h('option', { value: x.dir, selected: x.dir === eleccion.corrida }, `${tituloDe(x)}, ${fechaLarga(x.inicio)}`)));
  const conCual = h('select', { onchange: () => { eleccion.plantilla = conCual.value; } }, words.map((p) => h('option', { value: p, selected: p === eleccion.plantilla }, p.replace(/( preparada)?\.docx$/i, ''))));
  const generar = (ev) => { const b = ev.currentTarget, p = conCual.value, x = xs.find((y) => y.dir === deCual.value), lista2 = preparada(p); return lista2
    ? intentar(b, async () => { const r = await pedir('documento', { plantilla: lista2, dir: x.dir }); if (/PREPARAR:/.test(r.texto)) return prepararOtraVez(lista2, x); if (!r.ok) throw new Error(r.texto.replace(/^ERROR: /, '')); await refrescar(); const y = E.datos.ejecuciones.find((e) => e.dir === x.dir); if (y?.documentos.length) abrirDocumento({ e: y, d: y.documentos[0] }); })
    : encargar(b, `Genera el documento de ${x.historia} con la plantilla "plantillas/${p}", para la corrida ${x.dir}. Prepara la plantilla y genera el Word de corrido, sin consultarme.`); };
  const seccion = (color, trazos, titulo, ...hijos) => h('section', { clase: `seccion-color ${color}` }, h('h2', {}, svg('0 0 24 24', trazos), titulo), h('div', {}, hijos));
  return [franja('Documentos', 'Tus evidencias, listas para ver o descargar', h('button', { clase: 'blanco', onclick: () => archivo.click() }, 'Agregar plantilla'), archivo), contenido(
    seccion('azul', ['M12 5v14', 'M5 12h14'], 'Generar un documento', xs.length && words.length ? h('div', { clase: 'generar' }, h('label', { clase: 'campo' }, h('span', {}, 'Qué se probó'), deCual), h('label', { clase: 'campo' }, h('span', {}, 'Plantilla'), conCual), h('button', { onclick: generar }, 'Generar')) : h('p', { clase: 'tenue' }, !words.length ? 'Agrega tu plantilla de Word para empezar.' : 'Primero debe haber una corrida.')),
    seccion('verde', ['M6 3h8l5 5v13H6z', 'M14 3v5h5', 'M9 14.500l2.200 2.200 4-4.400'], 'Documentos generados', docs.length ? h('ul', { clase: 'lineas' }, docs.map((d) => h('li', { clase: 'documento' }, h('div', { clase: 'doc' }, h('strong', {}, featureDeHistoria(d.e.historia)), h('span', { clase: 'tenue' }, nombreDoc(d))), h('span', { clase: 'tenue' }, fechaLarga(d.e.inicio)), h('button', { clase: 'texto', onclick: () => abrirDocumento(d) }, 'Ver'), h('button', { clase: 'suave', onclick: descargar(d) }, 'Descargar PDF')))) : h('p', { clase: 'tenue' }, 'Todavía no hay documentos generados.')),
    seccion('naranja', ['M4 5h16v14H4z', 'M4 10h16', 'M10 10v9'], 'Plantillas', bases.length ? h('ul', { clase: 'lineas' }, bases.map((p) => h('li', { clase: 'documento' }, h('span', { clase: 'doc' }, p.replace(/( preparada)?\.docx$/i, '')), preparada(p) ? etiqueta('Passed', 'Lista para usar') : etiqueta('Untested', 'El agente la prepara al usarla')))) : h('p', { clase: 'tenue' }, 'Todavía no hay plantillas.')))];
}
function vistaConfig() {
  const c = E.datos.config, cr = E.datos.credenciales;
  const campos = {};
  const campo = (k, nombre, valor, ayuda) => h('label', { clase: 'campo' }, h('span', {}, nombre), (campos[k] = h('input', { type: 'text', value: valor ?? '', autocomplete: 'off', spellcheck: false })), ayuda && h('small', {}, ayuda));
  const solo = h('input', { type: 'checkbox', checked: c.autonomo !== false });
  let hostPortal = ''; try { hostPortal = new URL(c.portalUrl).hostname; } catch { /* sin portal todavía */ }
  const seccion = (titulo, estado, ...hijos) => h('section', {}, h('div', {}, h('h2', {}, titulo), estado), h('div', { clase: 'ajustes' }, hijos)), listo = (ok, si, no) => etiqueta(ok ? 'Passed' : 'Failed', ok ? si : no);
  const probar = (ok, hacer) => { const salida = h('p', { role: 'status' }); return h('div', { clase: 'probar' }, h('button', { type: 'button', clase: 'texto', disabled: !ok, onclick: (ev) => intentar(ev.currentTarget, async () => { if (configSucia) throw new Error('Guarda los cambios antes de probar la conexión.'); salida.textContent = 'Probando la conexión'; salida.className = ''; const x = await hacer().catch((e) => ({ ok: false, texto: e.message })); salida.textContent = x.texto.replace(/^ERROR: /, ''); salida.className = x.ok ? 'ok' : 'mal'; }) }, 'Probar conexión'), salida); };
  const bases = Object.entries(c.baseDatos.conexiones);
  return [franja('Configuración', 'Las claves se guardan solo en tu archivo .env', h('button', { type: 'submit', clase: 'blanco', form: 'formConfig' }, 'Guardar cambios')),
    contenido(h('form', { id: 'formConfig', clase: 'configuracion', oninput: () => { configSucia = true; }, onsubmit: (ev) => {
      ev.preventDefault();
      const v = Object.fromEntries(Object.entries(campos).map(([k, i]) => [k, i.value]));
      v.autonomo = solo.checked;
      v.servidores = Object.fromEntries(bases.map(([n]) => [n, v[`bd_${n}`]]));
      intentar(ev.submitter, async () => { await pedir('configurar', v); configSucia = false; await refrescar(); traerHistorias(); avisar('Cambios guardados.'); });
    } },
    seccion('Portal', etiqueta('Retest', c.ambiente || 'QA'), campo('proyecto', 'Nombre', c.proyecto, 'Se muestra en el menú.'), campo('portalUrl', 'Dirección', c.portalUrl, 'Cópiala del navegador, con https://'), campo('ambiente', 'Ambiente', c.ambiente ?? 'QA', 'DEV o QA. Nunca producción.'), campo('otrosHosts', 'Otros servidores permitidos', c.hostsPermitidos.filter((x) => x !== hostPortal).join(', '), 'Opcional. Sepáralos con comas.'),
      h('label', { clase: 'interruptor' }, solo, h('span', {}, 'Trabajar sin preguntar por cada paso', h('small', {}, 'Solo pregunta antes de borrar o cerrar algo en TestRail, o de ejecutar un comando fuera de lo habitual.')))),
    seccion('Jira', listo(cr.jira, 'Conectado', 'Sin conectar'), campo('jiraUrl', 'Dirección', c.jira.url, 'Como https://tu-empresa.atlassian.net'), campo('proyectoJira', 'Clave del proyecto', c.jira.proyecto, 'Las letras antes del número: en PROJ-123, es PROJ.'), campo('estadosQA', 'Estados listos para probar', c.jira.estadosQA.join(', '), 'Igual que en Jira, separados por comas.'), probar(cr.jira, () => pedir('probarJira'))),
    seccion('TestRail', etiqueta('Retest', c.testrail.modo === 'api' ? 'Por API' : 'Por navegador'), campo('testrailUrl', 'Dirección', c.testrail.url, 'La que usas para entrar.'), campo('testrailProyecto', 'Proyecto', c.testrail.proyecto, 'Igual que en TestRail.'), campo('projectId', 'Número del proyecto', c.testrail.projectId, 'El del final de la dirección: projects/overview/12'), campo('suiteId', 'Número de suite', c.testrail.suiteId, 'Opcional.')),
    seccion('Base de datos', etiqueta('Retest', plural(bases.length, 'conexión', 'conexiones')), bases.map(([n, b]) => [campo(`bd_${n}`, n, b.servidoresPermitidos.join(', '), cr.bases[n] ? 'Usuario, clave y conexión completos en .env' : 'Faltan datos de esta conexión en el archivo .env'), probar(cr.bases[n], () => pedir('probarBase', { nombre: n }))])),
    seccion('Cuenta de Claude', listo(E.cuenta.conectado, 'Conectada', 'Sin sesión'), h('p', { clase: 'tenue' }, E.cuenta.conectado ? E.cuenta.correo || E.cuenta.metodo : 'Cierra la app y ábrela otra vez con Iniciar.cmd.'))))];
}

const PINTAR = { inicio: vistaInicio, conversaciones: vistaConversaciones, casos: vistaCasos, ejecucion: vistaEjecucion, reglas: vistaReglas, documentos: vistaDocumentos, config: vistaConfig };
function pintar() {
  const v = $('#vista');
  pintarMarco();
  pintarPanel();
  if (vista === 'casos' && editando && v.dataset.vista === 'casos') return; // hay una clasificación a medio editar
  if (vista === 'config' && configSucia && v.dataset.vista === 'config') return; // no pisa lo que se está escribiendo
  const misma = v.dataset.vista === vista, arriba = v.scrollTop;
  v.dataset.vista = vista; document.body.dataset.vista = vista;
  const foco = document.activeElement?.id === 'buscaInicio' && document.activeElement.selectionStart;
  v.replaceChildren(...[].concat(PINTAR[vista]()));
  v.scrollTop = misma ? arriba : 0;
  if (typeof foco === 'number' && $('#buscaInicio')) { $('#buscaInicio').focus(); $('#buscaInicio').setSelectionRange(foco, foco); }
}
let enCola = false;
const pintarPronto = () => { if (enCola) return; enCola = true; requestAnimationFrame(() => { enCola = false; pintarPanel(); }); };
async function cargar2() { const nodos = new Map((E?.chat.pendientes ?? []).map((p) => [p.id, p.nodo])); await cargar(); E.chat.pendientes.forEach((p) => { p.nodo = nodos.get(p.id); }); }
async function refrescar() { await cargar2(); pintar(); }

const recibir = {
  evento: ({ evento, titulo, historia }) => { if (evento.tipo === 'agente') E.chat.parcial = ''; E.chat.eventos.push(evento); Object.assign(E.chat, { titulo, historia }); },
  captura: ({ captura }) => { E.chat.captura = captura; },
  parcial: ({ texto }) => { E.chat.parcial += texto; },
  estado: ({ trabajando }) => { const cambia = E.chat.trabajando !== trabajando; E.chat.trabajando = trabajando; if (!trabajando) E.chat.parcial = ''; if (cambia && ['ejecucion', 'casos', 'inicio', 'conversaciones'].includes(vista)) pintar(); },
  pendiente: ({ pendiente }) => { E.chat.pendientes.push(pendiente); bajar = true; },
  resuelto: ({ id }) => { E.chat.pendientes = E.chat.pendientes.filter((p) => p.id !== id); },
};
function conectar() {
  const s = new EventSource('/api/eventos');
  let caido = false;
  s.onopen = () => { avisar(caido ? 'Conexión recuperada.' : ''); caido = false; refrescar(); };
  s.onerror = () => { if (!caido) avisar('La app no responde. Revisa que la ventana de Iniciar.cmd siga abierta.', true); caido = true; };
  s.onmessage = (m) => {
    const d = JSON.parse(m.data);
    if (!E) return;
    if (!recibir[d.tipo]) return refrescar();
    recibir[d.tipo](d);
    pintarPronto();
  };
}
$('#inicio').onclick = () => ir('inicio');
$('#abrirAgente').onclick = abrirPanel;
$('#vista').addEventListener('scroll', () => document.body.classList.toggle('bajando', $('#vista').scrollTop > 90), { passive: true });
$('#fondo').onclick = cerrarPanel;
document.addEventListener('keydown', (ev) => { if (ev.key === 'Escape' && panel && !document.querySelector('dialog[open]')) cerrarPanel(); });
$('#logo').onload = () => { $('#logo').hidden = false; };
$('#logo').src = '/logo';
$('#cerrarVisor').onclick = () => $('#visor').close();
await cargar(); pintar(); conectar(); traerHistorias();
addEventListener('focus', () => { if (J.conectado && Date.now() - J.vista > 300000) traerHistorias(); });
