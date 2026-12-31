// Documentos por la API (§10.2–§10.4): emisión, vista previa, resumen, detalle, listado y acciones disponibles.
// ADAPTADO para farmacia: la nota de crédito sale con el establecimiento de su factura (valoresEmisionDe), y la lista y la búsqueda por
// referencia filtran por establecimiento (el de cada sucursal).
import type { z } from 'zod';
import { completarDocumento, mapearCliente } from '../completado/documento.ts';
import type { ValoresEmision } from '../completado/documento.ts';
import { leerConfig, leerTodaConfig } from '../config/configuracion.ts';
import { correoConfigurado } from '../correo/resend.ts';
import { pool } from '../db/pool.ts';
import type { Actor } from '../domain/actor.ts';
import type {
  Accion, AccionesDisponibles, Ambiente, DocumentoDetalle, DocumentoResumen, EntradaHistorial, EstadoDocumento, EventoResumen, Listado,
  ResultadoEmision, ResultadoEvento, VistaPrevia,
} from '../domain/contratos.ts';
import { ErrorApi } from '../domain/errores.ts';
import { ETIQUETAS_ESTADO, esAprobado, nombreTipoDocumento } from '../domain/estados.ts';
import type { ClienteMinimo, DocumentoMinimo, NotaCreditoMinima, esquemaCorreccion, esquemaVistaPrevia } from '../domain/esquemas.ts';
import { aIsoUtc, ahoraParaguay, horasDesde } from '../domain/fechas.ts';
import { corregir, emitir, emitirNotaCredito, esperarResultado, previsualizar } from '../nucleo/emision.ts';
import type { ResultadoEmisionNucleo } from '../nucleo/emision.ts';
import type { PedidoEmision } from '../nucleo/emision.ts';
import { emisionVencida } from '../nucleo/envio.ts';
import { HORAS_FACTURA, HORAS_OTROS, nominarDocumento } from '../nucleo/eventos.ts';
import type { ResultadoEventoNucleo } from '../nucleo/eventos.ts';
import {
  buscarPorReferenciaReciente, listarAsociados, listarDocumentosFiltrados, obtenerDocumento, obtenerRelaciones,
} from '../repositorios/documentos.ts';
import type { FilaDocumento } from '../repositorios/documentos.ts';
import { hayEventoPendiente, listarEventosDeDocumento, notasCreditoActivas, obtenerEventoConAutor } from '../repositorios/eventos.ts';
import type { EventoConAutor } from '../repositorios/eventos.ts';
import { obtenerEstablecimiento, obtenerPunto } from '../repositorios/establecimientos.ts';
import { listarHistorial } from '../repositorios/historial.ts';

export interface FiltrosDocumentos {
  ambiente: Ambiente;
  /** Solo los de estos establecimientos; null = todos. */
  establecimientos: readonly string[] | null;
  desde?: string | undefined;
  hasta?: string | undefined;
  estados?: EstadoDocumento[] | undefined;
  tipo?: 1 | 5 | undefined;
  origen?: 'integracion' | 'interfaz' | undefined;
  q?: string | undefined;
  pagina: number;
  porPagina: number;
  orden: 'fecha_desc' | 'fecha_asc' | 'total_desc';
}

export interface ContextoAcciones {
  notasCreditoActivas: number;
  eventoPendiente: boolean;
  correoConfigurado: boolean;
}

const PERMITIDO: Accion = { permitido: true, motivo: null };
const no = (motivo: string): Accion => ({ permitido: false, motivo });

const MOTIVO_EVENTO = 'Hay un evento en curso';
const MOTIVO_EMISION_VENCIDA = 'Pasaron más de 720 horas desde la emisión: inutilizá el número';

