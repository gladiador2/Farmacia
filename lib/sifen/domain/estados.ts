// Estados de un documento (§6). La tabla de transiciones vive en la especificación; el código cambia
// el estado con cambiarEstado (repositorios/documentos.ts), que recibe los estados de origen permitidos.
import type { EstadoDocumento } from './contratos.ts';

export const ESTADOS_DOCUMENTO: readonly EstadoDocumento[] = [
  'pendiente', 'enviando', 'en_lote', 'aprobado', 'aprobado_observacion',
  'rechazado', 'cancelado', 'inutilizado', 'error',
];

export const ETIQUETAS_ESTADO: Record<EstadoDocumento, string> = {
  pendiente: 'Pendiente de envío',
  enviando: 'Enviando a SIFEN',
  en_lote: 'Lote en proceso en SIFEN',
  aprobado: 'Aprobado',
  aprobado_observacion: 'Aprobado con observación',
  rechazado: 'Rechazado',
  cancelado: 'Cancelado',
  inutilizado: 'Número inutilizado',
  error: 'Error',
};

/** aprobado, aprobado_observacion */
export function esAprobado(e: EstadoDocumento): boolean {
  return e === 'aprobado' || e === 'aprobado_observacion';
}

/** aprobado, aprobado_observacion, rechazado, cancelado, inutilizado */
export function esFinal(e: EstadoDocumento): boolean {
  return esAprobado(e) || e === 'rechazado' || e === 'cancelado' || e === 'inutilizado';
}

/** pendiente, enviando, en_lote */
export function estaEnCurso(e: EstadoDocumento): boolean {
  return e === 'pendiente' || e === 'enviando' || e === 'en_lote';
}

/** Todos menos rechazado e inutilizado (el número de un documento aprobado, cancelado o en curso no se puede inutilizar). */
export function ocupaNumero(e: EstadoDocumento): boolean {
  return e !== 'rechazado' && e !== 'inutilizado';
}

export const NOMBRES_TIPO_DOCUMENTO: Record<number, string> = {
  1: 'Factura electrónica',
  2: 'Factura electrónica de exportación',
  3: 'Factura electrónica de importación',
  4: 'Autofactura electrónica',
  5: 'Nota de crédito electrónica',
  6: 'Nota de débito electrónica',
  7: 'Nota de remisión electrónica',
};

export function nombreTipoDocumento(t: number): string {
  return NOMBRES_TIPO_DOCUMENTO[t] ?? 'Documento electrónico';
}
