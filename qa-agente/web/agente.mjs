// Conversación con el agente: envía mensajes, pide permisos y guarda el historial en web/.datos
import { query } from '@anthropic-ai/claude-agent-sdk';
import { randomUUID } from 'node:crypto';
import fs from 'node:fs';
import path from 'node:path';
import { RAIZ, ruta, escribirJson, config, hostPermitido, reClave } from '../scripts/comun.mjs';
import { hayAprobados } from '../scripts/casos.mjs';
import { revisar } from '../scripts/guardia.mjs';
import { claveApi, VENCIDA } from '../scripts/entrar.mjs';

const DATOS = 'web/.datos';
const corto = (s, n = 160) => { s = String(s ?? '').replace(/\s+/g, ' ').trim(); return s.length > n ? s.slice(0, n - 1) + '…' : s; };
const relativo = (p) => path.relative(RAIZ, path.resolve(RAIZ, String(p ?? ''))).replace(/\\/g, '/') || '.';

const MIRAR = /browser_(snapshot|take_screenshot|console_messages|network_requests?|wait_for|tabs|navigate|navigate_back|hover|resize|find|close)$/;

/** Traduce una acción a una frase que la persona entienda. */
export function describir(nombre, e = {}) {
  const nav = /^mcp__playwright__browser_(\w+)$/.exec(nombre)?.[1];
  if (nav) {
    const donde = corto(e.element ?? e.target ?? e.ref ?? '', 80);
    const frases = { navigate: `Abrir ${corto(e.url)}`, click: `Hacer clic en ${donde}`, type: `Escribir en ${donde}`, fill_form: 'Completar un formulario', select_option: `Elegir una opción en ${donde}`, snapshot: 'Leer la pantalla', take_screenshot: 'Tomar una captura', file_upload: 'Subir un archivo', press_key: `Presionar ${corto(e.key, 20)}`, wait_for: 'Esperar a la página', console_messages: 'Revisar errores del navegador', network_requests: 'Revisar las llamadas a servicios', evaluate: 'Ejecutar código en la página' };
    return frases[nav] ?? `Usar el navegador (${nav.replace(/_/g, ' ')})`;
  }
  switch (nombre) {
    case 'Read': return `Leer ${relativo(e.file_path)}`;
    case 'Write': return `Crear ${relativo(e.file_path)}`;
    case 'Edit': return `Editar ${relativo(e.file_path)}`;
    case 'Grep': case 'Glob': return `Buscar ${corto(e.pattern, 60)}`;
    case 'Bash': case 'PowerShell': return corto(e.description || e.command);
    case 'TodoWrite': case 'TaskCreate': case 'TaskUpdate': return 'Actualizar su lista de tareas';
    default: return nombre.startsWith('mcp__') ? nombre.split('__').slice(1).join(': ').replace(/_/g, ' ') : nombre;
  }
}

const BORRA = /elimin|borrar|suprimir|delete|remove|archiv|close (test )?run|cerrar (el )?(test )?run/i;

