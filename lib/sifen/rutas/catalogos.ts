// Catálogos de SIFEN (§10.9).
import { Router } from '../http/express.ts';
import { z } from 'zod';
import { NOMBRES_CATALOGO, catalogo } from '../domain/catalogos.ts';
import type { NombreCatalogo } from '../domain/catalogos.ts';
import { ErrorApi } from '../domain/errores.ts';
import { requerirCapacidad } from '../seguridad/requerirCapacidad.ts';
import { responderOk, validarConsulta } from './respuesta.ts';

const entero = z.coerce.number().int().min(1).max(2147483647);

const esquemaConsulta = z.strictObject({
  departamento: entero.optional(),
  distrito: entero.optional(),
  q: z.string().max(100).optional(),
});

export const rutasCatalogos = Router();

rutasCatalogos.get('/catalogos/:nombre', requerirCapacidad('documentos:ver'), validarConsulta(esquemaConsulta), (req, res) => {
  const nombre = req.params['nombre'];
  if (typeof nombre !== 'string' || !(NOMBRES_CATALOGO as readonly string[]).includes(nombre)) {
    throw new ErrorApi('NO_ENCONTRADO', 'Catálogo inexistente');
  }
  responderOk(res, catalogo(nombre as NombreCatalogo, res.locals['consulta'] as z.infer<typeof esquemaConsulta>));
});
