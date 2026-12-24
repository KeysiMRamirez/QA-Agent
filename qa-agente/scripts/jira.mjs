// Lee historias de Jira con el usuario y token de .env. Solo consulta: no cambia nada en Jira.
import fs from 'node:fs';
import tls from 'node:tls';
import { parseEnv } from 'node:util';
import { config, fallar, proyecto, ruta, sinFirmas } from './comun.mjs';

// Confía también en los certificados que tu empresa instaló en el equipo
try { tls.setDefaultCACertificates([...tls.getCACertificates('default'), ...tls.getCACertificates('system')]); } catch { /* versión de Node sin esta opción */ }

export const PREDETERMINADO = {
  url: '', // https://tu-empresa.atlassian.net
  // Estados en los que una historia ya le toca a QA
  estadosQA: ['Listo para QA', 'En pruebas'],
};
const ES_QA = /\b(pruebas?|qa|uat)\b/i;

export function ajustes() {
  const c = config(), j = { ...PREDETERMINADO, ...(c.jira ?? {}) };
  if (!j.url) return { ...j, proyecto: proyecto() };
  const u = new URL(j.url);
  if (u.protocol !== 'https:' || !u.hostname.endsWith('.atlassian.net')) fallar('La dirección de Jira debe ser https://….atlassian.net');
  return { ...j, url: u.origin, proyecto: proyecto() };
}
// Se lee cada vez, para que un cambio en .env se note sin reiniciar la app
const acceso = () => { const e = fs.existsSync(ruta('.env')) ? parseEnv(fs.readFileSync(ruta('.env'), 'utf8')) : {}; return { usuario: (e.JIRA_USER ?? '').trim(), token: (e.JIRA_TOKEN ?? '').trim() }; };
export function conectado() { const { usuario, token } = acceso(); return !!(usuario && token && ajustes().url); }
// Solo para probar la app con un Jira simulado en este mismo equipo
const simulado = () => (/^http:\/\/127\.0\.0\.1:\d+$/.test(process.env.QA_JIRA_PRUEBA ?? '') ? process.env.QA_JIRA_PRUEBA : null);

async function pedir(ruta2, cuerpo) {
  if (!conectado()) fallar('Falta conectar Jira: escribe JIRA_USER y JIRA_TOKEN en el archivo .env, y la dirección de tu Jira en Configuración.');
  const { url } = ajustes(), { usuario, token } = acceso();
  let r;
  try {
    r = await fetch(`${simulado() ?? url}/rest/api/3/${ruta2}`, {
      method: cuerpo ? 'POST' : 'GET', signal: AbortSignal.timeout(20000), redirect: 'error',
      headers: { Authorization: `Basic ${Buffer.from(`${usuario}:${token}`).toString('base64')}`, Accept: 'application/json', ...(cuerpo && { 'Content-Type': 'application/json' }) },
      body: cuerpo && JSON.stringify(cuerpo),
    });
  } catch (e) {
    const causa = String(e.cause?.code ?? e.name);
    if (/CERT|SELF_SIGNED|ISSUER/.test(causa)) fallar('La red de tu empresa usa un certificado que Node.js no reconoce. Instala la versión más reciente de Node.js 24 y vuelve a abrir la app.');
    fallar(`No pude llegar a Jira (${causa}). Revisa tu conexión a internet o la VPN.`);
  }
  if (r.status === 400 && ruta2 === 'search/jql') fallar('Jira no reconoce alguno de los estados. Revisa sus nombres en Configuración.');
  if (r.status === 401) fallar('Jira no aceptó el correo o el token. Revísalos en el archivo .env; el token pudo haber vencido.');
  if (r.status === 403) fallar('Tu usuario no tiene permiso para esto en Jira, o tu organización bloqueó los tokens.');
  if (r.status === 404) fallar('No existe esa historia, o tu usuario no puede verla.');
  if (!r.ok) fallar(`Jira respondió con un error (${r.status}).`);
  return r.json();
}
export const quienSoy = async () => (await pedir('myself')).displayName;
async function buscar(jql, fields) {
  const todo = []; let nextPageToken;
  do {
    const r = await pedir('search/jql', { jql, fields, maxResults: 100, ...(nextPageToken && { nextPageToken }) });
    todo.push(...(r.issues ?? [])); nextPageToken = r.isLast ? undefined : r.nextPageToken;
  } while (nextPageToken && todo.length < 300);
  return todo;
}
const lista = (v) => v.map((x) => `"${String(x).replace(/["\\]/g, '')}"`).join(', ');

