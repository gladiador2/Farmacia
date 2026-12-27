// Emisión y vista previa (§9.1, §9.3): numeración sin huecos (C3) e idempotencia por referencia (C2).
import { randomInt } from 'node:crypto';
import type { PoolClient } from 'pg';
import { completarNotaCredito, documentoAsociadoDe, lineaDeNotaCredito, MENSAJE_NOTA_INVALIDA, validarItemsNotaCredito } from '../completado/notaCredito.ts';
import type { ValoresEmision } from '../completado/documento.ts';
import { leerConfig } from '../config/configuracion.ts';
import { conTransaccion, consultar, pool } from '../db/pool.ts';
import type { Ejecutor } from '../db/pool.ts';
import type { Actor } from '../domain/actor.ts';
import type { Ambiente, DetalleError, EstadoDocumento, Totales, VistaPrevia } from '../domain/contratos.ts';
import { ErrorApi } from '../domain/errores.ts';
import type { NotaCreditoMinima } from '../domain/esquemas.ts';
import { esAprobado } from '../domain/estados.ts';
import { validarDataSifen, validarTotales } from '../domain/validacionesSifen.ts';
import { buscarActivoPorReferencia, cambiarEstado, AHORA, insertarDocumento, obtenerDocumento } from '../repositorios/documentos.ts';
import type { FilaDocumento } from '../repositorios/documentos.ts';
import { clienteNominado, hayEventoPendiente, itemsDeNotasCreditoActivas } from '../repositorios/eventos.ts';
import { registrarHistorial } from '../repositorios/historial.ts';
import { fijarUltimoNumero } from '../repositorios/numeraciones.ts';
import { cargarCredencialesSifen } from '../sifen/credenciales.ts';
import { logger } from '../utils/logger.ts';
import { despertarCola } from './cola.ts';
import { cargarContextoEmision, cargarCsc } from './contexto.ts';
import type { ContextoEmision } from './contexto.ts';
import { ErrorValidacionSifen, detallesDeErrorXmlgen, generarXml, leerTotalesXml } from './generacion.ts';
import type { DocumentoCompleto } from './generacion.ts';
import { emisionVencida, exigirAmbiente } from './envio.ts';
import { firmarConQr } from './firma.ts';

export interface PedidoEmision {
  tipoDocumento: 1 | 5;
  establecimiento: string;
  punto: string;
  fecha: string;
  data: Record<string, unknown>; // sin numero, codigoSeguridadAleatorio ni cdc
  configCliente?: unknown; // solo /documentos/completo
  pagoPorDefecto: boolean;
  referencia: string | null;
  formatoEntrada: 'minimo' | 'completo';
  jsonEntrada: unknown;
  documentoAsociadoId: number | null;
  advertencias: string[]; // las del completado; se suman las de la emisión
}
export interface ResultadoEmisionNucleo {
  documentoId: number;
  yaExistia: boolean;
  advertencias: string[];
}

type Datos = Record<string, unknown>;
type Origen = 'integracion' | 'interfaz';

const MENSAJE_VALIDACION = 'El documento no cumple las validaciones de SIFEN';
export const MENSAJE_FIRMA = 'No se pudo firmar el documento. Revisá el certificado activo y su clave.';
const NUMERO_MAXIMO = 9_999_999;

function esObjeto(v: unknown): v is Datos {
  return typeof v === 'object' && v !== null && !Array.isArray(v);
}

/** `true` si el error es el choque con el índice único de referencia activa (C2). Lo usa también la nota de crédito. */
export function esReferenciaDuplicada(e: unknown): boolean {
  return (
    typeof e === 'object' && e !== null &&
    (e as { code?: unknown }).code === '23505' &&
    (e as { constraint?: unknown }).constraint === 'documentos_referencia_activa'
  );
}

