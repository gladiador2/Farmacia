// Envío a SIFEN y veredicto (§9.6, D12). Ninguna falla deja el documento en `enviando`: vuelve a `pendiente`
// (reintento o falta de configuración) o pasa a `error`. Un rechazo "duplicado" nunca se registra como rechazado.
import { leerConfig } from '../config/configuracion.ts';
import { env } from '../config/env.ts';
import { correoConfigurado } from '../correo/resend.ts';
import { conTransaccion, pool } from '../db/pool.ts';
import type { Ejecutor } from '../db/pool.ts';
import type { Actor } from '../domain/actor.ts';
import type { Ambiente } from '../domain/contratos.ts';
import { ErrorApi } from '../domain/errores.ts';
import { horasDesde, horasDesdeEmision } from '../domain/fechas.ts';
import { AHORA, cambiarEstado, obtenerDocumento } from '../repositorios/documentos.ts';
import type { FilaDocumento } from '../repositorios/documentos.ts';
import { crearLote } from '../repositorios/lotes.ts';
import { ErrorComunicacionSifen, obtenerClienteSifen } from '../sifen/cliente.ts';
import type { ClienteSifen } from '../sifen/cliente.ts';
import { mapearEstadoDe } from '../sifen/respuestas.ts';
import { estadoGlobal } from '../utils/global.ts';
import { logger } from '../utils/logger.ts';
import { conciliar } from './conciliacion.ts';
import { correoAutomatico } from './posproceso.ts';

export interface Veredicto {
  estado: 'aprobado' | 'aprobado_observacion' | 'rechazado';
  codigo: string | null;
  mensaje: string | null;
  origen: 'envio_sincrono' | 'consulta_lote' | 'consulta_cdc';
}

const HORAS_FIRMA = 72;
const HORAS_EMISION = 720;
const ESPERA_CONFIGURACION_MS = 5 * 60 * 1000;
const MENSAJE_EMISION_VENCIDA = 'Pasaron más de 720 horas desde la emisión; SIFEN ya no lo acepta. Inutilizá el número.';
const MENSAJE_FIRMA_VENCIDA = 'Pasaron más de 72 horas desde la firma: la transmisión sería extemporánea. '
  + 'Reenvialo desde la interfaz confirmando la transmisión extemporánea, o inutilizá el número.';

// --- Reglas puras, compartidas con lotes, reenvío y corrección (F-12) ---

/** Paso 7: `min(base × 2^(intentos−1), máximo)` con ±20 % según `aleatorio` (0..1), o `error` si no se reintenta. */
export function decidirTrasFalla(p: {
  intentos: number;
  maxReintentos: number;
  reintentable: boolean;
  baseMs: number;
  maxMs: number;
  aleatorio: number;
}): { tipo: 'reintentar'; esperaMs: number } | { tipo: 'error' } {
  if (!p.reintentable || p.intentos >= p.maxReintentos) return { tipo: 'error' };
  const espera = Math.min(p.baseMs * 2 ** (p.intentos - 1), p.maxMs);
  return { tipo: 'reintentar', esperaMs: Math.round(espera * (0.8 + 0.4 * p.aleatorio)) };
}

/** Un rechazo cuyo mensaje contiene "duplicad" (sin distinguir mayúsculas): SIFEN ya tiene ese CDC. */
export function esRechazoDuplicado(mensaje: string | null): boolean {
  return mensaje !== null && /duplicad/i.test(mensaje);
}

/** Pasaron más de 72 horas desde la firma: la transmisión sería extemporánea. */
export function firmaVencida(firmadoEn: Date, ahora: Date = new Date()): boolean {
  return horasDesde(firmadoEn, ahora) > HORAS_FIRMA;
}

/** Pasaron más de 720 horas desde la emisión: SIFEN ya no acepta el documento. */
export function emisionVencida(fechaEmision: string, ahora: Date = new Date()): boolean {
  return horasDesdeEmision(fechaEmision, ahora) > HORAS_EMISION;
}

/** Paso 8 (y H-1): falta un cambio en las librerías o la configuración. No cuenta como intento. */
export function esFallaDeConfiguracion(e: unknown): boolean {
  return e instanceof ErrorApi && (e.codigo === 'PARCHES_FALTANTES' || e.codigo === 'CONFIGURACION_INCOMPLETA');
}

type SujetoAmbiente = 'El documento' | 'El lote' | 'La numeración';

/** FR-1: lo que es de otro ambiente nunca va al SIFEN del ambiente actual. */
export function mensajeOtroAmbiente(sujeto: SujetoAmbiente, ambiente: Ambiente, actual: Ambiente): string {
  return `${sujeto} es del ambiente ${ambiente}; el sistema está en ${actual}`;
}