/** Historias que le tocan a la persona: por estado de QA, o por subtareas de pruebas asignadas a ella. */
export async function pendientes() {
  const { estadosQA, url } = ajustes(), p = `project = "${proyecto()}"`;
  const campos = ['summary', 'status', 'issuetype', 'priority', 'updated', 'assignee', 'subtasks', 'parent'];
  const [enQA, mias] = await Promise.all([
    buscar(`${p} AND issuetype not in subTaskIssueTypes() AND issuetype != Epic AND status in (${lista(estadosQA)}) ORDER BY updated DESC`, campos),
    buscar(`${p} AND issuetype in subTaskIssueTypes() AND assignee = currentUser() AND statusCategory != Done ORDER BY updated DESC`, ['summary', 'status', 'parent']),
  ]);
  const deQA = mias.filter((s) => ES_QA.test(s.fields.summary) && s.fields.parent), mapa = new Map(enQA.map((i) => [i.key, i]));
  const faltan = [...new Set(deQA.map((s) => s.fields.parent.key))].filter((k) => !mapa.has(k));
  for (let i = 0; i < faltan.length; i += 50) for (const x of await buscar(`key in (${faltan.slice(i, i + 50).join(', ')})`, campos)) mapa.set(x.key, x);
  return [...mapa.values()].filter((i) => i.fields.status.statusCategory.key !== 'done').map((i) => {
    const f = i.fields, tareas = deQA.filter((s) => s.fields.parent.key === i.key), desarrollo = (f.subtasks ?? []).filter((s) => !ES_QA.test(s.fields.summary));
    const terminado = desarrollo.length > 0 && desarrollo.every((s) => s.fields.status.statusCategory.key === 'done');
    return {
      clave: i.key, titulo: f.summary.trim(), estado: f.status.name, tipo: f.issuetype.name.trim(), prioridad: f.priority?.name ?? '', actualizada: f.updated, responsable: f.assignee?.displayName ?? '', url: `${url}/browse/${i.key}`,
      tareas: tareas.map((s) => ({ clave: s.key, nombre: s.fields.summary.trim(), estado: s.fields.status.name })),
      mia: tareas.length > 0, lista: estadosQA.some((e) => e.toLowerCase() === f.status.name.toLowerCase()) || terminado || tareas.some((s) => s.fields.status.statusCategory.key === 'indeterminate'),
    };
  }).sort((a, b) => b.lista - a.lista || b.mia - a.mia || b.actualizada.localeCompare(a.actualizada));
}

/** Convierte el formato de documento de Jira en texto. */
export function aTexto(n, nivel = 0) {
  if (!n) return '';
  if (typeof n === 'string') return n;
  const h = (sep = '') => (n.content ?? []).map((x) => aTexto(x, nivel)).join(sep), marca = (t) => (n.marks ?? []).find((m) => m.type === t);
  switch (n.type) {
    case 'text': { const l = marca('link')?.attrs?.href; return marca('strike') ? `~~${n.text}~~` : l && l !== n.text ? `${n.text} (${l})` : n.text; }
    case 'hardBreak': return '\n';
    case 'heading': return `\n${'#'.repeat(n.attrs?.level ?? 2)} ${h()}\n`;
    case 'paragraph': return `${h()}\n`;
    case 'bulletList': case 'orderedList': case 'taskList': return (n.content ?? []).map((x, i) => `${'  '.repeat(nivel)}${n.type === 'orderedList' ? `${i + 1}.` : '-'} ${(x.content ?? []).map((y) => (/List$/.test(y.type) ? `\n${aTexto(y, nivel + 1)}` : aTexto(y, nivel))).join('').trim()}`).join('\n') + '\n';
    case 'table': return (n.content ?? []).map((f) => `| ${(f.content ?? []).map((c) => aTexto({ type: 'doc', content: c.content }).trim().replace(/\n+/g, ' / ')).join(' | ')} |`).join('\n') + '\n';
    case 'codeBlock': return `\`\`\`\n${h()}\n\`\`\`\n`;
    case 'mention': case 'emoji': case 'status': return n.attrs?.text ?? '';
    case 'inlineCard': case 'blockCard': return n.attrs?.url ?? '';
    case 'mediaSingle': case 'mediaGroup': case 'media': return '[imagen adjunta en Jira]\n';
    case 'rule': return '---\n';
    default: return h();
  }
}
export async function historia(clave) {
  if (!/^[A-Z][A-Z0-9_]+-\d+$/i.test(clave ?? '')) fallar('Indica la clave, por ejemplo PROJ-1234');
  const { fields: f, key } = await pedir(`issue/${clave.toUpperCase()}?fields=summary,description,status,issuetype,priority,parent,subtasks,issuelinks,attachment,comment,labels`);
  const enlaces = (f.issuelinks ?? []).map((l) => { const o = l.outwardIssue ?? l.inwardIssue; return `- ${l.outwardIssue ? l.type.outward : l.type.inward} ${o.key}: ${o.fields.summary} (${o.fields.status.name})`; });
  const coment = (f.comment?.comments ?? []).slice(-10).map((c) => `[${c.created.slice(0, 10)}, ${c.author?.displayName ?? ''}]\n${aTexto(c.body).trim()}`);
  return sinFirmas([`# ${key}: ${f.summary}`, `Tipo: ${f.issuetype.name.trim()}. Estado: ${f.status.name}. Prioridad: ${f.priority?.name ?? 'sin definir'}.${f.parent ? ` Pertenece a ${f.parent.key}: ${f.parent.fields.summary}.` : ''}`,
    '\n## Descripción', aTexto(f.description).trim() || '(vacía)', ...(f.subtasks?.length ? ['\n## Subtareas', ...f.subtasks.map((s) => `- ${s.key}: ${s.fields.summary} (${s.fields.status.name})`)] : []),
    ...(enlaces.length ? ['\n## Relacionadas', ...enlaces] : []), ...(f.attachment?.length ? ['\n## Adjuntos (no se pueden leer desde aquí)', ...f.attachment.map((a) => `- ${a.filename}`)] : []), ...(coment.length ? ['\n## Últimos comentarios', coment.join('\n\n')] : [])].join('\n').replace(/\n{3,}/g, '\n\n'));
}