/** Receptor de la fila `documentos` (§5.5), a partir de `data.cliente`. */
export function receptorDeCliente(cliente: unknown): {
  tipo: 'ruc' | 'documento' | 'innominado';
  documento: string | null;
  nombre: string;
  email: string | null;
} {
  const innominado = { tipo: 'innominado' as const, documento: null, nombre: 'Sin Nombre', email: null };
  if (!esObjeto(cliente)) return innominado;
  const texto = (v: unknown): string | null => (typeof v === 'string' && v.trim() !== '' ? v : null);
  const email = texto(cliente['email']);
  const nombre = texto(cliente['razonSocial']) ?? 'Sin Nombre';
  const ruc = texto(cliente['ruc']);
  if (cliente['contribuyente'] === true && ruc !== null) return { tipo: 'ruc', documento: ruc, nombre, email };
  if (cliente['documentoTipo'] === 5) return innominado;
  const numero = texto(cliente['documentoNumero']) ?? (typeof cliente['documentoNumero'] === 'number' ? String(cliente['documentoNumero']) : null);
  if (numero === null) return innominado;
  return { tipo: 'documento', documento: numero, nombre, email };
}

function conMontoDeEntrega(data: Datos, monto: number): Datos {
  const copia = structuredClone(data);
  const condicion = esObjeto(copia['condicion']) ? copia['condicion'] : { tipo: 1 };
  const base = { tipo: 1, moneda: 'PYG' };
  const entregas = Array.isArray(condicion['entregas']) && condicion['entregas'].length > 0 ? condicion['entregas'] : [base];
  const primera = esObjeto(entregas[0]) ? entregas[0] : base;
  entregas[0] = { ...primera, monto };
  condicion['entregas'] = entregas;
  copia['condicion'] = condicion;
  return copia;
}

/**
 * Paso 6 de §9.3. Con `pagoPorDefecto` (y condición contado) genera una primera vez con `monto: 0`, lee `dTotGralOpe`,
 * lo pone como monto de la entrega y genera otra vez. Devuelve el `data` de la última llamada, el XML y sus totales.
 * Lanza `ErrorValidacionSifen` si xmlgen rechaza el documento.
 */
export async function generarConPagoPorDefecto(
  doc: DocumentoCompleto,
  pagoPorDefecto: boolean,
): Promise<{ data: Datos; xml: string; totales: Totales }> {
  const condicion = doc.data['condicion'];
  const tipoCondicion = esObjeto(condicion) ? condicion['tipo'] : undefined;
  if (!pagoPorDefecto || (tipoCondicion !== undefined && tipoCondicion !== 1)) {
    const xml = await generarXml(doc);
    return { data: doc.data, xml, totales: leerTotalesXml(xml) };
  }
  const primero = await generarXml({ ...doc, data: conMontoDeEntrega(doc.data, 0) });
  const data = conMontoDeEntrega(doc.data, leerTotalesXml(primero).total);
  const xml = await generarXml({ ...doc, data });
  return { data, xml, totales: leerTotalesXml(xml) };
}

/** Advertencias del paso 7 de §9.3 (redondeo y suma de pagos). */
export function advertenciasDeTotales(data: Datos, totales: Totales, pagoPorDefecto: boolean): string[] {
  const advertencias: string[] = [];
  if (totales.redondeo > 0) advertencias.push(`Se aplicó un redondeo de ${totales.redondeo} Gs.`);
  const condicion = data['condicion'];
  if (esObjeto(condicion) && condicion['tipo'] === 1 && !pagoPorDefecto) {
    const entregas = Array.isArray(condicion['entregas']) ? condicion['entregas'] : [];
    const sumaCruda = entregas.reduce<number>((acc, e) => acc + (esObjeto(e) ? Number(e['monto'] ?? 0) : 0), 0);
    // Hasta 4 decimales: sin el ruido de coma flotante (40000,1 + 5000,2 da 45000,299999999996)
    const suma = Math.round(sumaCruda * 10_000) / 10_000;
    if (Math.abs(suma - totales.total) > 0.5) {
      advertencias.push(`La suma de pagos (${suma}) no coincide con el total (${totales.total})`);
    }
  }
  return advertencias;
}

