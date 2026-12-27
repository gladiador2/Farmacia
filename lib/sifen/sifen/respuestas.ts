// Analizadores puros de las respuestas de SIFEN (§13.1).
// No importan la base, el logger ni librerías SIFEN. Los objetos son de xml2js con explicitArray: false.
// Un valor ausente es siempre null.
import type { EstadoDocumento } from '../domain/contratos.ts';

export interface ContextoLlamada { documentoId?: number; loteId?: number; eventoId?: number; usuarioId?: number | null }
export interface ResultadoEnvioSincrono { estado: string | null; codigo: string | null; mensaje: string | null; cdc: string | null; crudo: unknown }
export interface ResultadoEnvioLote { codigo: string | null; mensaje: string | null; numeroLote: string | null; crudo: unknown }
export interface ResultadoConsultaLote {
  codigoLote: string | null; mensajeLote: string | null;
  documentos: Array<{ cdc: string | null; estado: string | null; codigo: string | null; mensaje: string | null }>;
  crudo: unknown;
}
export interface ResultadoConsultaCdc { codigo: string | null; mensaje: string | null; existe: boolean; estado: string | null; crudo: unknown }
export interface ResultadoConsultaRuc {
  codigo: string | null; mensaje: string | null; ruc: string | null; razonSocial: string | null;
  estado: string | null; facturadorElectronico: boolean | null; crudo: unknown;
}
export interface ResultadoEventoSifen { estado: string | null; codigo: string | null; mensaje: string | null; crudo: unknown }

type Objeto = Record<string, unknown>;

function esObjeto(v: unknown): v is Objeto {
  return typeof v === 'object' && v !== null && !Array.isArray(v);
}

function coincide(clave: string, nombre: string): boolean {
  return clave === nombre || clave.endsWith(`:${nombre}`);
}

/** Valores de los hijos directos con ese nombre (con o sin prefijo), aplanando arreglos. */
function hijos(nodo: unknown, nombre: string): unknown[] {
  if (!esObjeto(nodo)) return [];
  const salida: unknown[] = [];
  for (const [clave, valor] of Object.entries(nodo)) {
    if (!coincide(clave, nombre)) continue;
    if (Array.isArray(valor)) salida.push(...(valor as unknown[]));
    else salida.push(valor);
  }
  return salida;
}

/** Todos los valores con ese nombre en cualquier nivel, en orden de aparición. */
function buscarTodos(nodo: unknown, nombre: string, salida: unknown[] = []): unknown[] {
  if (Array.isArray(nodo)) {
    for (const x of nodo as unknown[]) buscarTodos(x, nombre, salida);
  } else if (esObjeto(nodo)) {
    for (const [clave, valor] of Object.entries(nodo)) {
      if (coincide(clave, nombre)) {
        if (Array.isArray(valor)) salida.push(...(valor as unknown[]));
        else salida.push(valor);
      } else {
        buscarTodos(valor, nombre, salida);
      }
    }
  }
  return salida;
}

/** Texto de un valor de xml2js (texto, número o { _: texto }); vacío es null. */
function texto(v: unknown): string | null {
  let t: string | null = null;
  if (typeof v === 'string') t = v;
  else if (typeof v === 'number' || typeof v === 'boolean' || typeof v === 'bigint') t = String(v);
  else if (esObjeto(v) && typeof v['_'] === 'string') t = v['_'];
  if (t === null) return null;
  const recortado = t.trim();
  return recortado === '' ? null : recortado;
}

function primerTexto(valores: unknown[]): string | null {
  for (const v of valores) {
    const t = texto(v);
    if (t !== null) return t;
  }
  return null;
}

function unir(valores: unknown[]): string | null {
  const partes: string[] = [];
  for (const v of valores) {
    const t = texto(v);
    if (t !== null) partes.push(t);
  }
  return partes.length === 0 ? null : partes.join('; ');
}

/** Código = primero de los gResProc; mensaje = unión de todos los dMsgRes. */
function codigoYMensaje(procesos: unknown[]): { codigo: string | null; mensaje: string | null } {
  return {
    codigo: primerTexto(procesos.flatMap((p) => hijos(p, 'dCodRes'))),
    mensaje: unir(procesos.flatMap((p) => hijos(p, 'dMsgRes'))),
  };
}

