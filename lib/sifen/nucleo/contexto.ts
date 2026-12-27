// Contexto de emisión (§9.2): ambiente, numeración, params y config de xmlgen, armados desde la base.
// Las credenciales de firma no forman parte del contexto (la vista previa no las necesita).
import { leerConfig } from '../config/configuracion.ts';
import type { Ejecutor } from '../db/pool.ts';
import type { Ambiente } from '../domain/contratos.ts';
import { ErrorApi } from '../domain/errores.ts';
import { nombreTipoDocumento } from '../domain/estados.ts';
import { listarActividades, obtenerEmisor } from '../repositorios/emisor.ts';
import { listarEstablecimientos, obtenerEstablecimiento, obtenerPunto } from '../repositorios/establecimientos.ts';
import { obtenerCsc, obtenerCscDeTimbrado } from '../repositorios/csc.ts';
import { obtenerNumeracionConTimbrado, seleccionarNumeracion } from '../repositorios/numeraciones.ts';
import type { NumeracionConTimbrado } from '../repositorios/numeraciones.ts';
import { CSC_GENERICO_PRUEBAS } from '../domain/timbradoPrueba.ts';
import { ErrorCifrado, descifrar } from '../seguridad/cifrado.ts';
import { sanitizeXmlgenConfig } from '../sifen/libConfig.ts';

export type SeleccionNumeracion =
  | { tipoDocumento: 1 | 5; establecimiento: string; punto: string; fecha: string } // fecha 'YYYY-MM-DDTHH:mm:ss'
  | { numeracionId: number }; // corrección: la numeración del documento

export interface ContextoEmision {
  ambiente: Ambiente;
  modoEnvio: 'sincrono' | 'lote';
  params: Record<string, unknown>;
  config: Record<string, unknown>;
  numeracion: {
    id: number;
    timbradoId: number;
    timbradoNumero: string;
    timbradoFechaInicio: string;
    tipoDocumento: number;
    establecimiento: string;
    punto: string;
    ultimoNumero: number;
  };
}

const RAZON_SOCIAL_PRUEBA = 'DE generado en ambiente de prueba - sin valor comercial ni fiscal';

function faltante(ruta: string, mensaje: string): ErrorApi {
  return new ErrorApi('CONFIGURACION_INCOMPLETA', mensaje, [{ ruta, mensaje }]);
}

function soloNumeracion(n: NumeracionConTimbrado): ContextoEmision['numeracion'] {
  return {
    id: n.id,
    timbradoId: n.timbradoId,
    timbradoNumero: n.timbradoNumero,
    timbradoFechaInicio: n.timbradoFechaInicio,
    tipoDocumento: n.tipoDocumento,
    establecimiento: n.establecimiento,
    punto: n.punto,
    ultimoNumero: n.ultimoNumero,
  };
}

async function elegirNumeracion(
  c: Ejecutor,
  seleccion: SeleccionNumeracion,
  ambiente: Ambiente,
  bloquear: boolean,
): Promise<NumeracionConTimbrado> {
  if ('numeracionId' in seleccion) {
    const n = await obtenerNumeracionConTimbrado(c, seleccion.numeracionId, bloquear);
    if (n === null) throw faltante('numeracion', `No existe la numeración ${seleccion.numeracionId}`);
    return n;
  }
  const fecha = seleccion.fecha.slice(0, 10);
  const { tipoDocumento, establecimiento, punto } = seleccion;
  const n = await seleccionarNumeracion(c, { tipoDocumento, establecimiento, punto, ambiente, fecha }, bloquear);
  if (n !== null) return n;
  // No hay fila: se revisa, en orden, qué falta.
  const est = await obtenerEstablecimiento(c, establecimiento);
  if (est === null || !est.activo) {
    throw faltante('establecimiento', `El establecimiento ${establecimiento} no existe o está inactivo`);
  }
  const pto = await obtenerPunto(c, establecimiento, punto);
  if (pto === null || !pto.activo) {
    throw faltante('punto', `El punto de expedición ${establecimiento}-${punto} no existe o está inactivo`);
  }
  const nombre = nombreTipoDocumento(tipoDocumento).toLowerCase();
  throw faltante(
    'numeracion',
    `No hay numeración activa para ${nombre} en ${establecimiento}-${punto} con un timbrado de ambiente ${ambiente} vigente al ${fecha}`,
  );
}