/** Reenviar y corregir comparten el plazo de emisión y el evento pendiente, después de verificar el estado. */
function reintentable(doc: FilaDocumento, contexto: ContextoAcciones, ahora: Date, motivoEstado: string, estado: EstadoDocumento): Accion {
  if (doc.estado !== estado) return no(motivoEstado);
  if (emisionVencida(doc.fechaEmision, ahora)) return no(MOTIVO_EMISION_VENCIDA);
  if (contexto.eventoPendiente) return no(MOTIVO_EVENTO);
  return PERMITIDO;
}

function cancelar(doc: FilaDocumento, contexto: ContextoAcciones, ahora: Date): AccionesDisponibles['cancelar'] {
  if (!esAprobado(doc.estado)) return { ...no('Solo se cancela un documento aprobado'), hasta: null };
  const horasPlazo = doc.tipoDocumento === 1 ? HORAS_FACTURA : HORAS_OTROS;
  const aprobadoEn = doc.aprobadoEn ?? doc.estadoCambiadoEn;
  const hasta = aIsoUtc(new Date(aprobadoEn.getTime() + horasPlazo * 3600 * 1000));
  if (horasDesde(aprobadoEn, ahora) > horasPlazo) {
    const sugerencia = doc.tipoDocumento === 1 ? '; emití una nota de crédito' : '';
    return { ...no(`Pasó el plazo de cancelación (${horasPlazo} horas)${sugerencia}`), hasta };
  }
  if (contexto.notasCreditoActivas > 0) return { ...no('Tiene notas de crédito activas: cancelalas primero'), hasta };
  if (contexto.eventoPendiente) return { ...no(MOTIVO_EVENTO), hasta };
  return { ...PERMITIDO, hasta };
}

/** §10.3. Función pura: el orden de las verificaciones es primero el estado, después el plazo y después el resto. */
export function accionesDisponibles(doc: FilaDocumento, contexto: ContextoAcciones, ahora: Date): AccionesDisponibles {
  const aprobado = esAprobado(doc.estado);
  let descargarKude = PERMITIDO;
  if (doc.estado === 'rechazado') descargarKude = no('El documento fue rechazado: no tiene KUDE válido');
  else if (doc.estado === 'inutilizado') descargarKude = no('Número inutilizado');

  let consultar = PERMITIDO;
  if (doc.estado === 'pendiente' || doc.estado === 'enviando') consultar = no('Está en cola de envío');
  else if (doc.estado === 'rechazado') consultar = no('SIFEN no conserva documentos rechazados');
  else if (doc.estado === 'inutilizado') consultar = no('Número inutilizado');

  let nominar = PERMITIDO;
  if (!aprobado) nominar = no('Solo se nomina un documento aprobado');
  else if (doc.receptorTipo !== 'innominado') nominar = no('El documento ya tiene receptor identificado');
  else if (contexto.eventoPendiente) nominar = no(MOTIVO_EVENTO);

  let notaCredito = PERMITIDO;
  if (doc.tipoDocumento !== 1) notaCredito = no('Solo se emite una nota de crédito sobre una factura');
  else if (!aprobado) notaCredito = no('La factura debe estar aprobada');
  else if (contexto.eventoPendiente) notaCredito = no(MOTIVO_EVENTO);

  let enviarCorreo = PERMITIDO;
  if (!aprobado) enviarCorreo = no('Solo se envía por correo un documento aprobado');
  else if (!contexto.correoConfigurado) enviarCorreo = no('El correo no está configurado');

  return {
    descargarKude,
    descargarXml: PERMITIDO,
    consultar,
    reenviar: reintentable(doc, contexto, ahora, 'Solo se reenvía un documento en error', 'error'),
    corregir: reintentable(doc, contexto, ahora, 'Solo se corrige un documento rechazado', 'rechazado'),
    cancelar: cancelar(doc, contexto, ahora),
    nominar,
    notaCredito,
    enviarCorreo,
  };
}

const aIsoOpcional = (d: Date | null): string | null => (d === null ? null : aIsoUtc(d));

