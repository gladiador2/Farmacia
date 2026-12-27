// Configuración del emisor, de los establecimientos, de los timbrados y de la numeración (§10.7).
import type { PoolClient } from 'pg';
import { z } from 'zod';
import { leerTodaConfig } from '../config/configuracion.ts';
import { env } from '../config/env.ts';
import { correoConfigurado } from '../correo/resend.ts';
import { conTransaccion, pool } from '../db/pool.ts';
import type { Actor } from '../domain/actor.ts';
import { ubicacionDeCiudad } from '../domain/catalogos.ts';
import type {
  Ambiente, ConfiguracionCompleta, DetalleError, Establecimiento as EstablecimientoApi, InfoCertificado,
  NumeracionEstado, PuntoExpedicion as PuntoApi,
} from '../domain/contratos.ts';
import { ErrorApi } from '../domain/errores.ts';
import type {
  esquemaEstablecimientoEditar, esquemaEstablecimientoNuevo, esquemaNumeracionEditar, esquemaNumeracionNueva,
  esquemaPuntoEditar, esquemaPuntoNuevo, esquemaTimbradoEditar, esquemaTimbradoNuevo, DatosEmisor,
} from '../domain/esquemas.ts';
import { ahoraParaguay } from '../domain/fechas.ts';
import { normalizarRuc } from '../domain/ruc.ts';
import { cscDeProduccionCompleto } from '../domain/csc.ts';
import { CSC_GENERICO_PRUEBAS, numeroTimbradoDePruebas } from '../domain/timbradoPrueba.ts';
import { existeArchivo } from '../repositorios/archivos.ts';
import { registrarAuditoria } from '../repositorios/auditoria.ts';
import { listarCertificados } from '../repositorios/certificados.ts';
import { listarCscSinValor } from '../repositorios/csc.ts';
import { guardarEmisor, listarActividades, obtenerEmisor, reemplazarActividades } from '../repositorios/emisor.ts';
import {
  actualizarEstablecimiento, actualizarPunto, contarUsoDeEstablecimiento, eliminarEstablecimientoConPuntos, eliminarPunto,
  insertarEstablecimiento, insertarPunto, listarEstablecimientos, listarPuntos, obtenerEstablecimiento, obtenerPunto,
} from '../repositorios/establecimientos.ts';
import {
  bloquearNumeracion, contarUsoDeNumeracion, eliminarNumeracion, fijarActivoNumeracion, insertarNumeracion, subirUltimoNumero,
} from '../repositorios/numeraciones.ts';
import {
  actualizarTimbrado, contarNumeracionesDeTimbrado, eliminarTimbrado, insertarTimbrado, listarTimbrados, obtenerTimbrado,
} from '../repositorios/timbrados.ts';
import { aInfoCertificado, certificadoVigente } from './certificados.ts';
import { listarNumeraciones } from './numeracion.ts';

type Ip = string | null;

// --- Lectura ---

/** Hay una numeración de factura que se puede usar: activa, con timbrado vigente y con establecimiento y punto activos. */
function hayNumeracionDeFactura(
  numeraciones: NumeracionEstado[],
  ambiente: Ambiente,
  estabs: Array<{ codigo: string; activo: boolean }>,
  puntos: PuntoApi[],
): boolean {
  return numeraciones.some((n) =>
    n.ambiente === ambiente && n.tipoDocumento === 1 && n.activo && n.vigente &&
    estabs.some((e) => e.codigo === n.establecimiento && e.activo) &&
    puntos.find((p) => p.establecimiento === n.establecimiento && p.codigo === n.punto)?.activo === true);
}

