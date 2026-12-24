// Categorías de los casos (módulos del portal y tipos de cliente) y en cuáles va cada caso.
// La persona las edita en la app. El agente las propone con "npm run casos -- categoria" y "-- clasificar".
import fs from 'node:fs';
import { leerJson, escribirJson, fallar, ruta } from './comun.mjs';

const ARBOL = 'conocimiento/categorias.json';
const CLASES = 'conocimiento/clasificacion.json';
export const EJES = ['modulos', 'clientes'];
const n = (id, nombre, ...hijos) => ({ id, nombre, hijos });

// Punto de partida, con el ejemplo de una tienda en línea. Cámbialo en la app con "Editar categorías".
// "transversal" debe existir: ahí van los casos que aplican a más de un módulo.
const INICIALES = {
  modulos: [
    n('catalogo', 'Catálogo'), n('carrito', 'Carrito'), n('pagos', 'Pagos'), n('envios', 'Envíos'),
    n('transversal', 'Transversales', n('acceso', 'Inicio de sesión'), n('otp', 'Código de verificación'), n('correos', 'Correos y avisos')),
  ],
  clientes: [
    n('nuevo', 'Clientes nuevos'),
    n('existente', 'Clientes existentes', n('frecuente', 'Frecuentes'), n('sin-direccion', 'Sin dirección guardada')),
    n('invitado', 'Invitados'),
  ],
  descartadas: [],
};

const existe = (p) => fs.existsSync(ruta(p));
const llave = (s) => String(s).normalize('NFD').replace(/[\u0300-\u036f]/g, '').toLowerCase().replace(/[^a-z0-9]+/g, '-').replace(/^-|-$/g, '');
export const categorias = () => (existe(ARBOL) ? leerJson(ARBOL) : structuredClone(INICIALES));
const clases = () => (existe(CLASES) ? leerJson(CLASES) : {});

export function aplanar(nodos, padre = null, r = []) {
  for (const x of nodos ?? []) { r.push({ id: x.id, nombre: x.nombre, padre }); aplanar(x.hijos, x.id, r); }
  return r;
}

/** Clasificación vigente de un caso, sin categorías que ya no existen. */
export function claseDe(id, c = categorias(), todas = clases()) {
  const d = todas[id] ?? {};
  return { ...Object.fromEntries(EJES.map((e) => { const v = new Set(aplanar(c[e]).map((x) => x.id)); return [e, (d[e] ?? []).filter((x) => v.has(x))]; })), por: d.por ?? null, usuario: d.usuario ?? '' };
}
export const clasificacion = () => { const c = categorias(), t = clases(); return (id) => claseDe(id, c, t); };

/** Guarda el árbol que editó la persona. Los casos de una categoría eliminada pasan a la que la contenía. */
export function guardarArbol(nuevo) {
  const antes = categorias(), sal = { descartadas: [...(antes.descartadas ?? [])] }, reemplazo = {};
  for (const eje of EJES) {
    const previas = new Map(aplanar(antes[eje]).map((x) => [x.id, x])), usados = new Set();
    const limpiar = (nodos, nivel) => {
      if (!Array.isArray(nodos) || nivel > 3) fallar('Las categorías admiten hasta tres niveles');
      const nombres = new Set();
      return nodos.map((x) => {
        const nombre = String(x?.nombre ?? '').replace(/\s+/g, ' ').trim();
        if (!nombre) fallar('Hay una categoría sin nombre');
        if (nombre.length > 60) fallar(`"${nombre.slice(0, 30)}…" es demasiado largo`);
        if (nombres.has(llave(nombre))) fallar(`"${nombre}" está repetida en el mismo grupo`);
        nombres.add(llave(nombre));
        let id = previas.has(x.id) && !usados.has(x.id) ? x.id : llave(nombre) || 'categoria';
        for (let k = 2, base = id; usados.has(id) || (id !== x.id && previas.has(id)); k++) id = `${base}-${k}`;
        usados.add(id);
        return { id, nombre, ...(x.fuente && previas.has(x.id) && { fuente: String(x.fuente).slice(0, 60) }), hijos: limpiar(x.hijos ?? [], nivel + 1) };
      });
    };
    sal[eje] = limpiar(nuevo?.[eje], 1);
    if (eje === 'modulos' && !sal.modulos.some((x) => x.id === 'transversal')) fallar('"Transversales" no se puede eliminar: ahí van los casos que aplican a más de un módulo. Sí puedes cambiarle el nombre.');
    for (const [id, x] of previas) if (!usados.has(id)) {
      let p = x.padre; while (p && !usados.has(p)) p = previas.get(p)?.padre ?? null;
      reemplazo[`${eje}:${id}`] = p;
      sal.descartadas.push({ eje, nombre: llave(x.nombre) });
    }
    const hoy = new Set(aplanar(sal[eje]).map((x) => llave(x.nombre)));
    sal.descartadas = sal.descartadas.filter((d) => d.eje !== eje || !hoy.has(d.nombre));
  }
  const t = clases();
  for (const d of Object.values(t)) for (const eje of EJES) d[eje] = [...new Set((d[eje] ?? []).map((id) => (`${eje}:${id}` in reemplazo ? reemplazo[`${eje}:${id}`] : id)).filter(Boolean))];
  escribirJson(ARBOL, sal);
  escribirJson(CLASES, t);
}