/** Pasos 6 y 7 juntos: genera, valida totales y arma las advertencias. Lanza `ErrorValidacionSifen` si falla xmlgen. */
export async function generarYValidarTotales(
  doc: DocumentoCompleto,
  pagoPorDefecto: boolean,
): Promise<{ data: Datos; xml: string; totales: Totales; errores: DetalleError[]; advertencias: string[] }> {
  const g = await generarConPagoPorDefecto(doc, pagoPorDefecto);
  const errores = validarTotales(g.data, g.totales.total).errores;
  return { ...g, errores, advertencias: advertenciasDeTotales(g.data, g.totales, pagoPorDefecto) };
}

function errorDeValidacion(detalles: DetalleError[]): ErrorApi {
  return new ErrorApi('VALIDACION_SIFEN', MENSAJE_VALIDACION, detalles);
}

function datosDelPedido(p: PedidoEmision): Datos {
  return { ...p.data, tipoDocumento: p.tipoDocumento, establecimiento: p.establecimiento, punto: p.punto, fecha: p.fecha };
}

function seleccionDelPedido(p: PedidoEmision): { tipoDocumento: 1 | 5; establecimiento: string; punto: string; fecha: string } {
  return { tipoDocumento: p.tipoDocumento, establecimiento: p.establecimiento, punto: p.punto, fecha: p.fecha };
}

function numeroDe(n: number): string {
  return String(n).padStart(7, '0');
}

function codigoDeSeguridad(): string {
  return String(randomInt(1, 1_000_000_000)).padStart(9, '0');
}

/** Pasos 1 y 2: idempotencia rápida y validaciones previas. */
async function pasosPrevios(
  c: Ejecutor,
  p: PedidoEmision,
): Promise<{ existente: number | null; data: Datos; advertencias: string[] }> {
  const data = datosDelPedido(p);
  if (p.referencia !== null) {
    const ambiente = await leerConfig('sifen.ambiente', c);
    const activo = await buscarActivoPorReferencia(c, ambiente, p.tipoDocumento, p.referencia);
    if (activo !== null) return { existente: activo.id, data, advertencias: [] };
  }
  const v = validarDataSifen(data, new Date());
  if (v.errores.length > 0) throw errorDeValidacion(v.errores);
  return { existente: null, data, advertencias: v.advertencias };
}

/** Paso 8 de §9.3 (y paso 4 de §9.4): credenciales y firma con QR. Un fallo de firma no filtra el mensaje de la librería. */
async function firmarDocumento(c: Ejecutor, ctx: ContextoEmision, xml: string): Promise<{ xmlFirmado: string; cdc: string }> {
  const cred = await cargarCredencialesSifen(c);
  const { idCsc, csc } = await cargarCsc(c, ctx.ambiente, { id: ctx.numeracion.timbradoId, numero: ctx.numeracion.timbradoNumero });
  try {
    return await firmarConQr(xml, { ambiente: ctx.ambiente, rutaCertificado: cred.rutaCertificado, claveCertificado: cred.claveCertificado, idCsc, csc });
  } catch (e) {
    // El mensaje de la librería ya viene sin secretos; solo va al log.
    logger.error('No se pudo firmar el documento', { error: e instanceof Error ? e.message : 'error desconocido' });
    throw new ErrorApi('CONFIGURACION_INCOMPLETA', MENSAJE_FIRMA, [{ ruta: 'certificado', mensaje: MENSAJE_FIRMA }]);
  }
}