export async function obtenerConfiguracionCompleta(): Promise<ConfiguracionCompleta> {
  const ahora = new Date();
  const hoy = ahoraParaguay(ahora).slice(0, 10);
  const [emisor, actividades, estabs, puntos, timbrados, cscs, certs, cfg, hayLogo, numeracionesTest, numeracionesProd] =
    await Promise.all([
      obtenerEmisor(pool),
      listarActividades(pool),
      listarEstablecimientos(pool, { soloActivos: false }),
      listarPuntos(pool),
      listarTimbrados(pool),
      listarCscSinValor(pool),
      listarCertificados(pool),
      leerTodaConfig(),
      existeArchivo(pool, 'logo'),
      listarNumeraciones('test'),
      listarNumeraciones('prod'),
    ]);
  const numeraciones = [...numeracionesTest, ...numeracionesProd];

  const establecimientos: EstablecimientoApi[] = estabs.map((e) => ({
    ...e,
    ciudadDescripcion: ubicacionDeCiudad(e.ciudad)?.descripcion ?? '',
    puntos: puntos.filter((p) => p.establecimiento === e.codigo),
  }));

  const csc: ConfiguracionCompleta['csc'] = { test: { configurado: false, idCsc: null }, prod: { configurado: false, idCsc: null } };
  for (const f of cscs) csc[f.ambiente] = { configurado: true, idCsc: f.idCsc };

  const certificados: InfoCertificado[] = certs.map((c) => aInfoCertificado(c, emisor, ahora));

  // Lo que falta para emitir en el ambiente actual, en el orden en que el asistente lo pide.
  const ambiente: Ambiente = cfg['sifen.ambiente'];
  const faltantes: string[] = [];
  if (emisor === null) faltantes.push('emisor');
  if (actividades.length === 0) faltantes.push('actividades');
  if (!estabs.some((e) => e.activo && puntos.some((p) => p.establecimiento === e.codigo && p.activo))) {
    faltantes.push('establecimiento');
  }
  const vigente = (t: { activo: boolean; fechaInicio: string; fechaFin: string | null }): boolean =>
    t.activo && t.fechaInicio <= hoy && (t.fechaFin === null || t.fechaFin >= hoy);
  if (!timbrados.some((t) => t.ambiente === ambiente && vigente(t))) faltantes.push('timbrado');
  if (!hayNumeracionDeFactura(numeraciones, ambiente, estabs, puntos)) faltantes.push('numeracion');
  if (ambiente === 'prod' && !cscDeProduccionCompleto(timbrados, numeraciones, csc.prod.configurado)) faltantes.push('csc');
  const activo = certs.find((c) => c.activo);
  if (activo === undefined || !certificadoVigente(activo, ahora)) faltantes.push('certificado');

  return {
    emisor: emisor === null ? null : {
      ruc: `${emisor.ruc}-${emisor.dv}`,
      razonSocial: emisor.razonSocial,
      nombreFantasia: emisor.nombreFantasia,
      tipoContribuyente: emisor.tipoContribuyente === 1 ? 1 : 2,
      tipoRegimen: emisor.tipoRegimen,
    },
    actividades,
    establecimientos,
    timbrados,
    numeraciones,
    csc,
    timbradoPruebas: {
      numero: emisor === null ? null : numeroTimbradoDePruebas(emisor.ruc),
      idCsc: CSC_GENERICO_PRUEBAS.idCsc,
    },
    certificados,
    sifen: { ambiente, modoEnvio: cfg['sifen.modoEnvio'], simulado: env.sifenSimulado },
    emision: {
      establecimientoPorDefecto: cfg['emision.establecimientoPorDefecto'],
      puntoPorDefecto: cfg['emision.puntoPorDefecto'],
      tipoTransaccion: cfg['emision.tipoTransaccion'],
      presencia: cfg['emision.presencia'],
      unidadMedidaPorDefecto: cfg['emision.unidadMedidaPorDefecto'],
      redondeoSedeco: cfg['emision.redondeoSedeco'],
      plazoCreditoPorDefecto: cfg['emision.plazoCreditoPorDefecto'],
      esperaMaximaSegundos: cfg['envio.esperaMaximaSegundos'],
    },
    lotes: { intervaloSegundos: cfg['lotes.intervaloSegundos'] },
    kude: { formato: cfg['kude.formato'], logo: hayLogo },
    correo: {
      activo: cfg['correo.activo'],
      alAprobarse: cfg['correo.alAprobarse'],
      remitente: cfg['correo.remitente'],
      proveedorConfigurado: correoConfigurado(),
    },
    seguridad: {
      sesionHoras: cfg['seguridad.sesionHoras'],
      maxIntentosLogin: cfg['seguridad.maxIntentosLogin'],
      bloqueoMinutos: cfg['seguridad.bloqueoMinutos'],
    },
    faltantes,
  };
}

