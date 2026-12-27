// Catálogos de SIFEN (§10.9), tomados de las constantes de xmlgen. Es el único módulo que las importa.
import constantes from 'facturacionelectronicapy-xmlgen/dist/services/constants.service.js';
import type { ElementoCatalogo } from './contratos.ts';
import { ErrorApi } from './errores.ts';
import { objetoPorDefecto } from '../utils/interop.ts';

interface ConstantesXmlgen {
  departamentos: Array<{ codigo: number; descripcion: string }>;
  distritos: Array<{ codigo: number; descripcion: string; departamento: number }>;
  ciudades: Array<{ codigo: number; descripcion: string; distrito: number }>;
  paises: Array<{ codigo: string; descripcion: string }>;
  unidadesMedidas: Array<{ codigo: number; descripcion: string }>;
  notasCreditosMotivos: Array<{ codigo: number; descripcion: string }>;
  tiposDocumentosReceptor: Array<{ codigo: number; descripcion: string }>;
  tiposRegimenes: Array<{ codigo: number; descripcion: string }>;
  tiposTransacciones: Array<{ codigo: number; descripcion: string }>;
}

// ADAPTADO para farmacia: el objeto se toma con utils/interop.ts, que sirve en Node y en Next.js.
const xmlgen = objetoPorDefecto<ConstantesXmlgen>(constantes, 'departamentos');

export type NombreCatalogo =
  | 'departamentos' | 'distritos' | 'ciudades' | 'paises' | 'unidades-medida' | 'motivos-nota-credito'
  | 'tipos-documento-identidad' | 'tipos-regimen' | 'tipos-transaccion' | 'formas-pago';

export const NOMBRES_CATALOGO: readonly NombreCatalogo[] = [
  'departamentos', 'distritos', 'ciudades', 'paises', 'unidades-medida', 'motivos-nota-credito',
  'tipos-documento-identidad', 'tipos-regimen', 'tipos-transaccion', 'formas-pago',
];

/** Nombres de las formas de pago del contrato (§8.3). */
export const TIPOS_PAGO = [
  'efectivo', 'cheque', 'tarjeta_credito', 'tarjeta_debito', 'transferencia', 'giro', 'billetera', 'pago_electronico', 'otro',
] as const;
export type TipoPago = (typeof TIPOS_PAGO)[number];

const DESCRIPCION_PAGO: Record<TipoPago, string> = {
  efectivo: 'Efectivo',
  cheque: 'Cheque',
  tarjeta_credito: 'Tarjeta de crédito',
  tarjeta_debito: 'Tarjeta de débito',
  transferencia: 'Transferencia',
  giro: 'Giro',
  billetera: 'Billetera electrónica',
  pago_electronico: 'Pago electrónico',
  otro: 'Otro',
};

const MAXIMO_BUSQUEDA = 100;
const INNOMINADO = 5;

export interface FiltroCatalogo { departamento?: number | undefined; distrito?: number | undefined; q?: string | undefined }

function limpiar(lista: ReadonlyArray<{ codigo: string | number; descripcion: string }>): ElementoCatalogo[] {
  return lista.map((e) => ({ codigo: e.codigo, descripcion: e.descripcion.trim() }));
}

function plegar(texto: string): string {
  return texto.normalize('NFD').replace(/\p{M}/gu, '').toLowerCase();
}

const CIUDADES: ReadonlyMap<number, { distrito: number; descripcion: string }> = new Map(
  xmlgen.ciudades.map((c) => [c.codigo, { distrito: c.distrito, descripcion: c.descripcion.trim() }]),
);
const DEPARTAMENTO_DE_DISTRITO: ReadonlyMap<number, number> = new Map(xmlgen.distritos.map((d) => [d.codigo, d.departamento]));
const UNIDADES_MEDIDA: ReadonlySet<number> = new Set(xmlgen.unidadesMedidas.map((u) => u.codigo));
const TIPOS_TRANSACCION: ReadonlySet<number> = new Set(xmlgen.tiposTransacciones.map((t) => t.codigo));

export function ubicacionDeCiudad(ciudad: number): { distrito: number; departamento: number; descripcion: string } | null {
  const c = CIUDADES.get(ciudad);
  if (c === undefined) return null;
  const departamento = DEPARTAMENTO_DE_DISTRITO.get(c.distrito);
  return departamento === undefined ? null : { distrito: c.distrito, departamento, descripcion: c.descripcion };
}

export function existeCiudad(ciudad: number): boolean {
  return CIUDADES.has(ciudad);
}

export function existeUnidadMedida(codigo: number): boolean {
  return UNIDADES_MEDIDA.has(codigo);
}

export function existeTipoTransaccion(codigo: number): boolean {
  return TIPOS_TRANSACCION.has(codigo);
}

function base(nombre: NombreCatalogo, filtro: FiltroCatalogo): ElementoCatalogo[] {
  switch (nombre) {
    case 'departamentos': return limpiar(xmlgen.departamentos);
    case 'distritos':
      return limpiar(xmlgen.distritos.filter((d) => filtro.departamento === undefined || d.departamento === filtro.departamento));
    case 'ciudades':
      return limpiar(xmlgen.ciudades.filter((c) => filtro.distrito === undefined || c.distrito === filtro.distrito));
    case 'paises': return limpiar(xmlgen.paises);
    case 'unidades-medida': return limpiar(xmlgen.unidadesMedidas);
    case 'motivos-nota-credito': return limpiar(xmlgen.notasCreditosMotivos);
    case 'tipos-documento-identidad': return limpiar(xmlgen.tiposDocumentosReceptor.filter((t) => t.codigo !== INNOMINADO));
    case 'tipos-regimen': return limpiar(xmlgen.tiposRegimenes);
    case 'tipos-transaccion': return limpiar(xmlgen.tiposTransacciones);
    case 'formas-pago': return TIPOS_PAGO.map((codigo) => ({ codigo, descripcion: DESCRIPCION_PAGO[codigo] }));
  }
}

export function catalogo(nombre: NombreCatalogo, filtro: FiltroCatalogo = {}): ElementoCatalogo[] {
  const q = filtro.q === undefined ? '' : plegar(filtro.q.trim());
  if (nombre === 'ciudades' && filtro.distrito === undefined && q.length < 3) {
    throw new ErrorApi('VALIDACION', 'Indicá distrito o q (al menos 3 letras)');
  }
  const elementos = base(nombre, filtro);
  if (q === '') return elementos;
  return elementos
    .filter((e) => plegar(e.descripcion).includes(q))
    .sort((a, b) => a.descripcion.localeCompare(b.descripcion))
    .slice(0, MAXIMO_BUSQUEDA);
}
