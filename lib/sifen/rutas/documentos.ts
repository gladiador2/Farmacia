// Emisión y lectura de documentos (§10.4).
import { Router } from '../http/express.ts';
import type { RequestHandler } from '../http/express.ts';
import { z } from 'zod';
import { leerConfig } from '../config/configuracion.ts';
import { ErrorApi } from '../domain/errores.ts';
import { esquemaClienteMinimo, esquemaCorreccion, esquemaDia, esquemaDocumentoCompleto, esquemaDocumentoMinimo, esquemaNotaCreditoMinima, esquemaVistaPrevia, reglaReferencia } from '../domain/esquemas.ts';
import { ESTADOS_DOCUMENTO } from '../domain/estados.ts';
import { generarKude } from '../kude/kude.ts';
import { cancelarDocumento } from '../nucleo/eventos.ts';
import { conciliar, reenviar } from '../nucleo/conciliacion.ts';
import { consultarLote } from '../nucleo/lotes.ts';
import { enviarCorreoDocumento } from '../nucleo/posproceso.ts';
import { obtenerDocumento } from '../repositorios/documentos.ts';
import { pool } from '../db/pool.ts';
import type { EstadoDocumento } from '../domain/contratos.ts';
import { actorDe, origenDe } from '../seguridad/autenticar.ts';
import { establecimientosDe } from '../seguridad/establecimientos.ts';
import { requerirCapacidad } from '../seguridad/requerirCapacidad.ts';
import {
  accionesDisponibles, buscarPorReferencia, corregirDocumento, emitirCompleto, emitirMinimo, emitirNotaCreditoApi, listarDocumentos,
  nominarDocumentoApi, obtenerDetalle, obtenerResumen, resultadoEvento, vistaPrevia,
} from '../servicios/documentos.ts';
import { idDeRuta, responderOk, validarConsulta, validarCuerpo } from './respuesta.ts';

const esquemaEmision = z.strictObject({ esperarSegundos: z.coerce.number().int().min(0).max(60).default(0) });

const esquemaTipo = z.coerce.number().pipe(z.literal([1, 5]));

const esquemaListado = z.strictObject({
  ambiente: z.enum(['test', 'prod']).optional(),
  desde: esquemaDia.optional(),
  hasta: esquemaDia.optional(),
  estado: z.string()
    .transform((s) => s.split(',').map((e) => e.trim()))
    .pipe(z.array(z.enum(ESTADOS_DOCUMENTO as readonly [EstadoDocumento, ...EstadoDocumento[]])).min(1))
    .optional(),
  tipo: esquemaTipo.optional(),
  origen: z.enum(['integracion', 'interfaz']).optional(),
  q: z.string().trim().min(1).max(100).optional(),
  pagina: z.coerce.number().int().min(1).max(100000).default(1),
  porPagina: z.coerce.number().int().min(10).max(100).default(25),
  orden: z.enum(['fecha_desc', 'fecha_asc', 'total_desc']).default('fecha_desc'),
});

const esquemaPorReferencia = z.strictObject({ tipo: esquemaTipo.default(1) });

const esquemaKude = z.strictObject({
  formato: z.enum(['A4', 'Ticket']).optional(),
  descarga: z.literal('1').optional(),
});

const esquemaReenvio = z.strictObject({ confirmarExtemporaneo: z.boolean().optional() });
const esquemaCorreo = z.strictObject({ email: z.string().trim().pipe(z.email().max(80)).optional() });

/** Las acciones sin datos obligatorios aceptan el cuerpo ausente como `{}`. */
const cuerpoOpcional: RequestHandler = (req, _res, next) => {
  req.body ??= {};
  next();
};

const motivoEvento = z.string().trim().min(5).max(500);
const esquemaCancelacion = z.strictObject({ motivo: motivoEvento });
const esquemaNominacion = z.strictObject({ cliente: esquemaClienteMinimo, motivo: motivoEvento });

const emitir = requerirCapacidad('documentos:emitir');
const anular = requerirCapacidad('documentos:anular');
const ver = requerirCapacidad('documentos:ver');

