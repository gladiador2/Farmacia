// Generación del XML con xmlgen y lectura de los totales (§9.1, §9.3).
import xmlgen from 'facturacionelectronicapy-xmlgen';
import type { DetalleError, Totales } from '../domain/contratos.ts';
import { instanciaPorDefecto } from '../utils/interop.ts';
import { normalizeXML } from '../utils/xml.ts';

// ADAPTADO para farmacia: la instancia se toma con utils/interop.ts, que sirve en Node y en Next.js.
const DE = instanciaPorDefecto<typeof xmlgen>(xmlgen, 'generateXMLDE');
const SEPARADOR_POR_DEFECTO = '; ';
// La config ya viene saneada por la lista blanca (sanitizeXmlgenConfig).
type ConfigXmlgen = NonNullable<Parameters<typeof DE.generateXMLDE>[2]>;

export interface DocumentoCompleto {
  params: Record<string, unknown>;
  data: Record<string, unknown>;
  config: Record<string, unknown>;
}

export class ErrorValidacionSifen extends Error {
  readonly mensajes: string[];
  constructor(mensajes: string[]) {
    super(mensajes.join(SEPARADOR_POR_DEFECTO));
    this.name = 'ErrorValidacionSifen';
    this.mensajes = mensajes;
  }
}

/** Genera el XML sin firmar. xmlgen modifica lo que recibe, por eso se le pasa una copia de `data`. */
export async function generarXml(doc: DocumentoCompleto): Promise<string> {
  const separador =
    typeof doc.config['errorSeparator'] === 'string' && doc.config['errorSeparator'] !== ''
      ? doc.config['errorSeparator']
      : SEPARADOR_POR_DEFECTO;
  let crudo: unknown;
  try {
    crudo = await DE.generateXMLDE(doc.params, structuredClone(doc.data), doc.config as unknown as ConfigXmlgen);
  } catch (e) {
    const texto = e instanceof Error ? e.message : String(e);
    const mensajes = texto.split(separador).map((m) => m.trim()).filter((m) => m !== '');
    throw new ErrorValidacionSifen(mensajes.length > 0 ? mensajes : [texto]);
  }
  if (typeof crudo !== 'string') throw new ErrorValidacionSifen(['xmlgen no devolvió un XML']);
  return normalizeXML(crudo);
}

/** Un detalle por mensaje; `ruta` es lo que sigue a "en data." o `''`. */
export function detallesDeErrorXmlgen(e: ErrorValidacionSifen): DetalleError[] {
  return e.mensajes.map((mensaje) => ({ ruta: /en data\.([A-Za-z0-9_.[\]]+)/.exec(mensaje)?.[1] ?? '', mensaje }));
}

function leerEtiqueta(xml: string, etiqueta: string): number {
  const m = new RegExp(`<${etiqueta}>\\s*(-?[0-9.]+)\\s*</${etiqueta}>`).exec(xml);
  return m?.[1] === undefined ? 0 : Number(m[1]);
}

export function leerTotalesXml(xml: string): Totales {
  return {
    total: leerEtiqueta(xml, 'dTotGralOpe'),
    exenta: leerEtiqueta(xml, 'dSubExe'),
    gravada5: leerEtiqueta(xml, 'dSub5'),
    gravada10: leerEtiqueta(xml, 'dSub10'),
    iva5: leerEtiqueta(xml, 'dIVA5'),
    iva10: leerEtiqueta(xml, 'dIVA10'),
    ivaTotal: leerEtiqueta(xml, 'dTotIVA'),
    redondeo: leerEtiqueta(xml, 'dRedon'),
  };
}
