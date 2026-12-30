// Eventos ante SIFEN (§9.9): cancelación y nominación. Pasos comunes: transacción de validación con FOR UPDATE,
// generar, firmar y enviar fuera de toda transacción, y transacción de resultado. La inutilización de un rango de
// números reutiliza `ejecutarEvento`; `recuperarEventosPendientes` cierra los eventos que quedaron a medias (§9.5), al
// arrancar y cada 2 minutos (FR-2).
import type { PoolClient } from 'pg';
import xmlgen from 'facturacionelectronicapy-xmlgen';
import { leerConfig } from '../config/configuracion.ts';
import { conTransaccion, pool } from '../db/pool.ts';
import type { Actor } from '../domain/actor.ts';
import { ubicacionDeCiudad } from '../domain/catalogos.ts';
import { ErrorApi } from '../domain/errores.ts';
import { ahoraParaguay, horasDesde } from '../domain/fechas.ts';
import { AHORA, actualizarCampos, cambiarEstado, obtenerDocumento } from '../repositorios/documentos.ts';
import type { FilaDocumento } from '../repositorios/documentos.ts';
import {
  cerrarEventosPendientesVencidos, documentosDelRango, fechaEmisionAnterior, hayEventoPendiente, inutilizacionesCruzadas,
  insertarEvento, notasCreditoActivas, registrarResultadoEvento,
} from '../repositorios/eventos.ts';
import { registrarHistorial } from '../repositorios/historial.ts';
import { obtenerNumeracionConTimbrado } from '../repositorios/numeraciones.ts';
import { cargarCredencialesSifen } from '../sifen/credenciales.ts';
import { obtenerClienteSifen } from '../sifen/cliente.ts';
import type { ContextoLlamada } from '../sifen/respuestas.ts';
import { sanitizeXmlgenConfig } from '../sifen/libConfig.ts';
import { estadoGlobal } from '../utils/global.ts';
import { instanciaPorDefecto } from '../utils/interop.ts';
import { logger } from '../utils/logger.ts';
import { conciliar } from './conciliacion.ts';
import { construirParams } from './contexto.ts';
import { MENSAJE_FIRMA, receptorDeCliente } from './emision.ts';
import { exigirAmbiente } from './envio.ts';
import { firmarEvento } from './firma.ts';

// ADAPTADO para farmacia: la instancia se toma con utils/interop.ts, que sirve en Node y en Next.js.
const DE = instanciaPorDefecto<typeof xmlgen>(xmlgen, 'generateXMLEventoCancelacion');

export interface ResultadoEventoNucleo {
  eventoId: number;
  estado: 'registrado' | 'rechazado' | 'error';
  codigo: string | null;
  mensaje: string | null;
  advertencias: string[];
}

type Datos = Record<string, unknown>;

/** ADAPTADO para farmacia: la hora de la firma, igual que en los documentos (ver `generarXml`). */
const firmadoAhora = (data: Datos): Datos => ({ ...data, fechaFirmaDigital: ahoraParaguay() });

const CODIGO_REGISTRADO = '0600';
export const HORAS_FACTURA = 48;
export const HORAS_OTROS = 168;
const MOTIVO_MIN = 5;
const MOTIVO_MAX = 500;
const MOTIVO_MAX_INUTILIZACION = 150;
const RANGO_MAX = 1000;
const CONCILIACIONES_MAX = 20;
const MINUTOS_EVENTO_PENDIENTE = 10;
const MENSAJE_EVENTO_INTERRUMPIDO = 'Sin respuesta: el proceso se detuvo durante el envío. Verificá en SIFEN y repetí la acción si hace falta.';
const MENSAJE_FUERA_DE_PLAZO =
  'Se envió fuera del plazo de la DNIT (dentro de los primeros 15 días del mes siguiente al uso de la numeración)';

// --- Pasos comunes (§9.9) ---

export interface EventoPorEnviar {
  eventoId: number;
  documentoId: number | null;
  /** Genera el XML sin firmar con xmlgen (`params` y `data` ya van en la clausura). Lanza si xmlgen rechaza los datos. */
  generar: (config: Datos) => Promise<unknown>;
  /** Efecto sobre los documentos si SIFEN responde 0600. Corre en la transacción de resultado. */
  efecto?: (c: PoolClient, r: { codigo: string; mensaje: string | null }) => Promise<void>;
}