// --- Requisitos para pasar a producción ---

export interface EstadoProduccion {
  confirmado: boolean;
  simulado: boolean;
  certificado: { vigente: boolean; coincideConEmisor: boolean | null } | null;
  cscProd: boolean;
  numeracionProd: boolean;
}

/** Lo que falta para pasar a producción (§10.7), en este orden. Pura: el estado ya viene reunido. */
export function requisitosProduccion(e: EstadoProduccion): DetalleError[] {
  const faltas: DetalleError[] = [];
  if (!e.confirmado) faltas.push({ ruta: 'confirmarProduccion', mensaje: 'Confirmá el paso a producción' });
  if (e.simulado) faltas.push({ ruta: 'simulado', mensaje: 'Apagá SIFEN_SIMULADO en el .env' });
  if (e.certificado === null || !e.certificado.vigente) {
    faltas.push({ ruta: 'certificado', mensaje: 'Falta un certificado activo y vigente' });
  } else if (e.certificado.coincideConEmisor === false) {
    faltas.push({ ruta: 'certificado', mensaje: 'El certificado no corresponde al RUC del emisor' });
  }
  if (!e.cscProd) faltas.push({ ruta: 'csc', mensaje: 'Falta el CSC de producción de algún timbrado (cargalo en cada timbrado o como valor por defecto del ambiente)' });
  if (!e.numeracionProd) {
    faltas.push({ ruta: 'numeracion', mensaje: 'Falta una numeración de factura activa con un timbrado de producción vigente' });
  }
  return faltas;
}

/** Reúne el estado real (certificado, CSC y numeración de producción) con las mismas reglas que `faltantes`. */
export async function reunirEstadoProduccion(confirmado: boolean): Promise<EstadoProduccion> {
  const ahora = new Date();
  const [emisor, certs, cscs, timbrados, estabs, puntos, numeraciones] = await Promise.all([
    obtenerEmisor(pool),
    listarCertificados(pool),
    listarCscSinValor(pool),
    listarTimbrados(pool),
    listarEstablecimientos(pool, { soloActivos: false }),
    listarPuntos(pool),
    listarNumeraciones('prod'),
  ]);
  const activo = certs.find((c) => c.activo);
  const info = activo === undefined ? null : aInfoCertificado(activo, emisor, ahora);
  return {
    confirmado,
    simulado: env.sifenSimulado,
    certificado: activo === undefined || info === null
      ? null
      : { vigente: certificadoVigente(activo, ahora), coincideConEmisor: info.coincideConEmisor },
    cscProd: cscDeProduccionCompleto(timbrados, numeraciones, cscs.some((f) => f.ambiente === 'prod')),
    numeracionProd: hayNumeracionDeFactura(numeraciones, 'prod', estabs, puntos),
  };
}

// --- Apoyo de las escrituras ---

interface ErrorPg { code: string; constraint?: string; message: string }

export function esErrorPg(e: unknown, codigo?: string): e is ErrorPg {
  return typeof e === 'object' && e !== null && typeof (e as { code?: unknown }).code === 'string' &&
    (codigo === undefined || (e as { code: string }).code === codigo);
}

