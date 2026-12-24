// Feature al que pertenece cada historia, y búsqueda de casos que ya existen para no duplicarlos.
import fs from 'node:fs';
import { leerJson, escribirJson, fallar, reClave, ruta } from './comun.mjs';

const ARCHIVO = 'conocimiento/features.json';
export const llave = (s) => String(s ?? '').normalize('NFD').replace(/[\u0300-\u036f]/g, '').toLowerCase().replace(/[^a-z0-9]+/g, ' ').trim();
export const features = () => (fs.existsSync(ruta(ARCHIVO)) ? leerJson(ARCHIVO) : {});
/** Todos los archivos de casos que se pueden leer. */
export const documentos = () => (fs.existsSync(ruta('casos')) ? fs.readdirSync(ruta('casos')) : []).filter((f) => /^[^.].*\.json$/i.test(f)).flatMap((archivo) => { try { const doc = leerJson(`casos/${archivo}`); return Array.isArray(doc.casos) ? [{ archivo, doc }] : []; } catch { return []; } });
/** El id de un caso dice en qué historia nació: PROJ-1234-01 nació en PROJ-1234. */
export const origen = (id) => /^(.+)-\d+$/.exec(id ?? '')?.[1] ?? '';
export function featureDe(id, doc, docs = documentos(), f = features()) {
  const nacio = docs.find((d) => d.doc.historia === origen(id))?.doc ?? doc;
  return f[nacio?.historia]?.nombre || nacio?.titulo || nacio?.historia || '';
}

/** Pone el nombre del feature a una o más historias. Lo que corrigió la persona manda. */
export function nombrar(historias, nombre, por) {
  nombre = String(nombre ?? '').replace(/\s+/g, ' ').trim();
  if (!nombre || nombre.length > 80) fallar('Escribe un nombre de hasta 80 letras');
  if (reClave().test(nombre)) fallar('El feature se nombra por lo que hace, sin la clave de Jira');
  const f = features(), ya = Object.values(f).find((x) => llave(x.nombre) === llave(nombre));
  for (const h of historias) {
    if (!/^[A-Z][A-Z0-9_]*-\d+$/.test(h)) fallar(`${h} no es una historia válida`);
    if (por === 'agente' && f[h]?.por === 'persona') fallar(`La persona ya eligió el feature de ${h}: "${f[h].nombre}". No lo cambies.`);
  }
  // Al corregir solo mayúsculas o tildes cambia el nombre para todos
  const final = por === 'persona' ? nombre : ya?.nombre ?? nombre;
  for (const x of Object.values(f)) if (llave(x.nombre) === llave(final)) x.nombre = final;
  for (const h of historias) f[h] = { nombre: final, por };
  escribirJson(ARCHIVO, f);
  return final;
}

const VACIAS = new Set('a al ante con cuando de del el en es la las lo los o para por que se si su sus un una y'.split(' '));
const palabras = (s) => new Set(llave(s).split(' ').filter((p) => p && !VACIAS.has(p)));
const iguales = (a, b) => a.size === b.size && [...a].every((x) => b.has(x));
const clave = (s, re) => new Set([...s].filter((p) => re.test(p)));
/** 1 si dicen lo mismo. 0 si cambia un número o una negación: score 94 y score 95 son casos distintos. */
export function parecido(a, b) {
  const x = palabras(a), y = palabras(b);
  if (!x.size || !y.size || !iguales(clave(x, /\d/), clave(y, /\d/)) || !iguales(clave(x, /^(no|sin|nunca|ni)$/), clave(y, /^(no|sin|nunca|ni)$/))) return 0;
  if ([...x].some((p) => y.has(`des${p}`) || y.has(`in${p}`)) || [...y].some((p) => x.has(`des${p}`) || x.has(`in${p}`))) return 0; // actualizado y desactualizado
  const comunes = [...x].filter((p) => y.has(p)).length;
  return comunes / (x.size + y.size - comunes);
}
/** Casos únicos, con las historias donde se usan. */
export function indice(docs = documentos()) {
  const m = new Map();
  for (const { archivo, doc } of docs) for (const c of doc.casos) {
    const ya = m.get(c.id), nacio = doc.historia === origen(c.id);
    if (!ya) m.set(c.id, { caso: c, archivo, doc, historias: [doc.historia] });
    else { ya.historias.push(doc.historia); if (nacio) Object.assign(ya, { caso: c, archivo, doc }); }
  }
  return m;
}
/** Casos de otras historias que se parecen a los nuevos de este archivo. */
export function repetidos(doc, idx = indice()) {
  const r = {};
  for (const c of doc.casos) {
    if (origen(c.id) !== doc.historia) continue; // ya es uno reutilizado
    const l = [...idx.values()].filter((x) => x.caso.id !== c.id && x.doc.historia !== doc.historia && origen(x.caso.id) !== doc.historia).map((x) => ({ id: x.caso.id, titulo: x.caso.titulo, testrail: x.caso.testrailCaseId ?? null, igual: parecido(c.titulo, x.caso.titulo) })).filter((x) => x.igual >= 0.65).sort((a, b) => b.igual - a.igual).slice(0, 2);
    if (l.length) r[c.id] = l;
  }
  return r;
}
/** Usa en este archivo un caso que ya existe, con su mismo id y su mismo número de TestRail. */
export function reutilizar(archivo, existente, enLugarDe) {
  const x = indice().get(existente) ?? fallar(`No existe el caso ${existente}`);
  const doc = fs.existsSync(ruta(archivo)) ? leerJson(archivo) : { historia: /([A-Z][A-Z0-9_]*-\d+)\.json$/i.exec(archivo)?.[1] ?? fallar('El archivo debe llamarse como la historia: casos/PROJ-1234.json'), titulo: '', casos: [] };
  if (doc.casos.some((c) => c.id === existente)) fallar(`${existente} ya está en ${archivo}`);
  const i = enLugarDe ? doc.casos.findIndex((c) => c.id === enLugarDe) : -1;
  if (enLugarDe && i < 0) fallar(`No existe el caso ${enLugarDe}`);
  if (i >= 0) doc.casos.splice(i, 1, x.caso); else doc.casos.push(x.caso);
  escribirJson(archivo, doc);
  return x.caso;
}
export function textoFeatures() {
  const docs = documentos(), g = new Map();
  for (const x of indice(docs).values()) { const n = featureDe(x.caso.id, x.doc, docs); if (!g.has(n)) g.set(n, []); g.get(n).push(x); }
  return [...g].map(([n, l]) => `${n}\n${l.map((x) => `  ${x.caso.id}${x.caso.testrailCaseId ? ` C${x.caso.testrailCaseId}` : ''}: ${x.caso.titulo}`).join('\n')}`).join('\n') || 'Todavía no hay casos';
}
export function buscarCasos(texto) {
  const p = [...palabras(texto)];
  return [...indice().values()].map((x) => { const t = palabras(`${x.caso.titulo} ${x.caso.seccion} ${(x.caso.pasos ?? []).map((s) => `${s.accion} ${s.esperado}`).join(' ')}`); return { x, n: p.filter((w) => t.has(w)).length / (p.length || 1) }; }).filter((y) => y.n >= 0.5).sort((a, b) => b.n - a.n).slice(0, 15)
    .map(({ x }) => `${x.caso.id}${x.caso.testrailCaseId ? ` C${x.caso.testrailCaseId}` : ''} [${featureDe(x.caso.id, x.doc)}]: ${x.caso.titulo}`).join('\n') || 'No hay casos parecidos en la app. Busca también en TestRail.';
}
