// Consulta de lotes enviados a SIFEN (§9.7, D12). Cada lote lleva un documento. Ninguna transacción queda abierta
// durante una llamada a SIFEN. Las reglas de duplicado y de 72 horas son las de envio.ts (F-12).
import { leerConfig } from '../config/configuracion.ts';
import { conTransaccion, pool } from '../db/pool.ts';
import type { Actor } from '../domain/actor.ts';
import { ErrorApi } from '../domain/errores.ts';
import { cambiarEstado, AHORA, obtenerDocumento } from '../repositorios/documentos.ts';
import { actualizarLote, documentosDelLote, obtenerLote, tomarLoteVencido } from '../repositorios/lotes.ts';
import type { CambiosLote } from '../repositorios/lotes.ts';
import { ErrorComunicacionSifen, obtenerClienteSifen } from '../sifen/cliente.ts';
import type { ResultadoConsultaLote } from '../sifen/cliente.ts';
import { mapearEstadoDe } from '../sifen/respuestas.ts';
import { estadoGlobal } from '../utils/global.ts';
import { logger } from '../utils/logger.ts';
import { despertarCola } from './cola.ts';
import { conciliar } from './conciliacion.ts';
import { esFallaDeConfiguracion, esRechazoDuplicado, exigirAmbiente, firmaVencida, registrarVeredicto } from './envio.ts';

const INTERVALO_REVISION_MS = 15 * 1000;
const HORAS_LOTE_EN_PROCESO = 24;
const MENSAJE_FIRMA_VENCIDA = 'SIFEN no recibió el documento y pasaron más de 72 horas desde la firma: la transmisión sería '
  + 'extemporánea. Reenvialo desde la interfaz confirmando la transmisión extemporánea, o inutilizá el número.';

// ADAPTADO para farmacia: el temporizador vive en globalThis, así Next.js no arranca dos (ver utils/global.ts).
const estado = estadoGlobal('lotes', (): { temporizador: NodeJS.Timeout | null; revisando: boolean } => ({
  temporizador: null,
  revisando: false,
}));

const mensajeDe = (e: unknown): string => (e instanceof Error ? e.message : String(e));

async function documentoAError(id: number, codigo: string | null, mensaje: string, actor: Actor | null): Promise<void> {
  await conTransaccion((c) =>
    cambiarEstado(c, {
      id,
      desde: ['en_lote'],
      hacia: 'error',
      campos: { codigoRespuesta: codigo, mensajeRespuesta: mensaje },
      historial: { evento: 'error', codigoRespuesta: codigo, mensaje },
      actor,
    }),
  );
}

/**
 * SIFEN no tiene el documento en el lote: se concilia por CDC. Si no existe, vuelve a `pendiente` con el mismo XML
 * (dentro de las 72 horas desde la firma) o pasa a `error`.
 */
async function conciliarDocumento(id: number, actor: Actor | null): Promise<void> {
  const doc = await obtenerDocumento(pool, id);
  if (doc === null || doc.estado !== 'en_lote') return;
  if ((await conciliar(id, actor)) === 'aprobado') return;
  if (firmaVencida(doc.firmadoEn)) {
    await documentoAError(id, null, MENSAJE_FIRMA_VENCIDA, actor);
    return;
  }
  const mensaje = 'SIFEN no recibió el lote; se reenvía el mismo XML';
  await conTransaccion((c) =>
    cambiarEstado(c, {
      id,
      desde: ['en_lote'],
      hacia: 'pendiente',
      campos: { proximoIntentoEn: AHORA },
      historial: { evento: 'conciliacion', mensaje },
      actor,
    }),
  );
  despertarCola();
}

/**
 * Falló la resolución de un documento (comunicación, código inesperado, base): no puede quedar `en_lote` bajo un lote
 * ya resuelto. Como en el envío (§9.6, paso 7), pasa a `pendiente` dentro de las 72 horas desde la firma (la cola
 * reenvía el MISMO XML y concilia antes) y si no a `error` para que lo atienda el operador.
 */