/** Respaldo de las verificaciones previas: una carrera o un caso no previsto llega de la base como un error de restricción. */
export function traducirErrorDeBase(e: unknown): unknown {
  if (e instanceof ErrorApi || !esErrorPg(e)) return e;
  if (e.code === '23505') return new ErrorApi('CONFLICTO', 'Ya existe un registro con esos datos');
  if (e.code === '23503') return new ErrorApi('CONFLICTO', 'El registro está relacionado con otros datos');
  if (e.code === '23514') {
    // Una restricción CHECK trae su nombre: el dato está fuera de rango. El disparador que impide bajar
    // `ultimo_numero` también usa 23514 pero sin nombre de restricción y con un mensaje que empieza con «numeración ».
    if (e.constraint !== undefined) return new ErrorApi('VALIDACION', 'Dato fuera de rango');
    if (e.message.startsWith('numeración ')) return new ErrorApi('CONFLICTO', e.message);
  }
  return e;
}

async function escribir(fn: (c: PoolClient) => Promise<void>): Promise<ConfiguracionCompleta> {
  try {
    await conTransaccion(fn);
  } catch (e) {
    throw traducirErrorDeBase(e);
  }
  // Nada de lo que se escribe aquí se guarda en una caché (la configuración con caché se escribe en otras tareas).
  return obtenerConfiguracionCompleta();
}

function auditar(
  c: PoolClient,
  accion: string,
  actor: Actor,
  ip: Ip,
  entidad: string,
  entidadId: string | number,
  detalle: unknown,
): Promise<void> {
  return registrarAuditoria({ accion, actor, entidad, entidadId, detalle, ip }, c);
}

/** Campos cuyo valor cambió, como `{ campo: { anterior, nuevo } }`. */
function diferencias<T extends Record<string, unknown>>(anterior: T, nuevo: T): Record<string, { anterior: unknown; nuevo: unknown }> {
  const r: Record<string, { anterior: unknown; nuevo: unknown }> = {};
  for (const campo of Object.keys(nuevo)) {
    if (anterior[campo] !== nuevo[campo]) r[campo] = { anterior: anterior[campo], nuevo: nuevo[campo] };
  }
  return r;
}

// --- Emisor ---

export async function cambiarEmisor(d: DatosEmisor, actor: Actor, ip: Ip): Promise<ConfiguracionCompleta> {
  const ruc = normalizarRuc(d.ruc);
  return escribir(async (c) => {
    // La fila del emisor va primero: la escritura la bloquea y dos PUT simultáneos se turnan.
    await guardarEmisor(c, {
      ruc: ruc.numero, dv: ruc.dv, razonSocial: d.razonSocial, nombreFantasia: d.nombreFantasia,
      tipoContribuyente: d.tipoContribuyente, tipoRegimen: d.tipoRegimen,
    }, actor.usuarioId);
    await reemplazarActividades(c, d.actividades);
    await auditar(c, 'emisor.cambiar', actor, ip, 'emisor', 1, {
      ruc: ruc.ruc, razonSocial: d.razonSocial, actividades: d.actividades.map((a) => a.codigo),
    });
  });
}

// --- Establecimientos y puntos ---

type NuevoEstablecimiento = z.infer<typeof esquemaEstablecimientoNuevo>;
type EditarEstablecimiento = z.infer<typeof esquemaEstablecimientoEditar> & { codigo: string };

function ubicacionDe(ciudad: number): { departamento: number; distrito: number } {
  const u = ubicacionDeCiudad(ciudad);
  if (u === null) throw new ErrorApi('VALIDACION', 'Ciudad inexistente', [{ ruta: 'ciudad', mensaje: 'Ciudad inexistente' }]);
  return { departamento: u.departamento, distrito: u.distrito };
}

export async function crearEstablecimiento(d: NuevoEstablecimiento, actor: Actor, ip: Ip): Promise<ConfiguracionCompleta> {
  const { codigo, ...datos } = d;
  const ubicacion = ubicacionDe(d.ciudad);
  return escribir(async (c) => {
    try {
      await insertarEstablecimiento(c, codigo, { ...datos, ...ubicacion });
    } catch (e) {
      if (esErrorPg(e, '23505')) throw new ErrorApi('CONFLICTO', `Ya existe el establecimiento ${codigo}`);
      throw e;
    }
    await auditar(c, 'establecimiento.crear', actor, ip, 'establecimiento', codigo, {
      codigo, denominacion: datos.denominacion, ciudad: datos.ciudad,
    });
  });
}

