import { z } from 'zod';
import type { ZodError } from 'zod';
import type { CodigoError, DetalleError } from './contratos.ts';

// Los mensajes de zod salen en español.
z.config(z.locales.es());

export const ESTADO_HTTP: Record<CodigoError, number> = {
  VALIDACION: 400,
  NO_AUTENTICADO: 401,
  SIN_PERMISO: 403,
  CAMBIO_CLAVE_REQUERIDO: 403,
  NO_ENCONTRADO: 404,
  CONFLICTO: 409,
  ESTADO_NO_PERMITE: 409,
  PLAZO_VENCIDO: 409,
  CUERPO_DEMASIADO_GRANDE: 413,
  VALIDACION_SIFEN: 422,
  DEMASIADAS_SOLICITUDES: 429,
  SIFEN_NO_DISPONIBLE: 502,
  CORREO_NO_DISPONIBLE: 502,
  CONFIGURACION_INCOMPLETA: 503,
  PARCHES_FALTANTES: 503,
  INTERNO: 500,
  ASISTENTE_NO_DISPONIBLE: 503,
  ASISTENTE_OCUPADO: 429,
  ASISTENTE_SIN_RESPUESTA: 422,
  ASISTENTE_CONSULTA_RECHAZADA: 422,
  ASISTENTE_TIEMPO_AGOTADO: 504,
};

export class ErrorApi extends Error {
  readonly codigo: CodigoError;
  readonly detalles: DetalleError[];
  readonly status: number;

  constructor(codigo: CodigoError, mensaje: string, detalles: DetalleError[] = []) {
    super(mensaje);
    this.name = 'ErrorApi';
    this.codigo = codigo;
    this.detalles = detalles;
    this.status = ESTADO_HTTP[codigo];
  }
}

function rutaATexto(ruta: ReadonlyArray<PropertyKey>): string {
  let texto = '';
  for (const parte of ruta) {
    if (typeof parte === 'number') texto += `[${parte}]`;
    else texto += texto === '' ? String(parte) : `.${String(parte)}`;
  }
  return texto;
}

export function detallesDeZod(error: ZodError): DetalleError[] {
  return error.issues.map((i) => ({ ruta: rutaATexto(i.path), mensaje: i.message }));
}

const MENSAJE_CARACTER_NULO = 'Contiene un carácter nulo (U+0000), que no está permitido';
/** Un cuerpo lleno de U+0000 no debe dar una respuesta enorme. */
const MAXIMO_DETALLES_NULO = 20;

interface NodoRecibido {
  valor: unknown;
  clave: PropertyKey | null;
  padre: NodoRecibido | null;
}

function rutaDeNodo(nodo: NodoRecibido): string {
  const partes: PropertyKey[] = [];
  for (let n: NodoRecibido | null = nodo; n !== null && n.clave !== null; n = n.padre) partes.push(n.clave);
  return rutaATexto(partes.reverse());
}

/**
 * Los textos y las claves con U+0000 de lo recibido (cuerpo o consulta), a cualquier profundidad y con la ruta
 * en el formato de los errores de zod: zod los acepta y PostgreSQL no (text da 22021 y jsonb 22P05).
 * Recorre con una pila propia y no con recursión, para que un JSON muy anidado no agote la pila de llamadas.
 */
export function detallesDeCaracterNulo(recibido: unknown): DetalleError[] {
  const detalles: DetalleError[] = [];
  const pendientes: NodoRecibido[] = [{ valor: recibido, clave: null, padre: null }];
  for (let nodo = pendientes.pop(); nodo !== undefined && detalles.length < MAXIMO_DETALLES_NULO; nodo = pendientes.pop()) {
    const { valor, clave } = nodo;
    if ((typeof clave === 'string' && clave.includes('\u0000')) || (typeof valor === 'string' && valor.includes('\u0000'))) {
      detalles.push({ ruta: rutaDeNodo(nodo), mensaje: MENSAJE_CARACTER_NULO });
    }
    // Los hijos van a la pila al revés para salir en el orden del documento.
    if (Array.isArray(valor)) {
      for (let i = valor.length - 1; i >= 0; i--) pendientes.push({ valor: valor[i] as unknown, clave: i, padre: nodo });
    } else if (typeof valor === 'object' && valor !== null) {
      const claves = Object.keys(valor);
      for (let i = claves.length - 1; i >= 0; i--) {
        const k = claves[i] as string;
        pendientes.push({ valor: (valor as Record<string, unknown>)[k], clave: k, padre: nodo });
      }
    }
  }
  return detalles;
}