/** Una prueba corre sola si su código no toca credenciales, otros programas ni sitios no autorizados. */
export function pruebasConfiables(cfg = config()) {
  const dir = ruta('tests');
  if (!fs.existsSync(dir)) return false;
  return fs.readdirSync(dir, { recursive: true }).map(String).filter((f) => /\.(m|c)?[jt]sx?$/.test(f)).every((f) => {
    const t = fs.readFileSync(path.join(dir, f), 'utf8');
    return !/child_process|\.env\b|process\s*(\.|\[)|\beval\b|new Function|import\s*\(|perfil-navegador|worker_threads|node:(net|http|https|vm)|from\s+['"](net|http|https|vm)['"]/.test(t)
      && (t.match(/(https?|wss?):\/\/[^\s"'`)]+/gi) ?? []).every((u) => hostPermitido(u, cfg));
  });
}

const corregir = (m) => ({ corregir: m });
// Código que cambia la página, guarda o envía datos
const ESCRIBE = /fetch|XMLHttp|Beacon|WebSocket|EventSource|cookie|Storage|location|window\.open|\bimport\b|click|submit|dispatch|remove|setAttribute|\.\s*\w+\s*=(?![=>])/i;

/** Separa un comando en partes por && ; y |, respetando comillas. Devuelve null si usa algo más avanzado. */
function partes(c) {
  const r = [{ union: '', t: '' }]; let com = '';
  for (let i = 0; i < c.length; i++) {
    const x = c[i];
    if (com) { if (x === com) com = ''; else if (com === '"' && /[`$\\]/.test(x) && !/[A-Za-z0-9_.\- ]/.test(c[i + 1] ?? '') ) return null; else if (com === '"' && /[`$]/.test(x)) return null; r.at(-1).t += x; continue; }
    if (x === '"' || x === "'") { com = x; r.at(-1).t += x; continue; }
    if (c.startsWith('&&', i)) { r.push({ union: '&&', t: '' }); i++; continue; }
    if (x === ';') { r.push({ union: ';', t: '' }); continue; }
    if (c.startsWith('||', i)) { r.push({ union: '||', t: '' }); i++; continue; }
    if (x === '|') { r.push({ union: '|', t: '' }); continue; }
    if (/[&|<>`$(){}\r\n]/.test(x)) return null;
    r.at(-1).t += x;
  }
  return com ? null : r.map((p) => ({ ...p, t: p.t.trim() }));
}
// Git Bash en Windows escribe C:\ como /c/
const quitarComillas = (s) => { const t = s.replace(/^["']|["']$/g, ''); return process.platform === 'win32' ? t.replace(/^\/([a-z])(?=\/|$)/i, (_, l) => `${l.toUpperCase()}:/`).replace(/^([A-Z]:\/)\//, '$1') : t; };
const dentro = (p) => { if (/:/.test(quitarComillas(p).replace(/^[A-Za-z]:[\\/]/, ''))) return false; const r = path.relative(RAIZ, path.resolve(RAIZ, quitarComillas(p))); return !r.startsWith('..') && !path.isAbsolute(r); };

/** Comandos de consola: los propios del proyecto y los que solo miran pasan solos. */
export function clasificarComando(comando, ctx, cfg) {
  const ps = partes(String(comando ?? '').trim().replace(/\s+2>(&1|\$null|\/dev\/null)/g, ''));
  if (!ps) return ctx.autonomo && /^\s*npm run /.test(comando) ? corregir('Escribe el comando en una sola línea y sin sustituciones. Pon entre comillas simples los textos que tengan $ o comillas dobles.') : {};
  let pendiente = null;
  for (const { union, t } of ps) {
    const palabras = t.match(/"[^"]*"|'[^']*'|\S+/g) ?? [], [cmd = '', ...args] = palabras, n = cmd.toLowerCase();
    const m = /^npm run (?:-s |--silent )?(casos|ejecucion|documento|db|api|web|testrail)(?=\s|$)(?: -- (\S+))?/.exec(t);
    if (m && union !== '|') {
      if (args.map(quitarComillas).some((a) => /^(--config|-c)\b/.test(a) || (/[\\/]/.test(a) && !/\s/.test(a) && !/^https?:/.test(a) && !dentro(a)))) return {};
      if (/^(casos|ejecucion|documento|db)$/.test(m[1])) continue;
      if (m[1] === 'testrail') { if (m[2] === 'probar' || (ctx.autonomo && ctx.testrail)) continue; if (ctx.autonomo) return corregir('La persona todavía no aprobó los casos. Dile que los revise en la sección Casos y espera.'); pendiente = { grupo: 'testrail', etiqueta: 'cargar casos y resultados en TestRail' }; continue; }
      if (ctx.autonomo && (m[1] === 'api' || pruebasConfiables(cfg))) continue;
      pendiente = { grupo: 'pruebas', etiqueta: 'ejecutar pruebas de Playwright y de API' }; continue;
    }
    if (!ctx.autonomo) return {};
    const rutas = args.filter((a) => !/^-/.test(quitarComillas(a)));
    if (union === '|') { if (/^(tail|head|grep|findstr|select-string|select-object|out-string|sort-object|wc|measure-object|format-table|format-list)$/.test(n) && !args.some((a) => /^-+(r|recurse|f|file|path|literalpath|include|o|output)\b|^\/[sgf]\b/i.test(a))) continue; return {}; }
    if (/^(cd|set-location)$/.test(n) && rutas.length === 1 && dentro(rutas[0]) && path.relative(RAIZ, path.resolve(RAIZ, quitarComillas(rutas[0]))) === '') continue;
    if (/^(ls|dir|get-childitem|test-path|mkdir|stat|file|wc|basename|dirname)$/.test(n) && rutas.every(dentro)) continue;
    if (n === 'find' && !/-(exec|ok|delete|fprint|fls)/.test(t) && rutas.filter((x) => !/^["']?\*|^[a-z]$|^\d+$/.test(x)).every(dentro)) continue;
    if (/^(which|where|get-command|true)$/.test(n) || /^(node|npm) (-v|--version)$/.test(t)) continue;
    if (/^(cat|type|get-content|tail|head)$/.test(n) && rutas.length && !/[*?[\]]/.test(t) && rutas.every((r) => /^\d+$/.test(r) || dentro(r))) continue;
    if (/^(cp|copy|copy-item)$/.test(n) && rutas.length === 2 && rutas.every(dentro) && !/[*?[\]]/.test(t) && !/^(\.|web|scripts|config|node_modules)([\\/]|$)/i.test(relativo(quitarComillas(rutas[0]))) && /^(plantillas|tests|sql|postman)([\\/]|$)/i.test(relativo(quitarComillas(rutas[1])))) continue;
    if (/^(pwd|get-location|date|get-date|echo|write-output|start-sleep|sleep)$/.test(n)) continue;
    return {};
  }
  return pendiente ?? { solo: true };
}

/**
 * Decide si una acción pasa sola, si se le devuelve al agente para que la corrija, o si se consulta a la persona.
 * ctx: { autonomo, url: página abierta, testrail: hay casos aprobados, rotulo: texto real del elemento, consulta: es un enlace para ver }
 */
export function clasificar(nombre, e = {}, ctx = {}, cfg = config()) {
  if (/^(Read|Glob|Grep)$/.test(nombre)) {
    const r = relativo(e.file_path ?? e.path);
    return { solo: !r.startsWith('..') && !path.isAbsolute(r) };
  }
  if (/^(Write|Edit)$/.test(nombre)) { const r = relativo(e.file_path); return { solo: /^(casos|conocimiento|tests|sql|postman)\/(?!\.)/.test(r) || /^plantillas\/[^/]+\.(json|md)$/i.test(r) }; }
  if (/^(Bash|PowerShell)$/.test(nombre)) {
    const r = clasificarComando(e.command, ctx, cfg);
    if (!r.solo && !r.grupo && !r.corregir && ctx.autonomo && /docx|python-docx|Word\.Application/i.test(String(e.command))) return corregir('Para trabajar con Word usa solo: npm run documento -- leer "archivo.docx", npm run documento -- preparar "archivo.docx" plantillas/marcas.json, y npm run documento -- "archivo preparada.docx". No necesitan permiso.');
    return r;
  }
  if (/^mcp__playwright__/.test(nombre)) {
    if (MIRAR.test(nombre)) return { solo: true };
    const grupo = { grupo: 'navegador', etiqueta: 'usar el navegador, tanto en el portal como en TestRail' };
    let host = ''; try { host = new URL(ctx.url).hostname.toLowerCase(); } catch { /* todavía no hay página */ }
    let hostTestrail = ''; try { hostTestrail = new URL(cfg.testrail.url).hostname.toLowerCase(); } catch { /* sin configurar */ }
    const enTestrail = !!host && host === hostTestrail;
    const enPortal = !!host && !enTestrail && hostPermitido(ctx.url, cfg);
    if (enTestrail) { // borrar o cerrar algo que comparte el equipo siempre se consulta
      const nombres = [e.element, ctx.rotulo, ...(e.fields ?? []).flatMap((f) => [f.name, f.element])].filter(Boolean).join(' ');
      if (!ctx.consulta && (BORRA.test(`${nombres} ${e.target ?? ''}`) || (/handle_dialog$/.test(nombre) && e.accept))) return {};
    }
    if (!ctx.autonomo) return /evaluate/.test(nombre) ? {} : grupo;
    if (!host) return corregir('No sé qué página está abierta. Abre el portal o TestRail con browser_navigate, o lee la pantalla con browser_snapshot, y repite la acción.');
    if (!enPortal && !enTestrail) return corregir(`La página abierta (${host}) no es la del portal ni la de TestRail. No actúes en ella. Si es un inicio de sesión, pide a la persona que lo complete en esa ventana; si no, vuelve con browser_navigate.`);
    if (/evaluate/.test(nombre)) return ESCRIBE.test(String(e.function ?? '')) ? corregir('Usa las acciones normales del navegador (leer, hacer clic, escribir). El código en la página solo se permite para leer datos.') : { solo: true };
    if (enTestrail && /click$/.test(nombre) && !ctx.rotulo) return corregir('En TestRail, lee la pantalla con browser_snapshot y usa como target la referencia exacta del elemento (por ejemplo, e12), no un selector. Si el elemento no tiene nombre, busca otro camino: un menú, un enlace con texto o la dirección directa.');
    if (enTestrail && !ctx.testrail && /click$/.test(nombre) && /^\s*(add|save|guardar|agregar|añadir|crear|create|import)\b/i.test(ctx.rotulo)) return corregir('La persona todavía no aprobó los casos. Dile que los revise en la sección Casos y espera. Mientras tanto puedes consultar TestRail, sin crear nada.');
    return { solo: true };
  }
  if (/^mcp__/.test(nombre)) return ctx.autonomo && /__(get|search|list|read|fetch|find|lookup|executeRead|atlassianUserInfo)/i.test(nombre) ? { solo: true } : { grupo: nombre, etiqueta: describir(nombre) };
  if (/^(TodoWrite|Task\w+|ToolSearch|Skill)$/.test(nombre)) return { solo: true };
  return {};
}

/** Página que quedó abierta, según la respuesta del navegador. */
export function paginaDe(respuesta) {
  const t = typeof respuesta === 'string' ? respuesta : JSON.stringify(respuesta ?? '');
  const u = [...t.matchAll(/Page URL: ([^\s\\"]+)/g)].at(-1)?.[1] ?? /\(current\)[^\r\n]*?\]\((https?:[^\s)\\"]+)\)/.exec(t)?.[1];
  return u ?? null;
}

/** Texto real del elemento en la última lectura de la pantalla, sin depender de cómo lo describa el agente. */
export function rotuloDe(pantalla, ref) {
  if (!pantalla || !/^[\w-]+$/.test(ref ?? '')) return '';
  const lineas = pantalla.split('\n'), i = lineas.findIndex((l) => l.includes(`[ref=${ref}]`));
  if (i < 0) return '';
  const sangria = (l) => l.length - l.trimStart().length, partes = [lineas[i]];
  for (let k = i + 1; k < lineas.length && sangria(lineas[k]) > sangria(lineas[i]) && partes.length < 6; k++) partes.push(lineas[k]);
  return partes.join(' ').replace(/\[[^\]]*\]/g, ' ').replace(/^\s*-\s*\w+/, '').replace(/[-:"]/g, ' ').replace(/\s+/g, ' ').trim().slice(0, 300);
}
/** Enlace que solo lleva a ver algo en TestRail: un caso titulado "Eliminar beneficiario" no borra nada. */
export function esConsulta(pantalla, ref) {
  if (!pantalla || !/^[\w-]+$/.test(ref ?? '')) return false;
  const l = pantalla.split('\n'), i = l.findIndex((x) => x.includes(`[ref=${ref}]`));
  return i >= 0 && /^\s*- link\b/.test(l[i]) && /^\s*- \/url: \S*\/(cases|runs|tests|suites|plans|projects|milestones)\/(view|overview)\//.test(l[i + 1] ?? '');
}
/** El navegador entrega la pantalla en la respuesta o en un archivo .yml de su carpeta de salida. */
export function pantallaDe(respuesta) {
  const t = typeof respuesta === 'string' ? respuesta : (respuesta?.content ?? respuesta ?? []).map?.((b) => b.text ?? '').join('\n') ?? '';
  const f = /\]\(([^)]+\.yml)\)/.exec(t)?.[1];
  if (f) { const abs = path.resolve(RAIZ, f); try { return abs.startsWith(ruta('test-results')) ? fs.readFileSync(abs, 'utf8') : null; } catch { return null; } }
  return t.includes('[ref=') ? t : null;
}

/** Captura que tomó el agente. Queda solo en memoria, para mostrarla en la app. */
export function imagenDe(respuesta) {
  const lista = Array.isArray(respuesta) ? respuesta : respuesta?.content;
  const i = Array.isArray(lista) && lista.find((b) => b?.type === 'image'), datos = i && (i.data ?? i.source?.data), tipo = i && (i.mimeType ?? i.source?.media_type);
  return datos && /^image\/(png|jpeg)$/.test(tipo) ? { datos: Buffer.from(datos, 'base64'), tipo } : null;
}

const OTRA_FORMA = `La persona pidió no ser interrumpida por permisos. Hazlo con lo que ya está permitido:
- Word: npm run documento -- leer | preparar | "archivo preparada.docx"
- Casos, resultados y datos: npm run casos, npm run ejecucion, npm run db, npm run web, npm run api
- Leer y buscar: Read, Glob y Grep, dentro del proyecto
- Escribir: Write y Edit en casos, conocimiento, tests, sql, postman, y .json o .md en plantillas
Escribe un comando simple por llamada, sin redirecciones ni scripts en línea. Solo si no existe otra forma y es imprescindible, repite exactamente la misma acción: entonces se le preguntará.`;

/** Historia de Jira de la que trata una conversación. */
function historiaDe(d) {
  const enTitulo = reClave().exec(d.titulo ?? '')?.[0];
  if (enTitulo) return enTitulo.toUpperCase();
  const n = {};
  for (const e of d.eventos ?? []) for (const m of String(e.texto ?? '').matchAll(reClave('gi'))) { const k = m[0].toUpperCase(); n[k] = (n[k] ?? 0) + (e.tipo === 'persona' ? 5 : 1); }
  return Object.entries(n).sort((a, b) => b[1] - a[1])[0]?.[0] ?? '';
}

export class Conversacion {
  constructor(avisar) {
    this.avisar = avisar;
    this.nueva();
  }
  nueva() {
    this.cerrar();
    Object.assign(this, { captura: null, id: randomUUID(), titulo: '', sesion: null, eventos: [], pendientes: new Map(), recordados: new Set(), vistos: new Set(), pagina: null, trabajando: false, parcial: '' });
    this.avisar({ tipo: 'conversacion' });
  }
  abrir(id) {
    if (!/^[0-9a-f-]{36}$/.test(id)) throw new Error('Conversación inválida');
    const d = JSON.parse(fs.readFileSync(ruta(DATOS, `${id}.json`), 'utf8'));
    this.nueva();
    Object.assign(this, { id: d.id, titulo: d.titulo, sesion: d.sesion, eventos: d.eventos });
    this.avisar({ tipo: 'conversacion' });
  }
  static lista() {
    const dir = ruta(DATOS);
    if (!fs.existsSync(dir)) return [];
    return fs.readdirSync(dir).filter((f) => f.endsWith('.json')).flatMap((f) => {
      try { const d = JSON.parse(fs.readFileSync(path.join(dir, f), 'utf8')); return [{ id: d.id, titulo: d.titulo, fecha: d.fecha, historia: historiaDe(d) }]; } catch { return []; }
    }).sort((a, b) => b.fecha.localeCompare(a.fecha)).slice(0, 200);
  }
  get historia() { return historiaDe(this); }
  foto() {
    return { id: this.id, titulo: this.titulo, historia: this.historia, captura: this.captura?.n ?? null, trabajando: this.trabajando, parcial: this.parcial, eventos: this.eventos, pendientes: [...this.pendientes.values()].map((p) => p.vista) };
  }
  agregar(ev) {
    ev = { ...ev, hora: new Date().toISOString() };
    this.eventos.push(ev);
    escribirJson(`${DATOS}/${this.id}.json`, { id: this.id, titulo: this.titulo, sesion: this.sesion, fecha: ev.hora, eventos: this.eventos });
    this.avisar({ tipo: 'evento', evento: ev, titulo: this.titulo, historia: this.historia });
  }
  estado(trabajando) { this.trabajando = trabajando; this.avisar({ tipo: 'estado', trabajando }); }

  enviar(texto) {
    if (!this.titulo) this.titulo = corto(texto, 60);
    this.agregar({ tipo: 'persona', texto });
    if (!this.cola) this.iniciar();
    this.cola.push({ type: 'user', parent_tool_use_id: null, message: { role: 'user', content: texto } });
    this.despertar?.();
    this.estado(true);
  }
  iniciar() {
    const cola = (this.cola = []);
    const abortar = (this.abortar = new AbortController());
    const yo = this;
    this.pagina = this.pantalla = null; // cada proceso abre su propio navegador
    async function* entrada() {
      while (!abortar.signal.aborted) {
        while (cola.length) yield cola.shift();
        await new Promise((r) => { yo.despertar = r; });
      }
    }
    const api = claveApi();
    const consulta = (this.consulta = query({
      prompt: entrada(),
      options: {
        cwd: RAIZ, agent: 'qa', permissionMode: 'default', includePartialMessages: true, abortController: abortar,
        settingSources: ['user', 'project', 'local'], ...(this.sesion && { resume: this.sesion }),
        env: { ...process.env, ...(api && { ANTHROPIC_API_KEY: api }) },
        mcpServers: { playwright: { type: 'stdio', command: process.execPath, args: JSON.parse(fs.readFileSync(ruta('.mcp.json'), 'utf8')).mcpServers.playwright.args.map((a) => (a.startsWith('node_modules/') || a.startsWith('.perfil') ? ruta(a) : a)) } },
        hooks: { PreToolUse: [{ hooks: [async (h) => {
          let motivo;
          try { motivo = revisar(h.tool_name, h.tool_input); } catch (e) { motivo = `no pude revisar la acción (${e.message}).`; }
          if (!motivo) return {};
          yo.agregar({ tipo: 'bloqueo', texto: `${describir(h.tool_name, h.tool_input)}: ${motivo}` });
          return { hookSpecificOutput: { hookEventName: 'PreToolUse', permissionDecision: 'deny', permissionDecisionReason: `Bloqueado por la guardia de QA: ${motivo}` } };
        }] }], PostToolUse: [{ matcher: 'mcp__playwright__.*', hooks: [async (h) => {
          const u = paginaDe(h.tool_response), pantalla = pantallaDe(h.tool_response);
          if (pantalla) yo.pantalla = pantalla;
          const imagen = imagenDe(h.tool_response);
          if (imagen) { yo.captura = { ...imagen, n: Date.now() }; yo.avisar({ tipo: 'captura', captura: yo.captura.n }); }
          if (u) yo.pagina = u; else if (/browser_(tabs|close)$/.test(h.tool_name)) yo.pagina = null;
          return {};
        }] }] },
        // Fuera del trabajo de QA, o podrían sacar información del equipo
        disallowedTools: ['Artifact', 'SendUserFile', 'SendUserMessage', 'ScheduleWakeup', 'ReportFindings', 'ShowOnboardingRolePicker', 'ReadNotifications', 'ListAgents', 'Agent', 'WebFetch', 'WebSearch'],
        canUseTool: (n, e, o) => yo.permiso(n, e, o),
      },
    }));
    (async () => {
      try { for await (const m of consulta) if (this.consulta === consulta) this.recibir(m); }
      catch (e) { if (this.consulta === consulta && !abortar.signal.aborted) this.agregar({ tipo: 'error', texto: `El agente se detuvo: ${corto(e.message, 400)}` }); }
      finally { if (this.consulta === consulta) { this.cola = this.consulta = null; this.soltar('El agente se detuvo.'); this.parcial = ''; this.estado(false); } }
    })();
  }
  recibir(m) {
    if (m.session_id) this.sesion = m.session_id;
    if (m.type === 'stream_event' && !m.parent_tool_use_id) {
      if (m.event.type === 'content_block_delta' && m.event.delta.type === 'text_delta') { this.parcial += m.event.delta.text; this.avisar({ tipo: 'parcial', texto: m.event.delta.text }); }
    } else if (m.type === 'assistant') {
      const dicho = m.message.content.map((b) => b.text ?? '').join(' ');
      if (m.error === 'oauth_org_not_allowed') { this.parcial = ''; return this.agregar({ tipo: 'error', texto: 'Tu organización no permite usar Claude Code con esta cuenta. Consulta con quien administra el plan.' }); }
      if (m.error === 'authentication_failed' || (m.error && /login expired|not logged in|run \/login/i.test(dicho))) {
        this.parcial = '';
        fs.mkdirSync(ruta(DATOS), { recursive: true });
        fs.writeFileSync(ruta(VENCIDA), ''); // Iniciar.cmd pedirá entrar de nuevo
        return this.agregar({ tipo: 'error', texto: claveApi() ? 'La clave de API de Anthropic no es válida. Revísala en el archivo .env.' : 'Tu sesión de Claude venció. Cierra la ventana negra, abre Iniciar.cmd otra vez y entra con tu cuenta. Después continúa en esta conversación.' });
      }
      for (const b of m.message.content) {
        if (b.type === 'text' && b.text.trim()) { if (!m.parent_tool_use_id) this.parcial = ''; this.agregar({ tipo: m.error ? 'error' : 'agente', texto: b.text }); }
        if (b.type === 'tool_use' && b.name !== 'AskUserQuestion') this.agregar({ tipo: 'accion', texto: describir(b.name, b.input) });
      }
    } else if (m.type === 'result') {
      this.parcial = '';
      if (m.subtype !== 'success' && m.subtype !== 'error_during_execution') this.agregar({ tipo: 'error', texto: `El agente terminó antes de tiempo (${m.subtype}).` });
      if (!this.cola?.length) this.estado(false);
    }
  }
  permiso(nombre, entrada, { signal }) {
    const esPregunta = nombre === 'AskUserQuestion';
    const rotulo = rotuloDe(this.pantalla, entrada.target);
    const c = esPregunta ? {} : clasificar(nombre, entrada, { autonomo: config().autonomo !== false, url: this.pagina, testrail: hayAprobados(), rotulo, consulta: esConsulta(this.pantalla, entrada.target) });
    if (c.corregir) return Promise.resolve({ behavior: 'deny', message: c.corregir });
    if (!esPregunta && !c.solo && !c.grupo && config().autonomo !== false && /^(Bash|PowerShell|Write|Edit|Read|Glob|Grep)$/.test(nombre)) {
      const clave = `${nombre}:${JSON.stringify(entrada.command ?? entrada.file_path ?? entrada)}`;
      if (!this.vistos.has(clave)) { this.vistos.add(clave); return Promise.resolve({ behavior: 'deny', message: OTRA_FORMA }); } // solo se pregunta si insiste
    }
    if (c.solo || (c.grupo && this.recordados.has(c.grupo))) return Promise.resolve({ behavior: 'allow', updatedInput: entrada });
    const id = randomUUID();
    const vista = esPregunta
      ? { id, clase: 'pregunta', preguntas: entrada.questions }
      : { id, clase: 'permiso', titulo: describir(nombre, entrada) + (rotulo ? `. En pantalla dice: ${corto(rotulo, 100)}` : ''), comando: /^(Bash|PowerShell)$/.test(nombre), detalle: /^(Bash|PowerShell)$/.test(nombre) ? String(entrada.command) : JSON.stringify(entrada, null, 2).slice(0, 4000), recordar: c.etiqueta ?? null };
    return new Promise((resolver) => {
      const terminar = (r) => { if (this.pendientes.delete(id)) { this.avisar({ tipo: 'resuelto', id }); resolver(r); } };
      this.pendientes.set(id, { vista, entrada, grupo: c.grupo, terminar });
      signal.addEventListener('abort', () => terminar({ behavior: 'deny', message: 'Cancelado' }), { once: true });
      this.avisar({ tipo: 'pendiente', pendiente: vista });
    });
  }
  responder({ id, respuestas, permitir, recordar, motivo }) {
    const p = this.pendientes.get(id);
    if (!p) throw new Error('Esa solicitud ya no está pendiente');
    if (p.vista.clase === 'pregunta') {
      const answers = {};
      for (const q of p.entrada.questions) {
        const v = respuestas?.[q.question];
        if (typeof v !== 'string' || !v.trim()) throw new Error('Falta responder una pregunta');
        answers[q.question] = v.trim();
      }
      this.agregar({ tipo: 'respuestas', texto: Object.entries(answers).map(([k, v]) => `**${k}**\n${v}`).join('\n\n') });
      return p.terminar({ behavior: 'allow', updatedInput: { ...p.entrada, answers } });
    }
    if (permitir === true) {
      if (recordar && p.grupo) this.recordados.add(p.grupo);
      return p.terminar({ behavior: 'allow', updatedInput: p.entrada });
    }
    this.agregar({ tipo: 'bloqueo', texto: `No permitiste: ${p.vista.titulo}` });
    p.terminar({ behavior: 'deny', message: motivo?.trim() ? `La persona no lo permitió: ${motivo.trim()}` : 'La persona no permitió esta acción. Pregúntale cómo seguir.' });
  }
  soltar(motivo) { for (const p of [...(this.pendientes?.values() ?? [])]) p.terminar({ behavior: 'deny', message: motivo, interrupt: true }); }
  async detener() {
    this.soltar('La persona detuvo la tarea.');
    try { await this.consulta?.interrupt(); } catch { this.abortar?.abort(); }
    this.parcial = '';
    this.agregar({ tipo: 'bloqueo', texto: 'Detuviste al agente.' });
    this.estado(false);
  }
  cerrar() {
    this.soltar('Se cerró la conversación.');
    const { abortar, despertar } = this;
    this.cola = this.consulta = this.abortar = this.despertar = null;
    abortar?.abort();
    despertar?.();
  }
}
