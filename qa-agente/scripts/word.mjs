// Lee la estructura de un Word y coloca las marcas en una copia, sin tocar el original.
import fs from 'node:fs';
import path from 'node:path';
import { createRequire } from 'node:module';
import { fallar, leerJson, reClave, RAIZ } from './comun.mjs';

const require = createRequire(import.meta.url);
const JSZip = require('jszip');

/* XML mínimo: conserva cada etiqueta tal como estaba escrita. */
function leerXml(x) {
  const raiz = { hijos: [] }, pila = [raiz];
  for (const m of x.matchAll(/<!--[\s\S]*?-->|<\?[\s\S]*?\?>|<\/([\w:.-]+)\s*>|<([\w:.-]+)((?:[^<>"']|"[^"]*"|'[^']*')*?)(\/?)>|[^<]+/g)) {
    const actual = pila.at(-1);
    if (m[1]) { if (pila.length < 2 || actual.t !== m[1]) fallar('El archivo Word está dañado'); pila.pop(); }
    else if (m[2]) { const n = { t: m[2], a: m[3], hijos: [], solo: !!m[4] }; actual.hijos.push(n); if (!m[4]) pila.push(n); }
    else actual.hijos.push({ crudo: m[0] });
  }
  return raiz;
}
const escribirXml = (n) => (n.crudo !== undefined ? n.crudo : n.t ? (n.solo && !n.hijos.length ? `<${n.t}${n.a}/>` : `<${n.t}${n.a}>${n.hijos.map(escribirXml).join('')}</${n.t}>`) : n.hijos.map(escribirXml).join(''));
const nodo = (t, hijos = [], a = '') => ({ t, a, hijos, solo: false });
const esc = (s) => s.replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;');
const desesc = (s) => s.replace(/&lt;/g, '<').replace(/&gt;/g, '>').replace(/&quot;/g, '"').replace(/&apos;/g, "'").replace(/&amp;/g, '&');
const textoDe = (n) => (n.crudo !== undefined ? '' : n.t === 'w:t' ? desesc(n.hijos.map((h) => h.crudo ?? '').join('')) : n.t === 'w:tab' ? '\t' : n.t === 'w:br' ? '\n' : /^(w:pPr|w:rPr|mc:Fallback)$/.test(n.t ?? '') ? '' : n.hijos.map(textoDe).join(''));
const copiar = (n) => (n ? structuredClone(n) : null);
const corrida = (texto, rPr) => nodo('w:r', [...(rPr ? [copiar(rPr)] : []), nodo('w:t', [{ crudo: esc(texto) }], ' xml:space="preserve"')]);
const hijo = (n, t) => n.hijos.find((h) => h.t === t);

function recorrer(n, donde, visitar) {
  if (n.t === 'w:p') { visitar(n, donde); return; }
  if (n.t === 'mc:Fallback') return;
  let fila = 0;
  if (n.t === 'w:tbl') { donde = { ...donde, tabla: ++donde.cuenta.tablas }; for (const h of n.hijos) if (h.t === 'w:tr') { fila++; let celda = 0; for (const c of h.hijos) if (c.t === 'w:tc') recorrer(c, { ...donde, fila, celda: ++celda }, visitar); } return; }
  for (const h of n.hijos ?? []) recorrer(h, donde, visitar);
}
async function abrir(p) {
  const abs = path.resolve(RAIZ, p);
  if (!/\.docx$/i.test(abs) || !fs.existsSync(abs)) fallar(`No encuentro el Word ${p}`);
  const zip = await JSZip.loadAsync(fs.readFileSync(abs)).catch(() => fallar('No pude abrir el archivo. Si es .doc antiguo o tiene contraseña, guárdalo como .docx sin clave.'));
  const partes = [], cuenta = { tablas: 0 }, parrafos = [];
  for (const nombre of Object.keys(zip.files).filter((f) => /^word\/(document|header\d*|footer\d*)\.xml$/.test(f)).sort((a, b) => (b.includes('document') - a.includes('document')) || a.localeCompare(b))) {
    const xml = leerXml(await zip.file(nombre).async('string'));
    partes.push({ nombre, xml });
    recorrer(xml, { parte: nombre.includes('header') ? 'encabezado' : nombre.includes('footer') ? 'pie' : 'cuerpo', cuenta }, (p, d) => parrafos.push({ p, d }));
  }
  const tablas = []; const buscar = (n) => { if (n.t === 'mc:Fallback') return; if (n.t === 'w:tbl') tablas.push(n); (n.hijos ?? []).forEach(buscar); };
  partes.forEach((x) => buscar(x.xml));
  return { abs, zip, partes, parrafos, tablas };
}

export async function leer(p) {
  const { parrafos } = await abrir(p);
  return parrafos.map(({ p: n, d }, i) => `${i + 1}\t${d.parte}${d.tabla ? ` tabla ${d.tabla}, fila ${d.fila}, celda ${d.celda}` : ''}\t${textoDe(n).replace(/\s+/g, ' ').trim() || (JSON.stringify(n).includes('w:drawing') ? '(imagen)' : '(vacío)')}`).join('\n');
}

function ponerTexto(p, texto) {
  const pPr = hijo(p, 'w:pPr'), r = p.hijos.find((h) => h.t === 'w:r' && hijo(h, 'w:t')) ?? hijo(p, 'w:r');
  const rPr = (r && hijo(r, 'w:rPr')) ?? (pPr && hijo(pPr, 'w:rPr'));
  const dibujos = p.hijos.filter((h) => h.t === 'w:r' && /w:drawing|w:pict/.test(JSON.stringify(h)));
  p.solo = false; p.hijos = [...(pPr ? [pPr] : []), ...dibujos, corrida(texto, rPr)];
}
function reemplazar(p, buscar, poner, num) {
  const runs = []; const junta = (n) => { if (n.t === 'w:r') runs.push(n); else (n.hijos ?? []).forEach(junta); }; junta(p);
  const uno = runs.find((r) => textoDe(r).includes(buscar) && r.hijos.filter((h) => h.t === 'w:t').length === 1);
  if (uno) { const t = hijo(uno, 'w:t'); t.a = ' xml:space="preserve"'; t.solo = false; t.hijos = [{ crudo: esc(textoDe(t).replace(buscar, () => poner)) }]; return; }
  const todo = textoDe(p);
  if (!todo.includes(buscar)) fallar(`El párrafo ${num} no contiene "${buscar}"`);
  ponerTexto(p, todo.replace(buscar, () => poner));
}
/** Encierra de a hasta b. Lo que ya se insertó por una repetición interior queda dentro. */
function encerrar(hijos, a, b, ini, fin) {
  ini.marca = 'ini'; fin.marca = 'fin';
  let i = hijos.indexOf(a); while (hijos[i - 1]?.marca === 'ini') i--;
  hijos.splice(i, 0, ini);
  let j = hijos.indexOf(b) + 1; while (hijos[j]?.marca === 'fin') j++;
  hijos.splice(j, 0, fin);
}
const parrafo = (texto) => nodo('w:p', [corrida(texto, null)]);

/**
 * cambios: [{ parrafo, texto } | { parrafo, buscar, poner } | { parrafo, agregar }]
 * repetir: [{ tabla, fila, hasta?, marca } | { desde, hasta, marca }]  marca: "FOR c IN casos"
 */
/** Cambio que escribe el contenido de una historia en la plantilla, en lugar de una marca. */
export const textoFijo = (spec) => (spec?.cambios ?? []).find((c) => { const t = String(c.texto ?? c.poner ?? c.agregar ?? ''); return !t.includes('{{') && (t.length > 60 || reClave().test(t)); });
export async function preparar(origen, archivoMarcas) {
  const spec = leerJson(archivoMarcas), doc = await abrir(origen);
  const fijo = textoFijo(spec);
  if (fijo) fallar(`El párrafo ${fijo.parrafo} quedaría con un texto fijo de una historia, y saldría igual en todas las demás. Usa una marca, como {{requerimiento}} o {{tituloHistoria}}.`);
  const pide = (n) => doc.parrafos[n - 1] ?? fallar(`No existe el párrafo ${n}. Usa "documento leer".`);
  for (const c of spec.cambios ?? []) {
    const { p } = pide(c.parrafo);
    if (typeof c.texto === 'string') ponerTexto(p, c.texto);
    else if (typeof c.buscar === 'string' && typeof c.poner === 'string') reemplazar(p, c.buscar, c.poner, c.parrafo);
    else if (typeof c.agregar === 'string') { const u = p.hijos.filter((h) => h.t === 'w:r').at(-1); p.solo = false; p.hijos.push(corrida(c.agregar, u && hijo(u, 'w:rPr'))); }
    else fallar(`El cambio del párrafo ${c.parrafo} necesita "texto", "buscar" y "poner", o "agregar"`);
  }
  const largo = (r) => (r.tabla ? (r.hasta ?? r.fila) - r.fila : r.hasta - r.desde);
  for (const r of [...(spec.repetir ?? [])].sort((x, y) => largo(x) - largo(y))) { // primero las interiores
    const v = /^FOR\s+(\w+)\s+IN\s+\S+$/.exec(r.marca ?? '')?.[1] ?? fallar('Cada repetición necesita "marca", por ejemplo "FOR c IN casos"');
    const ini = `{{${r.marca}}}`, fin = `{{END-FOR ${v}}}`;
    if (r.tabla) {
      const t = doc.tablas[r.tabla - 1] ?? fallar(`No existe la tabla ${r.tabla}`), fs2 = (t.filas0 ??= t.hijos.filter((h) => h.t === 'w:tr'));
      const a = fs2[r.fila - 1], b = fs2[(r.hasta ?? r.fila) - 1];
      if (!a || !b) fallar(`La tabla ${r.tabla} no tiene esa fila`);
      const fila = (txt) => { const f = copiar(a); let primera = true; f.hijos = f.hijos.map((c) => { if (c.t !== 'w:tc') return c; const tc = hijo(c, 'w:tcPr'); const n = nodo('w:tc', [...(tc ? [tc] : []), primera ? parrafo(txt) : nodo('w:p')]); primera = false; return n; }); return f; };
      const fa = fila(ini), fb = fila(fin); // se copian antes de insertar
      encerrar(t.hijos, a, b, fa, fb);
    } else {
      const a = pide(r.desde), b = pide(r.hasta);
      const bloque = ({ p }, raiz) => { const cam = (n) => { if (n === p) return [n]; for (const h of n.hijos ?? []) { const c = cam(h); if (c) return [n, ...c]; } return null; }; return cam(raiz); };
      const parte = doc.partes.find((x) => bloque(a, x.xml)), ca = bloque(a, parte.xml), cb = bloque(b, parte.xml);
      if (!cb) fallar('El inicio y el fin de la repetición deben estar en la misma parte del documento');
      let i = 0; while (ca[i + 1] === cb[i + 1] && i + 1 < Math.min(ca.length, cb.length) - 1) i++;
      const padre = ca[i]; if (/^w:(tbl|tr)$/.test(padre.t)) fallar('Para repetir filas usa "tabla" y "fila"');
      encerrar(padre.hijos, ca[i + 1], cb[i + 1], parrafo(ini), parrafo(fin));
    }
  }
  for (const { nombre, xml } of doc.partes) doc.zip.file(nombre, escribirXml(xml));
  const base = path.basename(origen).replace(/( preparada)?\.docx$/i, ''), salida = path.join('plantillas', `${base} preparada.docx`);
  if (path.resolve(RAIZ, salida) === doc.abs) fallar('Parte de la plantilla original, no de la copia preparada');
  fs.writeFileSync(path.resolve(RAIZ, salida), await doc.zip.generateAsync({ type: 'nodebuffer', compression: 'DEFLATE' }));
  return salida.replace(/\\/g, '/');
}
