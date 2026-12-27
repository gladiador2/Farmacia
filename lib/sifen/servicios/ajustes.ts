// Escrituras de configuración de §10.7 que no son del emisor ni de la numeración: CSC, ambiente SIFEN, ajustes, logo y correo.
import { escribirConfig, invalidarCacheConfig, leerTodaConfig } from '../config/configuracion.ts';
import type { TiposConfig } from '../config/configuracion.ts';
import { enviarCorreo } from '../correo/resend.ts';
import { armarCorreoPrueba } from '../correo/plantillas.ts';
import { conTransaccion, consultar, pool } from '../db/pool.ts';
import type { Actor } from '../domain/actor.ts';
import type { Ambiente, ConfiguracionCompleta } from '../domain/contratos.ts';
import { ErrorApi } from '../domain/errores.ts';
import type {
  esquemaAjusteCorreo, esquemaAjusteEmision, esquemaAjusteKude, esquemaAjusteLotes, esquemaAjusteSeguridad, esquemaAjusteSifen,
  esquemaCsc, esquemaCscTimbrado, esquemaLogo,
} from '../domain/esquemas.ts';
import { borrarArchivo, guardarArchivo } from '../repositorios/archivos.ts';
import type { TipoMimeArchivo } from '../repositorios/archivos.ts';
import { registrarAuditoria } from '../repositorios/auditoria.ts';
import { guardarCsc, guardarCscDeTimbrado } from '../repositorios/csc.ts';
import { obtenerEmisor } from '../repositorios/emisor.ts';
import { obtenerTimbrado } from '../repositorios/timbrados.ts';
import { cifrar } from '../seguridad/cifrado.ts';
import { invalidarCacheCredenciales } from '../sifen/credenciales.ts';
import type { z } from 'zod';
import { obtenerConfiguracionCompleta, reunirEstadoProduccion, requisitosProduccion, traducirErrorDeBase } from './configuracion.ts';

type Ip = string | null;

const FIRMA_PNG = Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]);
const FIRMA_JPEG = Buffer.from([0xff, 0xd8, 0xff]);

async function dentroDeTransaccion(fn: Parameters<typeof conTransaccion<void>>[0]): Promise<void> {
  try {
    await conTransaccion(fn);
  } catch (e) {
    throw traducirErrorDeBase(e);
  }
}

// --- CSC ---

export async function cambiarCsc(
  ambiente: Ambiente,
  d: z.infer<typeof esquemaCsc>,
  actor: Actor,
  ip: Ip,
): Promise<ConfiguracionCompleta> {
  const idCsc = d.idCsc.padStart(4, '0');
  await dentroDeTransaccion(async (c) => {
    await guardarCsc(c, { ambiente, idCsc, cscCifrado: cifrar(d.csc, `csc.${ambiente}`) }, actor.usuarioId);
    // `identificador` y no `idCsc`: el registro oculta todo nombre que contenga «csc».
    await registrarAuditoria({
      accion: 'csc.cambiar', actor, entidad: 'csc', entidadId: ambiente, ip, detalle: { ambiente, identificador: idCsc },
    }, c);
  });
  return obtenerConfiguracionCompleta();
}

/** CSC propio de un timbrado (en producción cada timbrado tiene el suyo). Se cifra con el contexto `csc.timbrado.<id>`. */
export async function cambiarCscDeTimbrado(
  timbradoId: number,
  d: z.infer<typeof esquemaCscTimbrado>,
  actor: Actor,
  ip: Ip,
): Promise<ConfiguracionCompleta> {
  const idCsc = d.idCsc.padStart(4, '0');
  await dentroDeTransaccion(async (c) => {
    const timbrado = await obtenerTimbrado(c, timbradoId, true);
    if (timbrado === null) throw new ErrorApi('NO_ENCONTRADO', 'No existe el timbrado');
    await guardarCscDeTimbrado(c, { timbradoId, idCsc, cscCifrado: cifrar(d.csc, `csc.timbrado.${timbradoId}`) });
    // `identificador` y no `idCsc`: el registro oculta todo nombre que contenga «csc».
    await registrarAuditoria({
      accion: 'csc.cambiar', actor, entidad: 'timbrado', entidadId: timbradoId, ip,
      detalle: { timbradoId, numero: timbrado.numero, ambiente: timbrado.ambiente, identificador: idCsc },
    }, c);
  });
  return obtenerConfiguracionCompleta();
}

