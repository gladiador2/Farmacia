// Repositorio de lotes enviados a SIFEN (tabla lotes, §9.7). La transacción la maneja quien llama.
import { consultar } from '../db/pool.ts';
import type { Ejecutor } from '../db/pool.ts';

export interface NuevoLote {
  ambiente: 'test' | 'prod';
  /** dProtConsLote */
  numeroLote: string;
  codigoRespuesta: string | null;
  mensajeRespuesta: string | null;
  proximaConsultaEn: Date;
}

/** Inserta un lote `en_proceso` y devuelve su id. */
export async function crearLote(c: Ejecutor, l: NuevoLote): Promise<number> {
  const filas = await consultar<{ id: number }>(
    `INSERT INTO lotes (ambiente, numero_lote, estado, codigo_respuesta, mensaje_respuesta, proxima_consulta_en)
     VALUES ($1, $2, 'en_proceso', $3, $4, $5)
     RETURNING id`,
    [l.ambiente, l.numeroLote, l.codigoRespuesta, l.mensajeRespuesta, l.proximaConsultaEn],
    c,
  );
  return (filas[0] as { id: number }).id;
}

export interface FilaLote {
  id: number;
  ambiente: 'test' | 'prod';
  numeroLote: string;
  estado: 'en_proceso' | 'concluido' | 'inexistente' | 'error';
  codigoRespuesta: string | null;
  mensajeRespuesta: string | null;
  consultas: number;
  proximaConsultaEn: Date | null;
  enviadoEn: Date;
  concluidoEn: Date | null;
}

interface ColumnasLote {
  id: number;
  ambiente: 'test' | 'prod';
  numero_lote: string;
  estado: FilaLote['estado'];
  codigo_respuesta: string | null;
  mensaje_respuesta: string | null;
  consultas: number;
  proxima_consulta_en: Date | null;
  enviado_en: Date;
  concluido_en: Date | null;
}

export async function obtenerLote(c: Ejecutor, id: number): Promise<FilaLote | null> {
  const filas = await consultar<ColumnasLote>(
    `SELECT id, ambiente, numero_lote, estado, codigo_respuesta, mensaje_respuesta, consultas,
            proxima_consulta_en, enviado_en, concluido_en
     FROM lotes WHERE id = $1`,
    [id],
    c,
  );
  const f = filas[0];
  if (f === undefined) return null;
  return {
    id: f.id,
    ambiente: f.ambiente,
    numeroLote: f.numero_lote,
    estado: f.estado,
    codigoRespuesta: f.codigo_respuesta,
    mensajeRespuesta: f.mensaje_respuesta,
    consultas: f.consultas,
    proximaConsultaEn: f.proxima_consulta_en,
    enviadoEn: f.enviado_en,
    concluidoEn: f.concluido_en,
  };
}

export interface CambiosLote {
  estado?: FilaLote['estado'];
  codigoRespuesta?: string | null;
  mensajeRespuesta?: string | null;
  /** Suma una consulta. */
  sumarConsulta?: boolean;
  proximaConsultaEn?: Date | null;
  /** Escribe `concluido_en = now()`. */
  concluir?: boolean;
}

/** Actualiza solo los campos que vienen. Los nombres de columna son fijos. */
export async function actualizarLote(c: Ejecutor, id: number, cambios: CambiosLote): Promise<void> {
  const sql: string[] = [];
  const valores: unknown[] = [id];
  const asignar = (columna: string, valor: unknown): void => {
    valores.push(valor);
    sql.push(`${columna} = $${valores.length}`);
  };
  if (cambios.estado !== undefined) asignar('estado', cambios.estado);
  if (cambios.codigoRespuesta !== undefined) asignar('codigo_respuesta', cambios.codigoRespuesta);
  if (cambios.mensajeRespuesta !== undefined) asignar('mensaje_respuesta', cambios.mensajeRespuesta);
  if (cambios.proximaConsultaEn !== undefined) asignar('proxima_consulta_en', cambios.proximaConsultaEn);
  if (cambios.sumarConsulta === true) sql.push('consultas = consultas + 1');
  if (cambios.concluir === true) sql.push('concluido_en = now()');
  if (sql.length === 0) return;
  await consultar(`UPDATE lotes SET ${sql.join(', ')} WHERE id = $1`, valores, c);
}

/** Documentos del lote que siguen `en_lote`, por id. */
export async function documentosDelLote(c: Ejecutor, loteId: number): Promise<Array<{ id: number; cdc: string }>> {
  return consultar<{ id: number; cdc: string }>(
    `SELECT id, cdc FROM documentos WHERE lote_id = $1 AND estado = 'en_lote' ORDER BY id`,
    [loteId],
    c,
  );
}

/**
 * Toma un lote `en_proceso` y vencido de `ambiente` (FR-1: el actual) con FOR UPDATE SKIP LOCKED y corre su
 * `proxima_consulta_en` `arriendoSegundos` hacia adelante, así otro revisor no lo toma mientras se consulta. La
 * transacción la maneja quien llama y se cierra antes de llamar a SIFEN.
 */
export async function tomarLoteVencido(c: Ejecutor, arriendoSegundos: number, ambiente: 'test' | 'prod'): Promise<number | null> {
  const filas = await consultar<{ id: number }>(
    `SELECT id FROM lotes
     WHERE estado = 'en_proceso' AND ambiente = $1 AND proxima_consulta_en <= now()
     ORDER BY proxima_consulta_en, id
     FOR UPDATE SKIP LOCKED
     LIMIT 1`,
    [ambiente],
    c,
  );
  const fila = filas[0];
  if (fila === undefined) return null;
  await consultar(`UPDATE lotes SET proxima_consulta_en = now() + make_interval(secs => $2) WHERE id = $1`, [fila.id, arriendoSegundos], c);
  return fila.id;
}