export async function construirParams(
  c: Ejecutor,
  ambiente: Ambiente,
  timbrado: { numero: string; fechaInicio: string },
): Promise<Record<string, unknown>> {
  const emisor = await obtenerEmisor(c);
  if (emisor === null) throw faltante('emisor', 'Falta cargar los datos del emisor');
  const actividades = await listarActividades(c);
  if (actividades.length === 0) throw faltante('actividades', 'Falta cargar al menos una actividad económica del emisor');
  const establecimientos = await listarEstablecimientos(c, { soloActivos: true });

  const params: Record<string, unknown> = {
    version: 150,
    ruc: `${emisor.ruc}-${emisor.dv}`,
    razonSocial: ambiente === 'test' ? RAZON_SOCIAL_PRUEBA : emisor.razonSocial,
  };
  if (emisor.nombreFantasia !== null) params['nombreFantasia'] = emisor.nombreFantasia;
  params['actividadesEconomicas'] = actividades.map((a) => ({ codigo: a.codigo, descripcion: a.descripcion }));
  params['timbradoNumero'] = timbrado.numero;
  params['timbradoFecha'] = timbrado.fechaInicio;
  params['tipoContribuyente'] = emisor.tipoContribuyente;
  if (emisor.tipoRegimen !== null) params['tipoRegimen'] = emisor.tipoRegimen;
  params['establecimientos'] = establecimientos.map((e) => {
    const s: Record<string, unknown> = { codigo: e.codigo };
    if (e.denominacion !== null) s['denominacion'] = e.denominacion;
    s['direccion'] = e.direccion;
    s['numeroCasa'] = String(e.numeroCasa);
    if (e.complementoDireccion1 !== null) s['complementoDireccion1'] = e.complementoDireccion1;
    if (e.complementoDireccion2 !== null) s['complementoDireccion2'] = e.complementoDireccion2;
    s['departamento'] = e.departamento;
    s['distrito'] = e.distrito;
    s['ciudad'] = e.ciudad;
    s['telefono'] = e.telefono;
    s['email'] = e.email;
    return s;
  });
  return params;
}

export async function cargarContextoEmision(
  c: Ejecutor,
  seleccion: SeleccionNumeracion,
  opciones: { bloquear: boolean; configCliente?: unknown },
): Promise<ContextoEmision> {
  // Con el ejecutor, la lectura no usa la caché y ve lo escrito en la misma transacción.
  const ambiente = await leerConfig('sifen.ambiente', c);
  const modoEnvio = await leerConfig('sifen.modoEnvio', c);
  const redondeoSedeco = await leerConfig('emision.redondeoSedeco', c);

  const numeracion = await elegirNumeracion(c, seleccion, ambiente, opciones.bloquear);
  const params = await construirParams(c, ambiente, {
    numero: numeracion.timbradoNumero,
    fechaInicio: numeracion.timbradoFechaInicio,
  });
  const configCliente =
    typeof opciones.configCliente === 'object' && opciones.configCliente !== null && !Array.isArray(opciones.configCliente)
      ? (opciones.configCliente as Record<string, unknown>)
      : {};
  const config = sanitizeXmlgenConfig({ redondeoSedeco, ...configCliente });
  return { ambiente, modoEnvio, params, config, numeracion: soloNumeracion(numeracion) };
}

/**
 * El CSC descifrado que corresponde al timbrado. Nunca se escribe en logs ni en mensajes de error.
 * - test: la fila de `csc` del ambiente si existe; si no, el CSC genérico de pruebas de SIFEN.
 * - prod: el CSC propio del timbrado; si no tiene, el de `csc` del ambiente; si no, error que nombra el timbrado.
 */
export async function cargarCsc(
  c: Ejecutor,
  ambiente: Ambiente,
  timbrado: { id: number; numero: string },
): Promise<{ idCsc: string; csc: string }> {
  const descifrarCsc = (cifrado: string, contexto: string): string => {
    try {
      return descifrar(cifrado, contexto);
    } catch (e) {
      if (e instanceof ErrorCifrado) throw faltante('csc', e.message);
      throw e;
    }
  };
  if (ambiente === 'test') {
    const fila = await obtenerCsc(c, 'test');
    if (fila === null) return { idCsc: CSC_GENERICO_PRUEBAS.idCsc, csc: CSC_GENERICO_PRUEBAS.csc };
    return { idCsc: fila.idCsc, csc: descifrarCsc(fila.cscCifrado, 'csc.test') };
  }
  const propio = await obtenerCscDeTimbrado(c, timbrado.id);
  if (propio !== null) return { idCsc: propio.idCsc, csc: descifrarCsc(propio.cscCifrado, `csc.timbrado.${timbrado.id}`) };
  const deAmbiente = await obtenerCsc(c, ambiente);
  if (deAmbiente !== null) return { idCsc: deAmbiente.idCsc, csc: descifrarCsc(deAmbiente.cscCifrado, `csc.${ambiente}`) };
  throw faltante('csc', `Falta cargar el CSC del timbrado ${timbrado.numero} (ambiente ${ambiente})`);
}
