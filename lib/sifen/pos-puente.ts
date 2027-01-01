// NUEVO en farmacia (SPEC 8.6 punto 4): único punto por donde el POS usa el motor SIFEN.
// El POS no escribe en las tablas del esquema sifen: emite, consulta y dispara eventos desde acá.
import type { PoolClient } from 'pg';
import { consultar, pool } from './db/pool.ts';
import type { Ejecutor } from './db/pool.ts';
import { leerConfig } from './config/configuracion.ts';
import { completarDocumento } from './completado/documento.ts';
import type { Actor } from './domain/actor.ts';
import { ubicacionDeCiudad } from './domain/catalogos.ts';
import { ahoraParaguay } from './domain/fechas.ts';
import type { DocumentoDetalle, DocumentoResumen, EstadoDocumento } from './domain/contratos.ts';
import { ErrorApi } from './domain/errores.ts';
import { ETIQUETAS_ESTADO } from './domain/estados.ts';
import { esquemaDocumentoMinimo } from './domain/esquemas.ts';
import type { ClienteMinimo, DocumentoMinimo, NotaCreditoMinima } from './domain/esquemas.ts';
import { despertarCola } from './nucleo/cola.ts';
import { emitirEnTransaccion, emitirNotaCredito as emitirNotaCreditoNucleo, esperarResultado } from './nucleo/emision.ts';
import { cancelarDocumento, inutilizarNumeros } from './nucleo/eventos.ts';
import { obtenerArchivo } from './repositorios/archivos.ts';
import { obtenerDocumento } from './repositorios/documentos.ts';
import { obtenerEmisor } from './repositorios/emisor.ts';
import { listarEstablecimientos, listarPuntos, obtenerEstablecimiento, obtenerPunto } from './repositorios/establecimientos.ts';
import { seleccionarNumeracion } from './repositorios/numeraciones.ts';
import { nominarDocumentoApi, obtenerDetalle, obtenerResumen, valoresEmision } from './servicios/documentos.ts';

/** Con qué establecimiento y punto emite una sucursal. null = con los de «Emisión por defecto». */
export interface Emision {
  establecimiento: string;
  punto: string;
}

/** La «Emisión por defecto»: con la que factura la sucursal que no tiene una propia. */
export async function emisionPorDefecto(c: Ejecutor): Promise<Emision> {
  return { establecimiento: await leerConfig('emision.establecimientoPorDefecto', c), punto: await leerConfig('emision.puntoPorDefecto', c) };
}

export async function existePunto(c: Ejecutor, e: Emision): Promise<boolean> {
  return (await obtenerPunto(c, e.establecimiento, e.punto)) !== null;
}

/** Los puntos de expedición activos, con el nombre de su establecimiento. */
export async function puntosActivos(c: Ejecutor): Promise<(Emision & { nombre: string | null })[]> {
  const nombres = new Map((await listarEstablecimientos(c, { soloActivos: true })).map((e) => [e.codigo, e.denominacion]));
  return (await listarPuntos(c)).flatMap((p) => {
    const nombre = nombres.get(p.establecimiento);
    return p.activo && nombre !== undefined ? [{ establecimiento: p.establecimiento, punto: p.codigo, nombre }] : [];
  });
}

/** Lo que falta para facturar y acreditar hoy con ese punto, en el ambiente configurado. Vacío = nada. */
export async function faltaParaEmitir(c: Ejecutor, e: Emision): Promise<string[]> {
  const cual = `${e.establecimiento}-${e.punto}`;
  const [establecimiento, punto] = [await obtenerEstablecimiento(c, e.establecimiento), await obtenerPunto(c, e.establecimiento, e.punto)];
  const inactivos = [...(establecimiento?.activo ? [] : [`El establecimiento ${e.establecimiento}`]), ...(punto?.activo ? [] : [`El punto ${cual}`])];
  if (inactivos.length > 0) return inactivos.map((x) => `${x} está inactivo: se activa en «Factura electrónica»`);
  const ambiente = await leerConfig('sifen.ambiente', c);
  const fecha = ahoraParaguay().slice(0, 10);
  const faltan: string[] = [];
  for (const [tipoDocumento, nombre] of [[1, 'factura'], [5, 'nota de crédito']] as const) {
    if ((await seleccionarNumeracion(c, { tipoDocumento, ...e, ambiente, fecha }, false)) === null) {
      faltan.push(`Falta una numeración de ${nombre} para ${cual} con un timbrado de ${ambiente === 'prod' ? 'producción' : 'pruebas'} vigente: se agrega en «Factura electrónica»`);
    }
  }
  return faltan;
}

