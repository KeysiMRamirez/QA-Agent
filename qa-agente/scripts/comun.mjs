import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

export const RAIZ = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
export const ruta = (...p) => path.join(RAIZ, ...p);

/** Quita la clave de acceso de los enlaces firmados (Azure, AWS): quien la tenga podría leer o cambiar los archivos. */
export const sinFirmas = (s) => String(s).replace(/(https?:\/\/[^\s?"'<>)|]+)\?[^\s"'<>)|]*(?:\bsig=|X-Amz-Signature=)[^\s"'<>)|]*/gi, '$1 (clave de acceso omitida)');
export class ErrorQA extends Error {}
export const fallar = (m) => { throw new ErrorQA(m); };

export function leerJson(p) {
  const abs = path.resolve(RAIZ, p);
  if (!fs.existsSync(abs)) fallar(`No existe el archivo ${p}`);
  try { return JSON.parse(fs.readFileSync(abs, 'utf8').replace(/^\uFEFF/, '')); }
  catch (e) { fallar(`${p} no es un JSON válido: ${e.message}`); }
}
export function escribirJson(p, datos) {
  const abs = path.resolve(RAIZ, p);
  fs.mkdirSync(path.dirname(abs), { recursive: true });
  fs.writeFileSync(abs, JSON.stringify(datos, null, 2) + '\n');
}
// La configuración y las reglas propias quedan fuera de Git: la primera vez se copian de su ejemplo
for (const [p, ejemplo] of [['config/qa.config.json', 'config/qa.config.ejemplo.json'], ['conocimiento/reglas-negocio.md', 'conocimiento/reglas-negocio.ejemplo.md']]) if (!fs.existsSync(ruta(p)) && fs.existsSync(ruta(ejemplo))) fs.copyFileSync(ruta(ejemplo), ruta(p));
export const config = () => leerJson('config/qa.config.json');
/** Clave del proyecto de Jira, como PROJ. Se lee cada vez, para que un cambio en Configuración se note sin reiniciar. */
export const proyecto = () => String(config().proyectoJira ?? '').toUpperCase().replace(/[^A-Z0-9_]/g, '') || 'PROJ';
/** Busca claves de ese proyecto dentro de un texto. */
export const reClave = (modo = 'i') => new RegExp(`\\b${proyecto()}-\\d+`, modo);

export function cargarEnv() {
  const f = ruta('.env');
  if (fs.existsSync(f)) process.loadEnvFile(f);
}
export function exigirEnv(...claves) {
  const faltan = claves.filter((k) => !process.env[k]);
  if (faltan.length) fallar(`Faltan en .env: ${faltan.join(', ')}. Debe completarlas la persona, no el agente.`);
}

export function hostPermitido(url, cfg = config()) {
  let u;
  try { u = new URL(url); } catch { return false; }
  if (!['http:', 'https:'].includes(u.protocol)) return false;
  const lista = [...(cfg.hostsPermitidos ?? [])];
  if (cfg.testrail?.url) { try { lista.push(new URL(cfg.testrail.url).hostname); } catch { /* url inválida */ } }
  return lista.some((h) => h.toLowerCase() === u.hostname.toLowerCase());
}
export function exigirHost(url, cfg = config()) {
  if (!hostPermitido(url, cfg)) fallar(`Host no autorizado: ${url}. Solo se prueba contra los hosts de "hostsPermitidos" en config/qa.config.json.`);
}

export function opciones(args) {
  const o = { _: [] };
  for (let i = 0; i < args.length; i++) {
    if (args[i].startsWith('--')) {
      const k = args[i].slice(2);
      const v = args[i + 1] !== undefined && !args[i + 1].startsWith('--') ? args[++i] : true;
      o[k] = k in o ? [].concat(o[k], v) : v;
    } else o._.push(args[i]);
  }
  return o;
}
export async function principal(fn) {
  try { await fn(opciones(process.argv.slice(2))); }
  catch (e) {
    console.error(e instanceof ErrorQA ? `ERROR: ${e.message}` : e);
    process.exitCode = 1;
  }
}
export const esDirecto = (meta) => process.argv[1] && path.resolve(process.argv[1]) === fileURLToPath(meta.url);
