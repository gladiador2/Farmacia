// Logger de la aplicación (§12.3): winston con rotación y redacción de secretos.
// ADAPTADO para farmacia: sin el registro de peticiones de Express, un solo logger por proceso y nunca falla al
// importarse (si el nivel de SIFEN_LOG_LEVEL es inválido usa 'info'; si no puede crear la carpeta, solo consola).
import fs from 'node:fs';
import winston from 'winston';
import { env } from '../config/env.ts';
import { DIR_LOGS } from '../config/paths.ts';
import { estadoGlobal } from './global.ts';

const PATRON_SECRETO = /clave|password|contrasena|csc|token|jwt|secret|authorization|cookie|archivobase64/i;
const OCULTO = '[oculto]';
const CICLO = '[ciclo]';

function redactarInterno(valor: unknown, ancestros: unknown[]): unknown {
  if (valor === null || typeof valor !== 'object') return valor;
  if (ancestros.includes(valor)) return CICLO;
  const nuevos = [...ancestros, valor];
  if (Array.isArray(valor)) return valor.map((v) => redactarInterno(v, nuevos));
  const origen: Record<string, unknown> =
    valor instanceof Error
      ? { name: valor.name, message: valor.message, stack: valor.stack, ...(valor as unknown as Record<string, unknown>) }
      : (valor as Record<string, unknown>);
  const salida: Record<string, unknown> = {};
  for (const [nombre, v] of Object.entries(origen)) {
    salida[nombre] = PATRON_SECRETO.test(nombre) ? OCULTO : redactarInterno(v, nuevos);
  }
  return salida;
}

/** Devuelve una copia con '[oculto]' en el valor de toda clave sensible. No modifica el original. */
export function redactar(valor: unknown): unknown {
  return redactarInterno(valor, []);
}

const CAMPOS_PROPIOS = new Set(['level', 'message', 'stack', 'timestamp']);

const redactarMeta = winston.format((info) => {
  for (const nombre of Object.keys(info)) {
    if (CAMPOS_PROPIOS.has(nombre)) continue;
    info[nombre] = PATRON_SECRETO.test(nombre) ? OCULTO : redactar(info[nombre]);
  }
  return info;
});

const SPLAT = Symbol.for('splat');

// Va antes de splat(): %o y %j meterían el objeto crudo, con sus secretos, dentro del mensaje.
// También convierte en texto un mensaje que no lo es (objeto, arreglo o Buffer).
const redactarArgumentos = winston.format((info) => {
  const extras = (info as unknown as Record<symbol, unknown>)[SPLAT];
  if (Array.isArray(extras)) {
    (info as unknown as Record<symbol, unknown>)[SPLAT] = extras.map((a: unknown) => redactar(a));
  }
  const m: unknown = info.message;
  if (Buffer.isBuffer(m)) info.message = `[Buffer ${m.length} bytes]`;
  else if (m !== null && typeof m === 'object') info.message = JSON.stringify(redactar(m));
  return info;
});

const formato = winston.format.combine(
  winston.format.errors({ stack: true }),
  redactarArgumentos(),
  winston.format.splat(),
  winston.format.timestamp(),
  redactarMeta(),
  winston.format.printf((info) => {
    const meta: Record<string, unknown> = {};
    for (const nombre of Object.keys(info)) {
      if (!CAMPOS_PROPIOS.has(nombre)) meta[nombre] = info[nombre];
    }
    const resto = Object.keys(meta).length > 0 ? ` ${JSON.stringify(meta)}` : '';
    const pila = typeof info['stack'] === 'string' ? `\n${info['stack']}` : '';
    return `${String(info['timestamp'])} ${info.level} ${String(info.message)}${resto}${pila}`;
  }),
);

const opcionesArchivo = { dirname: DIR_LOGS, maxsize: 10485760, maxFiles: 10, tailable: true };

function nivelDeLog(): 'error' | 'warn' | 'info' | 'debug' {
  try {
    return env.logLevel;
  } catch {
    return 'info';
  }
}

function crearLogger(): winston.Logger {
  const nivel = nivelDeLog();
  const transportes: winston.transport[] = [new winston.transports.Console()];
  try {
    fs.mkdirSync(DIR_LOGS, { recursive: true });
    transportes.push(
      new winston.transports.File({ ...opcionesArchivo, filename: 'app.log', level: nivel }),
      new winston.transports.File({ ...opcionesArchivo, filename: 'error.log', level: 'error' }),
    );
  } catch {
    // Sin carpeta de logs (disco de solo lectura, permisos): queda la consola.
  }
  return winston.createLogger({ level: nivel, format: formato, transports: transportes });
}

export const logger: winston.Logger = estadoGlobal('logger', () => ({ logger: crearLogger() })).logger;
