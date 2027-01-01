// NUEVO en farmacia: la puerta de la API de facturación cuando hay varias sucursales. Cada una factura con su establecimiento, y de
// ahí sale de quién es cada documento. Está antes que todas las rutas (rutas/index.ts): dice qué se puede pedir y, para las listas,
// deja anotado qué establecimientos mostrar. Con una sola sucursal (alcance null) no limita nada.
import { pool } from '../db/pool.ts';
import { ErrorApi } from '../domain/errores.ts';
import type { AlcanceSifen, Query, Request, RequestHandler, Response } from '../http/express.ts';
import { obtenerDocumento } from '../repositorios/documentos.ts';
import { obtenerNumeracionConTimbrado } from '../repositorios/numeraciones.ts';
import { idDeRuta } from '../rutas/respuesta.ts';

export type ClaseRuta =
  | 'libre' // no es de ningún establecimiento
  | 'empresa' // es de toda la empresa
  | 'lista' // muestra los que corresponden; acepta ?establecimiento=
  | 'documento' // un documento, por el id de la ruta
  | 'referencia' // un documento, por su referencia: lo filtra la ruta
  | 'numeracion'; // una numeración, por el id del cuerpo

/** De qué clase es cada ruta del motor. La que no está acá se le niega a quien no ve todas las sucursales. */
export const CLASE_DE_RUTA: Readonly<Record<string, ClaseRuta>> = {
  'GET /salud': 'libre',
  'GET /catalogos/:nombre': 'libre',
  'GET /plantillas': 'libre',
  'GET /configuracion/kude/logo': 'libre',
  'GET /sistema/salud': 'libre', // cuenta solo los documentos que ve quien pregunta
  'GET /sifen/semaforo': 'libre',
  'POST /sifen/consulta-ruc': 'libre',
  'POST /sifen/consulta-cdc': 'libre',

  'GET /documentos': 'lista',
  'GET /documentos/resumen': 'lista',
  'GET /numeracion': 'lista',
  'GET /numeracion/huecos': 'lista',
  'GET /eventos': 'lista',
  'GET /configuracion': 'lista',

  'GET /documentos/:id': 'documento',
  'GET /documentos/:id/kude': 'documento',
  'GET /documentos/:id/xml': 'documento',
  'POST /documentos/:id/consultar': 'documento',
  'POST /documentos/:id/reenviar': 'documento',
  'POST /documentos/:id/corregir': 'documento',
  'POST /documentos/:id/correo': 'documento',
  'POST /documentos/:id/cancelar': 'documento',
  'POST /documentos/:id/nominar': 'documento',
  'POST /documentos/:id/notas-credito': 'documento',

  'GET /documentos/por-referencia/:referencia': 'referencia',

  'POST /inutilizaciones': 'numeracion',

  'POST /documentos': 'empresa',
  'POST /documentos/completo': 'empresa',
  'POST /documentos/vista-previa': 'empresa',
  'POST /plantillas': 'empresa',
  'PUT /plantillas/:id': 'empresa',
  'DELETE /plantillas/:id': 'empresa',
  'GET /sistema/logs': 'empresa',
  'GET /sistema/llamadas-sifen': 'empresa',
  'POST /sifen/consulta-lote': 'empresa',
  'PUT /configuracion/emisor': 'empresa',
  'POST /configuracion/establecimientos': 'empresa',
  'PUT /configuracion/establecimientos/:codigo': 'empresa',
  'DELETE /configuracion/establecimientos/:codigo': 'empresa',
  'POST /configuracion/establecimientos/:codigo/puntos': 'empresa',
  'PUT /configuracion/establecimientos/:codigo/puntos/:punto': 'empresa',
  'DELETE /configuracion/establecimientos/:codigo/puntos/:punto': 'empresa',
  'POST /configuracion/timbrados': 'empresa',
  'PUT /configuracion/timbrados/:id': 'empresa',
  'DELETE /configuracion/timbrados/:id': 'empresa',
  'PUT /configuracion/timbrados/:id/csc': 'empresa',
  'POST /configuracion/numeraciones': 'empresa',
  'PUT /configuracion/numeraciones/:id': 'empresa',
  'DELETE /configuracion/numeraciones/:id': 'empresa',
  'PUT /configuracion/csc/:ambiente': 'empresa',
  'POST /configuracion/certificados': 'empresa',
  'POST /configuracion/certificados/:id/activar': 'empresa',
  'PUT /configuracion/sifen': 'empresa',
  'PUT /configuracion/emision': 'empresa',
  'PUT /configuracion/lotes': 'empresa',
  'PUT /configuracion/kude': 'empresa',
  'PUT /configuracion/correo': 'empresa',
  'PUT /configuracion/seguridad': 'empresa',
  'PUT /configuracion/kude/logo': 'empresa',
  'DELETE /configuracion/kude/logo': 'empresa',
  'POST /configuracion/correo/prueba': 'empresa',
};

