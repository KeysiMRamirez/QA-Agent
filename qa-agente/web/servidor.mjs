// Web app local del agente de QA. Solo acepta conexiones de este mismo equipo.
import http from 'node:http';
import fs from 'node:fs';
import path from 'node:path';
import { createRequire } from 'node:module';
import { createHash } from 'node:crypto';
import { spawn, execFile } from 'node:child_process';
import { parseEnv } from 'node:util';
import { RAIZ, ruta, leerJson, escribirJson, config, ErrorQA, fallar, proyecto } from '../scripts/comun.mjs';
import { validar, huella, APROBACIONES } from '../scripts/casos.mjs';
import { categorias, clasificacion, guardarArbol, asignar } from '../scripts/categorias.mjs';
import { resumen } from '../scripts/ejecucion.mjs';
import { aPdf } from '../scripts/pdf.mjs';
import { sesion } from '../scripts/entrar.mjs';
import { features, featureDe, documentos, repetidos, indice, nombrar, reutilizar } from '../scripts/features.mjs';
import * as jira from '../scripts/jira.mjs';
import { Conversacion } from './agente.mjs';

const PUERTO = Number(process.env.QA_PUERTO) || 4173;
const clientes = new Set();
const difundir = (d) => { const l = `data: ${JSON.stringify(d)}\n\n`; clientes.forEach((r) => r.write(l)); };
const chat = new Conversacion(difundir);

const existe = (p) => fs.existsSync(ruta(p));
const listar = (dir, re) => (existe(dir) ? fs.readdirSync(ruta(dir)).filter((f) => re.test(f) && !f.startsWith('~$')).sort() : []);

function casos() {
  const apro = existe(APROBACIONES) ? leerJson(APROBACIONES) : {}, clase = clasificacion(), docs = documentos(), idx = indice(docs), fs2 = features();
  return listar('casos', /^[^.].*\.json$/i).map((archivo) => {
    try {
      const doc = leerJson(`casos/${archivo}`);
      const problemas = validar(doc);
      const a = apro[archivo];
      return { archivo, historia: doc.historia ?? archivo, titulo: doc.titulo ?? '', conFeature: !!fs2[doc.historia], features: Object.fromEntries((doc.casos ?? []).map((c) => [c.id, featureDe(c.id, doc, docs, fs2)])), parecidos: a && a.huella === huella(doc) ? {} : repetidos(doc, idx), casos: Array.isArray(doc.casos) ? doc.casos : [], clases: Object.fromEntries((Array.isArray(doc.casos) ? doc.casos : []).map((c) => [c.id, clase(c.id)])), problemas, aprobacion: !a ? 'pendiente' : !problemas.length && a.huella === huella(doc) ? 'aprobado' : 'cambio', fechaAprobacion: a?.fecha };
    } catch (e) { return { archivo, historia: archivo, titulo: '', casos: [], clases: {}, features: {}, parecidos: {}, problemas: [e.message], aprobacion: 'pendiente' }; }
  });
}
// Visto bueno de la persona a los resultados. Deja de valer si algún resultado cambia.
const huellaRes = (d) => createHash('sha256').update(JSON.stringify(d.resultados.map((r) => [r.id, r.estado, r.comentario, r.evidencias]))).digest('hex');
const conforme = (dir, d) => existe(`ejecuciones/${dir}/revision.json`) && leerJson(`ejecuciones/${dir}/revision.json`).huella === huellaRes(d);
// Un documento anterior al último resultado ya no representa la corrida
const alDia = (dir, d) => { const ultimo = Math.max(0, ...d.resultados.flatMap((r) => r.historial.map((i) => Date.parse(i.fecha)))); return d.resultados.every((r) => r.estado !== 'Untested') && listar(`ejecuciones/${dir}`, /^[^~].*\.docx$/i).some((f) => fs.statSync(ruta('ejecuciones', dir, f)).mtimeMs >= ultimo); };
function ejecuciones() {
  const actual = existe('ejecuciones/.actual') ? path.basename(fs.readFileSync(ruta('ejecuciones/.actual'), 'utf8').trim()) : null;
  const lista = listar('ejecuciones', /^\d{4}-/).reverse().flatMap((dir) => {
    try { const d = leerJson(`ejecuciones/${dir}/resultados.json`); return [{ dir, actual: dir === actual, conforme: conforme(dir, d), ...d, resumen: resumen(d), documentos: listar(`ejecuciones/${dir}`, /^[^~].*\.docx$/i), alDia: alDia(dir, d) }]; } catch { return []; }
  });
  return lista;
}
function credenciales() {
  const env = existe('.env') ? parseEnv(fs.readFileSync(ruta('.env'), 'utf8')) : null;
  return { archivo: !!env, jira: jira.conectado(), bases: Object.fromEntries(Object.keys(config().baseDatos.conexiones).map((n) => [n, ['USER', 'PASSWORD', 'CONEXION'].every((k) => env?.[`DB_${n.toUpperCase()}_${k}`])])) };
}
const datos = () => ({ categorias: categorias(), casos: casos(), ejecuciones: ejecuciones(), plantillas: listar('plantillas', /\.(docx|xlsx|pdf)$/i), reglas: existe('conocimiento/reglas-negocio.md') ? fs.readFileSync(ruta('conocimiento/reglas-negocio.md'), 'utf8') : '', config: { ...config(), jira: jira.ajustes() }, credenciales: credenciales() });

