// npm run documento -- leer "plantillas/informe.docx"                      Muestra sus párrafos y tablas, numerados
// npm run documento -- preparar "plantillas/informe.docx" plantillas/marcas.json   Coloca las marcas en una copia
// npm run documento -- "plantillas/informe preparada.docx" [--ejecucion carpeta] [--salida ruta.docx]
// Llena una plantilla Word con la ejecución actual. Marcas disponibles: plantillas/LEEME.md
import fs from 'node:fs';
import path from 'node:path';
import { createReport } from 'docx-templates';
import { leer, preparar, textoFijo } from './word.mjs';
import { indice, documentos } from './features.mjs';
import { cargarCasos } from './casos.mjs';
import { actual, resumen } from './ejecucion.mjs';
import { sinFirmas, fallar, reClave, principal, esDirecto, ruta, RAIZ } from './comun.mjs';

function dimensiones(b, ext) {
  if (ext === '.png') return [b.readUInt32BE(16), b.readUInt32BE(20)];
  for (let i = 2; i < b.length - 9;) { // JPEG: busca el marcador con el tamaño
    if (b[i] !== 0xff) { i++; continue; }
    const m = b[i + 1];
    if (m >= 0xc0 && m <= 0xcf && ![0xc4, 0xc8, 0xcc].includes(m)) return [b.readUInt16BE(i + 7), b.readUInt16BE(i + 5)];
    i += 2 + b.readUInt16BE(i + 2);
  }
  return [16, 9];
}

const limpio = (x) => (typeof x === 'string' ? sinFirmas(x) : Array.isArray(x) ? x.map(limpio) : x && typeof x === 'object' ? Object.fromEntries(Object.entries(x).map(([k, v]) => [k, limpio(v)])) : x);
const indiceDe = (historia) => documentos().find((d) => d.doc.historia === historia)?.doc;

if (esDirecto(import.meta)) principal(async (o) => {
  if (o._[0] === 'leer') return console.log(await leer(o._[1] ?? fallar('Indica el archivo Word')));
  if (o._[0] === 'preparar') return console.log(`Plantilla lista: ${await preparar(o._[1] ?? fallar('Indica la plantilla'), o._[2] ?? fallar('Indica el archivo de marcas .json'))}`);
  const plantilla = o._[0] ?? fallar('Uso: documento <plantilla.docx>');
  const abs = path.resolve(RAIZ, plantilla);
  if (!fs.existsSync(abs) || !/\.docx$/i.test(abs)) fallar(`No encuentro la plantilla Word ${plantilla}`);
  const { dir, datos } = actual(typeof o.ejecucion === 'string' ? o.ejecucion : undefined);
  // Una plantilla preparada con datos de otra historia los repetiría en este documento
  const fijo = (await leer(plantilla)).replace(/\{\{[^}]*\}\}/g, ' '), ajena = [...fijo.matchAll(reClave('gi'))].map((m) => m[0].toUpperCase()).find((k) => k !== datos.historia);
  let marcas = null; try { marcas = JSON.parse(fs.readFileSync(ruta('plantillas/marcas.json'), 'utf8')); } catch { /* no hay */ }
  if (ajena || sinFirmas(fijo) !== fijo || (/ preparada\.docx$/i.test(abs) && textoFijo(marcas))) fallar(`PREPARAR: la plantilla trae datos fijos de ${ajena ?? 'una historia'}. Hay que prepararla otra vez con marcas, como {{requerimiento}}.`);
  const porId = new Map([...[...indice().values()].map((x) => [x.caso.id, x.caso]), ...(fs.existsSync(ruta(datos.archivoCasos)) ? cargarCasos(datos.archivoCasos).casos.map((c) => [c.id, c]) : [])]);
  const imagen = /\.(png|jpe?g)$/i;
  const casos = datos.resultados.map((r) => ({
    precondiciones: '', datos: '', ...porId.get(r.id), ...r,
    resultado: { Passed: 'Aprobado', Failed: 'Fallido', Blocked: 'Bloqueado', Retest: 'Por repetir', Untested: 'Sin ejecutar' }[r.estado],
    testrail: r.testrailCaseId ? `C${r.testrailCaseId}` : 'Pendiente',
    capturas: r.evidencias.filter((e) => imagen.test(e)), archivos: r.evidencias.filter((e) => !imagen.test(e)).join(', '),
  }));
  const buffer = await createReport({
    template: fs.readFileSync(abs), cmdDelimiter: ['{{', '}}'], processLineBreaksAsNewText: true,
    data: limpio({ requerimiento: indiceDe(datos.historia)?.requerimiento ?? '', base: '', responsable: '', cargo: '', ...(fs.existsSync(ruta('web/.datos/perfil/perfil.json')) ? (({ nombre, cargo }) => ({ responsable: nombre, cargo }))(JSON.parse(fs.readFileSync(ruta('web/.datos/perfil/perfil.json'), 'utf8'))) : {}), ...datos, run: datos.testrailRunId ? `R${datos.testrailRunId}` : 'Pendiente', fecha: datos.inicio.slice(0, 10), resumen: resumen(datos), casos }),
    additionalJsContext: {
      captura: (rel) => {
        const b = fs.readFileSync(ruta(dir, rel));
        const ext = path.extname(rel).toLowerCase();
        const [w, h] = dimensiones(b, ext);
        const k = Math.min(15 / w, 18 / h); // máximo 15 x 18 cm sin deformar
        return { width: w * k, height: h * k, data: b, extension: ext === '.jpeg' ? '.jpg' : ext };
      },
    },
  }).catch((e) => fallar(`Las marcas de la plantilla tienen un error: ${[].concat(e).map((x) => x.message).join('; ')}`));
  // "EVIDENCIAS DE PRUEBAS – plantilla preparada" se entrega como "PROJ-1234 EVIDENCIAS DE PRUEBAS"
  const nombre = path.basename(abs).replace(/\.docx$/i, '').replace(/ preparada$/i, '').replace(/[\s–—_-]*\b(plantilla|template)\b[\s–—_-]*/gi, ' ').trim() || 'Informe';
  const salida = typeof o.salida === 'string' ? path.resolve(RAIZ, o.salida) : ruta(dir, `${datos.historia} ${nombre}.docx`);
  fs.writeFileSync(salida, buffer);
  console.log(`Documento listo: ${path.relative(RAIZ, salida)}`);
});
