// Posproceso: correo al cliente con KUDE y XML (§9.10). Nunca cambia el estado del documento (F-01).
import { leerConfig } from '../config/configuracion.ts';
import { pool } from '../db/pool.ts';
import { correoConfigurado, enviarCorreo } from '../correo/resend.ts';
import { armarCorreoDocumento } from '../correo/plantillas.ts';
import type { Actor } from '../domain/actor.ts';
import { ErrorApi } from '../domain/errores.ts';
import { esAprobado, nombreTipoDocumento } from '../domain/estados.ts';
import { generarKude } from '../kude/kude.ts';
import { actualizarCampos, AHORA, obtenerDocumento } from '../repositorios/documentos.ts';
import { obtenerEmisor } from '../repositorios/emisor.ts';
import { registrarHistorial } from '../repositorios/historial.ts';
import { logger } from '../utils/logger.ts';

function motivo(e: unknown): string {
  return e instanceof Error ? e.message : 'error desconocido';
}

export async function enviarCorreoDocumento(
  documentoId: number,
  para: string | null,
  actor: Actor | null,
): Promise<{ enviadoA: string }> {
  const doc = await obtenerDocumento(pool, documentoId);
  if (doc === null) throw new ErrorApi('NO_ENCONTRADO', 'No existe el documento.');
  if (!esAprobado(doc.estado)) {
    throw new ErrorApi('ESTADO_NO_PERMITE', 'Solo se puede enviar por correo un documento aprobado.');
  }
  if (!correoConfigurado()) throw new ErrorApi('ESTADO_NO_PERMITE', 'El correo no está configurado');
  const destino = (para ?? doc.receptorEmail ?? '').trim();
  if (destino === '') {
    throw new ErrorApi('VALIDACION', 'El documento no tiene correo del receptor y no se indicó un destinatario.');
  }

  try {
    const emisor = await obtenerEmisor(pool);
    const nombreEmisor = emisor === null ? '' : (emisor.nombreFantasia ?? emisor.razonSocial);
    const formato = await leerConfig('kude.formato');
    const pdf = await generarKude(doc.xmlFirmado, formato);
    const correo = armarCorreoDocumento({
      emisor: nombreEmisor,
      tipoDocumentoNombre: nombreTipoDocumento(doc.tipoDocumento),
      numero: doc.numeroCompleto,
      receptor: doc.receptorNombre,
      total: doc.total,
      fechaEmision: doc.fechaEmision,
    });
    await enviarCorreo({
      para: destino,
      ...correo,
      adjuntos: [
        { nombre: `kude-${doc.numeroCompleto}.pdf`, contenido: pdf, tipo: 'application/pdf' },
        { nombre: `de-${doc.cdc}.xml`, contenido: Buffer.from(doc.xmlFirmado, 'utf8'), tipo: 'application/xml' },
      ],
    });
  } catch (e) {
    // Falta de configuración: no es una falla de envío, no se marca el documento.
    if (e instanceof ErrorApi && e.codigo === 'ESTADO_NO_PERMITE') throw e;
    const m = motivo(e);
    await actualizarCampos(pool, documentoId, { correoEstado: 'error' });
    await registrarHistorial(pool, { documentoId, evento: 'correo', mensaje: `No se pudo enviar el correo: ${m}`, actor });
    throw new ErrorApi('CORREO_NO_DISPONIBLE', `No se pudo enviar el correo: ${m}`);
  }

  await actualizarCampos(pool, documentoId, { correoEstado: 'enviado', correoEnviadoEn: AHORA });
  await registrarHistorial(pool, { documentoId, evento: 'correo', mensaje: `Correo enviado a ${destino}`, actor });
  return { enviadoA: destino };
}

/** Nunca lanza: registra el resultado. Una falla de KUDE o de correo no toca `estado` (F-01). */
export async function correoAutomatico(documentoId: number): Promise<void> {
  try {
    await enviarCorreoDocumento(documentoId, null, null);
  } catch (e) {
    logger.error('No se pudo enviar el correo automático', { error: motivo(e), documentoId });
  }
}