/** Si ese establecimiento tiene comprobantes que SIFEN todavía no contestó, en el ambiente configurado. */
export async function hayEnCurso(c: Ejecutor, establecimiento: string): Promise<boolean> {
  const filas = await consultar(
    "SELECT 1 FROM sifen.documentos WHERE establecimiento = $1 AND ambiente = $2 AND estado IN ('pendiente', 'enviando', 'en_lote') LIMIT 1",
    [establecimiento, await leerConfig('sifen.ambiente', c)],
    c,
  );
  return filas.length > 0;
}

export interface SnapshotEmisor {
  ruc: string | null;
  razonSocial: string | null;
  nombreFantasia: string | null;
  establecimiento: { codigo: string; direccion: string | null; ciudad: string | null; telefono: string | null; email: string | null } | null;
  punto: string | null;
  timbrado: { numero: string; fechaInicio: string; fechaFin: string | null } | null;
  ambiente: 'test' | 'prod';
}

/** Valida y completa el mínimo y lo emite dentro de la transacción de la venta (quien llama confirma o revierte). */
export async function emitirFacturaEnTransaccion(
  c: PoolClient,
  minimo: DocumentoMinimo,
  actor: Actor,
): Promise<{ documentoId: number; yaExistia: boolean; advertencias: string[] }> {
  const r = esquemaDocumentoMinimo.safeParse(minimo);
  if (!r.success) {
    throw new ErrorApi(
      'VALIDACION',
      'El documento no es válido',
      r.error.issues.map((i) => ({ ruta: i.path.join('.') || '(raíz)', mensaje: i.message })),
    );
  }
  const m = r.data;
  const comp = completarDocumento(m, await valoresEmision(), new Date());
  return emitirEnTransaccion(
    c,
    {
      tipoDocumento: 1,
      establecimiento: comp.establecimiento,
      punto: comp.punto,
      fecha: comp.fecha,
      data: comp.data,
      pagoPorDefecto: comp.pagoPorDefecto,
      referencia: m.referencia,
      formatoEntrada: 'minimo',
      jsonEntrada: m,
      documentoAsociadoId: null,
      advertencias: comp.advertencias,
    },
    actor,
    'interfaz',
  );
}

/** Si la factura y la nota de crédito redondean el total (lib/ventas/redondeo.ts). Con `c`, lo que ve esa transacción. */
export async function redondeoActivo(c?: Ejecutor): Promise<boolean> {
  return leerConfig('emision.redondeoSedeco', c);
}

/** Después del COMMIT de la venta: despierta la cola y espera (acotado) el resultado. */
export async function despuesDeConfirmar(documentoId: number, esperarSegundos: number): Promise<DocumentoResumen> {
  despertarCola();
  const maximo = await leerConfig('envio.esperaMaximaSegundos');
  const espera = Math.max(0, Math.min(esperarSegundos, maximo));
  if (espera > 0) await esperarResultado(documentoId, espera);
  return obtenerResumen(documentoId);
}

/** Copia de los datos del emisor para la venta (8.1), con el establecimiento de la sucursal que vende. Con el emisor sin configurar, todo en null. */
export async function snapshotEmisor(c: Ejecutor, emision: Emision | null): Promise<SnapshotEmisor> {
  const ambiente = await leerConfig('sifen.ambiente', c);
  const emisor = await obtenerEmisor(c);
  const codEst = emision?.establecimiento ?? (await leerConfig('emision.establecimientoPorDefecto', c));
  const punto = emision?.punto ?? (await leerConfig('emision.puntoPorDefecto', c));
  const est = codEst ? await obtenerEstablecimiento(c, codEst) : null;
  const timbrados = await consultar<{ numero: string; fecha_inicio: string; fecha_fin: string | null }>(
    `SELECT t.numero, to_char(t.fecha_inicio, 'YYYY-MM-DD') AS fecha_inicio, to_char(t.fecha_fin, 'YYYY-MM-DD') AS fecha_fin
     FROM sifen.numeraciones n JOIN sifen.timbrados t ON t.id = n.timbrado_id
     WHERE n.establecimiento = $1 AND n.punto = $2 AND n.tipo_documento = 1 AND n.activo AND t.activo AND t.ambiente = $3
     ORDER BY t.fecha_inicio DESC LIMIT 1`,
    [codEst ?? '', punto ?? '', ambiente],
    c,
  );
  const t = timbrados[0];
  return {
    ruc: emisor ? `${emisor.ruc}-${emisor.dv}` : null,
    razonSocial: emisor?.razonSocial ?? null,
    nombreFantasia: emisor?.nombreFantasia ?? null,
    establecimiento: est
      ? {
          codigo: est.codigo,
          direccion: est.direccion || null,
          ciudad: ubicacionDeCiudad(est.ciudad)?.descripcion ?? null,
          telefono: est.telefono || null,
          email: est.email || null,
        }
      : null,
    punto: punto ?? null,
    timbrado: t ? { numero: t.numero, fechaInicio: t.fecha_inicio, fechaFin: t.fecha_fin } : null,
    ambiente,
  };
}

