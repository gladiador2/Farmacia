// Repositorio de documentos (§5.5, §6). El estado solo cambia con cambiarEstado.
// ADAPTADO para farmacia: la lista y la búsqueda por referencia filtran por establecimiento (el de cada sucursal).
import type { PoolClient } from 'pg';
import type { Actor } from '../domain/actor.ts';
import type { EstadoDocumento } from '../domain/contratos.ts';
import { consultar } from '../db/pool.ts';
import type { Ejecutor } from '../db/pool.ts';
import { registrarHistorial } from './historial.ts';
import type { EventoHistorial } from './historial.ts';

export interface FilaDocumento {
  id: number;
  ambiente: 'test' | 'prod';
  tipoDocumento: number;
  numeracionId: number;
  establecimiento: string;
  punto: string;
  numero: number;
  numeroCompleto: string;
  cdc: string;
  /** 'YYYY-MM-DD HH:mm:ss', hora de Paraguay, sin zona. */
  fechaEmision: string;
  referencia: string | null;
  origen: 'integracion' | 'interfaz';
  formatoEntrada: 'minimo' | 'completo';
  estado: EstadoDocumento;
  estadoCambiadoEn: Date;
  modoEnvio: 'sincrono' | 'lote';
  receptorTipo: 'ruc' | 'documento' | 'innominado';
  receptorDocumento: string | null;
  receptorNombre: string;
  receptorEmail: string | null;
  moneda: string;
  total: number;
  totalIva: number;
  documentoAsociadoId: number | null;
  jsonEntrada: unknown;
  jsonCompleto: unknown;
  xmlFirmado: string;
  version: number;
  intentos: number;
  proximoIntentoEn: Date | null;
  loteId: number | null;
  codigoRespuesta: string | null;
  mensajeRespuesta: string | null;
  firmadoEn: Date;
  enviadoEn: Date | null;
  aprobadoEn: Date | null;
  rechazadoEn: Date | null;
  canceladoEn: Date | null;
  inutilizadoEn: Date | null;
  correoEstado: 'pendiente' | 'enviado' | 'omitido' | 'error';
  correoEnviadoEn: Date | null;
  usuarioId: number | null;
  tokenId: number | null;
  creadoEn: Date;
  actualizadoEn: Date;
}

/** En `campos`, se escribe como now() de la base. Solo vale en columnas timestamptz. */
export const AHORA: unique symbol = Symbol('AHORA');
type Ahora = typeof AHORA;

export interface CamposActualizables {
  intentos: number;
  proximoIntentoEn: Date | null | Ahora;
  loteId: number | null;
  codigoRespuesta: string | null;
  mensajeRespuesta: string | null;
  enviadoEn: Date | null | Ahora;
  aprobadoEn: Date | null | Ahora;
  rechazadoEn: Date | null | Ahora;
  canceladoEn: Date | null | Ahora;
  inutilizadoEn: Date | null | Ahora;
  correoEstado: 'pendiente' | 'enviado' | 'omitido' | 'error';
  correoEnviadoEn: Date | null | Ahora;
  receptorTipo: 'ruc' | 'documento' | 'innominado';
  receptorDocumento: string | null;
  receptorNombre: string;
  receptorEmail: string | null;
  jsonEntrada: unknown;
  jsonCompleto: unknown;
  xmlFirmado: string;
  firmadoEn: Date | Ahora;
  modoEnvio: 'sincrono' | 'lote';
  formatoEntrada: 'minimo' | 'completo';
  total: number;
  totalIva: number;
  version: number;
}

interface ColumnaEscribible { columna: string; tipo: 'jsonb' | 'timestamptz' | 'otro' }

