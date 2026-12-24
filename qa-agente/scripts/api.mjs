// npm run api -- postman/coleccion.json postman/qa.environment.json
// Requiere el Postman CLI: https://learning.postman.com/docs/postman-cli/postman-cli-installation/
import { spawnSync } from 'node:child_process';
import fs from 'node:fs';
import { leerJson, hostPermitido, config, fallar, principal, esDirecto, ruta } from './comun.mjs';

export function urlsDe(coleccion, ambiente) {
  const vars = {};
  for (const v of [...(coleccion.variable ?? []), ...(ambiente?.values ?? [])]) if (v.enabled !== false) vars[v.key] = String(v.value ?? '');
  const resolver = (s) => { for (let i = 0; i < 5; i++) s = s.replace(/\{\{([^}]+)\}\}/g, (m, k) => vars[k.trim()] ?? m); return s; };
  const urls = [];
  const recorrer = (items) => (items ?? []).forEach((i) => {
    if (i.item) return recorrer(i.item);
    const u = typeof i.request === 'string' ? i.request : i.request?.url?.raw ?? i.request?.url;
    if (typeof u === 'string') { const r = resolver(u); urls.push(/^https?:\/\//i.test(r) ? r : `http://${r}`); }
  });
  recorrer(coleccion.item);
  return urls;
}

if (esDirecto(import.meta)) principal((o) => {
  const [col, amb] = o._;
  if (!col) fallar('Uso: api <coleccion.json> [ambiente.json]');
  for (const p of [col, amb].filter(Boolean)) if (!/^[\w./\\ -]+$/.test(p)) fallar(`Ruta con caracteres no admitidos: ${p}`);
  const cfg = config();
  const malas = [...new Set(urlsDe(leerJson(col), amb && leerJson(amb)).filter((u) => !hostPermitido(u, cfg)))];
  if (malas.length) fallar(`La colección apunta a hosts no autorizados:\n- ${malas.join('\n- ')}`);
  fs.mkdirSync(ruta('test-results'), { recursive: true });
  const args = ['collection', 'run', `"${col}"`, ...(amb ? ['-e', `"${amb}"`] : []), '--reporters', 'cli,json', '--reporter-json-export', '"test-results/postman.json"'];
  const r = spawnSync(['postman', ...args].join(' '), { cwd: ruta(), stdio: 'inherit', shell: true });
  if (r.status === 127 || r.status === 9009) fallar('No encuentro el Postman CLI. Instálalo o ejecuta las pruebas de API con Playwright.');
  process.exitCode = r.status ?? 1;
});