/** Paso 2: genera, firma y envía. Nunca lanza: toda falla vuelve como `error` con su mensaje. */
async function generarFirmarEnviar(e: EventoPorEnviar): Promise<
  { estado: 'registrado' | 'rechazado' | 'error'; codigo: string | null; mensaje: string | null; xmlFirmado: string | null }
> {
  let xml: string;
  try {
    const crudo = await e.generar(sanitizeXmlgenConfig(undefined));
    if (typeof crudo !== 'string' || crudo === '') throw new Error('xmlgen no devolvió un XML');
    xml = crudo;
  } catch (err) {
    const mensaje = err instanceof Error ? err.message : String(err);
    logger.error('No se pudo generar el evento', { eventoId: e.eventoId, error: mensaje });
    return { estado: 'error', codigo: null, mensaje, xmlFirmado: null };
  }
  let xmlFirmado: string;
  try {
    const cred = await cargarCredencialesSifen(pool);
    xmlFirmado = await firmarEvento(xml, cred);
  } catch (err) {
    const mensaje = err instanceof Error ? err.message : 'error desconocido';
    logger.error('No se pudo firmar el evento', { eventoId: e.eventoId, error: mensaje });
    // Un ErrorApi de configuración ya dice qué falta; la falla de la librería no se muestra (detalle solo en el log).
    return { estado: 'error', codigo: null, mensaje: err instanceof ErrorApi ? err.message : MENSAJE_FIRMA, xmlFirmado: null };
  }
  try {
    const ctx: ContextoLlamada = { eventoId: e.eventoId, ...(e.documentoId === null ? {} : { documentoId: e.documentoId }) };
    const cliente = await obtenerClienteSifen();
    const r = await cliente.evento(e.eventoId, xmlFirmado, ctx);
    const registrado = r.codigo === CODIGO_REGISTRADO;
    return { estado: registrado ? 'registrado' : 'rechazado', codigo: r.codigo, mensaje: r.mensaje, xmlFirmado };
  } catch (err) {
    const mensaje = err instanceof Error ? err.message : String(err);
    logger.error('Falló el envío del evento', { eventoId: e.eventoId, error: mensaje });
    return { estado: 'error', codigo: null, mensaje, xmlFirmado };
  }
}

/** Pasos 2 y 3 sobre un evento ya insertado `pendiente`. Siempre deja el evento fuera de `pendiente`. */
export async function ejecutarEvento(e: EventoPorEnviar): Promise<ResultadoEventoNucleo> {
  const r = await generarFirmarEnviar(e);
  try {
    await conTransaccion(async (c) => {
      const cambio = await registrarResultadoEvento(c, e.eventoId, r);
      if (cambio && r.estado === 'registrado' && e.efecto !== undefined) {
        await e.efecto(c, { codigo: r.codigo ?? CODIGO_REGISTRADO, mensaje: r.mensaje });
      }
    });
  } catch (err) {
    // El evento nunca queda `pendiente` (F-24): se cierra como `error` diciendo qué contestó SIFEN.
    const motivo = err instanceof Error ? err.message : String(err);
    logger.error('No se pudo guardar el resultado del evento', { error: motivo, eventoId: e.eventoId, documentoId: e.documentoId });
    const mensaje = r.codigo === null
      ? `No se pudo guardar el resultado: ${motivo}`
      : `SIFEN respondió ${r.codigo} pero no se pudo guardar el resultado: ${motivo}. Verificá en SIFEN y repetí la acción si hace falta.`;
    try {
      await conTransaccion((c) =>
        registrarResultadoEvento(c, e.eventoId, { estado: 'error', codigo: r.codigo, mensaje, xmlFirmado: r.xmlFirmado }));
    } catch (err2) {
      // Doble falla: la recuperación de eventos pendientes (al arrancar y cada 2 minutos) lo retoma.
      logger.error('No se pudo cerrar el evento como error', {
        error: err2 instanceof Error ? err2.message : String(err2), eventoId: e.eventoId, documentoId: e.documentoId,
      });
    }
    return { eventoId: e.eventoId, estado: 'error', codigo: r.codigo, mensaje, advertencias: [] };
  }
  return { eventoId: e.eventoId, estado: r.estado, codigo: r.codigo, mensaje: r.mensaje, advertencias: [] };
}

function validarMotivo(motivo: string, maximo = MOTIVO_MAX): string {
  const m = motivo.trim();
  if (m.length < MOTIVO_MIN || m.length > maximo) {
    throw new ErrorApi('VALIDACION', `El motivo debe tener entre ${MOTIVO_MIN} y ${maximo} caracteres`, [
      { ruta: 'motivo', mensaje: `Debe tener entre ${MOTIVO_MIN} y ${maximo} caracteres` },
    ]);
  }
  return m;
}

