// Cifrado de secretos en reposo (§11.8): AES-256-GCM con el contexto como datos asociados.
import { createCipheriv, createDecipheriv, randomBytes } from 'node:crypto';
import { env } from '../config/env.ts';

const MENSAJE_ERROR =
  'No se pudo descifrar un secreto guardado. ¿Cambió CLAVE_CIFRADO? Volvé a cargar la clave del certificado y el CSC.';

export class ErrorCifrado extends Error {
  constructor(mensaje: string = MENSAJE_ERROR) {
    super(mensaje);
    this.name = 'ErrorCifrado';
  }
}

/** Devuelve `v1.<iv>.<cifrado>.<etiqueta>`, cada parte en base64url. */
export function cifrar(texto: string, contexto: string): string {
  const iv = randomBytes(12);
  const cifrador = createCipheriv('aes-256-gcm', env.claveCifrado, iv, { authTagLength: 16 });
  cifrador.setAAD(Buffer.from(contexto, 'utf8'));
  const cifrado = Buffer.concat([cifrador.update(texto, 'utf8'), cifrador.final()]);
  const etiqueta = cifrador.getAuthTag();
  return ['v1', iv.toString('base64url'), cifrado.toString('base64url'), etiqueta.toString('base64url')].join('.');
}

export function descifrar(valor: string, contexto: string): string {
  const partes = valor.split('.');
  if (partes.length !== 4 || partes[0] !== 'v1') throw new ErrorCifrado();
  const [, iv, cifrado, etiqueta] = partes as [string, string, string, string];
  const ivBytes = Buffer.from(iv, 'base64url');
  const etiquetaBytes = Buffer.from(etiqueta, 'base64url');
  if (ivBytes.length !== 12 || etiquetaBytes.length !== 16) throw new ErrorCifrado();
  try {
    const descifrador = createDecipheriv('aes-256-gcm', env.claveCifrado, ivBytes, { authTagLength: 16 });
    descifrador.setAAD(Buffer.from(contexto, 'utf8'));
    descifrador.setAuthTag(etiquetaBytes);
    return Buffer.concat([descifrador.update(Buffer.from(cifrado, 'base64url')), descifrador.final()]).toString('utf8');
  } catch {
    throw new ErrorCifrado();
  }
}
