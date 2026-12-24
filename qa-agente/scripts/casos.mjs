// npm run casos -- validar casos/PROJ-1234.json
// npm run casos -- pendientes | historia PROJ-1234   (leen Jira; no lo cambian)
// npm run casos -- features | buscar "palabras" | feature PROJ-1234 "Nombre" | reusar casos/PROJ-1234.json PROJ-1000-02   (ver scripts/features.mjs)
// npm run casos -- categorias | categoria | clasificar   (ver scripts/categorias.mjs)
// npm run casos -- numero casos/PROJ-1234.json PROJ-1234-01 C5678   (número que le dio TestRail)
import fs from 'node:fs';
import { createHash } from 'node:crypto';
import { agregar, asignar, texto } from './categorias.mjs';
import { pendientes, historia } from './jira.mjs';
import { nombrar, textoFeatures, buscarCasos, reutilizar, repetidos, documentos } from './features.mjs';
import { leerJson, escribirJson, fallar, reClave, principal, esDirecto, ruta } from './comun.mjs';

const PRIORIDADES = ['Critical', 'High', 'Medium', 'Low'];
const METODOS = ['web', 'api', 'bd', 'exploratorio'];

export function validar(doc) {
  const e = [];
  if (!doc.historia) e.push('falta "historia"');
  if (!Array.isArray(doc.casos) || !doc.casos.length) e.push('no hay casos');
  const ids = new Set();
  for (const c of doc.casos ?? []) {
    const q = c.id ?? '(sin id)';
    if (!/^[A-Za-z0-9_-]+$/.test(c.id ?? '')) e.push(`${q}: id inválido (solo letras, números, - y _)`);
    if (ids.has(c.id)) e.push(`${q}: id repetido`);
    ids.add(c.id);
    if (!c.titulo) e.push(`${q}: falta titulo`);
    if (!c.seccion) e.push(`${q}: falta seccion`);
    if (!c.regla) e.push(`${q}: falta regla (criterio de aceptación o respuesta que lo sustenta)`);
    if (!PRIORIDADES.includes(c.prioridad)) e.push(`${q}: prioridad debe ser ${PRIORIDADES.join(', ')}`);
    if (!Array.isArray(c.metodos) || !c.metodos.length || c.metodos.some((m) => !METODOS.includes(m))) e.push(`${q}: metodos debe usar ${METODOS.join(', ')}`);
    if (!c.pasos?.length) e.push(`${q}: no tiene pasos`);
    (c.pasos ?? []).forEach((p, i) => { if (!p.accion || !p.esperado) e.push(`${q}: el paso ${i + 1} necesita accion y esperado`); });
  }
  return e;
}
export function cargarCasos(p) {
  const doc = leerJson(p);
  const e = validar(doc);
  if (e.length) fallar(`${p} tiene problemas:\n- ${e.join('\n- ')}`);
  return doc;
}

/** Identifica el contenido de los casos, sin el número que les asigna TestRail. */
export const huella = (doc) => createHash('sha256').update(JSON.stringify(doc.casos.map(({ testrailCaseId, ...c }) => c))).digest('hex');
export const APROBACIONES = 'casos/.aprobaciones.json';
/** Hay al menos un archivo de casos aprobado por la persona y sin cambios desde entonces. */
export function hayAprobados() {
  if (!fs.existsSync(ruta(APROBACIONES))) return false;
  return Object.entries(leerJson(APROBACIONES)).some(([f, a]) => { try { return a.huella === huella(leerJson(`casos/${f}`)); } catch { return false; } });
}

if (esDirecto(import.meta)) principal(async (o) => {
  const [accion, archivo, id, numero] = o._;
  if (accion === 'historia') return console.log(await historia(archivo));
  if (accion === 'pendientes') return console.log((await pendientes()).map((h) => `${h.clave} [${h.estado}] ${h.titulo}${h.lista ? '' : ' (todavía en desarrollo)'}`).join('\n') || 'No hay historias pendientes');
  if (accion === 'validar' && archivo) {
    const doc = cargarCasos(archivo);
    console.log(`OK: ${doc.casos.length} casos válidos`);
    for (const [k, l] of Object.entries(repetidos(doc))) console.log(`AVISO: ${k} se parece a ${l.map((x) => `${x.id}${x.testrail ? ` (C${x.testrail})` : ''}: ${x.titulo}`).join(' | ')}. Si comprueba lo mismo, reutilízalo: npm run casos -- reusar ${archivo} ${l[0].id} --en-lugar-de ${k}`);
    for (const c of doc.casos) if (reClave().test(`${c.titulo} ${c.seccion}`)) console.log(`AVISO: ${c.id} tiene una clave de Jira en el título o la sección. Nómbralos por lo que prueban.`);
    return;
  }
  if (accion === 'features') return console.log(textoFeatures());
  if (accion === 'buscar' && archivo) return console.log(buscarCasos(archivo));
  if (accion === 'feature' && archivo) return console.log(`${archivo} pertenece a "${nombrar([archivo], id, 'agente')}"`);
  if (accion === 'reusar' && archivo && id) {
    if (!/^casos\/[A-Za-z0-9_-]+\.json$/.test(archivo)) fallar('Indica el archivo de la historia: casos/PROJ-1234.json');
    const c = reutilizar(archivo, id, typeof o['en-lugar-de'] === 'string' ? o['en-lugar-de'] : null);
    return console.log(`${archivo} usa ${c.id}${c.testrailCaseId ? `, que ya es C${c.testrailCaseId} en TestRail` : ''}`);
  }
  if (accion === 'numero' && archivo && id && /^C?\d+$/i.test(numero ?? '')) {
    const doc = cargarCasos(archivo);
    const c = doc.casos.find((x) => x.id === id) ?? fallar(`No existe el caso ${id}`);
    c.testrailCaseId = Number(String(numero).replace(/^C/i, ''));
    escribirJson(archivo, doc);
    // El mismo caso puede estar en varias historias
    for (const x of documentos()) { const otro = x.doc.casos.find((y) => y.id === id && y.testrailCaseId !== c.testrailCaseId); if (otro) { otro.testrailCaseId = c.testrailCaseId; escribirJson(`casos/${x.archivo}`, x.doc); } }
    return console.log(`${id} quedó asociado a C${c.testrailCaseId}`);
  }
  if (accion === 'categorias') return console.log(texto());
  if (accion === 'categoria') return console.log(`Categoría creada: ${agregar(archivo, id, o.dentro, o.fuente)}`);
  if (accion === 'clasificar' && archivo) {
    if (!/^[A-Za-z0-9_-]+$/.test(archivo)) fallar('Indica el id del caso');
    const l = (v) => (typeof v === 'string' ? v.split(',').map((x) => x.trim()).filter(Boolean) : []);
    asignar(archivo, { modulos: l(o.modulos), clientes: l(o.clientes) }, 'agente');
    return console.log(`${archivo} clasificado`);
  }
  fallar('Uso: casos pendientes | historia PROJ-1234 | validar <archivo.json> | numero <archivo.json> <id> <C123> | features | buscar "palabras" | feature PROJ-1234 "Nombre" | reusar <archivo.json> <id existente> [--en-lugar-de id] | categorias | categoria modulos|clientes "Nombre" [--dentro id] --fuente PROJ-1234 | clasificar <id> --modulos a,b --clientes c,d');
});