/** Paso 1 para eventos de un documento: bloquea la fila y verifica lo común (existencia, ambiente, estado aprobado*). */
async function bloquearDocumento(c: PoolClient, documentoId: number, accion: string): Promise<FilaDocumento> {
  const doc = await obtenerDocumento(c, documentoId, { bloquear: true });
  if (doc === null) throw new ErrorApi('NO_ENCONTRADO', `No existe el documento ${documentoId}`);
  exigirAmbiente('El documento', doc.ambiente, await leerConfig('sifen.ambiente', c)); // FR-1
  if (doc.estado !== 'aprobado' && doc.estado !== 'aprobado_observacion') {
    throw new ErrorApi('ESTADO_NO_PERMITE', `No se puede ${accion}: el documento está ${doc.estado} y debe estar aprobado.`);
  }
  return doc;
}

async function verificarSinEventoEnCurso(c: PoolClient, doc: FilaDocumento, accion: string): Promise<void> {
  if (await hayEventoPendiente(c, { documentoId: doc.id, numeracionId: doc.numeracionId, numero: doc.numero })) {
    throw new ErrorApi('ESTADO_NO_PERMITE', `No se puede ${accion}: hay un evento en curso sobre este documento o su número.`);
  }
}

async function paramsDelDocumento(c: PoolClient, doc: FilaDocumento): Promise<Datos> {
  const numeracion = await obtenerNumeracionConTimbrado(c, doc.numeracionId);
  if (numeracion === null) throw new ErrorApi('INTERNO', 'La numeración del documento no existe.');
  const ambiente = await leerConfig('sifen.ambiente', c);
  return construirParams(c, ambiente, { numero: numeracion.timbradoNumero, fechaInicio: numeracion.timbradoFechaInicio });
}

// --- Cancelación ---

export async function cancelarDocumento(documentoId: number, motivo: string, actor: Actor): Promise<ResultadoEventoNucleo> {
  const motivoLimpio = validarMotivo(motivo);
  const previo = await conTransaccion(async (c) => {
    const doc = await bloquearDocumento(c, documentoId, 'cancelar');
    const limite = doc.tipoDocumento === 1 ? HORAS_FACTURA : HORAS_OTROS;
    const horas = horasDesde(doc.aprobadoEn ?? doc.estadoCambiadoEn);
    if (horas > limite) {
      throw new ErrorApi(
        'PLAZO_VENCIDO',
        `Pasaron ${Math.floor(horas)} horas desde la aprobación (límite ${limite}); emití una nota de crédito`,
      );
    }
    if (doc.tipoDocumento === 1) {
      const notas = await notasCreditoActivas(c, doc.id);
      if (notas.length > 0) {
        throw new ErrorApi(
          'ESTADO_NO_PERMITE',
          `No se puede cancelar: tiene notas de crédito activas (${notas.map((n) => n.numeroCompleto).join(', ')}). Cancelalas primero.`,
        );
      }
    }
    await verificarSinEventoEnCurso(c, doc, 'cancelar');
    const params = await paramsDelDocumento(c, doc);
    const ambiente = await leerConfig('sifen.ambiente', c);
    const eventoId = await insertarEvento(c, { tipo: 'cancelacion', ambiente, documentoId: doc.id, motivo: motivoLimpio, actor });
    return { eventoId, params, cdc: doc.cdc };
  });
  return ejecutarEvento({
    eventoId: previo.eventoId,
    documentoId,
    generar: async (config) =>
      DE.generateXMLEventoCancelacion(previo.eventoId, previo.params, firmadoAhora({ cdc: previo.cdc, motivo: motivoLimpio }), config as never),
    efecto: async (c, r) => {
      const t = await cambiarEstado(c, {
        id: documentoId,
        desde: ['aprobado', 'aprobado_observacion'],
        hacia: 'cancelado',
        campos: { canceladoEn: AHORA },
        historial: { evento: 'cancelacion', codigoRespuesta: r.codigo, mensaje: r.mensaje, detalle: { eventoId: previo.eventoId, motivo: motivoLimpio } },
        actor,
      });
      if (!t.cambiado) {
        // SIFEN registró la cancelación pero el documento no se movió: el evento queda `registrado`.
        logger.error('La cancelación quedó registrada en SIFEN pero el documento no cambió de estado', {
          documentoId, eventoId: previo.eventoId, estado: t.estadoActual,
        });
      }
    },
  });
}

