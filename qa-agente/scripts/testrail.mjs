// Solo con la API habilitada y testrail.modo = "api". En modo "navegador" el agente trabaja en la web de TestRail.
// npm run testrail -- probar
// npm run testrail -- crear-casos casos/PROJ-1234.json
// npm run testrail -- crear-run --nombre "Cupones de descuento, DEV 1.2.3"
// npm run testrail -- resultado PROJ-1234-01
import fs from 'node:fs';
import path from 'node:path';
import { config, cargarEnv, exigirEnv, escribirJson, fallar, reClave, principal, esDirecto, ruta } from './comun.mjs';
import { cargarCasos } from './casos.mjs';
import { featureDe, indice, llave } from './features.mjs';
import { actual } from './ejecucion.mjs';

const ESTADO_ID = { Passed: 1, Blocked: 2, Retest: 4, Failed: 5 };

function cliente(tr) {
  const base = tr.url.replace(/\/+$/, '');
  const auth = 'Basic ' + Buffer.from(`${process.env.TESTRAIL_USER}:${process.env.TESTRAIL_API_KEY}`).toString('base64');
  return async (ruta, cuerpo) => {
    const form = cuerpo instanceof FormData;
    const r = await fetch(`${base}/index.php?/api/v2/${ruta}`, {
      method: cuerpo ? 'POST' : 'GET',
      headers: { Authorization: auth, ...(form ? {} : { 'Content-Type': 'application/json' }) },
      body: cuerpo ? (form ? cuerpo : JSON.stringify(cuerpo)) : undefined,
    });
    const t = await r.text();
    let j; try { j = JSON.parse(t); } catch { j = {}; }
    if (!r.ok) fallar(`TestRail respondió ${r.status}: ${j.error ?? t.slice(0, 200)}`);
    return j;
  };
}
const lista = (r, k) => (Array.isArray(r) ? r : r[k] ?? []);

if (esDirecto(import.meta)) principal(async (o) => {
  const tr = config().testrail;
  if (tr.modo !== 'api') fallar('testrail.modo es "navegador": la API está deshabilitada. Carga los casos y resultados desde la web de TestRail.');
  if (!tr.url || !tr.projectId) fallar('Faltan testrail.url o testrail.projectId en config/qa.config.json');
  if (!tr.url.startsWith('https://') && new URL(tr.url).hostname !== 'localhost') fallar('testrail.url debe usar https');
  cargarEnv();
  exigirEnv('TESTRAIL_USER', 'TESTRAIL_API_KEY');
  const api = cliente(tr);
  const suite = tr.suiteId ? `&suite_id=${tr.suiteId}` : '';
  const [accion, arg] = o._;

  if (accion === 'probar') return console.log(`Conexión correcta con el proyecto "${(await api(`get_project/${tr.projectId}`)).name}"`);

  if (accion === 'crear-casos') {
    const doc = cargarCasos(arg);
    const secciones = new Map(lista(await api(`get_sections/${tr.projectId}${suite}`), 'sections').map((s) => [s.name, s.id]));
    const prioridades = new Map((await api('get_priorities')).map((p) => [p.name, p.id]));
    const existentes = [];
    for (let desde = 0; ; desde += 250) { const p = lista(await api(`get_cases/${tr.projectId}${suite}&limit=250&offset=${desde}`), 'cases'); existentes.push(...p); if (p.length < 250) break; }
    for (const c of doc.casos) {
      if (c.testrailCaseId) { console.log(`${c.id}: ya existe como C${c.testrailCaseId}`); continue; }
      const ya = existentes.find((e) => llave(String(e.title).replace(/^\[[^\]]+\]\s*/, '')) === llave(c.titulo));
      if (ya) { // nunca se duplica: se usa el que ya está
        c.testrailCaseId = ya.id; escribirJson(arg, doc);
        console.log(`${c.id}: ya existía en TestRail como C${ya.id}`); continue;
      }
      if (reClave().test(c.seccion)) c.seccion = featureDe(c.id, doc);
      if (!secciones.has(c.seccion)) secciones.set(c.seccion, (await api(`add_section/${tr.projectId}`, { name: c.seccion, ...(tr.suiteId && { suite_id: tr.suiteId }) })).id);
      const creado = await api(`add_case/${secciones.get(c.seccion)}`, {
        title: c.titulo, refs: doc.historia, priority_id: prioridades.get(c.prioridad),
        template_id: 2, // "Test Case (Steps)" en una instalación estándar
        custom_preconds: [c.precondiciones, c.datos && `Datos: ${c.datos}`].filter(Boolean).join('\n'),
        custom_steps_separated: c.pasos.map((p) => ({ content: p.accion, expected: p.esperado })),
      });
      c.testrailCaseId = creado.id;
      escribirJson(arg, doc); // se guarda tras cada caso para no duplicar si algo falla
      console.log(`${c.id}: creado como C${creado.id}`);
    }
    return;
  }

  const { dir, archivo, datos } = actual();
  if (accion === 'crear-run') {
    if (datos.testrailRunId) fallar(`La ejecución ya usa el run R${datos.testrailRunId}`);
    const mapa = new Map([...indice().values()].map((x) => [x.caso.id, x.caso.testrailCaseId]));
    datos.resultados.forEach((r) => { r.testrailCaseId = mapa.get(r.id) ?? fallar(`${r.id} no tiene número de caso de TestRail. Ejecuta crear-casos primero.`); });
    const run = await api(`add_run/${tr.projectId}`, {
      name: typeof o.nombre === 'string' ? o.nombre : `${datos.tituloHistoria || datos.historia}, ${datos.ambiente}${datos.version ? ` ${datos.version}` : ''}`, refs: datos.historia,
      include_all: false, case_ids: datos.resultados.map((r) => r.testrailCaseId), ...(tr.suiteId && { suite_id: tr.suiteId }),
    });
    datos.testrailRunId = run.id;
    escribirJson(archivo, datos);
    return console.log(`Test run R${run.id} creado con ${datos.resultados.length} casos`);
  }
  if (accion === 'resultado') {
    const r = datos.resultados.find((x) => x.id === arg) ?? fallar(`El caso ${arg} no está en esta ejecución`);
    if (!datos.testrailRunId) fallar('Primero crea el test run');
    if (r.estado === 'Untested') fallar(`${arg} todavía no tiene resultado`);
    if (r.sincronizado) return console.log(`${arg} ya está cargado`);
    const res = await api(`add_result_for_case/${datos.testrailRunId}/${r.testrailCaseId}`, { status_id: ESTADO_ID[r.estado], comment: r.comentario, ...(datos.version && { version: datos.version }) });
    r.sincronizado = true; // el resultado ya existe: si falla un adjunto, no se repite
    escribirJson(archivo, datos);
    for (const e of r.evidencias) {
      const f = new FormData();
      f.append('attachment', new Blob([fs.readFileSync(ruta(dir, e))]), path.basename(e));
      try { await api(`add_attachment_to_result/${res.id}`, f); }
      catch (err) { console.error(`AVISO: el resultado se cargó, pero no el adjunto ${e}: ${err.message}`); process.exitCode = 1; }
    }
    return console.log(`${arg}: ${r.estado} cargado en R${datos.testrailRunId}`);
  }
  fallar('Uso: testrail probar|crear-casos|crear-run|resultado');
});