export async function editarEstablecimiento(d: EditarEstablecimiento, actor: Actor, ip: Ip): Promise<ConfiguracionCompleta> {
  const { codigo, ...datos } = d;
  const ubicacion = ubicacionDe(d.ciudad);
  return escribir(async (c) => {
    const actual = await obtenerEstablecimiento(c, codigo);
    if (actual === null) throw new ErrorApi('NO_ENCONTRADO', `No existe el establecimiento ${codigo}`);
    const cambios = diferencias(
      {
        denominacion: actual.denominacion, direccion: actual.direccion, numeroCasa: actual.numeroCasa,
        complementoDireccion1: actual.complementoDireccion1, complementoDireccion2: actual.complementoDireccion2,
        ciudad: actual.ciudad, telefono: actual.telefono, email: actual.email, activo: actual.activo,
      },
      { ...datos },
    );
    if (Object.keys(cambios).length === 0) return;
    await actualizarEstablecimiento(c, codigo, { ...datos, ...ubicacion });
    await auditar(c, 'establecimiento.editar', actor, ip, 'establecimiento', codigo, { codigo, cambios });
  });
}

export async function eliminarEstablecimiento(d: { codigo: string }, actor: Actor, ip: Ip): Promise<ConfiguracionCompleta> {
  return escribir(async (c) => {
    if (await obtenerEstablecimiento(c, d.codigo) === null) {
      throw new ErrorApi('NO_ENCONTRADO', `No existe el establecimiento ${d.codigo}`);
    }
    const uso = await contarUsoDeEstablecimiento(c, d.codigo);
    if (uso.numeraciones > 0 || uso.documentos > 0) {
      throw new ErrorApi('CONFLICTO', 'El establecimiento tiene numeraciones o documentos: desactivalo en lugar de borrarlo');
    }
    await eliminarEstablecimientoConPuntos(c, d.codigo);
    await auditar(c, 'establecimiento.eliminar', actor, ip, 'establecimiento', d.codigo, { codigo: d.codigo });
  });
}

export async function crearPunto(
  d: z.infer<typeof esquemaPuntoNuevo> & { establecimiento: string },
  actor: Actor,
  ip: Ip,
): Promise<ConfiguracionCompleta> {
  return escribir(async (c) => {
    if (await obtenerEstablecimiento(c, d.establecimiento) === null) {
      throw new ErrorApi('NO_ENCONTRADO', `No existe el establecimiento ${d.establecimiento}`);
    }
    try {
      await insertarPunto(c, d);
    } catch (e) {
      if (esErrorPg(e, '23505')) throw new ErrorApi('CONFLICTO', `Ya existe el punto ${d.codigo} en el establecimiento ${d.establecimiento}`);
      throw e;
    }
    await auditar(c, 'punto.crear', actor, ip, 'punto', `${d.establecimiento}/${d.codigo}`, {
      establecimiento: d.establecimiento, codigo: d.codigo, descripcion: d.descripcion,
    });
  });
}

export async function editarPunto(
  d: z.infer<typeof esquemaPuntoEditar> & { establecimiento: string; codigo: string },
  actor: Actor,
  ip: Ip,
): Promise<ConfiguracionCompleta> {
  return escribir(async (c) => {
    const actual = await obtenerPunto(c, d.establecimiento, d.codigo);
    if (actual === null) throw new ErrorApi('NO_ENCONTRADO', `No existe el punto ${d.codigo} del establecimiento ${d.establecimiento}`);
    const cambios = diferencias(
      { descripcion: actual.descripcion, activo: actual.activo },
      { descripcion: d.descripcion, activo: d.activo },
    );
    if (Object.keys(cambios).length === 0) return;
    await actualizarPunto(c, d.establecimiento, d.codigo, d);
    await auditar(c, 'punto.editar', actor, ip, 'punto', `${d.establecimiento}/${d.codigo}`, {
      establecimiento: d.establecimiento, codigo: d.codigo, cambios,
    });
  });
}

