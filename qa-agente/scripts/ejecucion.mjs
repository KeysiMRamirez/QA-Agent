// npm run ejecucion -- iniciar casos/PROJ-1234.json --ambiente QA --version 1.2.3
// npm run ejecucion -- iniciar casos/PROJ-1234.json --ambiente QA --solo PROJ-1234-02,PROJ-1234-05   (vuelve a correr algunos)
// npm run ejecucion -- iniciar --feature "Cupones de descuento" --ambiente QA [--historia PROJ-1234]   (todos los casos del feature, de cualquier historia)
// npm run ejecucion -- repetir PROJ-1234 --solo PROJ-1234-02   (repite casos dentro de su última corrida y conserva el intento anterior)
// npm run ejecucion -- base PROJ-1234 oracle   (base de datos usada en su última corrida)
// npm run ejecucion -- registrar PROJ-1234-01 --estado Passed --comentario "..." --evidencia ruta.png
// npm run ejecucion -- sincronizado PROJ-1234-01
// npm run ejecucion -- estado
import fs from 'node:fs';
import path from 'node:path';
import { config, leerJson, escribirJson, fallar, principal, esDirecto, ruta, RAIZ } from './comun.mjs';
import { cargarCasos, huella, APROBACIONES } from './casos.mjs';
import { documentos, featureDe, indice, llave } from './features.mjs';

export const ESTADOS = ['Passed', 'Failed', 'Blocked', 'Retest'];
const PUNTERO = 'ejecuciones/.actual';

export function actual(elegida) {
  if (!elegida && !fs.existsSync(ruta(PUNTERO))) fallar('No hay una ejecución iniciada. Usa "ejecucion iniciar".');
  const dir = elegida ? `ejecuciones/${path.basename(elegida)}` : fs.readFileSync(ruta(PUNTERO), 'utf8').trim();
  return { dir, archivo: `${dir}/resultados.json`, datos: leerJson(`${dir}/resultados.json`) };
}
/** Conexión de base de datos con la que se probó. Si solo hay una configurada, es esa. */
function baseUsada(v) {
  const n = Object.keys(config().baseDatos?.conexiones ?? {});
  if (typeof v !== 'string') return n.length === 1 ? n[0] : '';
  return n.find((x) => x.toLowerCase() === v.toLowerCase()) ?? fallar(`No existe la conexión "${v}". Disponibles: ${n.join(', ')}`);
}
/** Casos aprobados de un feature, sin repetir, aunque vengan de varias historias. */
function delFeature(nombre, historia) {
  const apro = fs.existsSync(ruta(APROBACIONES)) ? leerJson(APROBACIONES) : {}, docs = documentos(), listos = docs.filter((d) => apro[d.archivo]?.huella === huella(d.doc));
  const xs = [...indice(listos).values()].filter((x) => llave(featureDe(x.caso.id, x.doc, docs)) === llave(nombre));
  if (!xs.length) fallar(`No hay casos aprobados en el feature "${nombre}". Consulta los nombres con: npm run casos -- features`);
  const fecha = (x) => apro[x.archivo]?.fecha ?? '', base = xs.reduce((a, b) => (fecha(b) > fecha(a) ? b : a));
  return { arg: `casos/${base.archivo}`, doc: { historia: historia ?? base.doc.historia, titulo: featureDe(base.caso.id, base.doc, docs), casos: xs.map((x) => x.caso) } };
}
export function resumen(d) {
  const r = { total: d.resultados.length, Passed: 0, Failed: 0, Blocked: 0, Retest: 0, Untested: 0 };
  d.resultados.forEach((x) => r[x.estado]++);
  return r;
}