async function dejarReintentable(id: number, e: unknown, actor: Actor | null): Promise<void> {
  const mensaje = mensajeDe(e);
  logger.error('No se pudo resolver un documento del lote', { documentoId: id, error: mensaje });
  const doc = await obtenerDocumento(pool, id);
  if (doc === null || doc.estado !== 'en_lote') return;
  if (firmaVencida(doc.firmadoEn)) {
    await documentoAError(id, null, `No se pudo conciliar el documento del lote: ${mensaje}`, actor);
    return;
  }
  await conTransaccion((c) =>
    cambiarEstado(c, {
      id,
      desde: ['en_lote'],
      hacia: 'pendiente',
      campos: { proximoIntentoEn: AHORA },
      historial: { evento: 'error', mensaje: `No se pudo conciliar el documento del lote: ${mensaje}` },
      actor,
    }),
  );
  despertarCola();
}

/** Resuelve cada documento por separado: la falla de uno no deja a los demás ni al lote sin resolver. */
async function porDocumento(loteId: number, actor: Actor | null, resolver: (d: { id: number; cdc: string }) => Promise<void>): Promise<void> {
  for (const d of await documentosDelLote(pool, loteId)) {
    try {
      await resolver(d);
    } catch (e) {
      try {
        await dejarReintentable(d.id, e, actor);
      } catch (e2) {
        logger.error('No se pudo dejar reintentable un documento del lote', { documentoId: d.id, error: mensajeDe(e2) });
      }
    }
  }
}

/** `0362`: el veredicto de cada documento. Un documento sin resultado se concilia. */
async function aplicarResultados(loteId: number, documentos: ResultadoConsultaLote['documentos'], actor: Actor | null): Promise<void> {
  await porDocumento(loteId, actor, async (d) => {
    const r = documentos.find((x) => x.cdc === d.cdc);
    const estado = r === undefined ? null : mapearEstadoDe(r.estado);
    if (r === undefined || estado === null) {
      await conciliarDocumento(d.id, actor);
    } else if (estado === 'rechazado' && esRechazoDuplicado(r.mensaje)) {
      // SIFEN ya tiene ese CDC: no se registra rechazado. Si la consulta no lo encuentra, error.
      if ((await conciliar(d.id, actor)) === 'inexistente') {
        await documentoAError(d.id, r.codigo, r.mensaje ?? 'Rechazo por duplicado', actor);
      }
    } else {
      await registrarVeredicto(d.id, { estado, codigo: r.codigo, mensaje: r.mensaje, origen: 'consulta_lote' }, actor);
    }
  });
}

async function conciliarDocumentos(loteId: number, actor: Actor | null): Promise<void> {
  await porDocumento(loteId, actor, (d) => conciliarDocumento(d.id, actor));
}

/**
 * Consulta un lote `en_proceso` y aplica el resultado (§9.7). Una falla de comunicación o de configuración reprograma la
 * consulta; con `relanzarFallas`, que pasa solo la consulta manual, además la relanza: 502 o 503 según §10.1, lo mismo
 * que responde la consulta por CDC. Lo que reconoce `esFallaDeConfiguracion` siempre es un ErrorApi: nunca sale un 500.
 */