export function aDocumentoResumen(f: FilaDocumento): DocumentoResumen {
  return {
    id: f.id,
    ambiente: f.ambiente,
    tipoDocumento: f.tipoDocumento,
    tipoDocumentoNombre: nombreTipoDocumento(f.tipoDocumento),
    numero: f.numeroCompleto,
    cdc: f.cdc,
    fechaEmision: f.fechaEmision.replace(' ', 'T'),
    referencia: f.referencia,
    origen: f.origen,
    estado: f.estado,
    estadoEtiqueta: ETIQUETAS_ESTADO[f.estado],
    receptorTipo: f.receptorTipo,
    receptorDocumento: f.receptorDocumento,
    receptorNombre: f.receptorNombre,
    total: f.total,
    moneda: f.moneda,
    version: f.version,
    codigoRespuesta: f.codigoRespuesta,
    mensajeRespuesta: f.mensajeRespuesta,
    correoEstado: f.correoEstado,
    creadoEn: aIsoUtc(f.creadoEn),
    aprobadoEn: aIsoOpcional(f.aprobadoEn),
  };
}

export function aEventoResumen(e: EventoConAutor): EventoResumen {
  return {
    id: e.id,
    tipo: e.tipo,
    ambiente: e.ambiente,
    documentoId: e.documentoId,
    documentoNumero: e.documentoNumero,
    numeracionId: e.numeracionId,
    numeroDesde: e.numeroDesde,
    numeroHasta: e.numeroHasta,
    motivo: e.motivo,
    estado: e.estado,
    codigoRespuesta: e.codigoRespuesta,
    mensajeRespuesta: e.mensajeRespuesta,
    creadoEn: aIsoUtc(e.creadoEn),
    respondidoEn: aIsoOpcional(e.respondidoEn),
    usuario: e.usuario,
    token: e.token,
  };
}

const noEncontrado = (): ErrorApi => new ErrorApi('NO_ENCONTRADO', 'No existe el documento.');

export async function obtenerResumen(id: number): Promise<DocumentoResumen> {
  const doc = await obtenerDocumento(pool, id);
  if (doc === null) throw noEncontrado();
  return aDocumentoResumen(doc);
}

export async function obtenerDetalle(id: number): Promise<DocumentoDetalle> {
  const doc = await obtenerDocumento(pool, id);
  if (doc === null) throw noEncontrado();
  const [historial, eventos, asociados, relaciones, activas, eventoPendiente, asociado] = await Promise.all([
    listarHistorial(pool, id),
    listarEventosDeDocumento(pool, id),
    listarAsociados(pool, id),
    obtenerRelaciones(pool, id),
    notasCreditoActivas(pool, id),
    hayEventoPendiente(pool, { documentoId: id, numeracionId: doc.numeracionId, numero: doc.numero }),
    doc.documentoAsociadoId === null ? Promise.resolve(null) : obtenerDocumento(pool, doc.documentoAsociadoId),
  ]);
  const historialApi: EntradaHistorial[] = historial.map((h) => ({
    fechaHora: aIsoUtc(h.creadoEn),
    evento: h.evento,
    estadoAnterior: h.estadoAnterior,
    estadoNuevo: h.estadoNuevo,
    codigoRespuesta: h.codigoRespuesta,
    mensaje: h.mensaje,
    detalle: h.detalle,
    usuario: h.usuario,
    token: h.token,
  }));
  const eventosApi = eventos.map(aEventoResumen);
  return {
    ...aDocumentoResumen(doc),
    totalIva: doc.totalIva,
    modoEnvio: doc.modoEnvio,
    intentos: doc.intentos,
    proximoIntentoEn: aIsoOpcional(doc.proximoIntentoEn),
    lote: relaciones.lote,
    firmadoEn: aIsoUtc(doc.firmadoEn),
    enviadoEn: aIsoOpcional(doc.enviadoEn),
    rechazadoEn: aIsoOpcional(doc.rechazadoEn),
    canceladoEn: aIsoOpcional(doc.canceladoEn),
    inutilizadoEn: aIsoOpcional(doc.inutilizadoEn),
    correoEnviadoEn: aIsoOpcional(doc.correoEnviadoEn),
    receptorEmail: doc.receptorEmail,
    jsonEntrada: doc.jsonEntrada,
    jsonCompleto: doc.jsonCompleto,
    documentoAsociado: asociado === null ? null : aDocumentoResumen(asociado),
    notasCredito: asociados.map(aDocumentoResumen),
    historial: historialApi,
    eventos: eventosApi,
    acciones: accionesDisponibles(
      doc,
      { notasCreditoActivas: activas.length, eventoPendiente, correoConfigurado: correoConfigurado() },
      new Date(),
    ),
    usuario: relaciones.usuario,
    token: relaciones.token,
  };
}

