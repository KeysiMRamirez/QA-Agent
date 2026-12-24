// Inicia sesión en Claude con el programa oficial de Anthropic. Esta app nunca ve ni guarda la clave.
import { spawnSync } from 'node:child_process';
import fs from 'node:fs';
import { createRequire } from 'node:module';
import path from 'node:path';
import { parseEnv } from 'node:util';
import { ruta } from './comun.mjs';

export const VENCIDA = 'web/.datos/sesion-vencida';

export function claveApi() {
  if (process.env.ANTHROPIC_API_KEY) return process.env.ANTHROPIC_API_KEY;
  const f = ruta('.env');
  return fs.existsSync(f) ? parseEnv(fs.readFileSync(f, 'utf8')).ANTHROPIC_API_KEY || '' : '';
}
function programa() {
  const req = createRequire(import.meta.url);
  const sdk = createRequire(req.resolve('@anthropic-ai/claude-agent-sdk'));
  for (const sufijo of ['', '-musl']) {
    try {
      const dir = path.dirname(sdk.resolve(`@anthropic-ai/claude-agent-sdk-${process.platform}-${process.arch}${sufijo}/package.json`));
      const exe = path.join(dir, process.platform === 'win32' ? 'claude.exe' : 'claude');
      if (fs.existsSync(exe)) return exe;
    } catch { /* prueba la siguiente variante */ }
  }
  return null;
}
export function sesion() {
  if (claveApi()) return { conectado: true, metodo: 'clave de API' };
  const exe = programa();
  if (!exe) return { conectado: false, metodo: '', falta: true };
  const r = spawnSync(exe, ['auth', 'status'], { encoding: 'utf8', timeout: 20000 });
  try { const j = JSON.parse(r.stdout); return { conectado: !!j.loggedIn, metodo: j.loggedIn ? 'cuenta de Claude' : '', correo: j.email ?? '' }; }
  catch { return { conectado: false, metodo: '' }; }
}
if (process.argv[1] && import.meta.filename === path.resolve(process.argv[1])) {
  const vencida = !claveApi() && fs.existsSync(ruta(VENCIDA));
  if (sesion().conectado && !vencida && !process.argv.includes('--cambiar')) console.log('Ya hay una sesión de Claude iniciada.');
  else {
    const exe = programa();
    if (!exe) { console.error('Falta el programa de Claude. Ejecuta "npm ci" otra vez, sin omitir dependencias opcionales.'); process.exit(1); }
    if (vencida) console.log('Tu sesión de Claude venció. Entra otra vez con tu cuenta.');
    process.exitCode = spawnSync(exe, ['auth', 'login'], { stdio: 'inherit' }).status ?? 1;
    if (process.exitCode === 0) fs.rmSync(ruta(VENCIDA), { force: true });
  }
}
