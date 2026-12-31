// Repositorio de eventos (§5, §9.9). Quien llama maneja la transacción.
// ADAPTADO para farmacia: la lista filtra por establecimiento (el de cada sucursal).
import { consultar } from '../db/pool.ts';
import type { Ejecutor } from '../db/pool.ts';
import type { Actor } from '../domain/actor.ts';
import type { EstadoDocumento } from '../domain/contratos.ts';
import { fechaParaguayAUtc } from '../domain/fechas.ts';

export type TipoEvento = 'cancelacion' | 'inutilizacion' | 'nominacion';
export type EstadoEvento = 'pendiente' | 'registrado' | 'rechazado' | 'error';

export interface FilaEvento {
  id: number;
  tipo: TipoEvento;
  ambiente: 'test' | 'prod';
  documentoId: number | null;
  numeracionId: number | null;
  numeroDesde: number | null;
  numeroHasta: number | null;
  motivo: string;
  datos: unknown;
  estado: EstadoEvento;
  codigoRespuesta: string | null;
  mensajeRespuesta: string | null;
  xmlFirmado: string | null;
  creadoEn: Date;
  respondidoEn: Date | null;
}

export interface NuevoEvento {
  tipo: TipoEvento;
  ambiente: 'test' | 'prod';
  documentoId?: number;
  numeracionId?: number;
  numeroDesde?: number;
  numeroHasta?: number;
  motivo: string;
  datos?: unknown;
  actor: Actor;
}

/** Inserta el evento en `pendiente` (§9.9 paso 1). */
export async function insertarEvento(c: Ejecutor, e: NuevoEvento): Promise<number> {
  const filas = await consultar<{ id: number }>(
    `INSERT INTO eventos (tipo, ambiente, documento_id, numeracion_id, numero_desde, numero_hasta, motivo, datos, usuario_id, token_id)
     VALUES ($1, $2, $3, $4, $5, $6, $7, $8::jsonb, $9, $10)
     RETURNING id`,
    [
      e.tipo, e.ambiente, e.documentoId ?? null, e.numeracionId ?? null, e.numeroDesde ?? null, e.numeroHasta ?? null,
      e.motivo, e.datos === undefined ? null : JSON.stringify(e.datos), e.actor.usuarioId, e.actor.tokenId,
    ],
    c,
  );
  return (filas[0] as { id: number }).id;
}

/**
 * Cierra el evento (§9.9 paso 3): toda salida de `pendiente` fija `respondido_en = now()`, también un `error`
 * de generación o firma (F-24). Solo actúa sobre un evento que sigue `pendiente`; devuelve si lo cambió.
 */
export async function registrarResultadoEvento(
  c: Ejecutor,
  id: number,
  r: { estado: Exclude<EstadoEvento, 'pendiente'>; codigo: string | null; mensaje: string | null; xmlFirmado?: string | null },
): Promise<boolean> {
  const filas = await consultar<{ id: number }>(
    `UPDATE eventos
     SET estado = $2, codigo_respuesta = $3, mensaje_respuesta = $4, xml_firmado = COALESCE($5, xml_firmado), respondido_en = now()
     WHERE id = $1 AND estado = 'pendiente'
     RETURNING id`,
    [id, r.estado, r.codigo, r.mensaje, r.xmlFirmado ?? null],
    c,
  );
  return filas.length > 0;
}

export async function obtenerEvento(c: Ejecutor, id: number): Promise<FilaEvento | null> {
  const filas = await consultar<Record<string, unknown>>('SELECT * FROM eventos WHERE id = $1', [id], c);
  const f = filas[0];
  if (f === undefined) return null;
  return {
    id: f['id'], tipo: f['tipo'], ambiente: f['ambiente'], documentoId: f['documento_id'], numeracionId: f['numeracion_id'],
    numeroDesde: f['numero_desde'], numeroHasta: f['numero_hasta'], motivo: f['motivo'], datos: f['datos'], estado: f['estado'],
    codigoRespuesta: f['codigo_respuesta'], mensajeRespuesta: f['mensaje_respuesta'], xmlFirmado: f['xml_firmado'],
    creadoEn: f['creado_en'], respondidoEn: f['respondido_en'],
  } as FilaEvento;
}