export async function emitirEnTransaccion(
  c: PoolClient,
  p: PedidoEmision,
  actor: Actor,
  origen: Origen,
): Promise<ResultadoEmisionNucleo> {
  // 1 y 2
  const previo = await pasosPrevios(c, p);
  if (previo.existente !== null) return { documentoId: previo.existente, yaExistia: true, advertencias: [] };
  // 3: bloquea la fila de numeraciones hasta el fin de la transacción
  const ctx = await cargarContextoEmision(c, seleccionDelPedido(p), { bloquear: true, configCliente: p.configCliente });
  // 4 y 5
  const numero = ctx.numeracion.ultimoNumero + 1;
  if (numero > NUMERO_MAXIMO) {
    throw new ErrorApi('CONFLICTO', `La numeración ${ctx.numeracion.establecimiento}-${ctx.numeracion.punto} está agotada`);
  }
  const data = { ...previo.data, numero: numeroDe(numero), codigoSeguridadAleatorio: codigoDeSeguridad() };
  // 6 y 7
  let g;
  try {
    g = await generarYValidarTotales({ params: ctx.params, data, config: ctx.config }, p.pagoPorDefecto);
  } catch (e) {
    if (e instanceof ErrorValidacionSifen) throw errorDeValidacion(detallesDeErrorXmlgen(e));
    throw e;
  }
  if (g.errores.length > 0) throw errorDeValidacion(g.errores);
  // 8
  const firmado = await firmarDocumento(c, ctx, g.xml);
  // 9: el INSERT va en un savepoint para poder seguir si choca con la referencia (paso 10)
  const receptor = receptorDeCliente(g.data['cliente']);
  const advertencias = [...p.advertencias, ...previo.advertencias, ...g.advertencias];
  await consultar('SAVEPOINT insertar_documento', [], c);
  let documentoId: number;
  try {
    documentoId = await insertarDocumento(c, {
      ambiente: ctx.ambiente,
      tipoDocumento: p.tipoDocumento,
      numeracionId: ctx.numeracion.id,
      establecimiento: ctx.numeracion.establecimiento,
      punto: ctx.numeracion.punto,
      numero,
      cdc: firmado.cdc,
      fechaEmision: p.fecha,
      referencia: p.referencia,
      origen,
      formatoEntrada: p.formatoEntrada,
      modoEnvio: ctx.modoEnvio,
      receptorTipo: receptor.tipo,
      receptorDocumento: receptor.documento,
      receptorNombre: receptor.nombre,
      receptorEmail: receptor.email,
      total: g.totales.total,
      totalIva: g.totales.ivaTotal,
      documentoAsociadoId: p.documentoAsociadoId,
      jsonEntrada: p.jsonEntrada,
      jsonCompleto: { params: ctx.params, data: g.data, config: ctx.config },
      xmlFirmado: firmado.xmlFirmado,
      actor,
    });
  } catch (e) {
    if (p.referencia !== null && esReferenciaDuplicada(e)) {
      // 10: otro pedido con la misma referencia ganó. No se consumió ningún número.
      await consultar('ROLLBACK TO SAVEPOINT insertar_documento', [], c);
      const activo = await buscarActivoPorReferencia(c, ctx.ambiente, p.tipoDocumento, p.referencia);
      if (activo !== null) return { documentoId: activo.id, yaExistia: true, advertencias: [] };
    }
    throw e;
  }
  await consultar('RELEASE SAVEPOINT insertar_documento', [], c);
  await registrarHistorial(c, {
    documentoId,
    evento: 'creado',
    estadoAnterior: null,
    estadoNuevo: 'pendiente',
    actor,
  });
  await fijarUltimoNumero(c, ctx.numeracion.id, numero);
  return { documentoId, yaExistia: false, advertencias };
}

export async function emitir(p: PedidoEmision, actor: Actor, origen: Origen): Promise<ResultadoEmisionNucleo> {
  // 1 y 2 antes de abrir la transacción
  const previo = await pasosPrevios(pool, p);
  if (previo.existente !== null) return { documentoId: previo.existente, yaExistia: true, advertencias: [] };
  const resultado = await conTransaccion((c) => emitirEnTransaccion(c, p, actor, origen));
  // 11: después de confirmar
  if (!resultado.yaExistia) despertarCola();
  return resultado;
}