// --- Ajustes con clave en `configuracion` ---

/** Escribe, dentro de la transacción, solo las claves cuyo valor cambió. */
async function escribirCambiadas(
  c: Parameters<typeof escribirConfig>[3],
  valores: Partial<TiposConfig>,
  actor: Actor,
): Promise<void> {
  const actuales = await leerTodaConfig(c);
  for (const clave of Object.keys(valores) as Array<keyof TiposConfig>) {
    const nuevo = valores[clave];
    if (nuevo === undefined || nuevo === actuales[clave]) continue;
    await escribirConfig(clave, nuevo as never, actor, c);
  }
}

async function guardarAjustes(valores: Partial<TiposConfig>, actor: Actor): Promise<ConfiguracionCompleta> {
  await dentroDeTransaccion((c) => escribirCambiadas(c, valores, actor));
  // `escribirConfig` invalida la caché antes de confirmar: una lectura en ese intervalo la habría vuelto a llenar.
  invalidarCacheConfig();
  return obtenerConfiguracionCompleta();
}

export function cambiarEmision(d: z.infer<typeof esquemaAjusteEmision>, actor: Actor): Promise<ConfiguracionCompleta> {
  return guardarAjustes({
    'emision.establecimientoPorDefecto': d.establecimientoPorDefecto,
    'emision.puntoPorDefecto': d.puntoPorDefecto,
    'emision.tipoTransaccion': d.tipoTransaccion,
    'emision.presencia': d.presencia,
    'emision.unidadMedidaPorDefecto': d.unidadMedidaPorDefecto,
    'emision.redondeoSedeco': d.redondeoSedeco,
    'emision.plazoCreditoPorDefecto': d.plazoCreditoPorDefecto,
    'envio.esperaMaximaSegundos': d.esperaMaximaSegundos,
  }, actor);
}

export function cambiarLotes(d: z.infer<typeof esquemaAjusteLotes>, actor: Actor): Promise<ConfiguracionCompleta> {
  return guardarAjustes({ 'lotes.intervaloSegundos': d.intervaloSegundos }, actor);
}

export function cambiarKude(d: z.infer<typeof esquemaAjusteKude>, actor: Actor): Promise<ConfiguracionCompleta> {
  return guardarAjustes({ 'kude.formato': d.formato }, actor);
}

export function cambiarCorreo(d: z.infer<typeof esquemaAjusteCorreo>, actor: Actor): Promise<ConfiguracionCompleta> {
  return guardarAjustes({ 'correo.activo': d.activo, 'correo.alAprobarse': d.alAprobarse, 'correo.remitente': d.remitente }, actor);
}

export function cambiarSeguridad(d: z.infer<typeof esquemaAjusteSeguridad>, actor: Actor): Promise<ConfiguracionCompleta> {
  return guardarAjustes({
    'seguridad.sesionHoras': d.sesionHoras,
    'seguridad.maxIntentosLogin': d.maxIntentosLogin,
    'seguridad.bloqueoMinutos': d.bloqueoMinutos,
  }, actor);
}

// --- Ambiente SIFEN ---

async function contar(sql: string, ambiente: Ambiente, c: Parameters<typeof consultar>[2]): Promise<number> {
  const filas = await consultar<{ n: number }>(sql, [ambiente], c);
  return filas[0]?.n ?? 0;
}

