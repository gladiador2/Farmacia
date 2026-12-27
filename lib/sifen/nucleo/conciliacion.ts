// Conciliación por CDC (§9.8, D12): antes de reenviar un documento que ya tuvo un intento, se pregunta a SIFEN si
// ya lo tiene. SIFEN no conserva los rechazados, así que una consulta nunca devuelve "rechazado".
// `reenviar` (§9.8) vuelve a mandar siempre el mismo xml_firmado.
import { leerConfig } from '../config/configuracion.ts';
import { conTransaccion, pool } from '../db/pool.ts';
import type { Actor } from '../domain/actor.ts';
import { ErrorApi } from '../domain/errores.ts';
import { cambiarEstado, obtenerDocumento } from '../repositorios/documentos.ts';
import type { CambioEstado } from '../repositorios/documentos.ts';
import { hayEventoPendiente } from '../repositorios/eventos.ts';
import { registrarHistorial } from '../repositorios/historial.ts';
import { idSolicitud, obtenerClienteSifen } from '../sifen/cliente.ts';
import { mapearEstadoDe } from '../sifen/respuestas.ts';
import { despertarCola } from './cola.ts';
import { emisionVencida, exigirAmbiente, firmaVencida, procesarEnvio, registrarVeredicto } from './envio.ts';

export type ResultadoConciliacion = 'aprobado' | 'inexistente';

/**
 * `0422`: registra el veredicto (origen `consulta_cdc`) y devuelve 'aprobado'. `0420`: historial `conciliacion` y
 * 'inexistente'. Otro código: SIFEN_NO_DISPONIBLE. Una falla de comunicación se lanza tal cual (ErrorComunicacionSifen).
 */
export async function conciliar(documentoId: number, actor: Actor | null): Promise<ResultadoConciliacion> {
  const doc = await obtenerDocumento(pool, documentoId);
  if (doc === null) throw new ErrorApi('NO_ENCONTRADO', 'No existe el documento.');
  exigirAmbiente('El documento', doc.ambiente, await leerConfig('sifen.ambiente'));
  const cliente = await obtenerClienteSifen();
  const r = await cliente.consulta(idSolicitud(), doc.cdc, { documentoId, usuarioId: actor?.usuarioId ?? null });

  if (r.existe) {
    const estado = mapearEstadoDe(r.estado) === 'aprobado_observacion' ? 'aprobado_observacion' : 'aprobado';
    await registrarVeredicto(documentoId, { estado, codigo: r.codigo, mensaje: r.mensaje, origen: 'consulta_cdc' }, actor);
    return 'aprobado';
  }
  if (r.codigo === '0420') {
    await registrarHistorial(pool, {
      documentoId,
      evento: 'conciliacion',
      codigoRespuesta: r.codigo,
      mensaje: 'SIFEN no tiene este CDC',
      actor,
    });
    return 'inexistente';
  }
  throw new ErrorApi(
    'SIFEN_NO_DISPONIBLE',
    `SIFEN respondió a la consulta del CDC con el código ${r.codigo ?? '(sin código)'}: ${r.mensaje ?? '(sin mensaje)'}`,
  );
}

const MENSAJE_EMISION_VENCIDA = 'Pasaron más de 720 horas desde la emisión; inutilizá el número.';
const MENSAJE_EXTEMPORANEO = 'La transmisión será extemporánea (puede haber sanción). Confirmá para reenviar.';

const MENSAJE_EVENTO_EN_CURSO = 'No se puede reenviar: hay un evento en curso sobre este documento o su número.';

function noPermite(mensaje: string): ErrorApi {
  return new ErrorApi('ESTADO_NO_PERMITE', mensaje);
}

/**
 * M-7: la salida de `error` con el documento bloqueado (FOR UPDATE), repitiendo lo que pudo cambiar desde la
 * verificación inicial: el ambiente y un evento en curso (una inutilización creada mientras se conciliaba).
 */
async function salirDeError(
  documentoId: number,
  cambio: Pick<CambioEstado, 'hacia' | 'campos' | 'historial'>,
  actor: Actor,
): Promise<void> {
  const r = await conTransaccion(async (c) => {
    const doc = await obtenerDocumento(c, documentoId, { bloquear: true });
    if (doc === null) throw new ErrorApi('NO_ENCONTRADO', 'No existe el documento.');
    exigirAmbiente('El documento', doc.ambiente, await leerConfig('sifen.ambiente', c));
    if (await hayEventoPendiente(c, { documentoId, numeracionId: doc.numeracionId, numero: doc.numero })) {
      throw noPermite(MENSAJE_EVENTO_EN_CURSO);
    }
    return cambiarEstado(c, { id: documentoId, desde: ['error'], ...cambio, actor });
  });
  if (!r.cambiado) throw noPermite(`El documento cambió de estado mientras se reenviaba (${r.estadoActual ?? 'inexistente'}).`);
}

/**
 * §9.8: reenvía un documento en `error`. Concilia primero si ya hubo un intento; pasadas 72 horas desde la firma
 * exige confirmación y envía en la misma petición. Nunca genera ni firma de nuevo.
 */
export async function reenviar(documentoId: number, opciones: { confirmarExtemporaneo: boolean }, actor: Actor): Promise<void> {
  // 1 y 2: respuesta rápida; salirDeError lo repite con el documento bloqueado (M-7)
  const doc = await obtenerDocumento(pool, documentoId);
  if (doc === null) throw new ErrorApi('NO_ENCONTRADO', 'No existe el documento.');
  exigirAmbiente('El documento', doc.ambiente, await leerConfig('sifen.ambiente'));
  if (doc.estado !== 'error') throw noPermite(`Solo se reenvía un documento en error; este está ${doc.estado}.`);
  if (emisionVencida(doc.fechaEmision)) throw noPermite(MENSAJE_EMISION_VENCIDA);
  if (await hayEventoPendiente(pool, { documentoId, numeracionId: doc.numeracionId, numero: doc.numero })) {
    throw noPermite(MENSAJE_EVENTO_EN_CURSO);
  }
  // 3: si SIFEN ya lo tiene, termina ahí
  if (doc.intentos > 0 && (await conciliar(documentoId, actor)) === 'aprobado') return;

  // 4
  if (firmaVencida(doc.firmadoEn)) {
    if (!opciones.confirmarExtemporaneo) throw noPermite(MENSAJE_EXTEMPORANEO);
    await salirDeError(documentoId, {
      hacia: 'enviando', // F-26: §9.8 paso 4 es más específico que la tabla de §6
      historial: { evento: 'reenvio', detalle: { extemporaneo: true } },
    }, actor);
    await procesarEnvio(documentoId, { permitirExtemporaneo: true });
    return;
  }

  // 5
  await salirDeError(documentoId, {
    hacia: 'pendiente',
    campos: { intentos: 0, proximoIntentoEn: null },
    historial: { evento: 'reenvio' },
  }, actor);
  despertarCola();
}