export const rutasDocumentos = Router();

rutasDocumentos.post('/documentos', emitir, validarConsulta(esquemaEmision), validarCuerpo(esquemaDocumentoMinimo), async (req, res) => {
  const { esperarSegundos } = res.locals['consulta'] as z.infer<typeof esquemaEmision>;
  const r = await emitirMinimo(req.body as z.infer<typeof esquemaDocumentoMinimo>, actorDe(req), origenDe(req), esperarSegundos);
  responderOk(res, r, r.yaExistia ? 200 : 201);
});

rutasDocumentos.post('/documentos/completo', emitir, validarConsulta(esquemaEmision), validarCuerpo(esquemaDocumentoCompleto), async (req, res) => {
  const { esperarSegundos } = res.locals['consulta'] as z.infer<typeof esquemaEmision>;
  const r = await emitirCompleto(req.body as z.infer<typeof esquemaDocumentoCompleto>, actorDe(req), origenDe(req), esperarSegundos);
  responderOk(res, r, r.yaExistia ? 200 : 201);
});

rutasDocumentos.post('/documentos/vista-previa', emitir, validarCuerpo(esquemaVistaPrevia), async (req, res) => {
  responderOk(res, await vistaPrevia(req.body as z.infer<typeof esquemaVistaPrevia>));
});

rutasDocumentos.get('/documentos', ver, validarConsulta(esquemaListado), async (_req, res) => {
  const q = res.locals['consulta'] as z.infer<typeof esquemaListado>;
  responderOk(res, await listarDocumentos({
    ambiente: q.ambiente ?? await leerConfig('sifen.ambiente'),
    establecimientos: establecimientosDe(res), // ADAPTADO para farmacia: los de la sucursal
    desde: q.desde,
    hasta: q.hasta,
    estados: q.estado,
    tipo: q.tipo,
    origen: q.origen,
    q: q.q,
    pagina: q.pagina,
    porPagina: q.porPagina,
    orden: q.orden,
  }));
});

rutasDocumentos.get('/documentos/por-referencia/:referencia', ver, validarConsulta(esquemaPorReferencia), async (req, res) => {
  const referencia = reglaReferencia.safeParse(req.params['referencia']);
  if (!referencia.success) {
    throw new ErrorApi('VALIDACION', 'Los datos enviados no son válidos', [
      { ruta: 'referencia', mensaje: 'Solo letras, números, punto, guion, guion bajo y barra (hasta 64 caracteres)' },
    ]);
  }
  const { tipo } = res.locals['consulta'] as z.infer<typeof esquemaPorReferencia>;
  responderOk(res, await buscarPorReferencia(referencia.data, tipo, establecimientosDe(res)));
});

rutasDocumentos.get('/documentos/:id', ver, async (req, res) => {
  responderOk(res, await obtenerDetalle(idDeRuta(req)));
});

async function documentoDe(id: number): Promise<NonNullable<Awaited<ReturnType<typeof obtenerDocumento>>>> {
  const doc = await obtenerDocumento(pool, id);
  if (doc === null) throw new ErrorApi('NO_ENCONTRADO', 'No existe el documento.');
  return doc;
}

rutasDocumentos.get('/documentos/:id/kude', ver, validarConsulta(esquemaKude), async (req, res) => {
  const q = res.locals['consulta'] as z.infer<typeof esquemaKude>;
  const doc = await documentoDe(idDeRuta(req));
  const permiso = accionesDisponibles(
    doc, { notasCreditoActivas: 0, eventoPendiente: false, correoConfigurado: false }, new Date(),
  ).descargarKude;
  if (!permiso.permitido) throw new ErrorApi('ESTADO_NO_PERMITE', permiso.motivo ?? 'El documento no tiene KUDE');
  // ADAPTADO para farmacia: el KUDE de un documento cancelado lo dice.
  const pdf = await generarKude(doc.xmlFirmado, q.formato ?? await leerConfig('kude.formato'), doc.estado === 'cancelado' ? 'ANULADA' : null);
  res.removeHeader('Content-Security-Policy');
  res.setHeader('Content-Type', 'application/pdf');
  res.setHeader('Content-Disposition', `${q.descarga === '1' ? 'attachment' : 'inline'}; filename="kude-${doc.numeroCompleto}.pdf"`);
  res.send(pdf);
});

