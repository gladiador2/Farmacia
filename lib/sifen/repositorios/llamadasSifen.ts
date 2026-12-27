// Registro de las llamadas a SIFEN (tabla sifen_llamadas, §13.2).
import { consultar } from '../db/pool.ts';
import type { RegistroLlamada } from '../sifen/cliente.ts';

export async function registrarLlamada(r: RegistroLlamada): Promise<void> {
  await consultar(
    `INSERT INTO sifen_llamadas
       (operacion, ambiente, simulado, documento_id, lote_id, evento_id, resultado,
        codigo_respuesta, mensaje, respuesta, error, duracion_ms, usuario_id)
     VALUES ($1, $2, $3, $4, $5, $6, $7, $8, $9, $10::jsonb, $11, $12, $13)`,
    [
      r.operacion,
      r.ambiente,
      r.simulado,
      r.ctx.documentoId ?? null,
      r.ctx.loteId ?? null,
      r.ctx.eventoId ?? null,
      r.resultado,
      r.codigoRespuesta,
      r.mensaje,
      r.respuesta === undefined || r.respuesta === null ? null : JSON.stringify(r.respuesta),
      r.error,
      Math.max(0, Math.round(r.duracionMs)),
      r.ctx.usuarioId ?? null,
    ],
  );
}

export interface FiltroLlamadas {
  documentoId?: number | undefined;
  operacion?: string | undefined;
  pagina: number;
  porPagina: number;
}

export interface FilaLlamada {
  id: number;
  operacion: string;
  ambiente: 'test' | 'prod';
  simulado: boolean;
  documento_id: number | null;
  resultado: 'respuesta' | 'error_comunicacion';
  codigo_respuesta: string | null;
  mensaje: string | null;
  error: string | null;
  duracion_ms: number;
  creado_en: Date;
}

/** Lista las llamadas, de la más reciente a la más antigua. Nunca selecciona `respuesta` (puede ser grande). */
export async function listarLlamadas(f: FiltroLlamadas): Promise<{ filas: FilaLlamada[]; total: number }> {
  const condiciones: string[] = [];
  const parametros: unknown[] = [];
  if (f.documentoId !== undefined) {
    parametros.push(f.documentoId);
    condiciones.push(`documento_id = $${parametros.length}`);
  }
  if (f.operacion !== undefined) {
    parametros.push(f.operacion);
    condiciones.push(`operacion = $${parametros.length}`);
  }
  const donde = condiciones.length > 0 ? `WHERE ${condiciones.join(' AND ')}` : '';
  const total = await consultar<{ n: string }>(`SELECT count(*)::text AS n FROM sifen_llamadas ${donde}`, parametros);
  const limite = parametros.length + 1;
  const filas = await consultar<FilaLlamada>(
    `SELECT id, operacion, ambiente, simulado, documento_id, resultado, codigo_respuesta, mensaje, error, duracion_ms, creado_en
       FROM sifen_llamadas ${donde}
      ORDER BY creado_en DESC, id DESC
      LIMIT $${limite} OFFSET $${limite + 1}`,
    [...parametros, f.porPagina, (f.pagina - 1) * f.porPagina],
  );
  return { filas, total: Number((total[0] as { n: string }).n) };
}