/** Texto de un SOAP Fault (faultstring, o Reason/Text de SOAP 1.2) en cualquier nivel. */
function textoDeFallo(crudo: unknown): string | null {
  return (
    primerTexto(buscarTodos(crudo, 'faultstring')) ??
    primerTexto(buscarTodos(buscarTodos(crudo, 'Reason'), 'Text')) ??
    primerTexto(buscarTodos(crudo, 'Reason'))
  );
}

export function analizarRecibe(crudo: unknown): Omit<ResultadoEnvioSincrono, 'crudo'> {
  const protocolo = buscarTodos(crudo, 'rProtDe')[0];
  if (protocolo === undefined) {
    // Sin rProtDe no hay documento: el `id` de la raíz lo agrega la librería y no es un CDC.
    return {
      estado: null,
      codigo: primerTexto(buscarTodos(crudo, 'dCodRes')),
      mensaje: unir(buscarTodos(crudo, 'dMsgRes')) ?? textoDeFallo(crudo),
      cdc: null,
    };
  }
  const { codigo, mensaje } = codigoYMensaje(hijos(protocolo, 'gResProc'));
  return {
    estado: primerTexto(hijos(protocolo, 'dEstRes')),
    codigo,
    mensaje,
    cdc: primerTexto(hijos(protocolo, 'id')),
  };
}

export function analizarRecibeLote(crudo: unknown): Omit<ResultadoEnvioLote, 'crudo'> {
  return {
    codigo: primerTexto(buscarTodos(crudo, 'dCodRes')),
    mensaje: unir(buscarTodos(crudo, 'dMsgRes')),
    numeroLote: primerTexto(buscarTodos(crudo, 'dProtConsLote')),
  };
}

export function analizarConsultaLote(crudo: unknown): Omit<ResultadoConsultaLote, 'crudo'> {
  return {
    codigoLote: primerTexto(buscarTodos(crudo, 'dCodResLot')),
    mensajeLote: unir(buscarTodos(crudo, 'dMsgResLot')),
    documentos: buscarTodos(crudo, 'gResProcLote').map((item) => {
      const { codigo, mensaje } = codigoYMensaje(hijos(item, 'gResProc'));
      return {
        cdc: primerTexto(hijos(item, 'id')),
        estado: primerTexto(hijos(item, 'dEstRes')),
        codigo,
        mensaje,
      };
    }),
  };
}

export function analizarConsultaCdc(crudo: unknown): Omit<ResultadoConsultaCdc, 'crudo'> {
  const codigo = primerTexto(buscarTodos(crudo, 'dCodRes'));
  return {
    codigo,
    mensaje: unir(buscarTodos(crudo, 'dMsgRes')),
    existe: codigo === '0422',
    estado: primerTexto(buscarTodos(crudo, 'dEstRes')),
  };
}

export function analizarConsultaRuc(crudo: unknown): Omit<ResultadoConsultaRuc, 'crudo'> {
  const marca = primerTexto(buscarTodos(crudo, 'dRUCFactElec'));
  return {
    codigo: primerTexto(buscarTodos(crudo, 'dCodRes')),
    mensaje: unir(buscarTodos(crudo, 'dMsgRes')),
    ruc: primerTexto(buscarTodos(crudo, 'dRUCCons')),
    razonSocial: primerTexto(buscarTodos(crudo, 'dRazCons')),
    estado: primerTexto(buscarTodos(crudo, 'dDesEstCons')) ?? primerTexto(buscarTodos(crudo, 'dCodEstCons')),
    facturadorElectronico: marca === 'S' ? true : marca === 'N' ? false : null,
  };
}

export function analizarEvento(crudo: unknown): Omit<ResultadoEventoSifen, 'crudo'> {
  const resultados = buscarTodos(crudo, 'gResProcEVe');
  const { codigo, mensaje } = codigoYMensaje(resultados.flatMap((r) => hijos(r, 'gResProc')));
  return {
    estado: primerTexto(resultados.flatMap((r) => hijos(r, 'dEstRes'))),
    codigo,
    mensaje,
  };
}

export function mapearEstadoDe(
  dEstRes: string | null,
): Extract<EstadoDocumento, 'aprobado' | 'aprobado_observacion' | 'rechazado'> | null {
  if (dEstRes === null) return null;
  const normal = dEstRes
    .normalize('NFD')
    .replace(/\p{Diacritic}/gu, '')
    .toLowerCase()
    .trim()
    .replace(/\s+/g, ' ');
  switch (normal) {
    case 'aprobado':
      return 'aprobado';
    case 'aprobado con observacion':
      return 'aprobado_observacion';
    case 'rechazado':
      return 'rechazado';
    default:
      return null;
  }
}