const sinPermiso = (mensaje: string): ErrorApi => new ErrorApi('SIN_PERMISO', mensaje);

/** Los que ve; null = todos, también los que no son de ninguna sucursal. */
const losQueVe = (a: AlcanceSifen | null): readonly string[] | null => (a === null || a.todas ? null : a.visibles);

/** Los que muestra una lista: el que pide `?establecimiento=` («002» o «todos») o, sin pedir nada, el actual. */
function losPedidos(consulta: Query, a: AlcanceSifen | null): readonly string[] | null {
  const pedido = consulta['establecimiento'] ?? '';
  delete consulta['establecimiento']; // los esquemas de las rutas no aceptan claves que no conocen
  const visibles = losQueVe(a);
  if (pedido === '') return a === null || a.actual === null ? visibles : [a.actual];
  if (pedido === 'todos') return visibles;
  if (typeof pedido !== 'string' || !/^\d{3}$/.test(pedido)) {
    throw new ErrorApi('VALIDACION', 'Los datos enviados no son válidos', [{ ruta: 'establecimiento', mensaje: 'Debe tener 3 dígitos o decir «todos»' }]);
  }
  if (visibles !== null && !visibles.includes(pedido)) throw sinPermiso('No podés ver ese establecimiento');
  return [pedido];
}

/** Lo que no ve se contesta igual que lo que no existe; lo que ve se toca solo si es de donde está trabajando. */
function exigir(a: AlcanceSifen, establecimiento: string | undefined, toca: boolean, noExiste: string): void {
  if (establecimiento === undefined || !(a.todas || a.visibles.includes(establecimiento))) throw new ErrorApi('NO_ENCONTRADO', noExiste);
  if (!toca || establecimiento === a.opera) return;
  throw sinPermiso(establecimiento === a.actual ? 'En esta sucursal solo podés ver los datos: está cerrada o no trabajás en ella' : 'Es de otra sucursal: cambiá a esa para seguir');
}

async function limitar(clase: ClaseRuta | undefined, req: Request, params: Record<string, string>, a: AlcanceSifen): Promise<void> {
  if (clase === 'documento') {
    const doc = await obtenerDocumento(pool, idDeRuta({ ...req, params }));
    exigir(a, doc?.establecimiento, req.method !== 'GET', 'No existe el documento.');
  } else if (clase === 'numeracion') {
    const id = (req.body as { numeracionId?: unknown } | null | undefined)?.numeracionId;
    if (typeof id !== 'number' || !Number.isInteger(id) || id < 1 || id > 2147483647) return; // lo rechaza el esquema de la ruta
    exigir(a, (await obtenerNumeracionConTimbrado(pool, id))?.establecimiento, true, `No existe la numeración ${id}`);
  } else if ((clase === undefined || clase === 'empresa') && !a.todas) {
    throw sinPermiso('Es de toda la empresa: lo hace quien ve todas las sucursales');
  }
}

export const limitarEstablecimientos: RequestHandler = async (req, res, next) => {
  const { sesion, ruta } = req;
  // Sin sesión, o con una que solo puede cambiar la clave, contesta requerirCapacidad: la piden todas las rutas menos /salud.
  if (sesion !== undefined && sesion !== null && !sesion.debeCambiarClave) {
    const a = sesion.alcance;
    const clase = ruta === null ? undefined : CLASE_DE_RUTA[ruta.ruta];
    res.locals['establecimientos'] = clase === 'lista' ? losPedidos(req.query, a) : losQueVe(a);
    if (a !== null) await limitar(clase, req, ruta?.params ?? {}, a);
  }
  next();
};

/** Qué establecimientos puede mostrar esta respuesta, según la puerta; null = todos. */
export function establecimientosDe(res: Response): readonly string[] | null {
  const lista = res.locals['establecimientos'] as readonly string[] | null | undefined;
  if (lista === undefined) throw new Error('El pedido no pasó por limitarEstablecimientos');
  return lista;
}

/** Lo mismo, para filtrar una lista ya leída. */
export function muestra(res: Response): (establecimiento: string) => boolean {
  const lista = establecimientosDe(res);
  return (e) => lista === null || lista.includes(e);
}