/**
 * Cantidad ya acreditada por código en las notas de crédito activas (§8.6 regla 3). Una nota sin detalle no se salta. Es
 * un Map: en un objeto, un código como `constructor` sumaría sobre una propiedad heredada y `__proto__` no se guardaría.
 */
function acreditadoPorCodigo(notas: Array<{ numeroCompleto: string; items: unknown }>): Map<string, number> {
  const acreditado = new Map<string, number>();
  for (const n of notas) {
    const sinDetalle = new ErrorApi('ESTADO_NO_PERMITE', `La nota de crédito ${n.numeroCompleto} no tiene el detalle guardado`);
    if (!Array.isArray(n.items)) throw sinDetalle;
    for (const item of n.items as unknown[]) {
      if (!esObjeto(item) || typeof item['codigo'] !== 'string' || typeof item['cantidad'] !== 'number' || !Number.isFinite(item['cantidad'])) {
        throw sinDetalle;
      }
      acreditado.set(item['codigo'], (acreditado.get(item['codigo']) ?? 0) + item['cantidad']);
    }
  }
  return acreditado;
}

/** `json_completo.data` guardado de la factura de origen, o `{}` si no lo tiene. */
function dataDeFactura(factura: FilaDocumento): Datos {
  const jsonCompleto = esObjeto(factura.jsonCompleto) ? factura.jsonCompleto : {};
  return esObjeto(jsonCompleto['data']) ? jsonCompleto['data'] : {};
}

/**
 * §8.6 regla 1, con la fila de la factura ya bloqueada: es del ambiente actual, es una factura (tipo 1), está aprobada y no
 * tiene un evento en curso. La exigen igual la emisión de una nota de crédito y su corrección.
 */
async function exigirFacturaDeOrigen(c: Ejecutor, factura: FilaDocumento, ambiente: Ambiente): Promise<void> {
  exigirAmbiente('El documento', factura.ambiente, ambiente);
  if (factura.tipoDocumento !== 1) throw new ErrorApi('ESTADO_NO_PERMITE', 'Solo se emite una nota de crédito sobre una factura');
  if (!esAprobado(factura.estado)) throw new ErrorApi('ESTADO_NO_PERMITE', 'La factura debe estar aprobada');
  if (await hayEventoPendiente(c, { documentoId: factura.id })) {
    throw new ErrorApi('ESTADO_NO_PERMITE', 'Hay un evento en curso sobre la factura');
  }
}

/**
 * §8.6 reglas 2 y 3 sobre los ítems de una nota de crédito que se corrige, con la factura bloqueada: la misma función que
 * la emisión, contra lo acreditado por las notas activas (la que se corrige está rechazada y no cuenta). Devuelve las
 * líneas armadas como en la emisión (regla 2): descripción, unidad e IVA salen de la factura, no del pedido. Si `items` no
 * es una lista lo devuelve igual, y `validarDataSifen` lo informa.
 */
async function exigirItemsDeNota(c: Ejecutor, factura: FilaDocumento, items: unknown): Promise<unknown> {
  if (!Array.isArray(items)) return items;
  const { detalles, lineas } = validarItemsNotaCredito(items, {
    data: dataDeFactura(factura),
    acreditado: acreditadoPorCodigo(await itemsDeNotasCreditoActivas(c, factura.id)),
  });
  if (detalles.length > 0) throw new ErrorApi('VALIDACION_SIFEN', MENSAJE_NOTA_INVALIDA, detalles);
  // Sin detalles, cada línea está resuelta: su código es un texto y su cantidad un número mayor que 0.
  return items.map((pedido: unknown, i) => {
    const linea = lineas[i];
    const { codigo, cantidad } = (pedido ?? {}) as { codigo?: unknown; cantidad?: unknown };
    if (linea === null || linea === undefined || typeof codigo !== 'string' || typeof cantidad !== 'number') {
      throw new ErrorApi('VALIDACION_SIFEN', MENSAJE_NOTA_INVALIDA);
    }
    return lineaDeNotaCredito({ codigo, cantidad }, linea);
  });
}

