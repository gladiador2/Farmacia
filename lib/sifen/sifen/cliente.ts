// Cliente SIFEN único (§13): límite de tiempo, análisis de respuestas, registro de llamadas y modo simulado.
import { parseStringPromise } from 'xml2js';
import { env } from '../config/env.ts';
import { leerConfig } from '../config/configuracion.ts';
import { ErrorApi } from '../domain/errores.ts';
import { registrarLlamada } from '../repositorios/llamadasSifen.ts';
import { logger } from '../utils/logger.ts';
import { getSetapiConfig } from './libConfig.ts';
import { cargarCredencialesSifen } from './credenciales.ts';
import { estadoParches } from './parches.ts';
import {
  analizarConsultaCdc,
  analizarConsultaLote,
  analizarConsultaRuc,
  analizarEvento,
  analizarRecibe,
  analizarRecibeLote,
} from './respuestas.ts';
import type {
  ContextoLlamada,
  ResultadoConsultaCdc,
  ResultadoConsultaLote,
  ResultadoConsultaRuc,
  ResultadoEnvioLote,
  ResultadoEnvioSincrono,
  ResultadoEventoSifen,
} from './respuestas.ts';
import { crearSetapiSimulado } from './simulador.ts';
import { estadoGlobal } from '../utils/global.ts';
import { instanciaPorDefecto } from '../utils/interop.ts';

export type {
  ContextoLlamada,
  ResultadoConsultaCdc,
  ResultadoConsultaLote,
  ResultadoConsultaRuc,
  ResultadoEnvioLote,
  ResultadoEnvioSincrono,
  ResultadoEventoSifen,
} from './respuestas.ts';

export interface ClienteSifen {
  recibe(id: number, xml: string, ctx: ContextoLlamada): Promise<ResultadoEnvioSincrono>;
  recibeLote(id: number, xmls: string[], ctx: ContextoLlamada): Promise<ResultadoEnvioLote>;
  consultaLote(id: number, numeroLote: string, ctx: ContextoLlamada): Promise<ResultadoConsultaLote>;
  consulta(id: number, cdc: string, ctx: ContextoLlamada): Promise<ResultadoConsultaCdc>;
  consultaRuc(id: number, ruc: string, ctx: ContextoLlamada): Promise<ResultadoConsultaRuc>;
  evento(id: number, xmlFirmado: string, ctx: ContextoLlamada): Promise<ResultadoEventoSifen>;
}

export class ErrorComunicacionSifen extends Error {
  readonly reintentable: boolean;
  constructor(mensaje: string, reintentable: boolean) {
    super(mensaje);
    this.name = 'ErrorComunicacionSifen';
    this.reintentable = reintentable;
  }
}

/** Configuración que recibe setapi: lo que acepta SetApiConfig más la señal de cancelación (§13.2). */
export interface ConfigSetapiMinimo {
  debug?: boolean;
  saveRequestFile?: string;
  timeout?: number;
  signal?: AbortSignal;
}

/** Los métodos de facturacionelectronicapy-setapi 1.0.38 con sus nombres y tipos reales. ADAPTADO para farmacia:
 *  `consultaLote` se declara `string | number` (la librería lo tipa `number` pero solo lo interpola como texto en el XML,
 *  y los números de lote reales tienen hasta 18 dígitos: hay que pasarlos como string para no perder precisión). */
export interface SetapiMinimo {
  recibe(id: number, xml: string, env: 'test' | 'prod', cert: string, clave: string, config?: ConfigSetapiMinimo): Promise<unknown>;
  recibeLote(id: number, xmls: string[], env: 'test' | 'prod', cert: string, clave: string, config?: ConfigSetapiMinimo): Promise<unknown>;
  consultaLote(id: number, numeroLote: string | number, env: 'test' | 'prod', cert: string, clave: string, config?: ConfigSetapiMinimo): Promise<unknown>;
  consulta(id: number, cdc: string, env: 'test' | 'prod', cert: string, clave: string, config?: ConfigSetapiMinimo): Promise<unknown>;
  consultaRUC(id: number, ruc: string, env: 'test' | 'prod', cert: string, clave: string, config?: ConfigSetapiMinimo): Promise<unknown>;
  evento(id: number, xml: string, env: 'test' | 'prod', cert: string, clave: string, config?: ConfigSetapiMinimo): Promise<unknown>;
}

