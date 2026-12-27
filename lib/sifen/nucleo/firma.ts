// Firma del DE con QR y firma de eventos (§9.1, §9.3, §9.9).
import qrgen from 'facturacionelectronicapy-qrgen';
import xmlsign from 'facturacionelectronicapy-xmlsign';
import { instanciaPorDefecto } from '../utils/interop.ts';
import { extraerCdc, normalizeXML } from '../utils/xml.ts';

// ADAPTADO para farmacia: la instancia se toma con utils/interop.ts, que sirve en Node y en Next.js.
const firmador = instanciaPorDefecto<typeof xmlsign>(xmlsign, 'signXML');
const generadorQr = instanciaPorDefecto<typeof qrgen>(qrgen, 'generateQR');

export interface CredencialesFirma {
  ambiente: 'test' | 'prod';
  rutaCertificado: string;
  claveCertificado: string;
  idCsc: string;
  csc: string;
}

/** Quita los secretos del texto de un error antes de propagarlo. */
function sinSecretos(e: unknown, secretos: string[]): string {
  let texto = e instanceof Error ? e.message : String(e);
  for (const s of secretos) {
    if (s !== '') texto = texto.split(s).join('***');
  }
  return texto;
}

function comoTexto(valor: unknown, que: string): string {
  if (typeof valor !== 'string' || valor === '') throw new Error(`${que} no devolvió un XML`);
  return valor;
}

/** Cadena de §9.3: firmar, QR, normalizar y leer el CDC. El XML no debe cambiar después. */
export async function firmarConQr(xmlGenerado: string, cred: CredencialesFirma): Promise<{ xmlFirmado: string; cdc: string }> {
  const secretos = [cred.claveCertificado, cred.csc];
  let firmado: string;
  try {
    firmado = comoTexto(
      await firmador.signXML(normalizeXML(xmlGenerado), cred.rutaCertificado, cred.claveCertificado, true),
      'La firma',
    );
  } catch (e) {
    throw new Error(`Fallo al firmar el documento: ${sinSecretos(e, secretos)}`);
  }
  let xmlFirmado: string;
  try {
    const conQr = comoTexto(await generadorQr.generateQR(firmado, cred.idCsc, cred.csc, cred.ambiente), 'El generador de QR');
    xmlFirmado = normalizeXML(conQr);
  } catch (e) {
    throw new Error(`Fallo al generar el QR: ${sinSecretos(e, secretos)}`);
  }
  return { xmlFirmado, cdc: extraerCdc(xmlFirmado) };
}

/** Firma un evento (§9.9). No se normaliza. */
export async function firmarEvento(
  xmlEvento: string,
  cred: Pick<CredencialesFirma, 'rutaCertificado' | 'claveCertificado'>,
): Promise<string> {
  try {
    return comoTexto(
      await firmador.signXMLEvento(xmlEvento, cred.rutaCertificado, cred.claveCertificado, true),
      'La firma del evento',
    );
  } catch (e) {
    throw new Error(`Fallo al firmar el evento: ${sinSecretos(e, [cred.claveCertificado])}`);
  }
}