if (esDirecto(import.meta)) principal((o) => {
  const [accion, arg] = o._;
  const ahora = new Date().toISOString();
  if (accion === 'iniciar') {
    if (!arg && typeof o.feature !== 'string') fallar('Indica el archivo de casos, o --feature con el nombre del feature');
    if (typeof o.historia === 'string' && !/^[A-Z][A-Z0-9_]*-\d+$/.test(o.historia)) fallar('--historia debe ser una clave, como PROJ-1234');
    if (typeof o.ambiente !== 'string') fallar('Indica --ambiente');
    const f = arg ? null : delFeature(o.feature, typeof o.historia === 'string' ? o.historia : null), doc = f ? f.doc : cargarCasos(arg);
    if (typeof o.solo === 'string') {
      const pedidos = o.solo.split(',').map((x) => x.trim()).filter(Boolean), falta = pedidos.find((x) => !doc.casos.some((c) => c.id === x));
      if (falta) fallar(`No existe el caso ${falta}`);
      doc.casos = doc.casos.filter((c) => pedidos.includes(c.id));
    }
    const base = baseUsada(o.base);
    let dir = `ejecuciones/${ahora.slice(0, 19).replace(/[:T]/g, '-')}_${doc.historia.replace(/[^\w-]/g, '_')}`;
    if (fs.existsSync(ruta(dir))) dir += `_${ahora.slice(20, 23)}`;
    fs.mkdirSync(ruta(dir, 'evidencias'), { recursive: true });
    escribirJson(`${dir}/resultados.json`, {
      historia: doc.historia, tituloHistoria: doc.titulo ?? '', archivoCasos: f ? f.arg : arg, ambiente: o.ambiente,
      version: typeof o.version === 'string' ? o.version : '', base, inicio: ahora, testrailRunId: null,
      resultados: doc.casos.map((c) => ({ id: c.id, titulo: c.titulo, testrailCaseId: c.testrailCaseId ?? null, estado: 'Untested', comentario: '', evidencias: [], historial: [], sincronizado: false })),
    });
    fs.writeFileSync(ruta(PUNTERO), dir);
    return console.log(`Ejecución iniciada en ${dir} con ${doc.casos.length} casos${base ? `, base de datos ${base}` : '. AVISO: falta la base de datos usada. Indícala con: npm run ejecucion -- base <historia> <conexión>'}`);
  }
  if (accion === 'base') {
    if (!arg || !o._[2]) fallar('Uso: ejecucion base PROJ-1234 oracle');
    const base = baseUsada(o._[2]), dir = fs.readdirSync(ruta('ejecuciones')).filter((d) => /^\d{4}-/.test(d)).sort().reverse().find((d) => d === arg || leerJson(`ejecuciones/${d}/resultados.json`).historia === arg) ?? fallar(`${arg} no tiene ninguna corrida`);
    escribirJson(`ejecuciones/${dir}/resultados.json`, { ...leerJson(`ejecuciones/${dir}/resultados.json`), base });
    return console.log(`Base de datos de ${dir}: ${base}`);
  }
  if (accion === 'repetir') {
    const pedidos = String(o.solo ?? '').split(',').map((x) => x.trim()).filter((x) => x && x !== 'true');
    if (!arg || !pedidos.length) fallar('Uso: ejecucion repetir PROJ-1234 --solo PROJ-1234-02');
    const suyas = fs.readdirSync(ruta('ejecuciones')).filter((d) => /^\d{4}-/.test(d)).sort().reverse().filter((d) => d === arg || leerJson(`ejecuciones/${d}/resultados.json`).historia === arg);
    if (!suyas.length) fallar(`${arg} no tiene ninguna corrida. Usa "ejecucion iniciar".`);
    const dir = suyas.find((d) => { const ids = leerJson(`ejecuciones/${d}/resultados.json`).resultados.map((r) => r.id); return pedidos.every((p) => ids.includes(p)); }) ?? suyas[0];
    const f = `ejecuciones/${dir}/resultados.json`, datos = leerJson(f), falta = pedidos.find((x) => !datos.resultados.some((r) => r.id === x));
    if (falta) fallar(`El caso ${falta} no está en la última corrida de ${datos.historia}`);
    for (const r of datos.resultados) if (pedidos.includes(r.id)) Object.assign(r, { estado: 'Untested', comentario: '', evidencias: [], sincronizado: false });
    escribirJson(f, datos);
    fs.writeFileSync(ruta(PUNTERO), `ejecuciones/${dir}`);
    return console.log(`Listo para repetir ${pedidos.join(', ')} en ejecuciones/${dir}${datos.testrailRunId ? `, test run R${datos.testrailRunId}` : ''}. El intento anterior queda en el historial.`);
  }
  const { dir, archivo, datos } = actual();
  if (accion === 'estado') {
    const pend = datos.resultados.filter((r) => r.estado !== 'Untested' && !r.sincronizado).map((r) => r.id);
    return console.log(JSON.stringify({ dir, historia: datos.historia, testrailRunId: datos.testrailRunId, ...resumen(datos), pendientesDeTestRail: pend, sinProbar: datos.resultados.filter((r) => r.estado === 'Untested').map((r) => r.id) }, null, 2));
  }
  if (accion === 'run') {
    if (!/^\d+$/.test(arg ?? '')) fallar('Indica el número del test run de TestRail');
    datos.testrailRunId = Number(arg);
    escribirJson(archivo, datos);
    return console.log(`Test run R${arg} asociado`);
  }
  const r = datos.resultados.find((x) => x.id === arg) ?? fallar(`El caso ${arg} no está en esta ejecución`);
  if (accion === 'sincronizado') {
    if (r.estado === 'Untested') fallar(`${arg} todavía no tiene resultado`);
    r.sincronizado = true;
    escribirJson(archivo, datos);
    return console.log(`${arg} marcado como cargado en TestRail`);
  }
  if (accion !== 'registrar') fallar('Uso: ejecucion iniciar|repetir|base|registrar|run|sincronizado|estado');
  if (!ESTADOS.includes(o.estado)) fallar(`--estado debe ser ${ESTADOS.join(', ')}`);
  if (typeof o.comentario !== 'string') fallar('Indica --comentario con lo que se observó');
  const origen = [].concat(o.evidencia ?? []).filter((x) => typeof x === 'string');
  if (['Passed', 'Failed'].includes(o.estado) && !origen.length) fallar(`Un caso ${o.estado} necesita al menos una --evidencia`);
  const nIntento = r.historial.length + 1;
  const evidencias = origen.map((f, i) => {
    const abs = path.resolve(RAIZ, f);
    if (!fs.existsSync(abs) || !fs.statSync(abs).size) fallar(`La evidencia ${f} no existe o está vacía`);
    const destino = `evidencias/${r.id}_i${nIntento}_${i + 1}${path.extname(abs).toLowerCase()}`;
    fs.copyFileSync(abs, ruta(dir, destino));
    return destino;
  });
  const intento = { estado: o.estado, comentario: o.comentario, evidencias, fecha: ahora, ...((typeof o.base === 'string' || r.base) && { base: typeof o.base === 'string' ? baseUsada(o.base) : r.base }) };
  r.historial.push(intento);
  Object.assign(r, intento, { sincronizado: false });
  escribirJson(archivo, datos);
  console.log(`${r.id}: ${r.estado}. Falta cargarlo en TestRail.`);
});