/** Estados en que una nota de crédito está activa y cuenta contra lo facturado (§8.6 regla 3). */
const ESTADOS_NOTA_ACTIVA: readonly EstadoDocumento[] = ['pendiente', 'enviando', 'en_lote', 'aprobado', 'aprobado_observacion', 'error'];

/** Notas de crédito activas de una factura (§8.6 regla 3, `ESTADOS_NOTA_ACTIVA`). */
export async function notasCreditoActivas(
  c: Ejecutor,
  facturaId: number,
): Promise<Array<{ id: number; numeroCompleto: string; estado: EstadoDocumento }>> {
  const filas = await consultar<{ id: number; numero_completo: string; estado: EstadoDocumento }>(
    `SELECT id, numero_completo, estado FROM documentos
     WHERE documento_asociado_id = $1 AND tipo_documento = 5 AND estado = ANY($2::text[])
     ORDER BY id`,
    [facturaId, ESTADOS_NOTA_ACTIVA],
    c,
  );
  return filas.map((f) => ({ id: f.id, numeroCompleto: f.numero_completo, estado: f.estado }));
}

/** Detalle guardado (`json_completo.data.items`) de las notas de crédito activas de una factura, para sumar lo acreditado. */
export async function itemsDeNotasCreditoActivas(
  c: Ejecutor,
  facturaId: number,
): Promise<Array<{ numeroCompleto: string; items: unknown }>> {
  const filas = await consultar<{ numero_completo: string; items: unknown }>(
    `SELECT numero_completo, json_completo->'data'->'items' AS items FROM documentos
     WHERE documento_asociado_id = $1 AND tipo_documento = 5 AND estado = ANY($2::text[])
     ORDER BY id`,
    [facturaId, ESTADOS_NOTA_ACTIVA],
    c,
  );
  return filas.map((f) => ({ numeroCompleto: f.numero_completo, items: f.items }));
}

/** `datos.cliente` de la última nominación `registrado` del documento, o null si no tiene. */
export async function clienteNominado(c: Ejecutor, documentoId: number): Promise<Record<string, unknown> | null> {
  const filas = await consultar<{ cliente: unknown }>(
    `SELECT datos->'cliente' AS cliente FROM eventos
     WHERE documento_id = $1 AND tipo = 'nominacion' AND estado = 'registrado'
     ORDER BY id DESC LIMIT 1`,
    [documentoId],
    c,
  );
  const cliente = filas[0]?.cliente;
  return typeof cliente === 'object' && cliente !== null && !Array.isArray(cliente) ? (cliente as Record<string, unknown>) : null;
}

/**
 * Verdadero si hay un evento `pendiente` del documento, o una inutilización `pendiente` de la numeración cuyo rango
 * (`numero_desde`..`numero_hasta`) cubre el número (§9.9 paso 4). Sin ningún filtro devuelve falso.
 */
export async function hayEventoPendiente(
  c: Ejecutor,
  p: { documentoId?: number; numeracionId?: number; numero?: number },
): Promise<boolean> {
  const filtros: string[] = [];
  const valores: unknown[] = [];
  if (p.documentoId !== undefined) {
    valores.push(p.documentoId);
    filtros.push(`documento_id = $${valores.length}`);
  }
  if (p.numeracionId !== undefined && p.numero !== undefined) {
    valores.push(p.numeracionId, p.numero);
    filtros.push(`(tipo = 'inutilizacion' AND numeracion_id = $${valores.length - 1} AND $${valores.length} BETWEEN numero_desde AND numero_hasta)`);
  }
  if (filtros.length === 0) return false;
  const filas = await consultar<{ hay: boolean }>(
    `SELECT EXISTS (SELECT 1 FROM eventos WHERE estado = 'pendiente' AND (${filtros.join(' OR ')})) AS hay`,
    valores,
    c,
  );
  return filas[0]?.hay === true;
}