// Mapa fijo camelCase → columna: ningún nombre de columna llega del exterior.
const COLUMNAS: Record<keyof CamposActualizables, ColumnaEscribible> = {
  intentos: { columna: 'intentos', tipo: 'otro' },
  proximoIntentoEn: { columna: 'proximo_intento_en', tipo: 'timestamptz' },
  loteId: { columna: 'lote_id', tipo: 'otro' },
  codigoRespuesta: { columna: 'codigo_respuesta', tipo: 'otro' },
  mensajeRespuesta: { columna: 'mensaje_respuesta', tipo: 'otro' },
  enviadoEn: { columna: 'enviado_en', tipo: 'timestamptz' },
  aprobadoEn: { columna: 'aprobado_en', tipo: 'timestamptz' },
  rechazadoEn: { columna: 'rechazado_en', tipo: 'timestamptz' },
  canceladoEn: { columna: 'cancelado_en', tipo: 'timestamptz' },
  inutilizadoEn: { columna: 'inutilizado_en', tipo: 'timestamptz' },
  correoEstado: { columna: 'correo_estado', tipo: 'otro' },
  correoEnviadoEn: { columna: 'correo_enviado_en', tipo: 'timestamptz' },
  receptorTipo: { columna: 'receptor_tipo', tipo: 'otro' },
  receptorDocumento: { columna: 'receptor_documento', tipo: 'otro' },
  receptorNombre: { columna: 'receptor_nombre', tipo: 'otro' },
  receptorEmail: { columna: 'receptor_email', tipo: 'otro' },
  jsonEntrada: { columna: 'json_entrada', tipo: 'jsonb' },
  jsonCompleto: { columna: 'json_completo', tipo: 'jsonb' },
  xmlFirmado: { columna: 'xml_firmado', tipo: 'otro' },
  firmadoEn: { columna: 'firmado_en', tipo: 'timestamptz' },
  modoEnvio: { columna: 'modo_envio', tipo: 'otro' },
  formatoEntrada: { columna: 'formato_entrada', tipo: 'otro' },
  total: { columna: 'total', tipo: 'otro' },
  totalIva: { columna: 'total_iva', tipo: 'otro' },
  version: { columna: 'version', tipo: 'otro' },
};

/** Arma los `col = $n` de un SET. Lanza Error ante una clave desconocida, antes de armar ningún SQL. */
function armarAsignaciones(campos: Partial<CamposActualizables>, primerParametro: number): { sql: string[]; valores: unknown[] } {
  const sql: string[] = [];
  const valores: unknown[] = [];
  for (const [clave, valor] of Object.entries(campos)) {
    if (!Object.hasOwn(COLUMNAS, clave)) throw new Error(`Campo de documento no actualizable: ${clave}`);
    if (valor === undefined) continue;
    const { columna, tipo } = COLUMNAS[clave as keyof CamposActualizables];
    if (valor === AHORA) {
      if (tipo !== 'timestamptz') throw new Error(`AHORA no vale para el campo ${clave}`);
      sql.push(`${columna} = now()`);
      continue;
    }
    valores.push(tipo === 'jsonb' ? JSON.stringify(valor) : valor);
    const n = primerParametro + valores.length - 1;
    sql.push(tipo === 'jsonb' ? `${columna} = $${n}::jsonb` : `${columna} = $${n}`);
  }
  return { sql, valores };
}

function aFila(r: Record<string, unknown>): FilaDocumento {
  return {
    id: r['id'], ambiente: r['ambiente'], tipoDocumento: Number(r['tipo_documento']),
    numeracionId: r['numeracion_id'], establecimiento: r['establecimiento'], punto: r['punto'],
    numero: r['numero'], numeroCompleto: r['numero_completo'], cdc: r['cdc'],
    fechaEmision: r['fecha_emision'], referencia: r['referencia'], origen: r['origen'],
    formatoEntrada: r['formato_entrada'], estado: r['estado'], estadoCambiadoEn: r['estado_cambiado_en'],
    modoEnvio: r['modo_envio'], receptorTipo: r['receptor_tipo'], receptorDocumento: r['receptor_documento'],
    receptorNombre: r['receptor_nombre'], receptorEmail: r['receptor_email'], moneda: r['moneda'],
    total: Number(r['total']), totalIva: Number(r['total_iva']),
    documentoAsociadoId: r['documento_asociado_id'], jsonEntrada: r['json_entrada'],
    jsonCompleto: r['json_completo'], xmlFirmado: r['xml_firmado'], version: r['version'],
    intentos: r['intentos'], proximoIntentoEn: r['proximo_intento_en'], loteId: r['lote_id'],
    codigoRespuesta: r['codigo_respuesta'], mensajeRespuesta: r['mensaje_respuesta'],
    firmadoEn: r['firmado_en'], enviadoEn: r['enviado_en'], aprobadoEn: r['aprobado_en'],
    rechazadoEn: r['rechazado_en'], canceladoEn: r['cancelado_en'], inutilizadoEn: r['inutilizado_en'],
    correoEstado: r['correo_estado'], correoEnviadoEn: r['correo_enviado_en'],
    usuarioId: r['usuario_id'], tokenId: r['token_id'], creadoEn: r['creado_en'], actualizadoEn: r['actualizado_en'],
  } as FilaDocumento;
}