/**
 * §9.1: emite una nota de crédito sobre una factura aprobada. La fila de la factura queda bloqueada hasta confirmar, así
 * que dos notas simultáneas se ordenan y la segunda ve lo acreditado por la primera.
 */
export async function emitirNotaCredito(
  facturaId: number,
  nc: NotaCreditoMinima,
  valores: ValoresEmision,
  actor: Actor,
  origen: Origen,
): Promise<ResultadoEmisionNucleo> {
  // 1: idempotencia rápida, sin transacción
  const rapido = await buscarActivoPorReferencia(pool, await leerConfig('sifen.ambiente'), 5, nc.referencia);
  if (rapido !== null) return { documentoId: rapido.id, yaExistia: true, advertencias: [] };
  let resultado: ResultadoEmisionNucleo;
  try {
    resultado = await conTransaccion(async (c) => {
      const factura = await obtenerDocumento(c, facturaId, { bloquear: true });
      if (factura === null) throw new ErrorApi('NO_ENCONTRADO', 'No existe el documento.');
      // F-05: con la factura bloqueada, un reintento ve la nota ya emitida antes de revisar cantidades
      const ambiente = await leerConfig('sifen.ambiente', c);
      const existente = await buscarActivoPorReferencia(c, ambiente, 5, nc.referencia);
      if (existente !== null) return { documentoId: existente.id, yaExistia: true, advertencias: [] };
      await exigirFacturaDeOrigen(c, factura, ambiente);
      const completado = completarNotaCredito(
        nc,
        {
          cdc: factura.cdc,
          data: dataDeFactura(factura),
          clienteNominado: await clienteNominado(c, facturaId),
          acreditado: acreditadoPorCodigo(await itemsDeNotasCreditoActivas(c, facturaId)),
        },
        valores,
        new Date(),
      );
      return emitirEnTransaccion(
        c,
        {
          tipoDocumento: 5,
          establecimiento: completado.establecimiento,
          punto: completado.punto,
          fecha: completado.fecha,
          data: completado.data,
          pagoPorDefecto: false,
          referencia: nc.referencia,
          formatoEntrada: 'minimo',
          jsonEntrada: nc,
          documentoAsociadoId: facturaId,
          advertencias: completado.advertencias,
        },
        actor,
        origen,
      );
    });
  } catch (e) {
    // Defensa: `emitirEnTransaccion` ya resuelve este choque dentro de su savepoint.
    if (!esReferenciaDuplicada(e)) throw e;
    const activo = await buscarActivoPorReferencia(pool, await leerConfig('sifen.ambiente'), 5, nc.referencia);
    if (activo === null) throw e;
    return { documentoId: activo.id, yaExistia: true, advertencias: [] };
  }
  if (!resultado.yaExistia) despertarCola();
  return resultado;
}

/** Consulta el estado cada 500 ms hasta que no sea `pendiente` ni `enviando`, o hasta agotar `segundos` (§9.3). */
export async function esperarResultado(documentoId: number, segundos: number): Promise<EstadoDocumento> {
  const limite = Date.now() + segundos * 1000;
  for (;;) {
    const filas = await consultar<{ estado: EstadoDocumento }>('SELECT estado FROM documentos WHERE id = $1', [documentoId]);
    const fila = filas[0];
    if (fila === undefined) throw new ErrorApi('NO_ENCONTRADO', 'El documento no existe');
    if ((fila.estado !== 'pendiente' && fila.estado !== 'enviando') || Date.now() >= limite) return fila.estado;
    await new Promise((r) => setTimeout(r, Math.min(500, Math.max(0, limite - Date.now()))));
  }
}