/** FR-1: ESTADO_NO_PERMITE si `ambiente` no es el actual. Va antes de toda llamada a SIFEN y de todo cambio. */
export function exigirAmbiente(sujeto: SujetoAmbiente, ambiente: Ambiente, actual: Ambiente): void {
  if (ambiente !== actual) throw new ErrorApi('ESTADO_NO_PERMITE', mensajeOtroAmbiente(sujeto, ambiente, actual));
}

// --- Veredicto (paso 6) ---

/** Corresponde el correo automático: correo activo y al aprobarse, receptor con email y correo configurado. */
async function correoCorresponde(c: Ejecutor, receptorEmail: string | null): Promise<boolean> {
  if (receptorEmail === null || !correoConfigurado()) return false;
  return (await leerConfig('correo.activo', c)) && (await leerConfig('correo.alAprobarse', c));
}

/** Registra el veredicto si el estado lo permite. Si aprobó y corresponde, manda el correo al confirmar (F-22). */
export async function registrarVeredicto(documentoId: number, v: Veredicto, actor: Actor | null): Promise<boolean> {
  const aprobado = v.estado !== 'rechazado';
  const correo = await conTransaccion(async (c) => {
    const doc = await obtenerDocumento(c, documentoId, { bloquear: true });
    if (doc === null) return null;
    const correoEstado = aprobado && (await correoCorresponde(c, doc.receptorEmail)) ? 'pendiente' : 'omitido';
    const r = await cambiarEstado(c, {
      id: documentoId,
      desde: ['enviando', 'en_lote', 'pendiente', 'error'],
      hacia: v.estado,
      campos: {
        ...(aprobado ? { aprobadoEn: AHORA } : { rechazadoEn: AHORA }),
        codigoRespuesta: v.codigo,
        mensajeRespuesta: v.mensaje,
        correoEstado,
      },
      historial: {
        evento: v.origen === 'consulta_cdc' ? 'conciliacion' : 'veredicto',
        codigoRespuesta: v.codigo,
        mensaje: v.mensaje,
        detalle: { origen: v.origen },
      },
      actor,
    });
    return r.cambiado ? correoEstado : null;
  });
  if (correo === null) return false;
  if (correo === 'pendiente') await correoAutomatico(documentoId); // nunca lanza
  return true;
}

// --- Envío (pasos 1 a 8) ---

async function pasarAError(id: number, codigo: string | null, mensaje: string): Promise<void> {
  await conTransaccion((c) =>
    cambiarEstado(c, {
      id,
      desde: ['enviando'],
      hacia: 'error',
      campos: { codigoRespuesta: codigo, mensajeRespuesta: mensaje },
      historial: { evento: 'error', codigoRespuesta: codigo, mensaje },
      actor: null,
    }),
  );
}

async function volverAPendiente(id: number, mensaje: string, proximoIntentoEn: Date, intentos?: number): Promise<void> {
  await conTransaccion((c) =>
    cambiarEstado(c, {
      id,
      desde: ['enviando'],
      hacia: 'pendiente',
      // F-21: los valores salen de la fila leída; cambiarEstado no admite aritmética SQL.
      campos: { proximoIntentoEn, ...(intentos === undefined ? {} : { intentos }) },
      historial: { evento: 'error', mensaje },
      actor: null,
    }),
  );
}

/** Paso 5, modo lote: `0300` con número de lote → lote `en_proceso` y documento `en_lote`, en una transacción. */
async function enviarEnLote(cliente: ClienteSifen, doc: FilaDocumento): Promise<void> {
  const r = await cliente.recibeLote(doc.id, [doc.xmlFirmado], { documentoId: doc.id });
  const numeroLote = r.numeroLote;
  if (r.codigo !== '0300' || numeroLote === null) {
    await pasarAError(doc.id, r.codigo, r.mensaje ?? 'SIFEN no encoló el lote');
    return;
  }
  const intervalo = await leerConfig('lotes.intervaloSegundos');
  await conTransaccion(async (c) => {
    const loteId = await crearLote(c, {
      ambiente: doc.ambiente,
      numeroLote,
      codigoRespuesta: r.codigo,
      mensajeRespuesta: r.mensaje,
      proximaConsultaEn: new Date(Date.now() + intervalo * 1000),
    });
    await cambiarEstado(c, {
      id: doc.id,
      desde: ['enviando'],
      hacia: 'en_lote',
      campos: { loteId, codigoRespuesta: r.codigo, mensajeRespuesta: r.mensaje },
      historial: { evento: 'envio', codigoRespuesta: r.codigo, mensaje: r.mensaje, detalle: { loteId, numeroLote } },
      actor: null,
    });
  });
}

