// Configuración saneada para las librerías SIFEN (CORRECCIONES S-01).
// Ningún dato de una petición llega a setapi; xmlgen solo recibe las claves de la lista blanca.
import { env } from '../config/env.ts';

type TipoClave = 'booleano' | 'numero' | 'texto';

// Las únicas claves que lee xmlgen (XmlgenConfig), con su tipo.
const CLAVES_XMLGEN: Readonly<Record<string, TipoClave>> = {
  defaultValues: 'booleano',
  errorSeparator: 'texto',
  errorLimit: 'numero',
  redondeoSedeco: 'booleano',
  decimals: 'numero',
  taxDecimals: 'numero',
  pygDecimals: 'numero',
  partialTaxDecimals: 'numero',
  pygTaxDecimals: 'numero',
  userObjectRemove: 'booleano',
  test: 'booleano',
  sum0_000001SuffixBeforeToFixed: 'booleano',
};

function tipoCorrecto(valor: unknown, tipo: TipoClave): boolean {
  switch (tipo) {
    case 'booleano':
      return typeof valor === 'boolean';
    case 'numero':
      return typeof valor === 'number' && Number.isFinite(valor);
    case 'texto':
      return typeof valor === 'string';
  }
}

export function sanitizeXmlgenConfig(config: unknown): Record<string, unknown> {
  const salida: Record<string, unknown> = {};
  if (typeof config !== 'object' || config === null || Array.isArray(config)) return salida;
  const origen = config as Record<string, unknown>;
  for (const [clave, tipo] of Object.entries(CLAVES_XMLGEN)) {
    if (!Object.hasOwn(origen, clave)) continue;
    const valor = origen[clave];
    if (tipoCorrecto(valor, tipo)) salida[clave] = valor;
  }
  return salida;
}

export function getSetapiConfig(signal?: AbortSignal): { timeout: number; signal?: AbortSignal } {
  return signal === undefined
    ? { timeout: env.sifenTimeoutMs }
    : { timeout: env.sifenTimeoutMs, signal };
}
