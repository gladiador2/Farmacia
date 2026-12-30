// ADAPTADO para farmacia (original: BackendApp src/config/env.ts).
// Variables de entorno del módulo SIFEN. A diferencia de BackendApp se leen la primera vez que se usan, no al importar:
// así `next build` y las pantallas del POS que no tocan SIFEN funcionan aunque falte alguna. Los mensajes nombran la
// variable y nunca su valor.
//
// Nombres distintos de BackendApp: CLAVE_CIFRADO -> SIFEN_CLAVE_CIFRADO, DATA_DIR -> SIFEN_DATA_DIR,
// LOG_DIR -> SIFEN_LOG_DIR, LOG_LEVEL -> SIFEN_LOG_LEVEL. La base de datos es la de DATABASE_URL (ver db/pool.ts).
// No existen PORT, HOST, JWT_SECRET, AUTH_MODE ni las del asistente: el servidor, la sesión y los permisos son los del POS.
import { ErrorApi } from '../domain/errores.ts';

/** Variable de entorno faltante o inválida: la API responde 503 CONFIGURACION_INCOMPLETA con este mensaje. */
export class ErrorEnv extends ErrorApi {
  constructor(mensaje: string) {
    super('CONFIGURACION_INCOMPLETA', mensaje);
    this.name = 'ErrorEnv';
  }
}

export interface Env {
  /** Clave AES-256 que cifra en la base el CSC y la clave del certificado (secreto). */
  claveCifrado: Buffer;
  logLevel: 'error' | 'warn' | 'info' | 'debug';
  dataDir: string | null;
  logDir: string | null;
  resendApiKey: string | null;
  resendFrom: string | null;
  sifenSimulado: boolean;
  sifenSimuladoResultado: 'aprobado' | 'rechazado' | 'error_red' | 'lote_en_proceso';
  sifenTimeoutMs: number;
  sifenMaxReintentos: number;
  sifenReintentoBaseMs: number;
  sifenReintentoMaxMs: number;
  sifenTrabajadores: number;
}

type EnvSinClave = Omit<Env, 'claveCifrado'>;

const NIVELES_LOG = ['error', 'warn', 'info', 'debug'] as const;
const RESULTADOS = ['aprobado', 'rechazado', 'error_red', 'lote_en_proceso'] as const;
const BYTES_CLAVE = 32;

function lector(fuente: NodeJS.ProcessEnv): (nombre: string) => string | null {
  // Recorta y trata el vacío como ausente.
  return (nombre) => {
    const v = fuente[nombre]?.trim();
    return v === undefined || v === '' ? null : v;
  };
}

export function leerEnv(fuente: NodeJS.ProcessEnv): EnvSinClave {
  const crudo = lector(fuente);

  const entero = (nombre: string, min: number, max: number): number | null => {
    const v = crudo(nombre);
    if (v === null) return null;
    if (!/^\d+$/.test(v)) throw new ErrorEnv(`${nombre} debe ser un entero entre ${min} y ${max}.`);
    const n = Number(v);
    if (!Number.isSafeInteger(n) || n < min || n > max) {
      throw new ErrorEnv(`${nombre} debe ser un entero entre ${min} y ${max}.`);
    }
    return n;
  };

  const booleano = (nombre: string): boolean | null => {
    const v = crudo(nombre)?.toLowerCase();
    if (v === undefined) return null;
    if (v === 'true' || v === '1') return true;
    if (v === 'false' || v === '0') return false;
    throw new ErrorEnv(`${nombre} debe ser true, false, 1 o 0.`);
  };

  const opcion = <T extends string>(nombre: string, validas: readonly T[], porDefecto: T): T => {
    const v = crudo(nombre);
    if (v === null) return porDefecto;
    const hallada = validas.find((x) => x === v);
    if (hallada === undefined) throw new ErrorEnv(`${nombre} debe ser uno de: ${validas.join(', ')}.`);
    return hallada;
  };

  return {
    logLevel: opcion('SIFEN_LOG_LEVEL', NIVELES_LOG, 'info'),
    dataDir: crudo('SIFEN_DATA_DIR'),
    logDir: crudo('SIFEN_LOG_DIR'),
    resendApiKey: crudo('RESEND_API_KEY'),
    resendFrom: crudo('RESEND_FROM'),
    sifenSimulado: booleano('SIFEN_SIMULADO') ?? false,
    sifenSimuladoResultado: opcion('SIFEN_SIMULADO_RESULTADO', RESULTADOS, 'aprobado'),
    sifenTimeoutMs: entero('SIFEN_TIMEOUT_MS', 5000, 300000) ?? 90000,
    sifenMaxReintentos: entero('SIFEN_MAX_REINTENTOS', 1, 100) ?? 30,
    sifenReintentoBaseMs: entero('SIFEN_REINTENTO_BASE_MS', 100, 60000) ?? 2000,
    sifenReintentoMaxMs: entero('SIFEN_REINTENTO_MAX_MS', 1000, 3600000) ?? 300000,
    sifenTrabajadores: entero('SIFEN_TRABAJADORES', 1, 8) ?? 2,
  };
}

/** SIFEN_CLAVE_CIFRADO: base64 de exactamente 32 bytes. Solo se exige al cifrar o descifrar un secreto. */
export function leerClaveCifrado(fuente: NodeJS.ProcessEnv): Buffer {
  const base64 = lector(fuente)('SIFEN_CLAVE_CIFRADO');
  if (base64 === null) {
    throw new ErrorEnv(
      'Falta la variable de entorno SIFEN_CLAVE_CIFRADO (base64 de 32 bytes) en .env: sin ella no se pueden guardar ni leer el CSC y la clave del certificado.',
    );
  }
  const clave = Buffer.from(base64, 'base64');
  const esBase64 = /^[A-Za-z0-9+/]+={0,2}$/.test(base64) && base64.length % 4 === 0;
  if (!esBase64 || clave.length !== BYTES_CLAVE) {
    throw new ErrorEnv('SIFEN_CLAVE_CIFRADO debe ser base64 que decodifique a exactamente 32 bytes.');
  }
  return clave;
}

let variables: Readonly<EnvSinClave> | null = null;
let claveCifrado: Buffer | null = null;

/** Vuelve a leer las variables en el próximo acceso (lo usan las pruebas). */
export function olvidarEnv(): void {
  variables = null;
  claveCifrado = null;
}

/** Mismo uso que en BackendApp (`env.sifenSimulado`), pero cada valor se lee y valida al pedirlo. */
export const env: Readonly<Env> = new Proxy({} as Env, {
  get(_objetivo, propiedad) {
    if (propiedad === 'claveCifrado') {
      claveCifrado ??= leerClaveCifrado(process.env);
      return claveCifrado;
    }
    variables ??= Object.freeze(leerEnv(process.env));
    return Reflect.get(variables, propiedad);
  },
});