export async function listarDocumentos(f: FiltrosDocumentos): Promise<Listado<DocumentoResumen>> {
  const { filas, total } = await listarDocumentosFiltrados(pool, {
    ambiente: f.ambiente,
    establecimientos: f.establecimientos,
    desde: f.desde,
    hasta: f.hasta,
    estados: f.estados,
    tipo: f.tipo,
    origen: f.origen,
    q: f.q,
    limite: f.porPagina,
    desplazamiento: (f.pagina - 1) * f.porPagina,
    orden: f.orden,
  });
  return { items: filas.map(aDocumentoResumen), total, pagina: f.pagina, porPagina: f.porPagina };
}

/** El documento activo con esa referencia en el ambiente actual; si no hay activo, el más reciente. */
export async function buscarPorReferencia(referencia: string, tipo: 1 | 5, establecimientos: readonly string[] | null): Promise<DocumentoResumen> {
  const ambiente = await leerConfig('sifen.ambiente');
  const doc = await buscarPorReferenciaReciente(pool, ambiente, tipo, referencia, establecimientos);
  if (doc === null) throw new ErrorApi('NO_ENCONTRADO', 'No hay un documento con esa referencia.');
  return aDocumentoResumen(doc);
}

// --- Emisión por la API (§10.4) ---

type Origen = 'integracion' | 'interfaz';
type Datos = Record<string, unknown>;

export async function valoresEmision(): Promise<ValoresEmision> {
  const c = await leerTodaConfig();
  return {
    establecimientoPorDefecto: c['emision.establecimientoPorDefecto'],
    puntoPorDefecto: c['emision.puntoPorDefecto'],
    tipoTransaccion: c['emision.tipoTransaccion'],
    presencia: c['emision.presencia'],
    unidadMedidaPorDefecto: c['emision.unidadMedidaPorDefecto'],
    plazoCreditoPorDefecto: c['emision.plazoCreditoPorDefecto'],
  };
}

/**
 * ADAPTADO para farmacia: los de valoresEmision(), con el establecimiento y el punto de esa factura. Con varias sucursales, el
 * «por defecto» es de otra. Si los de la factura ya no están activos, quedan los de siempre.
 */
export async function valoresEmisionDe(facturaId: number): Promise<ValoresEmision> {
  const valores = await valoresEmision();
  const factura = await obtenerDocumento(pool, facturaId);
  if (factura === null) return valores; // que no existe lo contesta el núcleo
  const { establecimiento, punto } = factura;
  const [est, pto] = await Promise.all([obtenerEstablecimiento(pool, establecimiento), obtenerPunto(pool, establecimiento, punto)]);
  if (!est?.activo || !pto?.activo) return valores;
  return { ...valores, establecimientoPorDefecto: establecimiento, puntoPorDefecto: punto };
}

const CAMPOS_DEL_SISTEMA: ReadonlyArray<readonly [string, string]> = [
  ['numero', 'Se ignoró data.numero: el número lo asigna el sistema'],
  ['codigoSeguridadAleatorio', 'Se ignoró data.codigoSeguridadAleatorio: lo genera el sistema'],
  ['cdc', 'Se ignoró data.cdc: lo calcula el sistema'],
];