rutasDocumentos.get('/documentos/:id/xml', ver, async (req, res) => {
  const doc = await documentoDe(idDeRuta(req));
  res.setHeader('Content-Type', 'application/xml; charset=utf-8');
  res.setHeader('Content-Disposition', `attachment; filename="de-${doc.cdc}.xml"`);
  res.send(doc.xmlFirmado);
});

rutasDocumentos.post('/documentos/:id/consultar', emitir, async (req, res) => {
  const id = idDeRuta(req);
  const doc = await documentoDe(id);
  const actor = actorDe(req);
  if (doc.estado === 'en_lote' && doc.loteId !== null) {
    await consultarLote(doc.loteId, actor, { relanzarFallas: true });
  } else if (doc.estado === 'error' || doc.estado === 'aprobado' || doc.estado === 'aprobado_observacion' || doc.estado === 'cancelado') {
    await conciliar(id, actor);
  } else {
    const motivo = accionesDisponibles(
      doc, { notasCreditoActivas: 0, eventoPendiente: false, correoConfigurado: false }, new Date(),
    ).consultar.motivo;
    throw new ErrorApi('ESTADO_NO_PERMITE', motivo ?? 'No se puede consultar el documento en este estado');
  }
  responderOk(res, await obtenerDetalle(id));
});

rutasDocumentos.post('/documentos/:id/reenviar', emitir, cuerpoOpcional, validarCuerpo(esquemaReenvio), async (req, res) => {
  const id = idDeRuta(req);
  const b = req.body as z.infer<typeof esquemaReenvio>;
  await reenviar(id, { confirmarExtemporaneo: b.confirmarExtemporaneo ?? false }, actorDe(req));
  responderOk(res, await obtenerResumen(id), 202);
});

rutasDocumentos.post('/documentos/:id/corregir', emitir, validarCuerpo(esquemaCorreccion), async (req, res) => {
  responderOk(res, await corregirDocumento(idDeRuta(req), req.body as z.infer<typeof esquemaCorreccion>, actorDe(req)));
});

rutasDocumentos.post('/documentos/:id/correo', emitir, cuerpoOpcional, validarCuerpo(esquemaCorreo), async (req, res) => {
  const b = req.body as z.infer<typeof esquemaCorreo>;
  responderOk(res, await enviarCorreoDocumento(idDeRuta(req), b.email ?? null, actorDe(req)));
});

rutasDocumentos.post('/documentos/:id/cancelar', anular, validarCuerpo(esquemaCancelacion), async (req, res) => {
  const b = req.body as z.infer<typeof esquemaCancelacion>;
  responderOk(res, await resultadoEvento(await cancelarDocumento(idDeRuta(req), b.motivo, actorDe(req))));
});

rutasDocumentos.post('/documentos/:id/nominar', emitir, validarCuerpo(esquemaNominacion), async (req, res) => {
  const b = req.body as z.infer<typeof esquemaNominacion>;
  responderOk(res, await nominarDocumentoApi(idDeRuta(req), b.cliente, b.motivo, actorDe(req)));
});

rutasDocumentos.post('/documentos/:id/notas-credito', anular, validarConsulta(esquemaEmision), validarCuerpo(esquemaNotaCreditoMinima), async (req, res) => {
  const { esperarSegundos } = res.locals['consulta'] as z.infer<typeof esquemaEmision>;
  const r = await emitirNotaCreditoApi(
    idDeRuta(req), req.body as z.infer<typeof esquemaNotaCreditoMinima>, actorDe(req), origenDe(req), esperarSegundos,
  );
  responderOk(res, r, r.yaExistia ? 200 : 201);
});
