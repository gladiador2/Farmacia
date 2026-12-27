// Consultas directas a SIFEN (§10.6). No cambian el estado de ningún documento ni lote: para eso están
// POST /documentos/:id/consultar y la consulta de lotes de la cola.
import { Router } from '../http/express.ts';
import { z } from 'zod';
import type { ConsultaCdc, ConsultaLote, ConsultaRuc } from '../domain/contratos.ts';
import { problemaDeRuc } from '../domain/ruc.ts';
import { actorDe } from '../seguridad/autenticar.ts';
import { requerirCapacidad } from '../seguridad/requerirCapacidad.ts';
import { idSolicitud, obtenerClienteSifen } from '../sifen/cliente.ts';
import { consultarSemaforo } from '../sifen/semaforo.ts';
import { responderOk, validarCuerpo } from './respuesta.ts';

// Una sola regla de RUC para toda la API: formato `^\d{3,8}(-\d)?$` y, si trae DV, que corresponda.
const esquemaRuc = z.strictObject({
  ruc: z.string().trim().superRefine((v, ctx) => {
    const problema = problemaDeRuc(v);
    if (problema !== null) ctx.addIssue({ code: 'custom', message: problema });
  }),
});
const esquemaCdc = z.strictObject({ cdc: z.string().regex(/^\d{44}$/, 'Debe tener 44 dígitos') });
// Acepta 1 a 30 dígitos. Los de 16 a 30 pasan esta ruta y el cliente SIFEN los rechaza con VALIDACION (400) porque no son
// un entero seguro: nunca llegan a ser un 500.
const esquemaLote = z.strictObject({ numeroLote: z.string().regex(/^\d{1,30}$/, 'Debe tener de 1 a 30 dígitos') });

const ver = requerirCapacidad('documentos:ver');

export const rutasSifen = Router();

rutasSifen.post('/sifen/consulta-ruc', ver, validarCuerpo(esquemaRuc), async (req, res) => {
  const numero = (req.body as z.infer<typeof esquemaRuc>).ruc.split('-')[0] ?? '';
  const r = await (await obtenerClienteSifen()).consultaRuc(idSolicitud(), numero, { usuarioId: actorDe(req).usuarioId });
  const data: ConsultaRuc = {
    ruc: r.ruc, razonSocial: r.razonSocial, estado: r.estado, facturadorElectronico: r.facturadorElectronico,
    codigo: r.codigo, mensaje: r.mensaje, crudo: r.crudo,
  };
  responderOk(res, data);
});

rutasSifen.post('/sifen/consulta-cdc', ver, validarCuerpo(esquemaCdc), async (req, res) => {
  const { cdc } = req.body as z.infer<typeof esquemaCdc>;
  const r = await (await obtenerClienteSifen()).consulta(idSolicitud(), cdc, { usuarioId: actorDe(req).usuarioId });
  const data: ConsultaCdc = { existe: r.existe, estado: r.estado, codigo: r.codigo, mensaje: r.mensaje, crudo: r.crudo };
  responderOk(res, data);
});

rutasSifen.post('/sifen/consulta-lote', ver, validarCuerpo(esquemaLote), async (req, res) => {
  const { numeroLote } = req.body as z.infer<typeof esquemaLote>;
  const r = await (await obtenerClienteSifen()).consultaLote(idSolicitud(), numeroLote, { usuarioId: actorDe(req).usuarioId });
  const data: ConsultaLote = { codigo: r.codigoLote, mensaje: r.mensajeLote, documentos: r.documentos, crudo: r.crudo };
  responderOk(res, data);
});

// Semáforo público de la DNIT: estado de cada servicio de SIFEN. No usa el certificado ni el simulador.
rutasSifen.get('/sifen/semaforo', ver, async (_req, res) => {
  responderOk(res, await consultarSemaforo());
});