/** El agente agrega una categoría que encontró en Jira o TestRail. */
export function agregar(eje, nombre, dentro, fuente) {
  if (!EJES.includes(eje)) fallar(`Indica ${EJES.join(' o ')}`);
  nombre = String(nombre ?? '').replace(/\s+/g, ' ').trim();
  if (!nombre || nombre.length > 60) fallar('Indica un nombre de hasta 60 letras');
  if (typeof fuente !== 'string') fallar('Indica --fuente con la historia de Jira o la sección de TestRail donde aparece');
  const c = categorias(), k = llave(nombre), ya = aplanar(c[eje]).find((x) => llave(x.nombre) === k);
  if (ya) fallar(`Ya existe "${ya.nombre}" (${ya.id})`);
  if ((c.descartadas ?? []).some((d) => d.eje === eje && d.nombre === k)) fallar(`La persona eliminó "${nombre}". No la vuelvas a crear.`);
  const buscar = (l, nivel = 1) => { for (const x of l) { if (x.id === dentro) return { x, nivel }; const r = buscar(x.hijos ?? [], nivel + 1); if (r) return r; } return null; };
  let lista = c[eje];
  if (typeof dentro === 'string') {
    const p = buscar(c[eje]) ?? fallar(`No existe la categoría ${dentro}`);
    if (p.nivel >= 3) fallar('Las categorías admiten hasta tres niveles');
    lista = p.x.hijos ??= [];
  }
  const ids = new Set(aplanar(c[eje]).map((x) => x.id));
  let id = k; for (let i = 2; ids.has(id); i++) id = `${k}-${i}`;
  lista.push({ id, nombre, fuente, hijos: [] });
  escribirJson(ARBOL, c);
  return id;
}

export function asignar(caso, { modulos = [], clientes = [] }, por, usuario) {
  const c = categorias(), t = clases();
  if (por === 'agente' && t[caso]?.por === 'persona') fallar(`La persona ya clasificó ${caso}. No lo cambies.`);
  const d = { modulos, clientes };
  for (const eje of EJES) {
    const v = new Set(aplanar(c[eje]).map((x) => x.id)), mala = d[eje].find((x) => !v.has(x));
    if (mala) fallar(`No existe "${mala}" en ${eje}. Disponibles: ${[...v].join(', ')}`);
  }
  t[caso] = { modulos: [...new Set(modulos)], clientes: [...new Set(clientes)], por, ...(usuario && { usuario }) };
  escribirJson(CLASES, t);
}
export const texto = (c = categorias()) => EJES.map((e) => { const l = (ns, s) => (ns ?? []).map((x) => `${s}${x.id}: ${x.nombre}\n${l(x.hijos, `${s}  `)}`).join(''); return `${e}\n${l(c[e], '  ')}`; }).join('');