export async function logoVigente(c: Ejecutor): Promise<{ sha256: string; tipoMime: string; contenido: Buffer } | null> {
  const a = await obtenerArchivo(c, 'logo');
  return a === null ? null : { sha256: a.sha256, tipoMime: a.tipoMime, contenido: a.contenido };
}

function desescapar(s: string): string {
  return s.replace(/&lt;/g, '<').replace(/&gt;/g, '>').replace(/&quot;/g, '"').replace(/&apos;/g, "'").replace(/&amp;/g, '&');
}

/** URL del QR (`dCarQR`) del XML firmado, o null si el documento no existe o no tiene QR. */
export async function qrDeDocumento(documentoId: number): Promise<string | null> {
  const doc = await obtenerDocumento(pool, documentoId);
  const m = doc?.xmlFirmado.match(/<dCarQR>([\s\S]*?)<\/dCarQR>/);
  return m?.[1] === undefined ? null : desescapar(m[1].trim());
}

export async function estadoDocumento(documentoId: number): Promise<EstadoDocumento> {
  const doc = await obtenerDocumento(pool, documentoId);
  if (doc === null) throw new ErrorApi('NO_ENCONTRADO', 'No existe el documento.');
  return doc.estado;
}

export async function cancelarFactura(documentoId: number, motivo: string, actor: Actor): Promise<EstadoDocumento> {
  await cancelarDocumento(documentoId, motivo, actor);
  return estadoDocumento(documentoId);
}

/** Inutiliza el número de una factura que SIFEN rechazó (o que nunca llegó). */
export async function inutilizarFactura(documentoId: number, motivo: string, actor: Actor): Promise<EstadoDocumento> {
  const doc = await obtenerDocumento(pool, documentoId);
  if (doc === null) throw new ErrorApi('NO_ENCONTRADO', 'No existe el documento.');
  await inutilizarNumeros({ numeracionId: doc.numeracionId, desde: doc.numero, hasta: doc.numero, motivo }, actor);
  return estadoDocumento(documentoId);
}

export async function nominarFactura(documentoId: number, cliente: ClienteMinimo, motivo: string, actor: Actor): Promise<void> {
  await nominarDocumentoApi(documentoId, cliente, motivo, actor);
}

/**
 * `emision`: la de la sucursal que vendió. Con null sale con la «Emisión por defecto» de hoy, aunque la factura haya salido con
 * otra: puede ser de un local que ya cerró.
 */
export async function emitirNotaCredito(facturaId: number, nc: NotaCreditoMinima, actor: Actor, emision: Emision | null): Promise<{ documentoId: number }> {
  const valores = await valoresEmision();
  if (emision !== null) {
    valores.establecimientoPorDefecto = emision.establecimiento;
    valores.puntoPorDefecto = emision.punto;
  }
  const r = await emitirNotaCreditoNucleo(facturaId, nc, valores, actor, 'interfaz');
  return { documentoId: r.documentoId };
}

/** Resumen del documento (número, CDC, estado) para la venta y su detalle. */
export async function resumenDocumento(documentoId: number): Promise<DocumentoResumen> {
  return obtenerResumen(documentoId);
}

/** XML firmado del documento (no cambia nunca): base del KuDE histórico. null si no existe. */
export async function xmlFirmadoDe(documentoId: number): Promise<string | null> {
  const doc = await obtenerDocumento(pool, documentoId);
  return doc?.xmlFirmado ?? null;
}

/** Detalle del documento con sus acciones disponibles (cancelar, nota de crédito…) para decidir qué ofrece la venta. */
export async function detalleDocumento(documentoId: number): Promise<DocumentoDetalle> {
  return obtenerDetalle(documentoId);
}

/** Número, CDC y estado de varios documentos en una sola consulta (para listas de ventas). */
export async function resumenesBreves(
  ids: readonly number[],
): Promise<Map<number, { id: number; numero: string; cdc: string; estado: EstadoDocumento; estadoEtiqueta: string; total: number; mensajeRespuesta: string | null; aprobadoEn: string | null }>> {
  if (ids.length === 0) return new Map();
  const filas = await consultar<{ id: number; numero_completo: string; cdc: string; estado: EstadoDocumento; total: string; mensaje_respuesta: string | null; aprobado_en: Date | null }>(
    'SELECT id, numero_completo, cdc, estado, total, mensaje_respuesta, aprobado_en FROM sifen.documentos WHERE id = ANY($1::int[])',
    [[...ids]],
  );
  return new Map(filas.map((d) => [d.id, {
    id: d.id, numero: d.numero_completo, cdc: d.cdc, estado: d.estado, estadoEtiqueta: ETIQUETAS_ESTADO[d.estado], total: Number(d.total),
    mensajeRespuesta: d.mensaje_respuesta, aprobadoEn: d.aprobado_en?.toISOString() ?? null,
  }]));
}