/** Copia del `data` sin los campos que asigna el sistema, con una advertencia por cada uno que venía. */
export function quitarCamposDelSistema(data: Datos): { data: Datos; advertencias: string[] } {
  const copia: Datos = { ...data };
  const advertencias: string[] = [];
  for (const [campo, mensaje] of CAMPOS_DEL_SISTEMA) {
    if (!(campo in copia)) continue;
    delete copia[campo];
    advertencias.push(mensaje);
  }
  return { data: copia, advertencias };
}

async function pedidoMinimo(m: DocumentoMinimo): Promise<PedidoEmision> {
  const c = completarDocumento(m, await valoresEmision(), new Date());
  return {
    tipoDocumento: 1,
    establecimiento: c.establecimiento,
    punto: c.punto,
    fecha: c.fecha,
    data: c.data,
    pagoPorDefecto: c.pagoPorDefecto,
    referencia: m.referencia,
    formatoEntrada: 'minimo',
    jsonEntrada: m,
    documentoAsociadoId: null,
    advertencias: c.advertencias,
  };
}

function codigoDe3Digitos(valor: unknown, porDefecto: string, ruta: string): string {
  if (valor === undefined) return porDefecto;
  if (typeof valor !== 'string' || !/^\d{3}$/.test(valor)) {
    throw new ErrorApi('VALIDACION', 'Los datos enviados no son válidos', [{ ruta, mensaje: 'Debe tener 3 dígitos' }]);
  }
  return valor;
}

async function pedidoCompleto(
  b: { data: Datos; config?: unknown; referencia?: string | undefined },
  jsonEntrada: unknown,
): Promise<PedidoEmision> {
  if (b.data['tipoDocumento'] !== 1) {
    throw new ErrorApi('VALIDACION', 'Los datos enviados no son válidos', [
      { ruta: 'data.tipoDocumento', mensaje: 'Este endpoint solo emite facturas (tipoDocumento 1)' },
    ]);
  }
  const valores = await valoresEmision();
  const { data, advertencias } = quitarCamposDelSistema(b.data);
  const fecha = data['fecha'];
  if (fecha !== undefined && typeof fecha !== 'string') {
    throw new ErrorApi('VALIDACION', 'Los datos enviados no son válidos', [
      { ruta: 'data.fecha', mensaje: 'La fecha debe ser texto con formato YYYY-MM-DDTHH:mm:ss' },
    ]);
  }
  const pedido: PedidoEmision = {
    tipoDocumento: 1,
    establecimiento: codigoDe3Digitos(data['establecimiento'], valores.establecimientoPorDefecto, 'data.establecimiento'),
    punto: codigoDe3Digitos(data['punto'], valores.puntoPorDefecto, 'data.punto'),
    fecha: typeof fecha === 'string' ? fecha : ahoraParaguay(),
    data,
    pagoPorDefecto: false,
    referencia: b.referencia ?? null,
    formatoEntrada: 'completo',
    jsonEntrada,
    documentoAsociadoId: null,
    advertencias,
  };
  if (b.config !== undefined) pedido.configCliente = b.config;
  return pedido;
}

async function resumirEmision(r: ResultadoEmisionNucleo, esperarSegundos: number): Promise<ResultadoEmision> {
  if (esperarSegundos > 0) {
    const maximo = await leerConfig('envio.esperaMaximaSegundos');
    await esperarResultado(r.documentoId, Math.min(esperarSegundos, maximo));
  }
  return { yaExistia: r.yaExistia, documento: await obtenerResumen(r.documentoId), advertencias: r.advertencias };
}

async function emitirYResumir(p: PedidoEmision, actor: Actor, origen: Origen, esperarSegundos: number): Promise<ResultadoEmision> {
  return resumirEmision(await emitir(p, actor, origen), esperarSegundos);
}