export interface RegistroLlamada {
  operacion: 'recibe' | 'recibe_lote' | 'consulta_lote' | 'consulta_cdc' | 'consulta_ruc' | 'evento';
  ambiente: 'test' | 'prod';
  simulado: boolean;
  ctx: ContextoLlamada;
  resultado: 'respuesta' | 'error_comunicacion';
  codigoRespuesta: string | null;
  mensaje: string | null;
  respuesta: unknown;
  error: string | null;
  duracionMs: number;
}

interface CredencialesDeLlamada {
  ambiente: 'test' | 'prod';
  rutaCertificado: string;
  claveCertificado: string;
}

export interface DependenciasCliente {
  simulado: boolean;
  setapi?: SetapiMinimo;
  credenciales: () => Promise<CredencialesDeLlamada>;
  ambiente: () => Promise<'test' | 'prod'>;
  registrar: (r: RegistroLlamada) => Promise<void>;
  limiteMs: number;
}

const CODIGOS_RED = new Set(['ECONNRESET', 'ETIMEDOUT', 'ECONNREFUSED', 'ECONNABORTED', 'EAI_AGAIN', 'ENOTFOUND', 'EPIPE']);
const MENSAJES_RED = ['socket hang up', 'big-ip logout page', 'error de conexión con sifen'];

// H-4: con una respuesta HTTP de error cuyo cuerpo no es SOAP (p. ej. un 503 HTML del balanceador), setapi 1.0.38
// analiza el cuerpo con xml2js y rechaza con ese error, sin `statusCode`: el de sax ("<motivo>\nLine: n\nColumn: n\nChar: c")
// si el cuerpo no es XML válido, o un TypeError al leer 'env:Body' si es XML/HTML bien formado sin sobre SOAP.
const ERROR_SAX = /\nLine: \d+\nColumn: \d+\nChar: /;

function numeroDe(v: unknown): number | null {
  return typeof v === 'number' && Number.isFinite(v) ? v : null;
}

/** H-4: el error de setapi al analizar una respuesta que no es SOAP. Reintentar es seguro: el paso 4 concilia antes. */
function esRespuestaNoSoap(e: object, mensaje: string): boolean {
  return ERROR_SAX.test(mensaje) || (e instanceof TypeError && mensaje.includes("(reading 'env:Body')"));
}

/** Sin buscar números sueltos en el texto: un CDC que contiene "503" no es un 503 (F-18). */
export function esErrorReintentable(e: unknown): boolean {
  if (e instanceof ErrorComunicacionSifen) return e.reintentable;
  if (typeof e !== 'object' || e === null) return false;
  const o = e as Record<string, unknown>;
  if (typeof o['code'] === 'string' && CODIGOS_RED.has(o['code'])) return true;
  const respuesta = typeof o['response'] === 'object' && o['response'] !== null ? (o['response'] as Record<string, unknown>) : {};
  const estado = numeroDe(o['statusCode']) ?? numeroDe(o['status']) ?? numeroDe(respuesta['status']);
  if (estado !== null && (estado === 429 || (estado >= 500 && estado <= 599))) return true;
  const original = typeof o['message'] === 'string' ? o['message'] : '';
  if (esRespuestaNoSoap(e, original)) return true;
  const mensaje = original.toLowerCase();
  return MENSAJES_RED.some((m) => mensaje.includes(m));
}

/** Rechaza con un ErrorComunicacionSifen reintentable si la promesa no termina en `ms`. */
export async function conLimiteDeTiempo<T>(p: Promise<T>, ms: number): Promise<T> {
  let temporizador: NodeJS.Timeout | undefined;
  const limite = new Promise<never>((_resolver, rechazar) => {
    temporizador = setTimeout(() => {
      rechazar(new ErrorComunicacionSifen(`SIFEN no respondió en ${ms} ms`, true));
    }, ms);
  });
  try {
    return await Promise.race([p, limite]);
  } finally {
    clearTimeout(temporizador);
  }
}