export async function consultarLote(
  loteId: number,
  actor: Actor | null,
  opciones: { relanzarFallas?: boolean } = {},
): Promise<void> {
  const lote = await obtenerLote(pool, loteId);
  if (lote === null) throw new ErrorApi('NO_ENCONTRADO', 'No existe el lote.');
  exigirAmbiente('El lote', lote.ambiente, await leerConfig('sifen.ambiente'));
  if (lote.estado !== 'en_proceso') return;
  const intervalo = await leerConfig('lotes.intervaloSegundos');
  const vencido = Date.now() - lote.enviadoEn.getTime() > HORAS_LOTE_EN_PROCESO * 3600 * 1000;

  /**
   * M-2: el lote se cierra solo si ya no le queda ningún documento `en_lote` (quedan si fallaron la resolución y también
   * dejarReintentable). Si queda alguno, sigue en proceso y se vuelve a consultar en 2 × intervalo: converge por la nueva
   * consulta, un 0360 o la regla de las 24 horas.
   */
  const cerrar = async (cambios: CambiosLote): Promise<void> => {
    if ((await documentosDelLote(pool, loteId)).length > 0) {
      await actualizarLote(pool, loteId, { proximaConsultaEn: new Date(Date.now() + 2 * intervalo * 1000) });
      return;
    }
    await actualizarLote(pool, loteId, cambios);
  };

  /** El lote sigue en proceso: se reprograma o, pasadas 24 horas, pasa a error y sus documentos se concilian. */
  const seguirEnProceso = async (espera: number, cambios: { codigo?: string | null; mensaje?: string | null; sumar?: boolean }): Promise<void> => {
    const guardar = {
      ...(cambios.codigo === undefined ? {} : { codigoRespuesta: cambios.codigo }),
      ...(cambios.mensaje === undefined ? {} : { mensajeRespuesta: cambios.mensaje }),
      ...(cambios.sumar === true ? { sumarConsulta: true } : {}),
    };
    if (vencido) {
      await actualizarLote(pool, loteId, guardar);
      await conciliarDocumentos(loteId, actor);
      await cerrar({ estado: 'error' });
      return;
    }
    await actualizarLote(pool, loteId, { ...guardar, proximaConsultaEn: new Date(Date.now() + espera * 1000) });
  };

  try {
    const cliente = await obtenerClienteSifen();
    const r = await cliente.consultaLote(loteId, lote.numeroLote, { loteId, usuarioId: actor?.usuarioId ?? null });
    const respuesta = { codigo: r.codigoLote, mensaje: r.mensajeLote, sumar: true };
    if (r.codigoLote === '0362') {
      await actualizarLote(pool, loteId, { codigoRespuesta: r.codigoLote, mensajeRespuesta: r.mensajeLote, sumarConsulta: true });
      await aplicarResultados(loteId, r.documentos, actor);
      await cerrar({ estado: 'concluido', concluir: true });
    } else if (r.codigoLote === '0360') {
      await actualizarLote(pool, loteId, { codigoRespuesta: r.codigoLote, mensajeRespuesta: r.mensajeLote, sumarConsulta: true });
      await conciliarDocumentos(loteId, actor);
      await cerrar({ estado: 'inexistente' });
    } else {
      // 0361 y cualquier otro código: sigue en proceso
      await seguirEnProceso(intervalo, respuesta);
    }
  } catch (e) {
    if (e instanceof ErrorComunicacionSifen || esFallaDeConfiguracion(e)) {
      logger.warn('No se pudo consultar el lote', { loteId, error: mensajeDe(e) });
      await seguirEnProceso(2 * intervalo, {});
      if (opciones.relanzarFallas === true) throw e;
      return;
    }
    await actualizarLote(pool, loteId, { proximaConsultaEn: new Date(Date.now() + 2 * intervalo * 1000) });
    throw e;
  }
}

/** Toma de a uno los lotes vencidos y los consulta. Devuelve cuántos consultó. */
export async function revisarLotesPendientes(): Promise<number> {
  const intervalo = await leerConfig('lotes.intervaloSegundos');
  const ambiente = await leerConfig('sifen.ambiente');
  let consultados = 0;
  for (;;) {
    // El arriendo corre la próxima consulta: el lote se toma y se confirma antes de llamar a SIFEN. Solo lotes del
    // ambiente actual (FR-1).
    const loteId = await conTransaccion((c) => tomarLoteVencido(c, intervalo, ambiente));
    if (loteId === null) return consultados;
    consultados++;
    try {
      await consultarLote(loteId, null);
    } catch (e) {
      logger.error('Falló la consulta de un lote', { loteId, error: mensajeDe(e) });
    }
  }
}

/** Revisa los lotes cada 15 segundos. Si ya está corriendo, no hace nada. */
export function iniciarConsultaLotes(): void {
  if (estado.temporizador !== null) return;
  estado.temporizador = setInterval(() => {
    if (estado.revisando) return;
    estado.revisando = true;
    revisarLotesPendientes()
      .catch((e: unknown) => logger.error('La revisión de lotes falló', { error: mensajeDe(e) }))
      .finally(() => {
        estado.revisando = false;
      });
  }, INTERVALO_REVISION_MS);
  estado.temporizador.unref();
}

export function detenerConsultaLotes(): void {
  if (estado.temporizador === null) return;
  clearInterval(estado.temporizador);
  estado.temporizador = null;
}