/** Pasos 4 a 6. Las fallas se lanzan y las maneja `trasFalla`. */
async function enviar(doc: FilaDocumento): Promise<void> {
  // 4: hubo un intento anterior cuyo resultado puede no conocerse
  if (doc.intentos > 1 && (await conciliar(doc.id, null)) === 'aprobado') return;

  // 5
  const cliente = await obtenerClienteSifen();
  if (doc.modoEnvio === 'lote') {
    await enviarEnLote(cliente, doc);
    return;
  }
  const r = await cliente.recibe(doc.id, doc.xmlFirmado, { documentoId: doc.id });
  const estado = mapearEstadoDe(r.estado);
  if (estado === null) {
    await pasarAError(doc.id, r.codigo, r.mensaje ?? 'SIFEN respondió sin el estado del documento');
    return;
  }
  if (estado === 'rechazado' && esRechazoDuplicado(r.mensaje)) {
    // SIFEN ya tiene ese CDC: no se registra rechazado, se concilia. Si la consulta no lo encuentra, error (F-32.7).
    if ((await conciliar(doc.id, null)) === 'inexistente') {
      await pasarAError(doc.id, r.codigo, r.mensaje ?? 'Rechazo por duplicado');
    }
    return;
  }

  // 6
  await registrarVeredicto(doc.id, { estado, codigo: r.codigo, mensaje: r.mensaje, origen: 'envio_sincrono' }, null);
}

/** Pasos 7 y 8, y cualquier otra falla: el documento sale de `enviando`. */
async function trasFalla(doc: FilaDocumento, e: unknown): Promise<void> {
  const mensaje = e instanceof Error ? e.message : String(e);

  // 8: no cuenta como intento; la salud del sistema muestra el problema
  if (esFallaDeConfiguracion(e)) {
    await volverAPendiente(doc.id, mensaje, new Date(Date.now() + ESPERA_CONFIGURACION_MS), Math.max(0, doc.intentos - 1));
    return;
  }

  // 7
  if (e instanceof ErrorComunicacionSifen) {
    const d = decidirTrasFalla({
      intentos: doc.intentos,
      maxReintentos: env.sifenMaxReintentos,
      reintentable: e.reintentable,
      baseMs: env.sifenReintentoBaseMs,
      maxMs: env.sifenReintentoMaxMs,
      aleatorio: Math.random(),
    });
    if (d.tipo === 'reintentar') {
      await volverAPendiente(doc.id, mensaje, new Date(Date.now() + d.esperaMs));
      return;
    }
    await pasarAError(
      doc.id,
      null,
      e.reintentable
        ? `Falla de comunicación con SIFEN después de ${doc.intentos} intentos: ${mensaje}`
        : `Falla de comunicación con SIFEN no reintentable: ${mensaje}`,
    );
    return;
  }

  // Respuesta inesperada de la consulta o falla propia: requiere intervención.
  logger.error('No se pudo enviar el documento a SIFEN', { documentoId: doc.id, error: mensaje });
  await pasarAError(doc.id, null, mensaje);
}

/** M-1: documentos que `procesarEnvio` tiene en curso en este proceso (puede hacer 2 o 3 llamadas a SIFEN seguidas). */
// ADAPTADO para farmacia: un solo conjunto por proceso (globalThis), aunque Next.js cargue este módulo dos veces.
const enProceso = estadoGlobal('envioEnProceso', () => new Set<number>());

/** Ids en curso en este proceso: la recuperación periódica de `enviando` no los toca. Al arrancar está vacío. */
export function documentosEnProceso(): number[] {
  return [...enProceso];
}

export async function procesarEnvio(documentoId: number, opciones: { permitirExtemporaneo?: boolean } = {}): Promise<void> {
  enProceso.add(documentoId);
  try {
    await procesar(documentoId, opciones);
  } finally {
    enProceso.delete(documentoId);
  }
}

async function procesar(documentoId: number, opciones: { permitirExtemporaneo?: boolean }): Promise<void> {
  // 1
  const doc = await obtenerDocumento(pool, documentoId);
  if (doc === null || doc.estado !== 'enviando') {
    logger.warn('procesarEnvio: el documento no está en enviando', { documentoId, estado: doc?.estado ?? null });
    return;
  }
  try {
    // FR-1: de otro ambiente (reenvío extemporáneo, o el ambiente cambió después de tomarlo). Como el paso 8: vuelve a
    // `pendiente` sin contar el intento y sin llamar a SIFEN; la cola no lo toma mientras el ambiente no coincida.
    const ambiente = await leerConfig('sifen.ambiente');
    if (doc.ambiente !== ambiente) {
      const mensaje = mensajeOtroAmbiente('El documento', doc.ambiente, ambiente);
      await volverAPendiente(doc.id, mensaje, new Date(Date.now() + ESPERA_CONFIGURACION_MS), Math.max(0, doc.intentos - 1));
      return;
    }
    // 2
    if (emisionVencida(doc.fechaEmision)) {
      await pasarAError(doc.id, null, MENSAJE_EMISION_VENCIDA);
      return;
    }
    // 3
    if (firmaVencida(doc.firmadoEn) && opciones.permitirExtemporaneo !== true) {
      await pasarAError(doc.id, null, MENSAJE_FIRMA_VENCIDA);
      return;
    }
    await enviar(doc);
  } catch (e) {
    await trasFalla(doc, e);
  }
}
