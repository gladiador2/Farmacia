// Rutas de configuración del emisor, los establecimientos, los timbrados y la numeración (§10.7).
// ADAPTADO para farmacia: se lee solo lo de los establecimientos que dice la puerta (seguridad/establecimientos.ts).
import { Router } from '../http/express.ts';
import type { Request } from '../http/express.ts';
import type { z } from 'zod';
import { pool } from '../db/pool.ts';
import type { Ambiente } from '../domain/contratos.ts';
import { ErrorApi } from '../domain/errores.ts';
import {
  esquemaAjusteCorreo, esquemaAjusteEmision, esquemaAjusteKude, esquemaAjusteLotes, esquemaAjusteSeguridad, esquemaAjusteSifen,
  esquemaCertificadoNuevo, esquemaCorreoPrueba, esquemaCsc, esquemaCscTimbrado, esquemaEmisor, esquemaEstablecimientoEditar,
  esquemaEstablecimientoNuevo, esquemaLogo, esquemaNumeracionEditar, esquemaNumeracionNueva, esquemaPuntoEditar, esquemaPuntoNuevo,
  esquemaTimbradoEditar, esquemaTimbradoNuevo,
} from '../domain/esquemas.ts';
import { obtenerArchivo } from '../repositorios/archivos.ts';
import { actorDe } from '../seguridad/autenticar.ts';
import { muestra } from '../seguridad/establecimientos.ts';
import { requerirCapacidad } from '../seguridad/requerirCapacidad.ts';
import {
  cambiarCorreo, cambiarCsc, cambiarCscDeTimbrado, cambiarEmision, cambiarKude, cambiarLogo, cambiarLotes, cambiarSeguridad, cambiarSifen,
  enviarCorreoDePrueba, quitarLogo,
} from '../servicios/ajustes.ts';
import { activarCertificado, cargarCertificado } from '../servicios/certificados.ts';
import {
  cambiarEmisor, crearEstablecimiento, crearNumeracion, crearPunto, crearTimbrado, editarEstablecimiento, editarNumeracion,
  editarPunto, editarTimbrado, eliminarEstablecimiento, eliminarNumeracionPorId, eliminarPuntoDeExpedicion,
  eliminarTimbradoPorId, obtenerConfiguracionCompleta,
} from '../servicios/configuracion.ts';
import { idDeRuta, responderOk, validarCuerpo } from './respuesta.ts';

const ver = requerirCapacidad('configuracion:ver');
const editar = requerirCapacidad('configuracion:editar');

export const rutasConfiguracion = Router();

/** Un código de establecimiento o de punto en la ruta: exactamente 3 dígitos. */
function codigoDeRuta(req: Request, nombre: string): string {
  const valor = req.params[nombre];
  if (typeof valor === 'string' && /^\d{3}$/.test(valor)) return valor;
  throw new ErrorApi('VALIDACION', 'Los datos enviados no son válidos', [{ ruta: nombre, mensaje: 'Debe tener 3 dígitos' }]);
}

/** El ambiente de la ruta: solo `test` o `prod`. */
function ambienteDeRuta(req: Request): Ambiente {
  const valor = req.params['ambiente'];
  if (valor === 'test' || valor === 'prod') return valor;
  throw new ErrorApi('VALIDACION', 'Los datos enviados no son válidos', [{ ruta: 'ambiente', mensaje: 'Debe ser test o prod' }]);
}

const cuerpo = <T extends z.ZodType>(req: Request): z.infer<T> => req.body as z.infer<T>;
const ip = (req: Request): string | null => req.ip ?? null;

rutasConfiguracion.get('/configuracion', ver, async (_req, res) => {
  const c = await obtenerConfiguracionCompleta();
  const sirve = muestra(res);
  responderOk(res, {
    ...c,
    establecimientos: c.establecimientos.filter((e) => sirve(e.codigo)),
    numeraciones: c.numeraciones.filter((n) => sirve(n.establecimiento)),
    emision: sirve(c.emision.establecimientoPorDefecto) ? c.emision : { ...c.emision, establecimientoPorDefecto: '', puntoPorDefecto: '' },
  });
});

