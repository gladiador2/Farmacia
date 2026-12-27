// Establecimientos y puntos de expedición.
import { consultar } from '../db/pool.ts';
import type { Ejecutor } from '../db/pool.ts';

export interface Establecimiento {
  codigo: string;
  denominacion: string | null;
  direccion: string;
  numeroCasa: number;
  complementoDireccion1: string | null;
  complementoDireccion2: string | null;
  departamento: number;
  distrito: number;
  ciudad: number;
  telefono: string;
  email: string;
  activo: boolean;
}

export interface PuntoExpedicion {
  establecimiento: string;
  codigo: string;
  descripcion: string | null;
  activo: boolean;
}

const COLUMNAS = `codigo, denominacion, direccion, numero_casa AS "numeroCasa",
  complemento_direccion1 AS "complementoDireccion1", complemento_direccion2 AS "complementoDireccion2",
  departamento, distrito, ciudad, telefono, email, activo`;

export async function listarEstablecimientos(c: Ejecutor, o: { soloActivos: boolean }): Promise<Establecimiento[]> {
  return consultar<Establecimiento>(
    `SELECT ${COLUMNAS} FROM establecimientos ${o.soloActivos ? 'WHERE activo' : ''} ORDER BY codigo`,
    [],
    c,
  );
}

export async function obtenerEstablecimiento(c: Ejecutor, codigo: string): Promise<Establecimiento | null> {
  const filas = await consultar<Establecimiento>(`SELECT ${COLUMNAS} FROM establecimientos WHERE codigo = $1`, [codigo], c);
  return filas[0] ?? null;
}

export async function obtenerPunto(c: Ejecutor, establecimiento: string, codigo: string): Promise<PuntoExpedicion | null> {
  const filas = await consultar<PuntoExpedicion>(
    'SELECT establecimiento, codigo, descripcion, activo FROM puntos_expedicion WHERE establecimiento = $1 AND codigo = $2',
    [establecimiento, codigo],
    c,
  );
  return filas[0] ?? null;
}

export interface DatosEstablecimiento {
  denominacion: string | null;
  direccion: string;
  numeroCasa: number;
  complementoDireccion1: string | null;
  complementoDireccion2: string | null;
  departamento: number;
  distrito: number;
  ciudad: number;
  telefono: string;
  email: string;
}

/** Todos los puntos de expedición, ordenados por establecimiento y código. */
export async function listarPuntos(c: Ejecutor): Promise<PuntoExpedicion[]> {
  return consultar<PuntoExpedicion>(
    'SELECT establecimiento, codigo, descripcion, activo FROM puntos_expedicion ORDER BY establecimiento, codigo',
    [],
    c,
  );
}

export async function insertarEstablecimiento(c: Ejecutor, codigo: string, d: DatosEstablecimiento): Promise<void> {
  await consultar(
    `INSERT INTO establecimientos (codigo, denominacion, direccion, numero_casa, complemento_direccion1,
       complemento_direccion2, departamento, distrito, ciudad, telefono, email)
     VALUES ($1, $2, $3, $4, $5, $6, $7, $8, $9, $10, $11)`,
    [codigo, d.denominacion, d.direccion, d.numeroCasa, d.complementoDireccion1, d.complementoDireccion2,
      d.departamento, d.distrito, d.ciudad, d.telefono, d.email],
    c,
  );
}

export async function actualizarEstablecimiento(c: Ejecutor, codigo: string, d: DatosEstablecimiento & { activo: boolean }): Promise<void> {
  await consultar(
    `UPDATE establecimientos SET denominacion = $2, direccion = $3, numero_casa = $4, complemento_direccion1 = $5,
       complemento_direccion2 = $6, departamento = $7, distrito = $8, ciudad = $9, telefono = $10, email = $11, activo = $12
     WHERE codigo = $1`,
    [codigo, d.denominacion, d.direccion, d.numeroCasa, d.complementoDireccion1, d.complementoDireccion2,
      d.departamento, d.distrito, d.ciudad, d.telefono, d.email, d.activo],
    c,
  );
}

/** Numeraciones y documentos que cuelgan de un establecimiento (con `punto`, solo de ese punto). */
export async function contarUsoDeEstablecimiento(
  c: Ejecutor,
  establecimiento: string,
  punto?: string,
): Promise<{ numeraciones: number; documentos: number }> {
  const parametros = punto === undefined ? [establecimiento] : [establecimiento, punto];
  const filtro = punto === undefined ? 'establecimiento = $1' : 'establecimiento = $1 AND punto = $2';
  const [n] = await consultar<{ n: number }>(`SELECT count(*)::int AS n FROM numeraciones WHERE ${filtro}`, parametros, c);
  const [d] = await consultar<{ n: number }>(`SELECT count(*)::int AS n FROM documentos WHERE ${filtro}`, parametros, c);
  return { numeraciones: n?.n ?? 0, documentos: d?.n ?? 0 };
}

export async function eliminarEstablecimientoConPuntos(c: Ejecutor, codigo: string): Promise<void> {
  await consultar('DELETE FROM puntos_expedicion WHERE establecimiento = $1', [codigo], c);
  await consultar('DELETE FROM establecimientos WHERE codigo = $1', [codigo], c);
}

export async function insertarPunto(c: Ejecutor, p: { establecimiento: string; codigo: string; descripcion: string | null }): Promise<void> {
  await consultar(
    'INSERT INTO puntos_expedicion (establecimiento, codigo, descripcion) VALUES ($1, $2, $3)',
    [p.establecimiento, p.codigo, p.descripcion],
    c,
  );
}

export async function actualizarPunto(
  c: Ejecutor,
  establecimiento: string,
  codigo: string,
  d: { descripcion: string | null; activo: boolean },
): Promise<void> {
  await consultar(
    'UPDATE puntos_expedicion SET descripcion = $3, activo = $4 WHERE establecimiento = $1 AND codigo = $2',
    [establecimiento, codigo, d.descripcion, d.activo],
    c,
  );
}

export async function eliminarPunto(c: Ejecutor, establecimiento: string, codigo: string): Promise<void> {
  await consultar('DELETE FROM puntos_expedicion WHERE establecimiento = $1 AND codigo = $2', [establecimiento, codigo], c);
}