export interface DocumentoDelRango {
  id: number;
  numero: number;
  estado: EstadoDocumento;
  /** 'YYYY-MM-DD HH:mm:ss', hora de Paraguay. */
  fechaEmision: string;
}

/** Documentos de la numeración con número entre `desde` y `hasta`. Con `bloquear`, los deja bloqueados (§9.9 paso 1). */
export async function documentosDelRango(
  c: Ejecutor,
  numeracionId: number,
  desde: number,
  hasta: number,
  bloquear = false,
): Promise<DocumentoDelRango[]> {
  const filas = await consultar<{ id: number; numero: number; estado: EstadoDocumento; fecha_emision: string }>(
    `SELECT id, numero, estado, fecha_emision FROM documentos
     WHERE numeracion_id = $1 AND numero BETWEEN $2 AND $3
     ORDER BY numero${bloquear ? ' FOR UPDATE' : ''}`,
    [numeracionId, desde, hasta],
    c,
  );
  return filas.map((f) => ({ id: f.id, numero: f.numero, estado: f.estado, fechaEmision: f.fecha_emision }));
}

/** La fecha de emisión del documento más reciente de la numeración con número menor que `numero`, o null. */
export async function fechaEmisionAnterior(c: Ejecutor, numeracionId: number, numero: number): Promise<string | null> {
  const filas = await consultar<{ fecha_emision: string }>(
    `SELECT fecha_emision FROM documentos WHERE numeracion_id = $1 AND numero < $2 ORDER BY numero DESC LIMIT 1`,
    [numeracionId, numero],
    c,
  );
  return filas[0]?.fecha_emision ?? null;
}

/** Inutilizaciones de la numeración en el estado dado cuyo rango se cruza con `desde`..`hasta`. */
export async function inutilizacionesCruzadas(
  c: Ejecutor,
  numeracionId: number,
  desde: number,
  hasta: number,
  estado: 'pendiente' | 'registrado',
): Promise<Array<{ desde: number; hasta: number }>> {
  const filas = await consultar<{ numero_desde: number; numero_hasta: number }>(
    `SELECT numero_desde, numero_hasta FROM eventos
     WHERE tipo = 'inutilizacion' AND numeracion_id = $1 AND estado = $4 AND numero_desde <= $3 AND numero_hasta >= $2
     ORDER BY numero_desde`,
    [numeracionId, desde, hasta, estado],
    c,
  );
  return filas.map((f) => ({ desde: f.numero_desde, hasta: f.numero_hasta }));
}

/** §9.5: los eventos `pendiente` con más de `minutos` minutos pasan a `error` (con `respondido_en`, F-24). Devuelve cuántos. */
export async function cerrarEventosPendientesVencidos(c: Ejecutor, minutos: number, mensaje: string): Promise<number> {
  const filas = await consultar<{ id: number }>(
    `UPDATE eventos SET estado = 'error', mensaje_respuesta = $2, respondido_en = now()
     WHERE estado = 'pendiente' AND creado_en < now() - make_interval(mins => $1)
     RETURNING id`,
    [minutos, mensaje],
    c,
  );
  return filas.length;
}

export interface EventoConAutor extends FilaEvento {
  documentoNumero: string | null;
  usuario: string | null;
  token: string | null;
}

export const SELECT_EVENTO_CON_AUTOR = `SELECT e.*, d.numero_completo AS documento_numero, u.usuario, t.nombre AS token
     FROM eventos e
     LEFT JOIN documentos d ON d.id = e.documento_id
     LEFT JOIN usuarios u ON u.id = e.usuario_id
     LEFT JOIN tokens_integracion t ON t.id = e.token_id`;