rutasConfiguracion.put('/configuracion/emisor', editar, validarCuerpo(esquemaEmisor), async (req, res) => {
  responderOk(res, await cambiarEmisor(cuerpo<typeof esquemaEmisor>(req), actorDe(req), ip(req)));
});

// Establecimientos

rutasConfiguracion.post('/configuracion/establecimientos', editar, validarCuerpo(esquemaEstablecimientoNuevo), async (req, res) => {
  responderOk(res, await crearEstablecimiento(cuerpo<typeof esquemaEstablecimientoNuevo>(req), actorDe(req), ip(req)), 201);
});

rutasConfiguracion.put('/configuracion/establecimientos/:codigo', editar, validarCuerpo(esquemaEstablecimientoEditar), async (req, res) => {
  const datos = { ...cuerpo<typeof esquemaEstablecimientoEditar>(req), codigo: codigoDeRuta(req, 'codigo') };
  responderOk(res, await editarEstablecimiento(datos, actorDe(req), ip(req)));
});

rutasConfiguracion.delete('/configuracion/establecimientos/:codigo', editar, async (req, res) => {
  responderOk(res, await eliminarEstablecimiento({ codigo: codigoDeRuta(req, 'codigo') }, actorDe(req), ip(req)));
});

// Puntos de expedición

rutasConfiguracion.post('/configuracion/establecimientos/:codigo/puntos', editar, validarCuerpo(esquemaPuntoNuevo), async (req, res) => {
  const datos = { ...cuerpo<typeof esquemaPuntoNuevo>(req), establecimiento: codigoDeRuta(req, 'codigo') };
  responderOk(res, await crearPunto(datos, actorDe(req), ip(req)), 201);
});

rutasConfiguracion.put('/configuracion/establecimientos/:codigo/puntos/:punto', editar, validarCuerpo(esquemaPuntoEditar), async (req, res) => {
  const datos = {
    ...cuerpo<typeof esquemaPuntoEditar>(req), establecimiento: codigoDeRuta(req, 'codigo'), codigo: codigoDeRuta(req, 'punto'),
  };
  responderOk(res, await editarPunto(datos, actorDe(req), ip(req)));
});

rutasConfiguracion.delete('/configuracion/establecimientos/:codigo/puntos/:punto', editar, async (req, res) => {
  const datos = { establecimiento: codigoDeRuta(req, 'codigo'), codigo: codigoDeRuta(req, 'punto') };
  responderOk(res, await eliminarPuntoDeExpedicion(datos, actorDe(req), ip(req)));
});

// Timbrados

rutasConfiguracion.post('/configuracion/timbrados', editar, validarCuerpo(esquemaTimbradoNuevo), async (req, res) => {
  responderOk(res, await crearTimbrado(cuerpo<typeof esquemaTimbradoNuevo>(req), actorDe(req), ip(req)), 201);
});

rutasConfiguracion.put('/configuracion/timbrados/:id', editar, validarCuerpo(esquemaTimbradoEditar), async (req, res) => {
  const datos = { ...cuerpo<typeof esquemaTimbradoEditar>(req), id: idDeRuta(req) };
  responderOk(res, await editarTimbrado(datos, actorDe(req), ip(req)));
});

rutasConfiguracion.delete('/configuracion/timbrados/:id', editar, async (req, res) => {
  responderOk(res, await eliminarTimbradoPorId({ id: idDeRuta(req) }, actorDe(req), ip(req)));
});

rutasConfiguracion.put('/configuracion/timbrados/:id/csc', editar, validarCuerpo(esquemaCscTimbrado), async (req, res) => {
  responderOk(res, await cambiarCscDeTimbrado(idDeRuta(req), cuerpo<typeof esquemaCscTimbrado>(req), actorDe(req), ip(req)));
});

// Numeraciones

rutasConfiguracion.post('/configuracion/numeraciones', editar, validarCuerpo(esquemaNumeracionNueva), async (req, res) => {
  responderOk(res, await crearNumeracion(cuerpo<typeof esquemaNumeracionNueva>(req), actorDe(req), ip(req)), 201);
});