export async function previsualizar(p: PedidoEmision): Promise<VistaPrevia> {
  const vacia: VistaPrevia = { completo: null, totales: null, numeroProvisorio: null, advertencias: [...p.advertencias], errores: [] };
  const data0 = datosDelPedido(p);
  const v = validarDataSifen(data0, new Date());
  if (v.errores.length > 0) return { ...vacia, advertencias: [...p.advertencias, ...v.advertencias], errores: v.errores };
  const ctx: ContextoEmision = await cargarContextoEmision(pool, seleccionDelPedido(p), {
    bloquear: false,
    configCliente: p.configCliente,
  });
  const numero = ctx.numeracion.ultimoNumero + 1;
  const numeroProvisorio = `${ctx.numeracion.establecimiento}-${ctx.numeracion.punto}-${numeroDe(numero)}`;
  const data = { ...data0, numero: numeroDe(numero), codigoSeguridadAleatorio: '000000001' };
  const advertencias = [...p.advertencias, ...v.advertencias];
  try {
    const g = await generarYValidarTotales({ params: ctx.params, data, config: ctx.config }, p.pagoPorDefecto);
    return {
      completo: { params: ctx.params, data: g.data, config: ctx.config },
      totales: g.totales,
      numeroProvisorio,
      advertencias: [...advertencias, ...g.advertencias],
      errores: g.errores,
    };
  } catch (e) {
    if (e instanceof ErrorValidacionSifen) return { ...vacia, numeroProvisorio, advertencias, errores: detallesDeErrorXmlgen(e) };
    throw e;
  }
}

/**
 * §9.4: corrige un documento `rechazado` en la misma fila, con el mismo CDC, número y fecha de emisión. Regenera y
 * vuelve a firmar; el contenido anterior queda en el historial. Una nota de crédito corregida vuelve a contar como activa,
 * así que se le aplica §8.6 como al emitirla: su factura se bloquea primero y se revisan las reglas 1 a 3. Sus líneas se
 * rearman como en la emisión (regla 2): descripción, unidad e IVA salen de la factura aunque el pedido los traiga editados.
 */