export async function cambiarSifen(d: z.infer<typeof esquemaAjusteSifen>, actor: Actor): Promise<ConfiguracionCompleta> {
  await dentroDeTransaccion(async (c) => {
    const actual = (await leerTodaConfig(c))['sifen.ambiente'];
    if (d.ambiente !== actual) {
      const documentos = await contar(
        "SELECT count(*)::int AS n FROM documentos WHERE ambiente = $1 AND estado IN ('pendiente', 'enviando', 'en_lote')", actual, c);
      const eventos = await contar("SELECT count(*)::int AS n FROM eventos WHERE ambiente = $1 AND estado = 'pendiente'", actual, c);
      if (documentos > 0 || eventos > 0) {
        throw new ErrorApi(
          'CONFLICTO',
          `Hay ${documentos} documentos y ${eventos} eventos en curso en ${actual}: esperá a que terminen antes de cambiar de ambiente`,
        );
      }
      // Los requisitos de producción se piden solo al pasar a producción, no cada vez que se cambia el modo de envío.
      if (d.ambiente === 'prod') {
        const faltas = requisitosProduccion(await reunirEstadoProduccion(d.confirmarProduccion === true));
        if (faltas.length > 0) throw new ErrorApi('CONFLICTO', 'Faltan requisitos para pasar a producción', faltas);
      }
    }
    await escribirCambiadas(c, { 'sifen.ambiente': d.ambiente, 'sifen.modoEnvio': d.modoEnvio }, actor);
  });
  invalidarCacheConfig();
  invalidarCacheCredenciales();
  return obtenerConfiguracionCompleta();
}

// --- Logo del KUDE ---

function tieneFirma(contenido: Buffer, tipoMime: TipoMimeArchivo): boolean {
  const firma = tipoMime === 'image/png' ? FIRMA_PNG : FIRMA_JPEG;
  return contenido.length >= firma.length && contenido.subarray(0, firma.length).equals(firma);
}

export async function cambiarLogo(d: z.infer<typeof esquemaLogo>, actor: Actor, ip: Ip): Promise<ConfiguracionCompleta> {
  const contenido = Buffer.from(d.archivoBase64, 'base64');
  if (!tieneFirma(contenido, d.tipoMime)) {
    throw new ErrorApi('VALIDACION', 'El archivo no es una imagen PNG o JPEG válida', [
      { ruta: 'archivoBase64', mensaje: 'El archivo no es una imagen PNG o JPEG válida' },
    ]);
  }
  await dentroDeTransaccion(async (c) => {
    const sha256 = await guardarArchivo(c, { nombre: 'logo', tipoMime: d.tipoMime, contenido }, actor);
    await registrarAuditoria({
      accion: 'logo.cambiar', actor, entidad: 'archivo', entidadId: 'logo', ip,
      detalle: { tipoMime: d.tipoMime, bytes: contenido.length, sha256 },
    }, c);
  });
  return obtenerConfiguracionCompleta();
}

export async function quitarLogo(actor: Actor, ip: Ip): Promise<ConfiguracionCompleta> {
  await dentroDeTransaccion(async (c) => {
    await borrarArchivo(c, 'logo');
    await registrarAuditoria({
      accion: 'logo.cambiar', actor, entidad: 'archivo', entidadId: 'logo', ip, detalle: { eliminado: true },
    }, c);
  });
  return obtenerConfiguracionCompleta();
}

// --- Correo de prueba ---

export async function enviarCorreoDePrueba(para: string, actor: Actor, ip: Ip): Promise<{ enviadoA: string }> {
  const emisor = await obtenerEmisor(pool);
  const nombreEmisor = emisor === null ? '' : (emisor.nombreFantasia ?? emisor.razonSocial);
  try {
    await enviarCorreo({ para, ...armarCorreoPrueba(nombreEmisor) });
  } catch (e) {
    // La falta de configuración (ESTADO_NO_PERMITE) y demás errores de la API pasan tal cual; lo ajeno es falla de envío.
    if (e instanceof ErrorApi) throw e;
    throw new ErrorApi('CORREO_NO_DISPONIBLE', `No se pudo enviar el correo de prueba: ${e instanceof Error ? e.message : String(e)}`);
  }
  await registrarAuditoria({ accion: 'correo.prueba', actor, entidad: 'correo', ip, detalle: { para } });
  return { enviadoA: para };
}