// --- Nominación ---

/** `data` de xmlgen para la nominación (§9.9). `distrito` y `departamento` salen de la ciudad (catálogos). */
export function datosNominacion(cdc: string, motivo: string, cliente: Datos): Datos {
  const data: Datos = { cdc, motivo, contribuyente: cliente['contribuyente'], pais: cliente['pais'] ?? 'PRY', tipoOperacion: cliente['tipoOperacion'] };
  if (cliente['contribuyente'] === true) {
    data['ruc'] = cliente['ruc'];
    data['tipoReceptor'] = cliente['tipoContribuyente'];
  } else {
    data['documentoTipo'] = cliente['documentoTipo'];
    data['documentoNumero'] = cliente['documentoNumero'];
  }
  for (const clave of ['razonSocial', 'nombreFantasia', 'direccion', 'numeroCasa', 'telefono']) {
    if (cliente[clave] !== undefined) data[clave] = cliente[clave];
  }
  if (typeof cliente['ciudad'] === 'number') {
    data['ciudad'] = cliente['ciudad'];
    const ubicacion = ubicacionDeCiudad(cliente['ciudad']);
    if (ubicacion !== null) {
      data['distrito'] = ubicacion.distrito;
      data['departamento'] = ubicacion.departamento;
    }
  }
  return data;
}

export async function nominarDocumento(
  documentoId: number,
  cliente: Datos,
  motivo: string,
  actor: Actor,
): Promise<ResultadoEventoNucleo> {
  const motivoLimpio = validarMotivo(motivo);
  const receptorNuevo = receptorDeCliente(cliente);
  if (receptorNuevo.tipo === 'innominado') {
    throw new ErrorApi('VALIDACION', 'El cliente para nominar no puede ser innominado', [
      { ruta: 'cliente', mensaje: 'Indicá un RUC o un documento de identidad' },
    ]);
  }
  const previo = await conTransaccion(async (c) => {
    const doc = await bloquearDocumento(c, documentoId, 'nominar');
    if (doc.receptorTipo !== 'innominado') {
      throw new ErrorApi('ESTADO_NO_PERMITE', 'No se puede nominar: el documento ya tiene un receptor identificado.');
    }
    await verificarSinEventoEnCurso(c, doc, 'nominar');
    const params = await paramsDelDocumento(c, doc);
    const ambiente = await leerConfig('sifen.ambiente', c);
    const eventoId = await insertarEvento(c, {
      tipo: 'nominacion', ambiente, documentoId: doc.id, motivo: motivoLimpio, datos: { cliente }, actor,
    });
    const receptorAnterior = { tipo: doc.receptorTipo, documento: doc.receptorDocumento, nombre: doc.receptorNombre, email: doc.receptorEmail };
    return { eventoId, params, cdc: doc.cdc, receptorAnterior };
  });
  const data = datosNominacion(previo.cdc, motivoLimpio, cliente);
  return ejecutarEvento({
    eventoId: previo.eventoId,
    documentoId,
    generar: async (config) => DE.generateXMLEventoNominacion(previo.eventoId, previo.params, firmadoAhora(data), config as never),
    efecto: async (c, r) => {
      await actualizarCampos(c, documentoId, {
        receptorTipo: receptorNuevo.tipo,
        receptorDocumento: receptorNuevo.documento,
        receptorNombre: receptorNuevo.nombre,
        receptorEmail: receptorNuevo.email,
      });
      await registrarHistorial(c, {
        documentoId,
        evento: 'nominacion',
        codigoRespuesta: r.codigo,
        mensaje: r.mensaje,
        detalle: { eventoId: previo.eventoId, receptorAnterior: previo.receptorAnterior, receptorNuevo },
        actor,
      });
    },
  });
}

// --- Inutilización ---

function conflictoDeNumeros(partes: string[]): ErrorApi {
  const lista = partes.length > 20 ? `${partes.slice(0, 20).join(', ')} y ${partes.length - 20} más` : partes.join(', ');
  return new ErrorApi('CONFLICTO', `No se pueden inutilizar estos números: ${lista}.`);
}

function verificarUltimoNumero(hasta: number, ultimo: number): void {
  if (hasta > ultimo) {
    throw new ErrorApi(
      'CONFLICTO',
      `El número ${hasta} es mayor que el último número de la numeración (${ultimo}): subí el último número de la numeración desde Configuración → Numeraciones.`,
    );
  }
}

