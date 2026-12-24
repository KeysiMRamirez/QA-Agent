// npm run db -- --probar --base oracle            Comprueba la conexión
// npm run db -- sql/clientes.sql --base oracle    Ejecuta una consulta de solo lectura en la base de QA
// npm run db -- sql/clientes.sql --revisar        Solo la valida, sin conectarse
// --base se puede omitir si hay una sola conexión en config/qa.config.json
import fs from 'node:fs';
import path from 'node:path';
import { actual } from './ejecucion.mjs';
import { config, cargarEnv, exigirEnv, escribirJson, fallar, principal, esDirecto, RAIZ } from './comun.mjs';

const PROHIBIDAS = ['INSERT', 'UPDATE', 'DELETE', 'MERGE', 'DROP', 'ALTER', 'CREATE', 'TRUNCATE', 'GRANT', 'REVOKE', 'EXEC', 'EXECUTE', 'CALL', 'BEGIN', 'DECLARE', 'COMMIT', 'ROLLBACK', 'INTO', 'LOCK', 'OPENROWSET', 'OPENQUERY', 'OPENDATASOURCE', 'WAITFOR', 'SHUTDOWN', 'RENAME'];

// Quita comentarios, textos e identificadores entre comillas para revisar solo la estructura.
function esqueleto(sql) {
  return sql.replace(/'(?:[^']|'')*'|"(?:[^"]|"")*"|\[[^\]]*\]|--[^\r\n]*|\/\*[\s\S]*?\*\//g, (m) => (m.startsWith('--') || m.startsWith('/*') ? ' ' : ' x '));
}
export function validarSql(sql) {
  if (/\bq'/i.test(sql)) fallar("No se admite la sintaxis q'...' de Oracle: usa comillas simples.");
  const limpio = sql.trim().replace(/;\s*$/, '');
  const s = esqueleto(limpio);
  if (/['"]|\/\*/.test(s)) fallar('La consulta tiene comillas o comentarios sin cerrar.');
  if (s.includes(';')) fallar('Solo se admite una sentencia por archivo.');
  if (!/^\s*(SELECT|WITH)\b/i.test(s)) fallar('Solo se admiten consultas SELECT.');
  const mala = PROHIBIDAS.find((p) => new RegExp(`\\b${p}\\b`, 'i').test(s));
  if (mala) fallar(`"${mala}" no está permitido: esta herramienta es de solo lectura.`);
  if (/\bFOR\s+UPDATE\b/i.test(s)) fallar('FOR UPDATE bloquea registros y no está permitido.');
  if (/\b(DBMS|UTL)_\w+/i.test(s)) fallar('No se permiten paquetes DBMS_ o UTL_.');
  return limpio;
}

const norm = (s) => s.normalize('NFD').replace(/[\u0300-\u036f]/g, '').toLowerCase();
export function enmascarar(filas, sensibles) {
  const claves = sensibles.map(norm);
  return filas.map((f) => Object.fromEntries(Object.entries(f).map(([k, v]) => {
    if (v == null || !claves.some((c) => norm(k).includes(c))) return [k, v];
    const s = String(v);
    return [k, s.length > 4 ? '*'.repeat(s.length - 4) + s.slice(-4) : '****'];
  })));
}

async function oracle(sql, bd, con, cred) {
  const { default: db } = await import('oracledb');
  if (con.clienteOracle) db.initOracleClient({ libDir: con.clienteOracle });
  const cx = await db.getConnection({ user: cred.usuario, password: cred.clave, connectString: cred.conexion });
  try {
    cx.callTimeout = bd.timeoutSegundos * 1000;
    await cx.execute('SET TRANSACTION READ ONLY');
    return (await cx.execute(sql, [], { outFormat: db.OUT_FORMAT_OBJECT, maxRows: bd.maxFilas })).rows;
  } finally { await cx.close(); }
}
async function sqlserver(sql, bd, con, cred) {
  const { default: mssql } = await import('mssql');
  const { servidores: [servidor], puerto, base } = partirConexion(cred.conexion);
  const pool = await new mssql.ConnectionPool({
    user: cred.usuario, password: cred.clave, server: servidor, port: puerto ?? 1433, database: base,
    requestTimeout: bd.timeoutSegundos * 1000, options: { readOnlyIntent: true, trustServerCertificate: false },
  }).connect();
  const tx = new mssql.Transaction(pool);
  try {
    await tx.begin();
    const r = await new mssql.Request(tx).query(`SET ROWCOUNT ${Number(bd.maxFilas)}; ${sql}`);
    return r.recordset ?? [];
  } finally { try { await tx.rollback(); } catch { /* ya cerrada */ } await pool.close(); }
}

export function partirConexion(c) {
  const t = (c ?? '').trim();
  if (t.startsWith('(')) { // descriptor de Oracle: se revisan todos los servidores que mencione
    const servidores = [...t.matchAll(/\(\s*HOST\s*=\s*([^)\s]+)\s*\)/gi)].map((m) => m[1]);
    const declarados = (t.match(/\bHOST\s*=/gi) ?? []).length;
    if (!servidores.length || servidores.length !== declarados || /HTTPS_PROXY|SOURCE_ROUTE/i.test(t)) fallar('No reconozco los servidores del descriptor de conexión.');
    return { servidores };
  }
  const m = /^([^:,/\s()]+)(?:[:,](\d+))?\/([^\s?()]+)$/.exec(t);
  if (!m) fallar('La conexión debe tener la forma servidor:puerto/servicio. No se admiten alias de tnsnames.ora.');
  return { servidores: [m[1]], puerto: m[2] && Number(m[2]), base: m[3] };
}