export function aEventoConAutor(f: Record<string, unknown>): EventoConAutor {
  return {
    id: f['id'], tipo: f['tipo'], ambiente: f['ambiente'], documentoId: f['documento_id'], numeracionId: f['numeracion_id'],
    numeroDesde: f['numero_desde'], numeroHasta: f['numero_hasta'], motivo: f['motivo'], datos: f['datos'], estado: f['estado'],
    codigoRespuesta: f['codigo_respuesta'], mensajeRespuesta: f['mensaje_respuesta'], xmlFirmado: f['xml_firmado'],
    creadoEn: f['creado_en'], respondidoEn: f['respondido_en'],
    documentoNumero: f['documento_numero'], usuario: f['usuario'], token: f['token'],
  } as EventoConAutor;
}

/** Eventos (cancelación, nominación) del documento, del más viejo al más nuevo, con número del documento y autor. */
export async function listarEventosDeDocumento(c: Ejecutor, documentoId: number): Promise<EventoConAutor[]> {
  const filas = await consultar<Record<string, unknown>>(
    `${SELECT_EVENTO_CON_AUTOR} WHERE e.documento_id = $1 ORDER BY e.creado_en, e.id`,
    [documentoId],
    c,
  );
  return filas.map(aEventoConAutor);
}

export async function obtenerEventoConAutor(c: Ejecutor, id: number): Promise<EventoConAutor | null> {
  const filas = await consultar<Record<string, unknown>>(`${SELECT_EVENTO_CON_AUTOR} WHERE e.id = $1`, [id], c);
  const f = filas[0];
  return f === undefined ? null : aEventoConAutor(f);
}

export interface FiltroEventos {
  /** Solo los de estos establecimientos; null = todos. */
  establecimientos: readonly string[] | null;
  tipo?: TipoEvento | undefined;
  estado?: EstadoEvento | undefined;
  /** `YYYY-MM-DD`, día de Paraguay. */
  desde?: string | undefined;
  hasta?: string | undefined;
  pagina: number;
  porPagina: number;
}

const MS_DIA = 86_400_000;

/** Eventos con su autor, del más nuevo al más viejo. `desde` y `hasta` son días de Paraguay sobre `creado_en` (como la auditoría). */
export async function listarEventos(c: Ejecutor, f: FiltroEventos): Promise<{ filas: EventoConAutor[]; total: number }> {
  const condiciones: string[] = [];
  const valores: unknown[] = [];
  if (f.establecimientos !== null) {
    // Un evento es de un documento o, si inutiliza números, de una numeración.
    valores.push([...f.establecimientos]);
    condiciones.push(`COALESCE((SELECT x.establecimiento FROM documentos x WHERE x.id = e.documento_id),
                               (SELECT n.establecimiento FROM numeraciones n WHERE n.id = e.numeracion_id)) = ANY($${valores.length}::text[])`);
  }
  if (f.tipo !== undefined) {
    valores.push(f.tipo);
    condiciones.push(`e.tipo = $${valores.length}`);
  }
  if (f.estado !== undefined) {
    valores.push(f.estado);
    condiciones.push(`e.estado = $${valores.length}`);
  }
  if (f.desde !== undefined) {
    valores.push(fechaParaguayAUtc(`${f.desde}T00:00:00`));
    condiciones.push(`e.creado_en >= $${valores.length}`);
  }
  if (f.hasta !== undefined) {
    valores.push(new Date(fechaParaguayAUtc(`${f.hasta}T00:00:00`).getTime() + MS_DIA));
    condiciones.push(`e.creado_en < $${valores.length}`);
  }
  const donde = condiciones.length === 0 ? '' : `WHERE ${condiciones.join(' AND ')}`;
  const conteo = await consultar<{ total: string }>(`SELECT count(*) AS total FROM eventos e ${donde}`, valores, c);
  const filas = await consultar<Record<string, unknown>>(
    `${SELECT_EVENTO_CON_AUTOR} ${donde}
     ORDER BY e.creado_en DESC, e.id DESC
     LIMIT $${valores.length + 1} OFFSET $${valores.length + 2}`,
    [...valores, f.porPagina, (f.pagina - 1) * f.porPagina],
    c,
  );
  return { filas: filas.map(aEventoConAutor), total: Number(conteo[0]?.total ?? 0) };
}