/** Regla del plazo (§9.9): hasta el día 15 del mes siguiente al mes de la fecha de uso de la numeración. */
export function advertenciaDePlazo(fechaUso: string | null, ahora: Date): string[] {
  if (fechaUso === null) return [];
  const anio = Number(fechaUso.slice(0, 4));
  const mes = Number(fechaUso.slice(5, 7));
  const siguiente = mes === 12 ? { a: anio + 1, m: 1 } : { a: anio, m: mes + 1 };
  const limite = `${siguiente.a}-${String(siguiente.m).padStart(2, '0')}-15`;
  return ahoraParaguay(ahora).slice(0, 10) > limite ? [MENSAJE_FUERA_DE_PLAZO] : [];
}

export async function inutilizarNumeros(
  p: { numeracionId: number; desde: number; hasta: number; motivo: string },
  actor: Actor,
  opciones: { ahora?: Date } = {},
): Promise<ResultadoEventoNucleo> {
  const { numeracionId, desde, hasta } = p;
  const motivo = validarMotivo(p.motivo, MOTIVO_MAX_INUTILIZACION);
  if (!Number.isInteger(desde) || !Number.isInteger(hasta) || desde < 1 || hasta < desde || hasta > 9999999) {
    throw new ErrorApi('VALIDACION', 'El rango de números no es válido', [{ ruta: 'desde', mensaje: 'Indicá un rango con desde <= hasta' }]);
  }
  if (hasta - desde + 1 > RANGO_MAX) {
    throw new ErrorApi('VALIDACION', `El rango no puede tener más de ${RANGO_MAX} números`, [
      { ruta: 'hasta', mensaje: `Como máximo ${RANGO_MAX} números por pedido` },
    ]);
  }

  // Antes de la transacción: la conciliación llama a SIFEN y ninguna transacción queda abierta durante la llamada.
  const previa = await obtenerNumeracionConTimbrado(pool, numeracionId);
  if (previa === null) throw new ErrorApi('NO_ENCONTRADO', `No existe la numeración ${numeracionId}`);
  exigirAmbiente('La numeración', previa.ambiente, await leerConfig('sifen.ambiente')); // FR-1
  verificarUltimoNumero(hasta, previa.ultimoNumero);
  const enError = (await documentosDelRango(pool, numeracionId, desde, hasta)).filter((d) => d.estado === 'error');
  if (enError.length > CONCILIACIONES_MAX) {
    throw new ErrorApi(
      'CONFLICTO',
      `Hay ${enError.length} documentos en error en el rango (máximo ${CONCILIACIONES_MAX} por pedido): consultalos primero o inutilizá un rango menor.`,
    );
  }
  const inexistentes = new Set<number>();
  for (const d of enError) {
    if ((await conciliar(d.id, actor)) === 'inexistente') inexistentes.add(d.id);
  }

  const previo = await conTransaccion(async (c) => {
    const numeracion = await obtenerNumeracionConTimbrado(c, numeracionId, true);
    if (numeracion === null) throw new ErrorApi('NO_ENCONTRADO', `No existe la numeración ${numeracionId}`);
    const ambiente = await leerConfig('sifen.ambiente', c);
    exigirAmbiente('La numeración', numeracion.ambiente, ambiente);
    verificarUltimoNumero(hasta, numeracion.ultimoNumero);
    const documentos = await documentosDelRango(c, numeracionId, desde, hasta, true);
    if ((await inutilizacionesCruzadas(c, numeracionId, desde, hasta, 'pendiente')).length > 0) {
      throw new ErrorApi('ESTADO_NO_PERMITE', 'No se puede inutilizar: hay un evento en curso sobre este rango de números.');
    }
    const cubiertos = await inutilizacionesCruzadas(c, numeracionId, desde, hasta, 'registrado');
    const porNumero = new Map(documentos.map((d) => [d.numero, d]));
    const conflictos: string[] = [];
    for (let n = desde; n <= hasta; n++) {
      const d = porNumero.get(n);
      if (d?.estado === 'inutilizado' || cubiertos.some((i) => i.desde <= n && n <= i.hasta)) {
        conflictos.push(`${n} (ya inutilizado)`);
      } else if (d !== undefined && d.estado !== 'rechazado' && !(d.estado === 'error' && inexistentes.has(d.id))) {
        conflictos.push(`${n} (${d.estado})`);
      }
    }
    if (conflictos.length > 0) throw conflictoDeNumeros(conflictos);

    const fechaUso = documentos.length > 0
      ? documentos.reduce((min, d) => (d.fechaEmision < min ? d.fechaEmision : min), (documentos[0] as { fechaEmision: string }).fechaEmision)
      : await fechaEmisionAnterior(c, numeracionId, desde);
    const params = await construirParams(c, ambiente, { numero: numeracion.timbradoNumero, fechaInicio: numeracion.timbradoFechaInicio });
    const eventoId = await insertarEvento(c, {
      tipo: 'inutilizacion', ambiente, numeracionId, numeroDesde: desde, numeroHasta: hasta, motivo, actor,
    });
    return { eventoId, params, numeracion, fechaUso };
  });

  const data: Datos = {
    timbrado: previo.numeracion.timbradoNumero,
    establecimiento: previo.numeracion.establecimiento,
    punto: previo.numeracion.punto,
    desde,
    hasta,
    tipoDocumento: previo.numeracion.tipoDocumento,
    motivo,
  };
  const r = await ejecutarEvento({
    eventoId: previo.eventoId,
    documentoId: null,
    generar: async (config) => DE.generateXMLEventoInutilizacion(previo.eventoId, previo.params, firmadoAhora(data), config as never),
    efecto: async (c, respuesta) => {
      for (const d of await documentosDelRango(c, numeracionId, desde, hasta, true)) {
        if (d.estado !== 'rechazado' && d.estado !== 'error') continue;
        await cambiarEstado(c, {
          id: d.id,
          desde: ['rechazado', 'error'],
          hacia: 'inutilizado',
          campos: { inutilizadoEn: AHORA },
          historial: {
            evento: 'inutilizacion', codigoRespuesta: respuesta.codigo, mensaje: respuesta.mensaje,
            detalle: { eventoId: previo.eventoId, desde, hasta, motivo },
          },
          actor,
        });
      }
    },
  });
  return { ...r, advertencias: advertenciaDePlazo(previo.fechaUso, opciones.ahora ?? new Date()) };
}