export async function obtenerDocumento(c: Ejecutor, id: number, o: { bloquear?: boolean } = {}): Promise<FilaDocumento | null> {
  const filas = await consultar<Record<string, unknown>>(
    `SELECT * FROM documentos WHERE id = $1${o.bloquear === true ? ' FOR UPDATE' : ''}`,
    [id],
    c,
  );
  const fila = filas[0];
  return fila === undefined ? null : aFila(fila);
}

export interface CambioEstado {
  id: number;
  desde: readonly EstadoDocumento[];
  hacia: EstadoDocumento;
  campos?: Partial<CamposActualizables>;
  historial: { evento: EventoHistorial; codigoRespuesta?: string | null; mensaje?: string | null; detalle?: unknown };
  actor: Actor | null;
}

/**
 * Cambia el estado solo si el documento sigue en uno de los estados de `desde`, y deja el historial en el mismo
 * cliente. La transacción la maneja quien llama. Si no cambió, `estadoActual` es lo que hay ahora (null si no existe).
 */
export async function cambiarEstado(
  c: PoolClient,
  cambio: CambioEstado,
): Promise<{ cambiado: boolean; estadoActual: EstadoDocumento | null }> {
  const { sql, valores } = armarAsignaciones(cambio.campos ?? {}, 4);
  const asignaciones = ['estado = $2', ...sql].join(', ');
  const filas = await consultar<{ anterior: EstadoDocumento }>(
    `WITH previo AS (SELECT id, estado FROM documentos WHERE id = $1 FOR UPDATE)
     UPDATE documentos d SET ${asignaciones} FROM previo
     WHERE d.id = previo.id AND previo.estado = ANY($3::text[])
     RETURNING previo.estado AS anterior`,
    [cambio.id, cambio.hacia, [...cambio.desde], ...valores],
    c,
  );
  const actualizada = filas[0];
  if (actualizada !== undefined) {
    await registrarHistorial(c, {
      documentoId: cambio.id,
      evento: cambio.historial.evento,
      estadoAnterior: actualizada.anterior,
      estadoNuevo: cambio.hacia,
      codigoRespuesta: cambio.historial.codigoRespuesta ?? null,
      mensaje: cambio.historial.mensaje ?? null,
      detalle: cambio.historial.detalle,
      actor: cambio.actor,
    });
    return { cambiado: true, estadoActual: cambio.hacia };
  }
  const actual = await consultar<{ estado: EstadoDocumento }>('SELECT estado FROM documentos WHERE id = $1', [cambio.id], c);
  return { cambiado: false, estadoActual: actual[0]?.estado ?? null };
}

/** Cambia campos sin tocar el estado (correo, nominación, intentos...). */
export async function actualizarCampos(c: Ejecutor, id: number, campos: Partial<CamposActualizables>): Promise<void> {
  const { sql, valores } = armarAsignaciones(campos, 2);
  if (sql.length === 0) return;
  await consultar(`UPDATE documentos SET ${sql.join(', ')} WHERE id = $1`, [id, ...valores], c);
}

export interface NuevoDocumento {
  ambiente: 'test' | 'prod';
  tipoDocumento: number;
  numeracionId: number;
  establecimiento: string;
  punto: string;
  numero: number;
  cdc: string;
  /** 'YYYY-MM-DDTHH:mm:ss' (segundos enteros), hora de Paraguay. */
  fechaEmision: string;
  referencia: string | null;
  origen: 'integracion' | 'interfaz';
  formatoEntrada: 'minimo' | 'completo';
  modoEnvio: 'sincrono' | 'lote';
  receptorTipo: 'ruc' | 'documento' | 'innominado';
  receptorDocumento: string | null;
  receptorNombre: string;
  receptorEmail: string | null;
  total: number;
  totalIva: number;
  documentoAsociadoId: number | null;
  jsonEntrada: unknown;
  jsonCompleto: unknown;
  xmlFirmado: string;
  actor: Actor;
}

