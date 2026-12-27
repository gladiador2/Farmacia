// Numeraciones y su selección al emitir (§7.1). Quien llama maneja la transacción.
import { consultar } from '../db/pool.ts';
import type { Ejecutor } from '../db/pool.ts';
import type { Ambiente } from '../domain/contratos.ts';

export interface NumeracionConTimbrado {
  id: number;
  timbradoId: number;
  timbradoNumero: string;
  timbradoFechaInicio: string;
  tipoDocumento: number;
  establecimiento: string;
  punto: string;
  ultimoNumero: number;
}

export interface NumeracionConAmbiente extends NumeracionConTimbrado {
  ambiente: Ambiente;
}

interface Fila {
  id: number;
  timbrado_id: number;
  timbrado_numero: string;
  timbrado_fecha_inicio: string;
  tipo_documento: number;
  establecimiento: string;
  punto: string;
  ultimo_numero: number;
  ambiente?: Ambiente;
}

function aNumeracion(f: Fila): NumeracionConTimbrado {
  return {
    id: f.id,
    timbradoId: f.timbrado_id,
    timbradoNumero: f.timbrado_numero,
    timbradoFechaInicio: f.timbrado_fecha_inicio,
    tipoDocumento: f.tipo_documento,
    establecimiento: f.establecimiento,
    punto: f.punto,
    ultimoNumero: f.ultimo_numero,
  };
}

const COLUMNAS = `n.id, n.timbrado_id, t.numero AS timbrado_numero, t.fecha_inicio AS timbrado_fecha_inicio,
       n.tipo_documento, n.establecimiento, n.punto, n.ultimo_numero`;

/** Elige la numeración vigente (§7.1). `fecha` es `YYYY-MM-DD`. Con `bloquear`, deja la fila bloqueada hasta el fin de la transacción. */
export async function seleccionarNumeracion(
  c: Ejecutor,
  s: { tipoDocumento: number; establecimiento: string; punto: string; ambiente: Ambiente; fecha: string },
  bloquear: boolean,
): Promise<NumeracionConTimbrado | null> {
  const filas = await consultar<Fila>(
    `SELECT ${COLUMNAS}
     FROM numeraciones n
     JOIN timbrados t ON t.id = n.timbrado_id
     JOIN puntos_expedicion p ON p.establecimiento = n.establecimiento AND p.codigo = n.punto
     JOIN establecimientos e ON e.codigo = n.establecimiento
     WHERE n.tipo_documento = $1 AND n.establecimiento = $2 AND n.punto = $3
       AND n.activo AND t.activo AND p.activo AND e.activo
       AND t.ambiente = $4
       AND t.fecha_inicio <= $5::date AND (t.fecha_fin IS NULL OR t.fecha_fin >= $5::date)
     ORDER BY t.fecha_inicio DESC, n.id DESC
     LIMIT 1
     ${bloquear ? 'FOR UPDATE OF n' : ''}`,
    [s.tipoDocumento, s.establecimiento, s.punto, s.ambiente, s.fecha],
    c,
  );
  const f = filas[0];
  return f === undefined ? null : aNumeracion(f);
}

/** La numeración por id, con el ambiente de su timbrado. Con `bloquear`, bloquea la fila de la numeración. */
export async function obtenerNumeracionConTimbrado(
  c: Ejecutor,
  id: number,
  bloquear = false,
): Promise<NumeracionConAmbiente | null> {
  const filas = await consultar<Fila>(
    `SELECT ${COLUMNAS}, t.ambiente
     FROM numeraciones n
     JOIN timbrados t ON t.id = n.timbrado_id
     WHERE n.id = $1
     ${bloquear ? 'FOR UPDATE OF n' : ''}`,
    [id],
    c,
  );
  const f = filas[0];
  if (f === undefined || f.ambiente === undefined) return null;
  return { ...aNumeracion(f), ambiente: f.ambiente };
}

export async function fijarUltimoNumero(c: Ejecutor, id: number, numero: number): Promise<void> {
  await consultar('UPDATE numeraciones SET ultimo_numero = $2 WHERE id = $1', [id, numero], c);
}

export interface FilaNumeracionEditable {
  id: number;
  ultimoNumero: number;
  activo: boolean;
}

/** La numeración por id, bloqueada hasta el fin de la transacción (la emisión también la bloquea). */
export async function bloquearNumeracion(c: Ejecutor, id: number): Promise<FilaNumeracionEditable | null> {
  const filas = await consultar<{ id: number; ultimo_numero: number; activo: boolean }>(
    'SELECT id, ultimo_numero, activo FROM numeraciones WHERE id = $1 FOR UPDATE',
    [id],
    c,
  );
  const f = filas[0];
  return f === undefined ? null : { id: f.id, ultimoNumero: f.ultimo_numero, activo: f.activo };
}

export async function insertarNumeracion(
  c: Ejecutor,
  d: { timbradoId: number; tipoDocumento: number; establecimiento: string; punto: string; ultimoNumero: number },
): Promise<number> {
  const filas = await consultar<{ id: number }>(
    `INSERT INTO numeraciones (timbrado_id, tipo_documento, establecimiento, punto, ultimo_numero)
     VALUES ($1, $2, $3, $4, $5) RETURNING id`,
    [d.timbradoId, d.tipoDocumento, d.establecimiento, d.punto, d.ultimoNumero],
    c,
  );
  return (filas[0] as { id: number }).id;
}

/** Sube `ultimo_numero`; devuelve false si `numero` sería menor que el actual. */
export async function subirUltimoNumero(c: Ejecutor, id: number, numero: number): Promise<boolean> {
  const filas = await consultar<{ id: number }>(
    'UPDATE numeraciones SET ultimo_numero = $2 WHERE id = $1 AND ultimo_numero <= $2 RETURNING id',
    [id, numero],
    c,
  );
  return filas.length > 0;
}

export async function fijarActivoNumeracion(c: Ejecutor, id: number, activo: boolean): Promise<void> {
  await consultar('UPDATE numeraciones SET activo = $2 WHERE id = $1', [id, activo], c);
}

export async function contarUsoDeNumeracion(c: Ejecutor, id: number): Promise<{ documentos: number; eventos: number }> {
  const [d] = await consultar<{ n: number }>('SELECT count(*)::int AS n FROM documentos WHERE numeracion_id = $1', [id], c);
  const [e] = await consultar<{ n: number }>('SELECT count(*)::int AS n FROM eventos WHERE numeracion_id = $1', [id], c);
  return { documentos: d?.n ?? 0, eventos: e?.n ?? 0 };
}

export async function eliminarNumeracion(c: Ejecutor, id: number): Promise<void> {
  await consultar('DELETE FROM numeraciones WHERE id = $1', [id], c);
}