// --- Eventos interrumpidos (§9.5) ---

/** Al arrancar y cada 2 minutos (FR-2): los eventos `pendiente` con más de 10 minutos pasan a `error`. Devuelve cuántos. */
export async function recuperarEventosPendientes(): Promise<number> {
  const n = await cerrarEventosPendientesVencidos(pool, MINUTOS_EVENTO_PENDIENTE, MENSAJE_EVENTO_INTERRUMPIDO);
  if (n > 0) logger.warn(`Eventos interrumpidos cerrados como error: ${n}`);
  return n;
}

const INTERVALO_RECUPERACION_EVENTOS_MS = 2 * 60 * 1000;

// ADAPTADO para farmacia: el temporizador y la corrida viven en globalThis (ver utils/global.ts).
const estadoRecuperacion = estadoGlobal(
  'recuperacionEventos',
  (): { temporizador: NodeJS.Timeout | null; corrida: Promise<void> | null } => ({ temporizador: null, corrida: null }),
);

/** Una corrida de la recuperación periódica. Nunca lanza: la falla va al log. */
export async function revisarEventosInterrumpidos(): Promise<void> {
  try {
    await recuperarEventosPendientes();
  } catch (e) {
    logger.error('La recuperación de eventos interrumpidos falló', { error: e instanceof Error ? e.message : String(e) });
  }
}

/**
 * FR-2: un evento interrumpido bloquea las acciones sobre su documento o número; no espera al próximo arranque.
 * Corre cada `intervaloMs` (2 minutos; las pruebas pasan uno corto). Si ya está corriendo, no hace nada.
 */
export function iniciarRecuperacionEventos(intervaloMs = INTERVALO_RECUPERACION_EVENTOS_MS): void {
  const e = estadoRecuperacion;
  if (e.temporizador !== null) return;
  e.temporizador = setInterval(() => {
    if (e.corrida !== null) return;
    e.corrida = revisarEventosInterrumpidos().finally(() => {
      e.corrida = null;
    });
  }, intervaloMs);
  e.temporizador.unref();
}

/** Detiene el temporizador y espera la corrida en curso, así el pool se puede cerrar después. */
export async function detenerRecuperacionEventos(): Promise<void> {
  const e = estadoRecuperacion;
  if (e.temporizador !== null) {
    clearInterval(e.temporizador);
    e.temporizador = null;
  }
  if (e.corrida !== null) await e.corrida;
}