/** Inserta un documento ya firmado, en estado `pendiente` (§5.5). No toca la numeración ni el historial. */
export async function insertarDocumento(c: Ejecutor, d: NuevoDocumento): Promise<number> {
  const filas = await consultar<{ id: number }>(
    `INSERT INTO documentos
       (ambiente, tipo_documento, numeracion_id, establecimiento, punto, numero, cdc, fecha_emision, referencia,
        origen, formato_entrada, estado, modo_envio, receptor_tipo, receptor_documento, receptor_nombre, receptor_email,
        total, total_iva, documento_asociado_id, json_entrada, json_completo, xml_firmado, firmado_en,
        usuario_id, token_id)
     VALUES ($1, $2, $3, $4, $5, $6, $7, $8::timestamp, $9,
        $10, $11, 'pendiente', $12, $13, $14, $15, $16,
        $17, $18, $19, $20::jsonb, $21::jsonb, $22, now(),
        $23, $24)
     RETURNING id`,
    [
      d.ambiente, d.tipoDocumento, d.numeracionId, d.establecimiento, d.punto, d.numero, d.cdc, d.fechaEmision, d.referencia,
      d.origen, d.formatoEntrada, d.modoEnvio, d.receptorTipo, d.receptorDocumento, d.receptorNombre, d.receptorEmail,
      d.total, d.totalIva, d.documentoAsociadoId, JSON.stringify(d.jsonEntrada), JSON.stringify(d.jsonCompleto), d.xmlFirmado,
      d.actor.usuarioId, d.actor.tokenId,
    ],
    c,
  );
  return (filas[0] as { id: number }).id;
}

/** El documento activo (ni cancelado ni inutilizado) de esa referencia, si hay. */
export async function buscarActivoPorReferencia(
  c: Ejecutor,
  ambiente: 'test' | 'prod',
  tipoDocumento: number,
  referencia: string,
): Promise<{ id: number } | null> {
  const filas = await consultar<{ id: number }>(
    `SELECT id FROM documentos
     WHERE ambiente = $1 AND tipo_documento = $2 AND referencia = $3 AND estado NOT IN ('cancelado', 'inutilizado')`,
    [ambiente, tipoDocumento, referencia],
    c,
  );
  return filas[0] ?? null;
}

export interface FiltroListado {
  ambiente: 'test' | 'prod';
  /** Solo los de estos establecimientos; null = todos. */
  establecimientos: readonly string[] | null;
  desde?: string | undefined;
  hasta?: string | undefined;
  estados?: readonly EstadoDocumento[] | undefined;
  tipo?: 1 | 5 | undefined;
  origen?: 'integracion' | 'interfaz' | undefined;
  q?: string | undefined;
  limite: number;
  desplazamiento: number;
  orden: 'fecha_desc' | 'fecha_asc' | 'total_desc';
}

// Fragmentos fijos: el orden viene de una unión cerrada, nunca del texto del usuario.
const ORDEN_SQL: Record<FiltroListado['orden'], string> = {
  fecha_desc: 'fecha_emision DESC, id DESC',
  fecha_asc: 'fecha_emision ASC, id ASC',
  total_desc: 'total DESC, id DESC',
};

const COLUMNAS_BUSQUEDA = ['numero_completo', 'cdc', 'receptor_nombre', 'receptor_documento', 'referencia'] as const;

/** Escapa `\`, `%` y `_` para usar el texto como literal en un ILIKE con ESCAPE '\'. */
function escaparLike(texto: string): string {
  return texto.replace(/[\\%_]/g, (m) => `\\${m}`);
}

