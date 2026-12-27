// Auditoría (§11.9). Una falla al auditar se registra en el log y no corta la operación.
import pg from 'pg';
import type { Actor } from '../domain/actor.ts';
import { consultar } from '../db/pool.ts';
import type { EntradaAuditoria as EntradaAuditoriaApi, Listado } from '../domain/contratos.ts';
import { aIsoUtc, fechaParaguayAUtc } from '../domain/fechas.ts';
import type { Ejecutor } from '../db/pool.ts';
import { logger, redactar } from '../utils/logger.ts';

export interface EntradaAuditoria {
  accion: string;
  exito?: boolean;
  actor: Actor;
  entidad?: string;
  entidadId?: string | number;
  detalle?: unknown;
  ip?: string | null;
}

export async function registrarAuditoria(e: EntradaAuditoria, ejecutor?: Ejecutor): Promise<void> {
  // Dentro de una transacción, un INSERT fallido la dejaría abortada: el savepoint la protege.
  const enTransaccion = ejecutor !== undefined && !(ejecutor instanceof pg.Pool);
  let savepoint = false;
  try {
    const detalle = e.detalle === undefined ? null : JSON.stringify(redactar(e.detalle));
    if (enTransaccion) {
      await consultar('SAVEPOINT auditoria', [], ejecutor);
      savepoint = true;
    }
    await consultar(
      `INSERT INTO auditoria (accion, exito, usuario_id, token_id, entidad, entidad_id, detalle, ip)
       VALUES ($1, $2, $3, $4, $5, $6, $7::jsonb, $8)`,
      [
        e.accion,
        e.exito ?? true,
        e.actor.usuarioId,
        e.actor.tokenId,
        e.entidad ?? null,
        e.entidadId === undefined ? null : String(e.entidadId),
        detalle,
        e.ip ?? null,
      ],
      ejecutor,
    );
    if (enTransaccion) await consultar('RELEASE SAVEPOINT auditoria', [], ejecutor);
  } catch (error) {
    if (savepoint) {
      try {
        await consultar('ROLLBACK TO SAVEPOINT auditoria', [], ejecutor);
      } catch (e2) {
        logger.error('No se pudo deshacer el savepoint de auditoría', {
          error: e2 instanceof Error ? e2.message : String(e2),
        });
      }
    }
    logger.error('No se pudo registrar la auditoría', {
      accion: e.accion,
      error: error instanceof Error ? error.message : String(error),
    });
  }
}

export interface FiltroAuditoria {
  desde?: string | undefined;
  hasta?: string | undefined;
  accion?: string | undefined;
  usuarioId?: number | undefined;
  pagina: number;
  porPagina: number;
}

interface FilaAuditoria {
  id: number; accion: string; exito: boolean; usuario: string | null; token: string | null;
  entidad: string | null; entidadId: string | null; detalle: unknown; ip: string | null; creadoEn: Date;
}

const MS_DIA = 86_400_000;

/** `desde` y `hasta` son días de Paraguay (-03:00 fijo): el límite superior es el inicio del día siguiente. */
export async function listarAuditoria(f: FiltroAuditoria): Promise<Listado<EntradaAuditoriaApi>> {
  const condiciones: string[] = [];
  const parametros: unknown[] = [];
  const agregar = (sql: string, valor: unknown): void => {
    parametros.push(valor);
    condiciones.push(sql.replace('?', '$' + String(parametros.length)));
  };
  if (f.desde !== undefined) agregar('a.creado_en >= ?', fechaParaguayAUtc(`${f.desde}T00:00:00`));
  if (f.hasta !== undefined) agregar('a.creado_en < ?', new Date(fechaParaguayAUtc(`${f.hasta}T00:00:00`).getTime() + MS_DIA));
  if (f.accion !== undefined) agregar('a.accion = ?', f.accion);
  if (f.usuarioId !== undefined) agregar('a.usuario_id = ?', f.usuarioId);
  const donde = condiciones.length === 0 ? '' : `WHERE ${condiciones.join(' AND ')}`;

  const [conteo] = await consultar<{ total: string }>(`SELECT count(*) AS total FROM auditoria a ${donde}`, parametros);
  const iLimite = '$' + String(parametros.length + 1);
  const iDesplazamiento = '$' + String(parametros.length + 2);
  const filas = await consultar<FilaAuditoria>(
    `SELECT a.id, a.accion, a.exito, u.usuario, t.nombre AS token, a.entidad, a.entidad_id AS "entidadId",
            a.detalle, a.ip, a.creado_en AS "creadoEn"
     FROM auditoria a
     LEFT JOIN usuarios u ON u.id = a.usuario_id
     LEFT JOIN tokens_integracion t ON t.id = a.token_id
     ${donde}
     ORDER BY a.creado_en DESC, a.id DESC
     LIMIT ${iLimite} OFFSET ${iDesplazamiento}`,
    [...parametros, f.porPagina, (f.pagina - 1) * f.porPagina],
  );
  return {
    items: filas.map((r) => ({ ...r, creadoEn: aIsoUtc(r.creadoEn) })),
    total: Number(conteo?.total ?? 0),
    pagina: f.pagina,
    porPagina: f.porPagina,
  };
}