export function elegirBase(bd, nombre) {
  const nombres = Object.keys(bd.conexiones ?? {});
  if (!nombres.length) fallar('No hay conexiones en baseDatos.conexiones de config/qa.config.json');
  if (typeof nombre !== 'string') {
    if (nombres.length > 1) fallar(`Indica --base con una de estas: ${nombres.join(', ')}`);
    [nombre] = nombres;
  }
  if (!nombres.includes(nombre)) fallar(`No existe la conexión "${nombre}". Disponibles: ${nombres.join(', ')}`);
  if (!/^[a-z0-9_]+$/i.test(nombre)) fallar(`Nombre de conexión inválido: ${nombre}`);
  return nombre;
}

const AYUDA = [
  [/NJS-138/, 'La versión de Oracle es anterior a 12.1. Instala Oracle Instant Client y pon su carpeta en "clienteOracle" de la configuración.'],
  [/NJS-533|ORA-12660|NJS-529/, 'El servidor exige cifrado de red de Oracle (NNE). Instala Oracle Instant Client y pon su carpeta en "clienteOracle" de la configuración.'],
  [/DPI-1047|DPI-1072/, 'No pude cargar Oracle Instant Client. Revisa la carpeta de "clienteOracle" y que sea de 64 bits.'],
  [/ORA-01017|Login failed/, 'Usuario o clave incorrectos. Revísalos en .env antes de reintentar: varios intentos fallidos pueden bloquear la cuenta.'],
  [/ORA-28000/, 'La cuenta está bloqueada. Debe desbloquearla el DBA.'],
  [/ORA-28001/, 'La clave venció. Cámbiala y actualiza .env.'],
  [/ORA-12514|NJS-518/, 'El servidor responde, pero no conoce ese servicio. Verifica si el nombre es un servicio o un SID.'],
  [/ORA-12505|NJS-517/, 'El servidor responde, pero no conoce ese SID.'],
  [/NJS-515|NJS-512|NJS-514/, 'El formato de la conexión no es válido. Debe ser servidor:1521/servicio, con el nombre completo del servicio.'],
  [/NJS-503|NJS-510|NJS-511|ORA-12170|ORA-12541|ENOTFOUND|ECONNREFUSED|ETIMEOUT|ETIMEDOUT/, 'No pude llegar al servidor. Revisa la VPN, el nombre del servidor y el puerto.'],
  [/ORA-00942/, 'La tabla no existe o el usuario no tiene permiso para leerla.'],
];

/** Si hay una corrida en curso sin base anotada, deja constancia de la que se consultó. */
function anotarBase(nombre) {
  try { const { archivo, datos } = actual(); if (!datos.base && datos.resultados.some((r) => r.estado === 'Untested')) escribirJson(archivo, { ...datos, base: nombre }); } catch { /* todavía no hay corrida */ }
}
if (esDirecto(import.meta)) principal(async (o) => {
  const archivo = o._[0];
  if (!archivo && !o.probar) fallar('Uso: db <archivo.sql> [--base nombre] [--revisar]   o   db --probar [--base nombre]');
  let sql;
  if (archivo) {
    const abs = path.resolve(RAIZ, archivo);
    if (!fs.existsSync(abs)) fallar(`No existe ${archivo}`);
    sql = validarSql(fs.readFileSync(abs, 'utf8').replace(/^\uFEFF/, ''));
    if (o.revisar) return console.log('OK: consulta de solo lectura');
  }

  const bd = config().baseDatos;
  const nombre = elegirBase(bd, o.base);
  const con = bd.conexiones[nombre];
  if (!['oracle', 'sqlserver'].includes(con.motor)) fallar(`El motor de "${nombre}" debe ser "oracle" o "sqlserver".`);
  cargarEnv();
  const pre = `DB_${nombre.toUpperCase()}_`;
  exigirEnv(`${pre}USER`, `${pre}PASSWORD`, `${pre}CONEXION`);
  const cred = { usuario: process.env[`${pre}USER`], clave: process.env[`${pre}PASSWORD`], conexion: process.env[`${pre}CONEXION`].trim() };
  const permitidos = (con.servidoresPermitidos ?? []).map((s) => s.toLowerCase());
  if (!partirConexion(cred.conexion).servidores.every((s) => permitidos.includes(s.toLowerCase()))) fallar(`El servidor de ${pre}CONEXION no está en servidoresPermitidos de "${nombre}". Solo se consultan bases de QA.`);

  const ejecutar = con.motor === 'oracle' ? oracle : sqlserver;
  let filas;
  try { filas = await ejecutar(sql ?? (con.motor === 'oracle' ? 'SELECT 1 AS OK FROM DUAL' : 'SELECT 1 AS OK'), bd, con, cred); }
  catch (e) {
    const detalle = `${e.code ?? ''} ${e.message}`;
    const pista = AYUDA.find(([r]) => r.test(detalle))?.[1];
    fallar(`${pista ? pista + '\n' : ''}Detalle: ${e.message.split('\n')[0]}`);
  }
  if (!archivo) return console.log(`Conexión correcta con "${nombre}"`);

  // El archivo local guarda los datos completos para usarlos en las pruebas; en pantalla salen enmascarados.
  const salida = `sql/resultados/${path.basename(archivo, '.sql')}.json`;
  escribirJson(salida, filas);
  console.log(JSON.stringify(enmascarar(filas, bd.columnasSensibles), null, 2));
  anotarBase(nombre);
  console.log(`${filas.length} filas de "${nombre}" (máximo ${bd.maxFilas}). Guardadas en ${salida}`);
});
