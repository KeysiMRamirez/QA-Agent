// Convierte un Word a PDF. Usa Microsoft Word si está instalado; si no, lo dibuja con Edge. Todo ocurre en esta laptop.
import { execFile } from 'node:child_process';
import fs from 'node:fs';
import { createRequire } from 'node:module';
import path from 'node:path';
import { ruta, fallar } from './comun.mjs';

const require = createRequire(import.meta.url);
let sinWord = process.platform !== 'win32';

const GUION = `$ErrorActionPreference='Stop'; $w=$null; $d=$null
try { $w=New-Object -ComObject Word.Application; $w.Visible=$false; $w.DisplayAlerts=0; $w.AutomationSecurity=3
$d=$w.Documents.Open($env:QA_ORIGEN,$false,$true,$false); $d.ExportAsFixedFormat($env:QA_DESTINO,17) }
finally { if($d){$d.Close(0)}; if($w){$w.Quit(0)} }`;
const conWord = (origen, destino) => new Promise((ok, mal) => execFile('powershell.exe', ['-NoProfile', '-NonInteractive', '-Command', GUION], { timeout: 60000, windowsHide: true, env: { ...process.env, QA_ORIGEN: origen, QA_DESTINO: destino } }, (e) => (e ? mal(e) : ok())));

async function conNavegador(origen, destino) {
  const { chromium } = await import('@playwright/test');
  const nav = await chromium.launch({ channel: process.env.QA_NAVEGADOR || 'msedge' });
  try {
    const p = await nav.newPage();
    await p.route(/^(https?|ftp|file):/i, (r) => r.abort()); // el documento no puede pedir nada a internet
    await p.setContent('<!doctype html><meta charset="utf-8"><body></body>');
    await p.addScriptTag({ path: require.resolve('jszip/dist/jszip.min.js') });
    await p.addScriptTag({ path: ruta('scripts/lib/docx-preview.min.js') });
    const hoja = await p.evaluate(async (b64) => {
      const b = Uint8Array.from(atob(b64), (c) => c.charCodeAt(0));
      await window.docx.renderAsync(b, document.body, null, { inWrapper: false, breakPages: true, ignoreLastRenderedPageBreak: false, useBase64URL: true, renderAltChunks: false });
      await Promise.all([...document.images].map((i) => i.decode().catch(() => {})));
      const s = document.querySelector('section'), e = s && getComputedStyle(s);
      return s ? { ancho: s.offsetWidth, alto: parseFloat(e.minHeight) || 1056, sup: e.paddingTop, inf: e.paddingBottom, izq: e.paddingLeft, der: e.paddingRight } : null;
    }, fs.readFileSync(origen).toString('base64'));
    if (!hoja) fallar('El documento está vacío o no se pudo leer');
    // Los márgenes pasan a la hoja, para que también se respeten en las páginas que se cortan solas.
    await p.addStyleTag({ content: `@page{size:${hoja.ancho}px ${hoja.alto}px;margin:${hoja.sup} ${hoja.der} ${hoja.inf} ${hoja.izq}} html,body{margin:0;background:#fff} section{width:auto!important;min-height:0!important;padding:0!important;margin:0!important;box-shadow:none!important} section+section{break-before:page} header,footer{margin:0!important;min-height:0!important} img{max-width:100%} tr,img{break-inside:avoid}` });
    await p.pdf({ path: destino, preferCSSPageSize: true, printBackground: true });
  } finally { await nav.close(); }
}

const enCurso = new Map();
/** Devuelve la ruta del PDF. Solo convierte si no existe o si el Word cambió. */
export function aPdf(origen) {
  const destino = origen.replace(/\.docx$/i, '.pdf');
  if (fs.existsSync(destino) && fs.statSync(destino).mtimeMs >= fs.statSync(origen).mtimeMs) return Promise.resolve(destino);
  if (!enCurso.has(origen)) enCurso.set(origen, (async () => {
    const tmp = path.join(path.dirname(destino), `~${process.pid}-${Date.now()}.pdf`);
    try {
      if (!sinWord) try { await conWord(origen, tmp); } catch { sinWord = true; fs.rmSync(tmp, { force: true }); }
      if (!fs.existsSync(tmp)) await conNavegador(origen, tmp).catch((e) => fallar(`No pude crear el PDF: ${e.message.split('\n')[0]}`));
      fs.renameSync(tmp, destino);
      return destino;
    } finally { fs.rmSync(tmp, { force: true }); enCurso.delete(origen); }
  })());
  return enCurso.get(origen);
}
