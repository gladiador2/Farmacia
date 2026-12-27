// Historial de un documento (documento_historial). Escribe en el ejecutor que recibe: quien llama maneja la transacción.
import type { Actor } from '../domain/actor.ts';
import type { EstadoDocumento } from '../domain/contratos.ts';
import { consultar } from '../db/pool.ts';
import type { Ejecutor } from '../db/pool.ts';
import { redactar } from '../utils/logger.ts';

export type EventoHistorial = 'creado' | 'envio' | 'reintento' | 'veredicto' | 'error' | 'consulta' | 'conciliacion'
  | 'reenvio' | 'correccion' | 'cancelacion' | 'inutilizacion' | 'nominacion' | 'correo';   // CHECK historial_evento_valido

export interface EntradaHistorial {
  documentoId: number;
  evento: EventoHistorial;
  estadoAnterior?: EstadoDocumento | null;
  estadoNuevo?: EstadoDocumento | null;
  codigoRespuesta?: string | null;
  mensaje?: string | null;
  detalle?: unknown;
  actor: Actor | null;
}

export async function registrarHistorial(c: Ejecutor, e: EntradaHistorial): Promise<void> {
  const detalle = e.detalle === undefined || e.detalle === null ? null : JSON.stringify(redactar(e.detalle));
  await consultar(
    `INSERT INTO documento_historial
       (documento_id, evento, estado_anterior, estado_nuevo, codigo_respuesta, mensaje, detalle, usuario_id, token_id)
     VALUES ($1, $2, $3, $4, $5, $6, $7::jsonb, $8, $9)`,
    [
      e.documentoId,
      e.evento,
      e.estadoAnterior ?? null,
      e.estadoNuevo ?? null,
      e.codigoRespuesta ?? null,
      e.mensaje ?? null,
      detalle,
      e.actor?.usuarioId ?? null,
      e.actor?.tokenId ?? null,
    ],
    c,
  );
}

export interface FilaHistorial {
  creadoEn: Date;
  evento: string;
  estadoAnterior: EstadoDocumento | null;
  estadoNuevo: EstadoDocumento | null;
  codigoRespuesta: string | null;
  mensaje: string | null;
  detalle: unknown;
  usuario: string | null;
  token: string | null;
}

/** Historial del documento en orden cronológico, con el nombre de usuario y de token. */
export async function listarHistorial(c: Ejecutor, documentoId: number): Promise<FilaHistorial[]> {
  const filas = await consultar<Record<string, unknown>>(
    `SELECT h.creado_en, h.evento, h.estado_anterior, h.estado_nuevo, h.codigo_respuesta, h.mensaje, h.detalle,
            u.usuario, t.nombre AS token
     FROM documento_historial h
     LEFT JOIN usuarios u ON u.id = h.usuario_id
     LEFT JOIN tokens_integracion t ON t.id = h.token_id
     WHERE h.documento_id = $1
     ORDER BY h.creado_en, h.id`,
    [documentoId],
    c,
  );
  return filas.map((f) => ({
    creadoEn: f['creado_en'], evento: f['evento'], estadoAnterior: f['estado_anterior'], estadoNuevo: f['estado_nuevo'],
    codigoRespuesta: f['codigo_respuesta'], mensaje: f['mensaje'], detalle: f['detalle'], usuario: f['usuario'], token: f['token'],
  }) as FilaHistorial);
}