// ADAPTADO para farmacia: estado en globalThis (utils/global.ts); Next.js puede cargar este módulo dos veces.
const estadoIds = estadoGlobal('idsSifen', (): { ultimo: number } => ({ ultimo: 0 }));
/** Entero creciente de 12 dígitos para las consultas (decenas de milisegundos desde 1970). */
export function idSolicitud(): number {
  estadoIds.ultimo = Math.max(Math.floor(Date.now() / 10), estadoIds.ultimo + 1);
  return estadoIds.ultimo;
}

async function aObjeto(respuesta: unknown): Promise<unknown> {
  if (typeof respuesta !== 'string') return respuesta;
  return parseStringPromise(respuesta, { explicitArray: false });
}

export function crearClienteSifen(deps: DependenciasCliente): ClienteSifen {
  const setapi: SetapiMinimo | undefined = deps.simulado ? crearSetapiSimulado() : deps.setapi;

  async function ejecutar<R extends { crudo: unknown }>(
    operacion: RegistroLlamada['operacion'],
    ctx: ContextoLlamada,
    llamar: (s: SetapiMinimo, c: CredencialesDeLlamada, cfg: ConfigSetapiMinimo) => Promise<unknown>,
    analizar: (crudo: unknown) => Omit<R, 'crudo'>,
    resumen: (a: Omit<R, 'crudo'>) => { codigo: string | null; mensaje: string | null },
  ): Promise<R> {
    const parches = estadoParches();
    if (!parches.ok) {
      throw new ErrorApi('PARCHES_FALTANTES', 'Faltan cambios obligatorios en las librerías de SIFEN.', [
        { ruta: 'parches', mensaje: parches.faltantes.join('; ') },
      ]);
    }
    if (setapi === undefined) throw new Error('crearClienteSifen: falta setapi cuando no es simulado');
    const credenciales: CredencialesDeLlamada = deps.simulado
      ? { ambiente: await deps.ambiente(), rutaCertificado: '', claveCertificado: '' }
      : await deps.credenciales();

    const base = { operacion, ambiente: credenciales.ambiente, simulado: deps.simulado, ctx };
    const inicio = Date.now();
    const registrar = async (r: Omit<RegistroLlamada, keyof typeof base | 'duracionMs'>): Promise<void> => {
      try {
        await deps.registrar({ ...base, ...r, duracionMs: Date.now() - inicio });
      } catch (e) {
        logger.error('No se pudo registrar la llamada a SIFEN', { operacion, error: e instanceof Error ? e.message : String(e) });
      }
    };

    // Una señal por llamada: al agotarse el límite propio se aborta, para que setapi corte la petición pendiente (§13.2).
    const controlador = new AbortController();
    let crudo: unknown;
    let analizado: Omit<R, 'crudo'>;
    try {
      crudo = await aObjeto(await conLimiteDeTiempo(llamar(setapi, credenciales, getSetapiConfig(controlador.signal)), deps.limiteMs));
      analizado = analizar(crudo);
    } catch (e) {
      controlador.abort();
      const error = e instanceof ErrorComunicacionSifen
        ? e
        : new ErrorComunicacionSifen(e instanceof Error ? e.message : String(e), esErrorReintentable(e));
      await registrar({ resultado: 'error_comunicacion', codigoRespuesta: null, mensaje: null, respuesta: null, error: error.message });
      throw error;
    }
    const { codigo, mensaje } = resumen(analizado);
    await registrar({ resultado: 'respuesta', codigoRespuesta: codigo, mensaje, respuesta: crudo, error: null });
    return { ...analizado, crudo } as R;
  }

  const comun = (a: { codigo: string | null; mensaje: string | null }): { codigo: string | null; mensaje: string | null } => ({
    codigo: a.codigo,
    mensaje: a.mensaje,
  });

  return {
    recibe: (id, xml, ctx) =>
      ejecutar<ResultadoEnvioSincrono>('recibe', ctx, (s, c, cfg) => s.recibe(id, xml, c.ambiente, c.rutaCertificado, c.claveCertificado, cfg), analizarRecibe, comun),
    recibeLote: (id, xmls, ctx) =>
      ejecutar<ResultadoEnvioLote>('recibe_lote', ctx, (s, c, cfg) => s.recibeLote(id, xmls, c.ambiente, c.rutaCertificado, c.claveCertificado, cfg), analizarRecibeLote, comun),
    consultaLote: async (id, numeroLote, ctx) => {
      // ADAPTADO para farmacia: el número de lote de SIFEN tiene hasta 18 dígitos (p. ej. 503819256112786766), más de los
      // que un `number` representa sin perder precisión. La librería solo lo interpola como texto en el XML
      // (<dProtConsLote>…</dProtConsLote>), así que se pasa el string tal cual (como hace BackendApp). Antes se hacía
      // `Number(numeroLote)` y se rechazaban los no seguros: eso bloqueaba toda consulta de lote real.
      const numero = numeroLote.trim();
      if (!/^\d{1,30}$/.test(numero)) {
        throw new ErrorApi('VALIDACION', 'El número de lote debe ser numérico (hasta 30 dígitos).', [{ ruta: 'numeroLote', mensaje: 'Debe ser numérico.' }]);
      }
      return ejecutar<ResultadoConsultaLote>(
        'consulta_lote',
        ctx,
        (s, c, cfg) => s.consultaLote(id, numero, c.ambiente, c.rutaCertificado, c.claveCertificado, cfg),
        analizarConsultaLote,
        (a) => ({ codigo: a.codigoLote, mensaje: a.mensajeLote }),
      );
    },
    consulta: (id, cdc, ctx) =>
      ejecutar<ResultadoConsultaCdc>('consulta_cdc', ctx, (s, c, cfg) => s.consulta(id, cdc, c.ambiente, c.rutaCertificado, c.claveCertificado, cfg), analizarConsultaCdc, comun),
    consultaRuc: (id, ruc, ctx) =>
      ejecutar<ResultadoConsultaRuc>('consulta_ruc', ctx, (s, c, cfg) => s.consultaRUC(id, ruc, c.ambiente, c.rutaCertificado, c.claveCertificado, cfg), analizarConsultaRuc, comun),
    evento: (id, xmlFirmado, ctx) =>
      ejecutar<ResultadoEventoSifen>('evento', ctx, (s, c, cfg) => s.evento(id, xmlFirmado, c.ambiente, c.rutaCertificado, c.claveCertificado, cfg), analizarEvento, comun),
  };
}

async function cargarSetapi(): Promise<SetapiMinimo> {
  // ADAPTADO para farmacia: la instancia se toma con utils/interop.ts, que sirve en Node y en Next.js (F-16). `satisfies`
  // comprueba contra los tipos reales de la librería que `SetapiMinimo` sigue siendo compatible; si cambian, no compila.
  const modulo = await import('facturacionelectronicapy-setapi');
  const instancia = instanciaPorDefecto<typeof modulo.default>(modulo.default, 'recibe') satisfies SetapiMinimo;
  return instancia;
}

export async function obtenerClienteSifen(): Promise<ClienteSifen> {
  const ambiente = await leerConfig('sifen.ambiente');
  if (env.sifenSimulado && ambiente === 'prod') {
    throw new Error('SIFEN_SIMULADO no se permite con ambiente prod');
  }
  return crearClienteSifen({
    simulado: env.sifenSimulado,
    ...(env.sifenSimulado ? {} : { setapi: await cargarSetapi() }),
    credenciales: cargarCredencialesSifen,
    ambiente: () => leerConfig('sifen.ambiente'),
    registrar: registrarLlamada,
    limiteMs: env.sifenTimeoutMs + 30000,
  });
}
