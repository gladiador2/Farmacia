// Formato de respuesta de la API (§10.1).
import { randomUUID } from 'node:crypto';
import type { NextFunction, Request, RequestHandler, Response } from '../http/express.ts';
import { ZodError } from 'zod';
import type { ZodType } from 'zod';
import type { CodigoError, DetalleError } from '../domain/contratos.ts';
import { ErrorApi, ESTADO_HTTP, detallesDeCaracterNulo, detallesDeZod } from '../domain/errores.ts';
import { ErrorComunicacionSifen } from '../sifen/cliente.ts';
import { logger } from '../utils/logger.ts';

export function responderOk<T>(res: Response, data: T, status = 200): void {
  res.status(status).json({ ok: true, data });
}

function responderError(res: Response, codigo: CodigoError, mensaje: string, detalles: DetalleError[] = []): void {
  res.status(ESTADO_HTTP[codigo]).json({ ok: false, error: { codigo, mensaje, detalles } });
}

function textoDeError(err: unknown, propiedad: 'type' | 'code'): string | undefined {
  if (typeof err === 'object' && err !== null && propiedad in err) {
    const valor = (err as Record<string, unknown>)[propiedad];
    return typeof valor === 'string' ? valor : undefined;
  }
  return undefined;
}

/** Códigos de PostgreSQL de un carácter que la base no acepta, como U+0000 en text (22021) o en jsonb (22P05). */
const CODIGOS_CARACTER_NO_PERMITIDO: ReadonlySet<string> = new Set(['22021', '22P05']);

export function manejarErrorV1(err: unknown, req: Request, res: Response, _next: NextFunction): void {
  if (err instanceof ErrorApi) {
    responderError(res, err.codigo, err.message, err.detalles);
    return;
  }
  if (err instanceof ErrorComunicacionSifen) {
    responderError(res, 'SIFEN_NO_DISPONIBLE', `No se pudo comunicar con SIFEN: ${err.message}`);
    return;
  }
  if (err instanceof ZodError) {
    responderError(res, 'VALIDACION', 'Los datos enviados no son válidos', detallesDeZod(err));
    return;
  }
  const tipo = textoDeError(err, 'type');
  if (tipo === 'entity.parse.failed') {
    responderError(res, 'VALIDACION', 'El cuerpo no es JSON válido');
    return;
  }
  if (tipo === 'entity.too.large') {
    responderError(res, 'CUERPO_DEMASIADO_GRANDE', 'El cuerpo de la petición supera el tamaño permitido');
    return;
  }
  const codigoPg = textoDeError(err, 'code');
  if (codigoPg !== undefined && CODIGOS_CARACTER_NO_PERMITIDO.has(codigoPg)) {
    // Respaldo de validarCuerpo y validarConsulta: es un dato del cliente, no una falla del servidor.
    logger.warn('La base rechazó un dato con un carácter no permitido', {
      metodo: req.method,
      ruta: req.originalUrl.split('?')[0],
      codigo: codigoPg,
    });
    responderError(res, 'VALIDACION', 'Un dato contiene un carácter que no está permitido');
    return;
  }
  const idError = randomUUID();
  logger.error('Error interno no controlado', {
    idError,
    metodo: req.method,
    ruta: req.originalUrl.split('?')[0],
    mensaje: err instanceof Error ? err.message : String(err),
    stack: err instanceof Error ? err.stack : undefined,
  });
  res.status(ESTADO_HTTP.INTERNO).json({
    ok: false,
    error: {
      codigo: 'INTERNO',
      mensaje: `Error interno. Informá este código al soporte: ${idError}`,
      detalles: [],
      idError,
    },
  });
}

/** Un U+0000 en lo recibido se rechaza antes de zod, que lo acepta: la base no lo guarda. */
function errorDeCaracterNulo(recibido: unknown): ErrorApi | null {
  const detalles = detallesDeCaracterNulo(recibido);
  return detalles.length === 0 ? null : new ErrorApi('VALIDACION', 'Los datos enviados no son válidos', detalles);
}

/** Valida req.body con el esquema y deja el resultado parseado en req.body. */
export function validarCuerpo<T>(esquema: ZodType<T>): RequestHandler {
  return (req, _res, next) => {
    const nulo = errorDeCaracterNulo(req.body);
    if (nulo !== null) {
      next(nulo);
      return;
    }
    const r = esquema.safeParse(req.body);
    if (!r.success) {
      next(r.error);
      return;
    }
    req.body = r.data;
    next();
  };
}

/** Valida req.query con el esquema y deja el resultado en res.locals.consulta. */
export function validarConsulta<T>(esquema: ZodType<T>): RequestHandler {
  return (req, res, next) => {
    const nulo = errorDeCaracterNulo(req.query);
    if (nulo !== null) {
      next(nulo);
      return;
    }
    const r = esquema.safeParse(req.query);
    if (!r.success) {
      next(r.error);
      return;
    }
    res.locals['consulta'] = r.data;
    next();
  };
}

/** Lee un parámetro de ruta: entero entre 1 y 2147483647, solo con dígitos. */
export function idDeRuta(req: Request, nombre = 'id'): number {
  const valor = req.params[nombre];
  if (typeof valor === 'string' && /^[0-9]{1,10}$/.test(valor)) {
    const n = Number(valor);
    if (n >= 1 && n <= 2147483647) return n;
  }
  throw new ErrorApi('VALIDACION', 'Los datos enviados no son válidos', [
    { ruta: nombre, mensaje: 'Debe ser un entero positivo' },
  ]);
}
