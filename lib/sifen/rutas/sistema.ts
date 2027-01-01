// Salud del sistema, logs y llamadas a SIFEN (§10.9).
// ADAPTADO para farmacia: la salud cuenta solo los documentos de los establecimientos que dice la puerta (seguridad/establecimientos.ts).
import { Router } from '../http/express.ts';
import { z } from 'zod';
import { establecimientosDe } from '../seguridad/establecimientos.ts';
import { requerirCapacidad } from '../seguridad/requerirCapacidad.ts';
import { leerLogs, listarLlamadasApi, saludSistema } from '../servicios/sistema.ts';
import { responderOk, validarConsulta } from './respuesta.ts';

const ver = requerirCapacidad('sistema:ver');

const esquemaLogs = z.strictObject({
  archivo: z.enum(['app', 'error']).default('app'),
  lineas: z.coerce.number().int().min(1).max(1000).default(200),
});

const esquemaLlamadas = z.strictObject({
  documentoId: z.coerce.number().int().min(1).max(2147483647).optional(),
  operacion: z.string().min(1).max(40).optional(),
  pagina: z.coerce.number().int().min(1).max(100000).default(1),
  porPagina: z.coerce.number().int().min(10).max(100).default(25),
});

export const rutasSistema = Router();

rutasSistema.get('/sistema/salud', ver, async (_req, res) => {
  responderOk(res, await saludSistema(establecimientosDe(res)));
});

rutasSistema.get('/sistema/logs', ver, validarConsulta(esquemaLogs), async (_req, res) => {
  const { archivo, lineas } = res.locals['consulta'] as z.infer<typeof esquemaLogs>;
  res.status(200).type('text/plain; charset=utf-8').send(await leerLogs(archivo, lineas));
});

rutasSistema.get('/sistema/llamadas-sifen', ver, validarConsulta(esquemaLlamadas), async (_req, res) => {
  responderOk(res, await listarLlamadasApi(res.locals['consulta'] as z.infer<typeof esquemaLlamadas>));
});
