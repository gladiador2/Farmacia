// REEMPLAZO para farmacia de BackendApp src/seguridad/requerirCapacidad.ts.
// Cada capacidad del motor exige un permiso del POS (SPEC 7.1). La sesión la valida la ruta de Next.js
// (app/api/sifen/[...ruta]/route.ts) y llega en req.sesion.
import type { Capacidad } from '../domain/contratos.ts';
import { ErrorApi } from '../domain/errores.ts';
import type { RequestHandler } from '../http/express.ts';

export type ManejadorConCapacidad = RequestHandler & { readonly capacidad: Capacidad };

/** Capacidad del motor → permiso del POS (null: se rechaza siempre). */
export const PERMISO_DE_CAPACIDAD: Readonly<Record<Capacidad, string | null>> = Object.freeze({
  'documentos:ver': 'facturacion_electronica.ver',
  'configuracion:ver': 'facturacion_electronica.ver',
  'documentos:emitir': 'facturacion_electronica.emitir',
  'documentos:anular': 'facturacion_electronica.anular',
  'numeracion:inutilizar': 'facturacion_electronica.anular',
  'configuracion:editar': 'facturacion_electronica.configurar',
  'sistema:ver': 'facturacion_electronica.sistema',
  'usuarios:administrar': 'usuarios.administrar',
  'asistente:consultar': null,
});

export function requerirCapacidad(c: Capacidad): ManejadorConCapacidad {
  const manejador: RequestHandler = (req, _res, next) => {
    const sesion = req.sesion;
    if (sesion === undefined || sesion === null) {
      next(new ErrorApi('NO_AUTENTICADO', 'Inicie sesión'));
      return;
    }
    if (sesion.debeCambiarClave) {
      next(new ErrorApi('CAMBIO_CLAVE_REQUERIDO', 'Debe cambiar la clave antes de continuar'));
      return;
    }
    const permiso = PERMISO_DE_CAPACIDAD[c];
    if (permiso === null || !sesion.permisos.has(permiso)) {
      next(new ErrorApi('SIN_PERMISO', 'No tiene permiso para esta acción'));
      return;
    }
    next();
  };
  return Object.assign(manejador, { capacidad: c });
}