// Perfil local: no se comparte con el resto del equipo.
const FICHA = 'web/.datos/perfil/perfil.json', FOTO = 'web/.datos/perfil/foto.jpg';
export const perfil = () => ({ nombre: '', cargo: '', ...(existe(FICHA) ? leerJson(FICHA) : {}), foto: existe(FOTO) ? String(Math.round(fs.statSync(ruta(FOTO)).mtimeMs)) : '' });

let cuenta = null;
const verCuenta = () => {
  if (!cuenta || (!cuenta.conectado && Date.now() - cuenta.vista > 15000)) cuenta = { ...sesion(), vista: Date.now() };
  return cuenta;
};

export function limpiarHost(v) {
  const s = String(v).trim();
  if (!s) return '';
  let u; try { u = new URL(/^https?:\/\//i.test(s) ? s : `http://${s}`); } catch { fallar(`"${s}" no es un servidor válido`); }
  return u.hostname;
}
function guardarConfig(n) {
  const c = config();
  const url = (v, campo) => {
    const s = String(v ?? '').trim();
    if (!s) return '';
    let u; try { u = new URL(s); } catch { fallar(`${campo}: escribe la dirección completa, con https://`); }
    if (!/^https?:$/.test(u.protocol)) fallar(`${campo}: la dirección debe empezar con https:// o http://`);
    return u;
  };
  const entero = (v, campo) => { const s = String(v ?? '').trim(); if (!s) return null; if (!/^\d+$/.test(s)) fallar(`${campo}: debe ser un número`); return Number(s); };
  const portal = url(n.portalUrl, 'Dirección del portal');
  const tr = url(n.testrailUrl, 'Dirección de TestRail');
  const lista = (s) => [...new Set(String(s ?? '').split(/[\s,]+/).map(limpiarHost).filter(Boolean))];
  c.ambiente = String(n.ambiente ?? '').trim() || 'QA';
  c.autonomo = n.autonomo !== false;
  c.portalUrl = portal ? portal.href : '';
  c.hostsPermitidos = [...new Set([...(portal ? [portal.hostname] : []), ...lista(n.otrosHosts)])];
  c.testrail.url = tr ? tr.origin + tr.pathname.replace(/\/(index\.php.*)?$/, '') : '';
  c.testrail.proyecto = String(n.testrailProyecto ?? '').trim();
  c.testrail.projectId = entero(n.projectId, 'Número de proyecto');
  c.testrail.suiteId = entero(n.suiteId, 'Número de suite');
  const estados = String(n.estadosQA ?? '').split(',').map((s) => s.trim()).filter(Boolean);
  if (!estados.length) fallar('Escribe al menos un estado de Jira');
  const jr = url(n.jiraUrl, 'Dirección de Jira');
  if (jr && (jr.protocol !== 'https:' || !jr.hostname.endsWith('.atlassian.net'))) fallar('Dirección de Jira: debe ser como https://tu-empresa.atlassian.net');
  const clave = String(n.proyectoJira ?? '').trim().toUpperCase();
  if (!/^[A-Z][A-Z0-9_]+$/.test(clave)) fallar('Clave del proyecto: escribe solo las letras que van antes del número, como PROJ');
  c.jira = { ...c.jira, url: jr ? jr.origin : '', estadosQA: [...new Set(estados)] };
  c.proyectoJira = clave;
  c.proyecto = String(n.proyecto ?? '').trim().slice(0, 60);
  for (const [nombre, valor] of Object.entries(n.servidores ?? {})) if (Object.hasOwn(c.baseDatos.conexiones, nombre)) c.baseDatos.conexiones[nombre].servidoresPermitidos = lista(valor);
  escribirJson('config/qa.config.json', c);
}
const correr = (script, ...args) => new Promise((r) => execFile(process.execPath, [ruta('scripts', script), ...args], { cwd: RAIZ, timeout: 90000 }, (e, out, err) => r({ ok: !e, texto: (out + err).trim() || (e ? 'No respondió a tiempo.' : 'Listo') })));

/** Word generado en una corrida, solo si está en la lista que muestra la app. */
function wordDe({ dir, documento }) {
  const e = ejecuciones().find((x) => x.dir === dir);
  if (!e?.documentos.includes(documento)) fallar('No existe ese documento');
  return ruta('ejecuciones', dir, documento);
}
/** Deja abierta la conversación de una historia, para no mezclar dos en la misma. */
function ubicar(historia, retomar) {
  if (!historia || chat.historia === historia) return;
  if (chat.trabajando) fallar(`El agente está con ${chat.historia || 'otra tarea'}. Espera a que termine o detenlo para seguir con ${historia}.`);
  const previa = Conversacion.lista().find((c) => c.historia === historia);
  if (previa) return chat.abrir(previa.id);
  if (chat.eventos.length) chat.nueva();
  if (retomar) { chat.titulo = historia; chat.agregar({ tipo: 'nota', texto: `Retomas ${historia} con los casos y resultados que ya tiene.` }); }
}
const conCasos = (archivo) => { if (!listar('casos', /^[^.].*\.json$/i).includes(archivo)) fallar('No existe ese archivo de casos'); return leerJson(`casos/${archivo}`); };
const texto = (v, campo, max = 4000, obligatorio = true) => { const t = String(v ?? '').trim(); if (obligatorio && !t) fallar(`Escribe ${campo}`); if (t.length > max) fallar(`Es demasiado largo: ${campo}`); return t; };
const acciones = {
  mensaje: ({ texto: t, historia }) => { if (typeof t !== 'string' || !t.trim()) fallar('Escribe un mensaje'); if (historia) ubicar(String(historia)); chat.enviar(t.trim()); },
  ubicar: ({ historia }) => { if (!new RegExp(`^${proyecto()}-\\d+$`).test(historia ?? '')) fallar('La historia no es válida'); ubicar(historia, true); },
  guardarCaso: ({ archivo, id, caso }) => {
    const doc = conCasos(archivo), c = doc.casos.find((x) => x.id === id) ?? fallar('No existe ese caso');
    Object.assign(c, { titulo: texto(caso?.titulo, 'el título', 250), prioridad: String(caso.prioridad), precondiciones: texto(caso.precondiciones, 'las precondiciones', 4000, false), datos: texto(caso.datos, 'los datos', 4000, false),
      pasos: [].concat(caso.pasos ?? []).map((p, i) => ({ ...c.pasos?.[p.origen], accion: texto(p.accion, `la acción del paso ${i + 1}`), esperado: texto(p.esperado, `el resultado esperado del paso ${i + 1}`) })) });
    const malos = validar({ ...doc, casos: [c] }); if (malos.length) fallar(malos[0]);
    // El mismo caso puede estar en otras historias: se actualiza en todas, sin pedir aprobarlo de nuevo en las que ya lo estaban
    const apro = existe(APROBACIONES) ? leerJson(APROBACIONES) : {}; let cambio = false;
    for (const x of documentos()) {
      if (x.archivo === archivo) continue;
      const i = x.doc.casos.findIndex((y) => y.id === id); if (i < 0) continue;
      const vigente = apro[x.archivo]?.huella === huella(x.doc);
      x.doc.casos[i] = { ...c, testrailCaseId: x.doc.casos[i].testrailCaseId ?? c.testrailCaseId };
      escribirJson(`casos/${x.archivo}`, x.doc);
      if (vigente) { apro[x.archivo].huella = huella(x.doc); cambio = true; }
    }
    if (cambio) escribirJson(APROBACIONES, apro);
    escribirJson(`casos/${archivo}`, doc);
  },
  feature: ({ historias, nombre }) => { nombrar([].concat(historias ?? []).map(String), nombre, 'persona'); },
  reutilizar: ({ archivo, id, existente }) => { conCasos(archivo); reutilizar(`casos/${archivo}`, String(existente), String(id)); },
  quitarCaso: ({ archivo, id }) => {
    const doc = conCasos(archivo), queda = doc.casos.filter((x) => x.id !== id);
    if (queda.length === doc.casos.length) fallar('No existe ese caso');
    if (!queda.length) fallar('Es el único caso de la historia. Pídele al agente que lo cambie.');
    escribirJson(`casos/${archivo}`, { ...doc, casos: queda });
  },
  conforme: ({ dir }) => {
    const e = ejecuciones().find((x) => x.dir === dir) ?? fallar('No existe esa corrida');
    if (e.resumen.Untested) fallar(`${e.resumen.Untested === 1 ? 'Falta 1 caso' : `Faltan ${e.resumen.Untested} casos`} por probar`);
    escribirJson(`ejecuciones/${dir}/revision.json`, { huella: huellaRes(e), fecha: new Date().toISOString() });
    if (chat.historia === e.historia) chat.agregar({ tipo: 'nota', texto: 'Diste el visto bueno a los resultados.' });
  },
  probarJira: async () => { try { return { ok: true, texto: `Conectado como ${await jira.quienSoy()}` }; } catch (e) { return { ok: false, texto: e.message }; } },
  responder: (b) => chat.responder(b),
  detener: () => chat.detener(),
  nueva: () => chat.nueva(),
  abrir: ({ id }) => chat.abrir(String(id)),
  perfil: ({ nombre, cargo, foto }) => {
    const limpio = (v, campo) => { const t = String(v ?? '').replace(/\s+/g, ' ').trim(); if (!t) fallar(`Escribe tu ${campo}`); if (t.length > 60) fallar(`El ${campo} es demasiado largo`); return t; };
    const ficha = { nombre: limpio(nombre, 'nombre'), cargo: limpio(cargo, 'cargo') };
    if (typeof foto === 'string') {
      const b = Buffer.from(foto, 'base64');
      if (b.length > 1e6 || b[0] !== 0xff || b[1] !== 0xd8) fallar('La foto no es válida');
      fs.mkdirSync(path.dirname(ruta(FOTO)), { recursive: true }); fs.writeFileSync(ruta(FOTO), b);
    } else if (foto === null) fs.rmSync(ruta(FOTO), { force: true });
    escribirJson(FICHA, ficha);
  },
  configurar: (b) => guardarConfig(b),
  categorias: (b) => guardarArbol(b),
  clasificar: ({ id, modulos, clientes }) => {
    if (!casos().some((d) => d.casos.some((c) => c.id === id))) fallar('No existe ese caso');
    asignar(id, { modulos: [].concat(modulos ?? []), clientes: [].concat(clientes ?? []) }, 'persona', perfil().nombre);
  },
  aprobar: ({ archivo, ejecutar }) => {
    if (!listar('casos', /^[^.].*\.json$/i).includes(archivo)) fallar('No existe ese archivo de casos');
    const doc = leerJson(`casos/${archivo}`);
    if (validar(doc).length) fallar('Los casos tienen problemas por corregir');
    ubicar(doc.historia);
    escribirJson(APROBACIONES, { ...(existe(APROBACIONES) ? leerJson(APROBACIONES) : {}), [archivo]: { huella: huella(doc), fecha: new Date().toISOString() } });
    chat.enviar(`Aprobé ${doc.casos.length === 1 ? 'el caso' : `los ${doc.casos.length} casos`} de ${doc.historia}. ${ejecutar === false ? 'Regístralos en TestRail, pero todavía no los ejecutes: la historia sigue en desarrollo.' : 'Regístralos en TestRail y ejecútalos.'}`);
  },
  probarBase: ({ nombre }) => { if (!Object.hasOwn(config().baseDatos.conexiones, nombre)) fallar('No existe esa conexión'); return correr('db.mjs', '--probar', '--base', nombre); },
  plantilla: ({ nombre, contenido }) => {
    const n = path.basename(String(nombre)).replace(/[^\p{L}\p{N} ._()-]/gu, '_');
    if (!/^[^.].*\.(docx|xlsx|pdf)$/i.test(n)) fallar('La plantilla debe ser Word, Excel o PDF');
    if (existe(`plantillas/${n}`)) fallar(`Ya existe "${n}". Cambia el nombre del archivo para no reemplazarla.`);
    fs.writeFileSync(ruta('plantillas', n), Buffer.from(String(contenido), 'base64'));
  },
  pdf: async (b) => { await aPdf(wordDe(b)); },
  documento: ({ plantilla, dir }) => {
    if (!ejecuciones().some((e) => e.dir === dir)) fallar('Elige una corrida');
    if (!listar('plantillas', /\.docx$/i).includes(plantilla)) fallar('Elige una plantilla de Word');
    return correr('documento.mjs', `plantillas/${plantilla}`, '--ejecucion', dir);
  },
};

const TIPOS = { '.html': 'text/html; charset=utf-8', '.js': 'text/javascript; charset=utf-8', '.css': 'text/css; charset=utf-8', '.png': 'image/png', '.jpg': 'image/jpeg', '.jpeg': 'image/jpeg', '.woff2': 'font/woff2' };
const SEGURIDAD = { 'X-Content-Type-Options': 'nosniff', 'Referrer-Policy': 'no-referrer', 'Cache-Control': 'no-store', 'Content-Security-Policy': "default-src 'none'; script-src 'self'; style-src 'self'; img-src 'self'; connect-src 'self'; font-src 'self'; frame-src 'self'; object-src 'self'; form-action 'none'; frame-ancestors 'none'; base-uri 'none'" };
const ESTATICOS = { '/': 'index.html', '/app.js': 'app.js', '/vista.js': 'vista.js', '/estilo.css': 'estilo.css', '/fuentes/source-sans-3.woff2': 'fuentes/source-sans-3.woff2' };
const LIBRERIAS = { '/lib/docx-preview.js': () => ruta('scripts/lib/docx-preview.min.js'), '/lib/jszip.js': () => createRequire(import.meta.url).resolve('jszip/dist/jszip.min.js') };
// La vista previa dibuja el Word con sus propios estilos: va en un marco aparte, sin acceso a internet.
const CSP_VISTA = "default-src 'none'; script-src 'self'; style-src 'unsafe-inline'; img-src data: blob:; font-src data: blob:; connect-src 'self'; frame-ancestors 'self'; base-uri 'none'; form-action 'none'";
const VISTA = '<!doctype html><html lang="es"><meta charset="utf-8"><title>Vista previa</title><style>body{margin:0;background:#f1f5fa;font:17px "Segoe UI",sans-serif;color:#586174}#hoja>section{background:#fff!important;margin:22px auto!important;box-shadow:0 2px 14px rgb(38 82 120/.16)}#aviso{padding:60px;text-align:center}</style><div id="hoja"></div><p id="aviso">Abriendo el documento</p><script src="/lib/jszip.js"></script><script src="/lib/docx-preview.js"></script><script src="/vista.js"></script></html>';
const HOSTS = new Set([`127.0.0.1:${PUERTO}`, `localhost:${PUERTO}`]);

async function cuerpo(req) {
  const partes = []; let total = 0;
  for await (const p of req) { total += p.length; if (total > 30e6) fallar('El archivo es demasiado grande (máximo 20 MB)'); partes.push(p); }
  return JSON.parse(Buffer.concat(partes).toString('utf8') || '{}');
}

const servidor = http.createServer(async (req, res) => {
  const json = (c, d) => { res.writeHead(c, { ...SEGURIDAD, 'Content-Type': 'application/json; charset=utf-8' }); res.end(JSON.stringify(d)); };
  try {
    // Impide que otra página abierta en el navegador le dé órdenes al agente.
    if (!HOSTS.has(req.headers.host)) return json(403, { error: 'Host no permitido' });
    const sitio = req.headers['sec-fetch-site'];
    const u = new URL(req.url, `http://${req.headers.host}`);
    if (sitio && !['same-origin', 'none'].includes(sitio) && !(u.pathname === '/' && req.method === 'GET')) return json(403, { error: 'Origen no permitido' });

    if (req.method === 'GET') {
      if (ESTATICOS[u.pathname]) {
        const f = ESTATICOS[u.pathname];
        res.writeHead(200, { ...SEGURIDAD, 'Content-Type': TIPOS[path.extname(f)] });
        return res.end(fs.readFileSync(ruta('web', f)));
      }
      if (u.pathname === '/foto' && existe(FOTO)) { res.writeHead(200, { ...SEGURIDAD, 'Content-Type': 'image/jpeg' }); return res.end(fs.readFileSync(ruta(FOTO))); }
      if (u.pathname === '/logo') { // opcional: web/logo.png
        if (!existe('web/logo.png')) { res.writeHead(204, SEGURIDAD); return res.end(); }
        res.writeHead(200, { ...SEGURIDAD, 'Content-Type': 'image/png' });
        return res.end(fs.readFileSync(ruta('web/logo.png')));
      }
      if (u.pathname === '/favicon.ico') { res.writeHead(204, SEGURIDAD); return res.end(); }
      if (u.pathname === '/api/estado') return json(200, { chat: chat.foto(), datos: datos(), cuenta: verCuenta(), perfil: perfil(), historial: Conversacion.lista() });
      if (u.pathname === '/api/eventos') {
        res.writeHead(200, { ...SEGURIDAD, 'Content-Type': 'text/event-stream' });
        res.write(': listo\n\n');
        clientes.add(res);
        return req.on('close', () => clientes.delete(res));
      }
      if (LIBRERIAS[u.pathname]) { res.writeHead(200, { ...SEGURIDAD, 'Content-Type': TIPOS['.js'] }); return res.end(fs.readFileSync(LIBRERIAS[u.pathname]())); }
      if (u.pathname === '/vista') { res.writeHead(200, { ...SEGURIDAD, 'Content-Security-Policy': CSP_VISTA, 'Content-Type': TIPOS['.html'] }); return res.end(VISTA); }
      if (u.pathname === '/word') {
        const w = wordDe({ dir: u.searchParams.get('dir'), documento: u.searchParams.get('documento') });
        res.writeHead(200, { ...SEGURIDAD, 'Content-Type': 'application/octet-stream' });
        return fs.createReadStream(w).pipe(res);
      }
      if (u.pathname === '/captura') {
        if (!chat.captura) return json(404, { error: 'Todavía no hay captura' });
        res.writeHead(200, { ...SEGURIDAD, 'Content-Type': chat.captura.tipo });
        return res.end(chat.captura.datos);
      }
      if (u.pathname === '/api/historias') return json(200, jira.conectado() ? { conectado: true, lista: await jira.pendientes() } : { conectado: false, lista: [] });
      if (u.pathname === '/pdf') {
        const pdf = await aPdf(wordDe({ dir: u.searchParams.get('dir'), documento: u.searchParams.get('documento') }));
        res.writeHead(200, { 'X-Content-Type-Options': 'nosniff', 'Cache-Control': 'no-store', 'Content-Security-Policy': "frame-ancestors 'self'", 'Content-Type': 'application/pdf', 'Content-Disposition': `${u.searchParams.has('descargar') ? 'attachment' : 'inline'}; filename="documento.pdf"; filename*=UTF-8''${encodeURIComponent(path.basename(pdf)).replace(/['()]/g, escape)}` });
        return fs.createReadStream(pdf).pipe(res);
      }
      if (u.pathname === '/archivo') {
        const abs = path.resolve(ruta('ejecuciones'), u.searchParams.get('ruta') ?? '');
        const ext = path.extname(abs).toLowerCase();
        if (!abs.startsWith(ruta('ejecuciones') + path.sep) || !fs.existsSync(abs) || !fs.statSync(abs).isFile()) return json(404, { error: 'No existe el archivo' });
        res.writeHead(200, { ...SEGURIDAD, 'Content-Type': TIPOS[ext]?.startsWith('image/') ? TIPOS[ext] : 'application/octet-stream', ...(TIPOS[ext]?.startsWith('image/') ? {} : { 'Content-Disposition': `attachment; filename*=UTF-8''${encodeURIComponent(path.basename(abs))}` }) });
        return fs.createReadStream(abs).pipe(res);
      }
    }
    const accion = /^\/api\/(\w+)$/.exec(u.pathname)?.[1];
    if (req.method === 'POST' && Object.hasOwn(acciones, accion ?? '')) {
      if (!HOSTS.has((req.headers.origin ?? '').replace(/^http:\/\//, '')) || !/^application\/json/.test(req.headers['content-type'] ?? '')) return json(403, { error: 'Origen no permitido' });
      const r = await acciones[accion](await cuerpo(req));
      return json(200, r ?? { ok: true });
    }
    json(404, { error: 'No existe' });
  } catch (e) {
    if (!(e instanceof ErrorQA)) console.error(e);
    if (!res.headersSent) json(400, { error: e.message }); else res.end();
  }
});

// Avisa a la pantalla cuando el agente cambia casos, resultados o reglas.
let ultima = '';
setInterval(() => {
  if (!clientes.size) return;
  try { const f = createHash('sha1').update(JSON.stringify(datos())).digest('hex'); if (f !== ultima) difundir({ tipo: 'datos' }); ultima = f; } catch { /* un archivo a medio escribir: se revisa en la próxima vuelta */ }
}, 1500);
setInterval(() => clientes.forEach((r) => r.write(': sigo aquí\n\n')), 25000);

servidor.on('error', (e) => {
  console.error(e.code === 'EADDRINUSE' ? `La app ya está abierta, o algo más usa el puerto ${PUERTO}. Prueba http://localhost:${PUERTO}` : e.message);
  process.exit(1);
});
servidor.listen(PUERTO, '127.0.0.1', () => {
  const url = `http://localhost:${PUERTO}`;
  console.log(`\nAgente de QA listo en ${url}\nDeja esta ventana abierta mientras lo uses. Para cerrarlo, presiona Ctrl+C.\n`);
  if (process.env.QA_SIN_ABRIR) return;
  const [cmd, args] = process.platform === 'win32' ? ['cmd', ['/c', 'start', '', url]] : process.platform === 'darwin' ? ['open', [url]] : ['xdg-open', [url]];
  spawn(cmd, args, { stdio: 'ignore', detached: true }).on('error', () => {}).unref();
});
for (const s of ['SIGINT', 'SIGTERM']) process.on(s, () => { chat.cerrar(); process.exit(0); });