export async function corregir(
  documentoId: number,
  data: Datos,
  jsonEntrada: unknown,
  formatoEntrada: 'minimo' | 'completo',
  configCliente: unknown,
  actor: Actor,
  opciones: { pagoPorDefecto?: boolean } = {},
): Promise<{ advertencias: string[] }> {
  const pagoPorDefecto = opciones.pagoPorDefecto === true;
  const advertencias = await conTransaccion(async (c) => {
    // 1. En una nota de crédito, la factura de origen se bloquea antes que la nota: el orden de la emisión (factura
    //    primero). documento_asociado_id no cambia nunca, así que se lee sin bloquear. Una factura no bloquea nada más.
    const sinBloquear = await obtenerDocumento(c, documentoId);
    const facturaId = sinBloquear?.tipoDocumento === 5 ? sinBloquear.documentoAsociadoId : null;
    const factura = facturaId === null ? null : await obtenerDocumento(c, facturaId, { bloquear: true });
    const doc = await obtenerDocumento(c, documentoId, { bloquear: true });
    if (doc === null) throw new ErrorApi('NO_ENCONTRADO', 'No existe el documento.');
    // FR-1: se firmaría con el CSC y los datos del ambiente actual
    const ambiente = await leerConfig('sifen.ambiente', c);
    exigirAmbiente('El documento', doc.ambiente, ambiente);
    if (doc.estado !== 'rechazado') {
      throw new ErrorApi('ESTADO_NO_PERMITE', `Solo se corrige un documento rechazado; este está ${doc.estado}.`);
    }
    if (emisionVencida(doc.fechaEmision)) {
      throw new ErrorApi('ESTADO_NO_PERMITE', 'Pasaron más de 720 horas desde la emisión; inutilizá el número y emití un documento nuevo');
    }
    if (await hayEventoPendiente(c, { documentoId, numeracionId: doc.numeracionId, numero: doc.numero })) {
      throw new ErrorApi('ESTADO_NO_PERMITE', 'No se puede corregir: hay un evento en curso sobre este documento o su número.');
    }
    if (doc.tipoDocumento === 5) {
      // documento_asociado_id tiene clave foránea: sin factura solo puede ser una nota sin documento asociado.
      if (factura === null) throw new ErrorApi('ESTADO_NO_PERMITE', 'La nota de crédito no tiene factura de origen');
      await exigirFacturaDeOrigen(c, factura, ambiente);
    }
    // 2: lo que identifica al documento sale de la fila, nunca del pedido; en una nota, también su factura de origen
    const identidad: Datos = {
      ...data,
      tipoDocumento: doc.tipoDocumento,
      establecimiento: doc.establecimiento,
      punto: doc.punto,
      fecha: doc.fechaEmision.replace(' ', 'T'),
    };
    if (factura !== null) identidad['documentoAsociado'] = documentoAsociadoDe(factura.cdc);
    delete identidad['numero'];
    delete identidad['cdc'];
    delete identidad['codigoSeguridadAleatorio'];
    if (factura !== null) identidad['items'] = await exigirItemsDeNota(c, factura, identidad['items']);
    // 3: validarDataSifen no admite `numero` en texto, así que valida antes de fijarlo (igual que la emisión)
    const v = validarDataSifen(identidad, new Date());
    if (v.errores.length > 0) throw errorDeValidacion(v.errores);
    const forzado: Datos = { ...identidad, numero: numeroDe(doc.numero), cdc: doc.cdc };
    const ctx = await cargarContextoEmision(c, { numeracionId: doc.numeracionId }, { bloquear: false, configCliente });
    // 4
    let g;
    try {
      g = await generarYValidarTotales({ params: ctx.params, data: forzado, config: ctx.config }, pagoPorDefecto);
    } catch (e) {
      if (e instanceof ErrorValidacionSifen) throw errorDeValidacion(detallesDeErrorXmlgen(e));
      throw e;
    }
    if (g.errores.length > 0) throw errorDeValidacion(g.errores);
    const firmado = await firmarDocumento(c, ctx, g.xml);
    if (firmado.cdc !== doc.cdc) {
      logger.error('La corrección cambió el CDC', { documentoId });
      throw new ErrorApi('INTERNO', 'La corrección cambió el CDC del documento.');
    }
    // 5 y 6: cambiarEstado deja el historial `correccion` (F-21: version + 1 sale de la fila bloqueada)
    const receptor = receptorDeCliente(g.data['cliente']);
    const r = await cambiarEstado(c, {
      id: documentoId,
      desde: ['rechazado'],
      hacia: 'pendiente',
      campos: {
        version: doc.version + 1,
        jsonEntrada,
        jsonCompleto: { params: ctx.params, data: g.data, config: ctx.config },
        xmlFirmado: firmado.xmlFirmado,
        firmadoEn: AHORA,
        modoEnvio: ctx.modoEnvio,
        formatoEntrada,
        receptorTipo: receptor.tipo,
        receptorDocumento: receptor.documento,
        receptorNombre: receptor.nombre,
        receptorEmail: receptor.email,
        total: g.totales.total,
        totalIva: g.totales.ivaTotal,
        intentos: 0,
        proximoIntentoEn: null,
        loteId: null,
        codigoRespuesta: null,
        mensajeRespuesta: null,
        enviadoEn: null,
        rechazadoEn: null,
      },
      historial: {
        evento: 'correccion',
        detalle: {
          versionAnterior: doc.version,
          jsonEntradaAnterior: doc.jsonEntrada,
          jsonCompletoAnterior: doc.jsonCompleto,
          xmlFirmadoAnterior: doc.xmlFirmado,
          codigoRespuestaAnterior: doc.codigoRespuesta,
          mensajeRespuestaAnterior: doc.mensajeRespuesta,
        },
      },
      actor,
    });
    if (!r.cambiado) throw new ErrorApi('ESTADO_NO_PERMITE', `El documento cambió de estado mientras se corregía (${r.estadoActual ?? 'inexistente'}).`);
    return [...v.advertencias, ...g.advertencias];
  });
  // 7
  despertarCola();
  return { advertencias };
}