export async function eliminarPuntoDeExpedicion(
  d: { establecimiento: string; codigo: string },
  actor: Actor,
  ip: Ip,
): Promise<ConfiguracionCompleta> {
  return escribir(async (c) => {
    if (await obtenerPunto(c, d.establecimiento, d.codigo) === null) {
      throw new ErrorApi('NO_ENCONTRADO', `No existe el punto ${d.codigo} del establecimiento ${d.establecimiento}`);
    }
    const uso = await contarUsoDeEstablecimiento(c, d.establecimiento, d.codigo);
    if (uso.numeraciones > 0) {
      throw new ErrorApi('CONFLICTO', 'El punto tiene numeraciones: desactivalo en lugar de borrarlo');
    }
    await eliminarPunto(c, d.establecimiento, d.codigo);
    await auditar(c, 'punto.eliminar', actor, ip, 'punto', `${d.establecimiento}/${d.codigo}`, {
      establecimiento: d.establecimiento, codigo: d.codigo,
    });
  });
}

// --- Timbrados ---

export async function crearTimbrado(d: z.infer<typeof esquemaTimbradoNuevo>, actor: Actor, ip: Ip): Promise<ConfiguracionCompleta> {
  return escribir(async (c) => {
    // En test el número del timbrado es el RUC del emisor con ceros a la izquierda hasta 8 dígitos.
    if (d.ambiente === 'test') {
      const emisor = await obtenerEmisor(c);
      if (emisor === null) {
        const mensaje = 'Configurá primero el emisor: el número del timbrado de pruebas se deriva de su RUC';
        throw new ErrorApi('VALIDACION', mensaje, [{ ruta: 'numero', mensaje }]);
      }
      const esperado = numeroTimbradoDePruebas(emisor.ruc);
      if (d.numero !== esperado) {
        const mensaje = `En ambiente de pruebas el número del timbrado debe ser el RUC del emisor con ceros a la izquierda hasta 8 dígitos (${esperado})`;
        throw new ErrorApi('VALIDACION', mensaje, [{ ruta: 'numero', mensaje }]);
      }
    }
    let creado;
    try {
      creado = await insertarTimbrado(c, d);
    } catch (e) {
      if (esErrorPg(e, '23505')) throw new ErrorApi('CONFLICTO', `Ya existe el timbrado ${d.numero} en ambiente ${d.ambiente}`);
      throw e;
    }
    await auditar(c, 'timbrado.crear', actor, ip, 'timbrado', creado.id, {
      numero: d.numero, ambiente: d.ambiente, fechaInicio: d.fechaInicio, fechaFin: d.fechaFin,
    });
  });
}

export async function editarTimbrado(
  d: z.infer<typeof esquemaTimbradoEditar> & { id: number },
  actor: Actor,
  ip: Ip,
): Promise<ConfiguracionCompleta> {
  const { id, ...datos } = d;
  return escribir(async (c) => {
    const actual = await obtenerTimbrado(c, id, true);
    if (actual === null) throw new ErrorApi('NO_ENCONTRADO', 'No existe el timbrado');
    const cambios = diferencias(
      { fechaInicio: actual.fechaInicio, fechaFin: actual.fechaFin, activo: actual.activo, observacion: actual.observacion },
      { ...datos },
    );
    if (Object.keys(cambios).length === 0) return;
    await actualizarTimbrado(c, id, datos);
    await auditar(c, 'timbrado.editar', actor, ip, 'timbrado', id, { numero: actual.numero, ambiente: actual.ambiente, cambios });
  });
}

export async function eliminarTimbradoPorId(d: { id: number }, actor: Actor, ip: Ip): Promise<ConfiguracionCompleta> {
  return escribir(async (c) => {
    const actual = await obtenerTimbrado(c, d.id, true);
    if (actual === null) throw new ErrorApi('NO_ENCONTRADO', 'No existe el timbrado');
    if (await contarNumeracionesDeTimbrado(c, d.id) > 0) {
      throw new ErrorApi('CONFLICTO', 'El timbrado tiene numeraciones: desactivalo en lugar de borrarlo');
    }
    await eliminarTimbrado(c, d.id);
    await auditar(c, 'timbrado.eliminar', actor, ip, 'timbrado', d.id, { numero: actual.numero, ambiente: actual.ambiente });
  });
}

