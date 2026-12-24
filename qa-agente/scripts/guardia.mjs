// Reglas que ninguna acción del agente puede saltarse. Las usan Claude Code (.claude/hooks) y la web app.
import path from 'node:path';
import { hostPermitido, config, RAIZ } from './comun.mjs';

/** Devuelve el motivo del bloqueo, o null si la acción puede seguir. */
export function revisar(herramienta, entrada = {}, cfg = config()) {
  if (/^(Bash|PowerShell|Monitor)$/.test(herramienta)) {
    const c = String(entrada.command ?? '');
    if (/(^|[\s"'\\/=<])\.env(?!\.example)\b/i.test(c)) return '.env contiene credenciales y solo lo edita la persona.';
    if (/sql[\\/]+resultados/i.test(c)) return 'sql/resultados tiene datos sin enmascarar. Solo debe leerlo el código de la prueba.';
    if (/\.aprobaciones/i.test(c)) return 'solo la persona aprueba casos.';
    if (/perfil-navegador|web[\\/]+\.datos/i.test(c)) return 'esa carpeta guarda sesiones y conversaciones privadas.';
    if (/revision\.json/i.test(c)) return 'solo la persona da el visto bueno a los resultados.';
    if (/resultados\.json/i.test(c)) return 'los resultados se registran con "npm run ejecucion".';
    if (/\b(sqlplus|sqlcmd|sqlldr|sqlcl|bcp|osql|Invoke-Sqlcmd)\b/i.test(c)) return 'usa "npm run db", que garantiza solo lectura.';
    if (/\b(newman|postman)(\.exe)?\s+(collection\s+)?run\b/i.test(c)) return 'usa "npm run api", que verifica los hosts.';
    if (/\b(curl|wget|iwr|irm|Invoke-WebRequest|Invoke-RestMethod)\b/i.test(c)) {
      const urls = c.match(/https?:\/\/[^\s"'`)]+/gi) ?? [];
      if (!urls.length || urls.some((u) => !hostPermitido(u, cfg))) return 'la petición no va a un host autorizado.';
    }
  }
  const archivo = entrada.file_path ?? entrada.notebook_path ?? entrada.path;
  if (typeof archivo === 'string' && /^(Read|Write|Edit|NotebookEdit|Grep|Glob)$/.test(herramienta)) {
    const rel = path.relative(RAIZ, path.resolve(RAIZ, archivo)).replace(/\\/g, '/').toLowerCase();
    if (/(^|\/)\.env$/.test(rel)) return '.env contiene credenciales y solo lo edita la persona.';
    if (/^(Write|Edit)$/.test(herramienta) && rel === 'casos/.aprobaciones.json') return 'solo la persona aprueba casos.';
    if (/^(Write|Edit)$/.test(herramienta) && /^conocimiento\/(categorias|clasificacion|features)\.json$/.test(rel)) return 'usa "npm run casos -- categoria", "-- clasificar" o "-- feature", que respetan lo que editó la persona.';
    if (/^(\.perfil-navegador|web\/\.datos)(\/|$)/.test(rel)) return 'esa carpeta guarda sesiones y conversaciones privadas.';
    if (rel.startsWith('sql/resultados')) return 'sql/resultados tiene datos sin enmascarar. Solo debe leerlo el código de la prueba.';
    if (/^(Write|Edit)$/.test(herramienta) && rel.startsWith('ejecuciones/')) return 'los resultados se registran con "npm run ejecucion", que exige evidencia.';
  }
  if (/^mcp__playwright__/.test(herramienta)) {
    if ([].concat(entrada.paths ?? []).some((p) => /(^|[\\/])\.env$|sql[\\/]+resultados|perfil-navegador|web[\\/]+\.datos/i.test(String(p)))) return 'ese archivo no se puede subir a ningún sitio.';
    if (/browser_run_code/.test(herramienta)) return 'usa los pasos normales del navegador o una prueba en tests/.';
    if (typeof entrada.url === 'string' && entrada.url !== 'about:blank' && !hostPermitido(entrada.url, cfg)) return `${entrada.url} no está entre los hosts permitidos de la configuración.`;
  }
  return null;
}