rutasConfiguracion.put('/configuracion/numeraciones/:id', editar, validarCuerpo(esquemaNumeracionEditar), async (req, res) => {
  const datos = { ...cuerpo<typeof esquemaNumeracionEditar>(req), id: idDeRuta(req) };
  responderOk(res, await editarNumeracion(datos, actorDe(req), ip(req)));
});

rutasConfiguracion.delete('/configuracion/numeraciones/:id', editar, async (req, res) => {
  responderOk(res, await eliminarNumeracionPorId({ id: idDeRuta(req) }, actorDe(req), ip(req)));
});

// CSC y certificados

rutasConfiguracion.put('/configuracion/csc/:ambiente', editar, validarCuerpo(esquemaCsc), async (req, res) => {
  responderOk(res, await cambiarCsc(ambienteDeRuta(req), cuerpo<typeof esquemaCsc>(req), actorDe(req), ip(req)));
});

rutasConfiguracion.post('/configuracion/certificados', editar, validarCuerpo(esquemaCertificadoNuevo), async (req, res) => {
  responderOk(res, await cargarCertificado(cuerpo<typeof esquemaCertificadoNuevo>(req), actorDe(req), ip(req)), 201);
});

rutasConfiguracion.post('/configuracion/certificados/:id/activar', editar, async (req, res) => {
  responderOk(res, await activarCertificado(idDeRuta(req), actorDe(req), ip(req)));
});

// Ajustes

rutasConfiguracion.put('/configuracion/sifen', editar, validarCuerpo(esquemaAjusteSifen), async (req, res) => {
  responderOk(res, await cambiarSifen(cuerpo<typeof esquemaAjusteSifen>(req), actorDe(req)));
});

rutasConfiguracion.put('/configuracion/emision', editar, validarCuerpo(esquemaAjusteEmision), async (req, res) => {
  responderOk(res, await cambiarEmision(cuerpo<typeof esquemaAjusteEmision>(req), actorDe(req)));
});

rutasConfiguracion.put('/configuracion/lotes', editar, validarCuerpo(esquemaAjusteLotes), async (req, res) => {
  responderOk(res, await cambiarLotes(cuerpo<typeof esquemaAjusteLotes>(req), actorDe(req)));
});

rutasConfiguracion.put('/configuracion/kude', editar, validarCuerpo(esquemaAjusteKude), async (req, res) => {
  responderOk(res, await cambiarKude(cuerpo<typeof esquemaAjusteKude>(req), actorDe(req)));
});

rutasConfiguracion.put('/configuracion/correo', editar, validarCuerpo(esquemaAjusteCorreo), async (req, res) => {
  responderOk(res, await cambiarCorreo(cuerpo<typeof esquemaAjusteCorreo>(req), actorDe(req)));
});

rutasConfiguracion.put('/configuracion/seguridad', editar, validarCuerpo(esquemaAjusteSeguridad), async (req, res) => {
  responderOk(res, await cambiarSeguridad(cuerpo<typeof esquemaAjusteSeguridad>(req), actorDe(req)));
});

// Logo del KUDE

rutasConfiguracion.put('/configuracion/kude/logo', editar, validarCuerpo(esquemaLogo), async (req, res) => {
  responderOk(res, await cambiarLogo(cuerpo<typeof esquemaLogo>(req), actorDe(req), ip(req)));
});

rutasConfiguracion.delete('/configuracion/kude/logo', editar, async (req, res) => {
  responderOk(res, await quitarLogo(actorDe(req), ip(req)));
});

// Sin validarConsulta: la interfaz agrega `?v=<n>` para evitar la caché del navegador.
rutasConfiguracion.get('/configuracion/kude/logo', ver, async (_req, res) => {
  const logo = await obtenerArchivo(pool, 'logo');
  if (logo === null) throw new ErrorApi('NO_ENCONTRADO', 'No hay un logo cargado');
  res.setHeader('Content-Type', logo.tipoMime);
  res.setHeader('Cache-Control', 'private, no-cache');
  res.send(logo.contenido);
});

// Correo

rutasConfiguracion.post('/configuracion/correo/prueba', editar, validarCuerpo(esquemaCorreoPrueba), async (req, res) => {
  responderOk(res, await enviarCorreoDePrueba(cuerpo<typeof esquemaCorreoPrueba>(req).para, actorDe(req), ip(req)));
});