// --- Numeraciones ---

export async function crearNumeracion(d: z.infer<typeof esquemaNumeracionNueva>, actor: Actor, ip: Ip): Promise<ConfiguracionCompleta> {
  return escribir(async (c) => {
    if (await obtenerTimbrado(c, d.timbradoId) === null) {
      throw new ErrorApi('VALIDACION', 'No existe el timbrado', [{ ruta: 'timbradoId', mensaje: 'No existe el timbrado' }]);
    }
    if (await obtenerPunto(c, d.establecimiento, d.punto) === null) {
      const mensaje = `No existe el punto ${d.punto} del establecimiento ${d.establecimiento}`;
      throw new ErrorApi('VALIDACION', mensaje, [{ ruta: 'punto', mensaje }]);
    }
    let id: number;
    try {
      id = await insertarNumeracion(c, { ...d, ultimoNumero: d.ultimoNumero ?? 0 });
    } catch (e) {
      if (esErrorPg(e, '23505')) {
        throw new ErrorApi('CONFLICTO', 'Ya existe una numeración para ese timbrado, tipo de documento, establecimiento y punto');
      }
      throw e;
    }
    await auditar(c, 'numeracion.crear', actor, ip, 'numeracion', id, {
      timbradoId: d.timbradoId, tipoDocumento: d.tipoDocumento, establecimiento: d.establecimiento, punto: d.punto,
      ultimoNumero: d.ultimoNumero ?? 0,
    });
  });
}

export async function editarNumeracion(
  d: z.infer<typeof esquemaNumeracionEditar> & { id: number },
  actor: Actor,
  ip: Ip,
): Promise<ConfiguracionCompleta> {
  return escribir(async (c) => {
    const actual = await bloquearNumeracion(c, d.id);
    if (actual === null) throw new ErrorApi('NO_ENCONTRADO', 'No existe la numeración');
    const cambios: Record<string, { anterior: unknown; nuevo: unknown }> = {};
    if (d.ultimoNumero !== undefined) {
      // El UPDATE condicional nunca baja el número; si no toca ninguna fila, el pedido era menor que el actual.
      if (!await subirUltimoNumero(c, d.id, d.ultimoNumero)) {
        throw new ErrorApi('CONFLICTO', 'El último número solo puede subir');
      }
      if (d.ultimoNumero !== actual.ultimoNumero) cambios['ultimoNumero'] = { anterior: actual.ultimoNumero, nuevo: d.ultimoNumero };
    }
    if (d.activo !== undefined && d.activo !== actual.activo) {
      await fijarActivoNumeracion(c, d.id, d.activo);
      cambios['activo'] = { anterior: actual.activo, nuevo: d.activo };
    }
    if (Object.keys(cambios).length === 0) return;
    await auditar(c, 'numeracion.editar', actor, ip, 'numeracion', d.id, { cambios });
  });
}

export async function eliminarNumeracionPorId(d: { id: number }, actor: Actor, ip: Ip): Promise<ConfiguracionCompleta> {
  return escribir(async (c) => {
    if (await bloquearNumeracion(c, d.id) === null) throw new ErrorApi('NO_ENCONTRADO', 'No existe la numeración');
    const uso = await contarUsoDeNumeracion(c, d.id);
    if (uso.documentos > 0 || uso.eventos > 0) {
      throw new ErrorApi('CONFLICTO', 'La numeración tiene documentos o eventos: desactivala en lugar de borrarla');
    }
    await eliminarNumeracion(c, d.id);
    await auditar(c, 'numeracion.eliminar', actor, ip, 'numeracion', d.id, { id: d.id });
  });
}