/** Documentos que cumplen los filtros, en el orden pedido, más el total sin paginar. */
export async function listarDocumentosFiltrados(c: Ejecutor, f: FiltroListado): Promise<{ filas: FilaDocumento[]; total: number }> {
  const valores: unknown[] = [];
  const parametro = (v: unknown): string => {
    valores.push(v);
    return `$${valores.length}`;
  };
  const condiciones = [`ambiente = ${parametro(f.ambiente)}`];
  if (f.establecimientos !== null) condiciones.push(`establecimiento = ANY(${parametro([...f.establecimientos])}::text[])`);
  if (f.desde !== undefined) condiciones.push(`fecha_emision::date >= ${parametro(f.desde)}::date`);
  if (f.hasta !== undefined) condiciones.push(`fecha_emision::date <= ${parametro(f.hasta)}::date`);
  if (f.estados !== undefined && f.estados.length > 0) condiciones.push(`estado = ANY(${parametro([...f.estados])}::text[])`);
  if (f.tipo !== undefined) condiciones.push(`tipo_documento = ${parametro(f.tipo)}`);
  if (f.origen !== undefined) condiciones.push(`origen = ${parametro(f.origen)}`);
  if (f.q !== undefined && f.q !== '') {
    const patron = parametro(`%${escaparLike(f.q)}%`);
    condiciones.push(`(${COLUMNAS_BUSQUEDA.map((col) => `${col} ILIKE ${patron} ESCAPE '\\'`).join(' OR ')})`);
  }
  const donde = condiciones.join(' AND ');
  const total = await consultar<{ total: string }>(`SELECT count(*) AS total FROM documentos WHERE ${donde}`, valores, c);
  const limite = parametro(f.limite);
  const desplazamiento = parametro(f.desplazamiento);
  const filas = await consultar<Record<string, unknown>>(
    `SELECT * FROM documentos WHERE ${donde} ORDER BY ${ORDEN_SQL[f.orden]} LIMIT ${limite} OFFSET ${desplazamiento}`,
    valores,
    c,
  );
  return { filas: filas.map(aFila), total: Number((total[0] as { total: string }).total) };
}

/** El documento activo (ni cancelado ni inutilizado) de la referencia; si no hay, el más reciente. */
export async function buscarPorReferenciaReciente(
  c: Ejecutor,
  ambiente: 'test' | 'prod',
  tipoDocumento: number,
  referencia: string,
  establecimientos: readonly string[] | null,
): Promise<FilaDocumento | null> {
  const filas = await consultar<Record<string, unknown>>(
    `SELECT * FROM documentos
     WHERE ambiente = $1 AND tipo_documento = $2 AND referencia = $3 AND ($4::text[] IS NULL OR establecimiento = ANY($4))
     ORDER BY (estado NOT IN ('cancelado', 'inutilizado')) DESC, creado_en DESC, id DESC
     LIMIT 1`,
    [ambiente, tipoDocumento, referencia, establecimientos],
    c,
  );
  const fila = filas[0];
  return fila === undefined ? null : aFila(fila);
}

/** Los documentos cuyo `documento_asociado_id` es `id` (las notas de crédito de una factura). */
export async function listarAsociados(c: Ejecutor, id: number): Promise<FilaDocumento[]> {
  const filas = await consultar<Record<string, unknown>>(
    'SELECT * FROM documentos WHERE documento_asociado_id = $1 ORDER BY id',
    [id],
    c,
  );
  return filas.map(aFila);
}

export interface RelacionesDocumento {
  lote: { numeroLote: string; estado: string } | null;
  usuario: string | null;
  token: string | null;
}

/** Lote, nombre de usuario y nombre de token de un documento. */
export async function obtenerRelaciones(c: Ejecutor, id: number): Promise<RelacionesDocumento> {
  const filas = await consultar<{ numero_lote: string | null; lote_estado: string | null; usuario: string | null; token: string | null }>(
    `SELECT l.numero_lote, l.estado AS lote_estado, u.usuario, t.nombre AS token
     FROM documentos d
     LEFT JOIN lotes l ON l.id = d.lote_id
     LEFT JOIN usuarios u ON u.id = d.usuario_id
     LEFT JOIN tokens_integracion t ON t.id = d.token_id
     WHERE d.id = $1`,
    [id],
    c,
  );
  const f = filas[0];
  if (f === undefined) return { lote: null, usuario: null, token: null };
  return {
    lote: f.numero_lote === null || f.lote_estado === null ? null : { numeroLote: f.numero_lote, estado: f.lote_estado },
    usuario: f.usuario,
    token: f.token,
  };
}
