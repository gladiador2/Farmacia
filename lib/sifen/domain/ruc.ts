import { ErrorApi } from './errores.ts';

const FORMATO = /^\d{3,8}(-\d)?$/;

/** Dígito verificador por módulo 11 con base máxima 11 (algoritmo de la SET). */
export function calcularDv(numero: string): number {
  // Una letra se reemplaza por su código ASCII.
  const digitos = [...numero]
    .map((c) => (/\d/.test(c) ? c : String(c.charCodeAt(0))))
    .join('');
  let suma = 0;
  let peso = 2;
  for (let i = digitos.length - 1; i >= 0; i--) {
    suma += Number(digitos[i]) * peso;
    peso = peso === 11 ? 2 : peso + 1;
  }
  const resto = suma % 11;
  return resto > 1 ? 11 - resto : 0;
}

/** Devuelve null si la entrada es un RUC válido; si no, el motivo. */
export function problemaDeRuc(entrada: string): string | null {
  const texto = entrada.trim();
  if (!FORMATO.test(texto)) return 'RUC inválido';
  const [numero = '', dvTexto] = texto.split('-');
  const dv = calcularDv(numero);
  if (dvTexto !== undefined && Number(dvTexto) !== dv) {
    return `el dígito verificador no corresponde; debería ser ${dv}`;
  }
  return null;
}

export function normalizarRuc(
  entrada: string,
  ruta = 'ruc',
): { numero: string; dv: number; ruc: string } {
  const problema = problemaDeRuc(entrada);
  if (problema !== null) {
    throw new ErrorApi('VALIDACION', 'RUC inválido', [{ ruta, mensaje: problema }]);
  }
  const numero = entrada.trim().split('-')[0] ?? '';
  const dv = calcularDv(numero);
  return { numero, dv, ruc: `${numero}-${dv}` };
}

/** 1 = persona física, 2 = persona jurídica (RUC desde 80000000). */
export function tipoContribuyentePorRuc(numero: string): 1 | 2 {
  return Number(numero) >= 80000000 ? 2 : 1;
}
