// NUEVO en farmacia: los comprobantes de un período agrupados, para la pantalla «Facturación». Va montada antes que
// documentos.ts: si no, `/documentos/:id` toma «resumen» por un identificador.
import { Router } from '../http/express.ts';
import { z } from 'zod';
import { leerConfig } from '../config/configuracion.ts';
import { pool } from '../db/pool.ts';
import { esquemaDia } from '../domain/esquemas.ts';
import { resumirDocumentos } from '../repositorios/resumen.ts';
import { establecimientosDe } from '../seguridad/establecimientos.ts';
import { requerirCapacidad } from '../seguridad/requerirCapacidad.ts';
import { responderOk, validarConsulta } from './respuesta.ts';

const esquemaResumen = z.strictObject({ desde: esquemaDia, hasta: esquemaDia, por: z.enum(['dia', 'mes']).default('dia') });

const ver = requerirCapacidad('documentos:ver');

export const rutasResumen = Router();

rutasResumen.get('/documentos/resumen', ver, validarConsulta(esquemaResumen), async (_req, res) => {
  const q = res.locals['consulta'] as z.infer<typeof esquemaResumen>;
  responderOk(res, await resumirDocumentos(pool, { ambiente: await leerConfig('sifen.ambiente'), establecimientos: establecimientosDe(res), ...q }));
});
