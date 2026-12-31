// Numeración, huecos, inutilizaciones y eventos (§10.5).
// ADAPTADO para farmacia: las listas muestran solo los establecimientos que dice la puerta (seguridad/establecimientos.ts).
import { Router } from '../http/express.ts';
import { z } from 'zod';
import { leerConfig } from '../config/configuracion.ts';
import type { Ambiente } from '../domain/contratos.ts';
import { esquemaDia } from '../domain/esquemas.ts';
import { inutilizarNumeros } from '../nucleo/eventos.ts';
import { actorDe } from '../seguridad/autenticar.ts';
import { establecimientosDe, muestra } from '../seguridad/establecimientos.ts';
import { requerirCapacidad } from '../seguridad/requerirCapacidad.ts';
import { calcularHuecos, listarEventosApi, listarNumeraciones } from '../servicios/numeracion.ts';
import { resultadoEvento } from '../servicios/documentos.ts';
import { responderOk, validarConsulta, validarCuerpo } from './respuesta.ts';

const esquemaAmbiente = z.strictObject({ ambiente: z.enum(['test', 'prod']).optional() });

const esquemaEventos = z.strictObject({
  tipo: z.enum(['cancelacion', 'inutilizacion', 'nominacion']).optional(),
  estado: z.enum(['pendiente', 'registrado', 'rechazado', 'error']).optional(),
  desde: esquemaDia.optional(),
  hasta: esquemaDia.optional(),
  pagina: z.coerce.number().int().min(1).max(100000).default(1),
  porPagina: z.coerce.number().int().min(10).max(100).default(25),
});

const esquemaInutilizacion = z
  .strictObject({
    numeracionId: z.number().int().min(1).max(2147483647),
    desde: z.number().int().min(1).max(9999999),
    hasta: z.number().int().min(1).max(9999999),
    motivo: z.string().trim().min(5).max(150),
  })
  .refine((b) => b.desde <= b.hasta, { path: ['hasta'], message: 'Debe ser mayor o igual que desde' });

const ver = requerirCapacidad('documentos:ver');

export const rutasNumeracion = Router();

/** El ambiente pedido o, por defecto, el actual. */
async function ambienteDe(consulta: z.infer<typeof esquemaAmbiente>): Promise<Ambiente> {
  return consulta.ambiente ?? (await leerConfig('sifen.ambiente'));
}

rutasNumeracion.get('/numeracion', ver, validarConsulta(esquemaAmbiente), async (_req, res) => {
  const numeraciones = await listarNumeraciones(await ambienteDe(res.locals['consulta'] as z.infer<typeof esquemaAmbiente>));
  const sirve = muestra(res);
  responderOk(res, numeraciones.filter((n) => sirve(n.establecimiento)));
});

rutasNumeracion.get('/numeracion/huecos', ver, validarConsulta(esquemaAmbiente), async (_req, res) => {
  const huecos = await calcularHuecos(await ambienteDe(res.locals['consulta'] as z.infer<typeof esquemaAmbiente>));
  const sirve = muestra(res);
  responderOk(res, huecos.filter((h) => sirve(h.numeracion.establecimiento)));
});

rutasNumeracion.post('/inutilizaciones', requerirCapacidad('numeracion:inutilizar'), validarCuerpo(esquemaInutilizacion), async (req, res) => {
  const r = await inutilizarNumeros(req.body as z.infer<typeof esquemaInutilizacion>, actorDe(req));
  responderOk(res, await resultadoEvento(r));
});

rutasNumeracion.get('/eventos', ver, validarConsulta(esquemaEventos), async (_req, res) => {
  responderOk(res, await listarEventosApi({ ...(res.locals['consulta'] as z.infer<typeof esquemaEventos>), establecimientos: establecimientosDe(res) }));
});