export async function emitirMinimo(m: DocumentoMinimo, actor: Actor, origen: Origen, esperarSegundos: number): Promise<ResultadoEmision> {
  return emitirYResumir(await pedidoMinimo(m), actor, origen, esperarSegundos);
}

export async function emitirCompleto(
  b: { data: Datos; config?: unknown; referencia?: string | undefined },
  actor: Actor,
  origen: Origen,
  esperarSegundos: number,
): Promise<ResultadoEmision> {
  return emitirYResumir(await pedidoCompleto(b, b), actor, origen, esperarSegundos);
}

/** §9.1 por la API: nota de crédito sobre la factura `facturaId`; `esperarSegundos` se trata igual que en la factura. */
export async function emitirNotaCreditoApi(
  facturaId: number,
  nc: NotaCreditoMinima,
  actor: Actor,
  origen: Origen,
  esperarSegundos: number,
): Promise<ResultadoEmision> {
  return resumirEmision(await emitirNotaCredito(facturaId, nc, await valoresEmisionDe(facturaId), actor, origen), esperarSegundos);
}

/** Arma la respuesta de un evento (§10.4): el evento con su autor y el documento afectado, ya con su estado nuevo. */
export async function resultadoEvento(r: ResultadoEventoNucleo): Promise<ResultadoEvento> {
  const evento = await obtenerEventoConAutor(pool, r.eventoId);
  if (evento === null) throw new ErrorApi('INTERNO', 'No se encontró el evento recién registrado.');
  return {
    evento: aEventoResumen(evento),
    documento: evento.documentoId === null ? null : await obtenerResumen(evento.documentoId),
    advertencias: r.advertencias,
  };
}

/** Nomina el documento con el cliente mínimo; las advertencias del mapeo del cliente se suman a las del evento. */
export async function nominarDocumentoApi(id: number, cliente: ClienteMinimo, motivo: string, actor: Actor): Promise<ResultadoEvento> {
  const mapeado = mapearCliente(cliente);
  const r = await nominarDocumento(id, mapeado.cliente, motivo, actor);
  return resultadoEvento({ ...r, advertencias: [...mapeado.advertencias, ...r.advertencias] });
}

export async function vistaPrevia(b: z.infer<typeof esquemaVistaPrevia>): Promise<VistaPrevia> {
  if (b.tipo === 'minimo') return previsualizar(await pedidoMinimo(b.documento));
  return previsualizar(await pedidoCompleto(b, b));
}

/** §9.4 por la API: corrige un documento rechazado en la misma fila (mismo id, CDC y número; `version` + 1). */
export async function corregirDocumento(
  id: number,
  b: z.infer<typeof esquemaCorreccion>,
  actor: Actor,
): Promise<ResultadoEmision> {
  let advertencias: string[];
  if (b.tipo === 'minimo') {
    const doc = await obtenerDocumento(pool, id);
    if (doc !== null && doc.tipoDocumento !== 1) {
      throw new ErrorApi('VALIDACION', 'Los datos enviados no son válidos', [
        { ruta: 'tipo', mensaje: "Una nota de crédito se corrige con tipo 'completo'" },
      ]);
    }
    // `referencia`, `fecha`, `establecimiento` y `punto` se ignoran: el núcleo usa los del documento.
    const c = completarDocumento({ ...b.documento, referencia: b.documento.referencia ?? '' }, await valoresEmision(), new Date());
    const r = await corregir(id, c.data, b.documento, 'minimo', undefined, actor, { pagoPorDefecto: c.pagoPorDefecto });
    advertencias = [...c.advertencias, ...r.advertencias];
  } else {
    const q = quitarCamposDelSistema(b.data);
    const r = await corregir(id, q.data, b, 'completo', b.config, actor);
    advertencias = [...q.advertencias, ...r.advertencias];
  }
  return { yaExistia: false, documento: await obtenerResumen(id), advertencias };
}
