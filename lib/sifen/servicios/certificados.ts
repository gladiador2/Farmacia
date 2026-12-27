// Certificados de firma: lectura del .p12, alta, activación y cálculos compartidos con la configuración y la salud.
import { createHash } from 'node:crypto';
import forge from 'node-forge';
import { conTransaccion, pool } from '../db/pool.ts';
import type { Actor } from '../domain/actor.ts';
import type { InfoCertificado } from '../domain/contratos.ts';
import { ErrorApi } from '../domain/errores.ts';
import type { esquemaCertificadoNuevo } from '../domain/esquemas.ts';
import { ahoraParaguay, aIsoUtc } from '../domain/fechas.ts';
import { registrarAuditoria } from '../repositorios/auditoria.ts';
import {
  bloquearCertificados, existeCertificadoConSha256, fijarCertificadoActivo, insertarCertificado, limpiarCertificadosMaterializados,
  obtenerCertificadoListado, obtenerCertificadoPorId,
} from '../repositorios/certificados.ts';
import type { CertificadoListado } from '../repositorios/certificados.ts';
import { obtenerEmisor } from '../repositorios/emisor.ts';
import { cifrar } from '../seguridad/cifrado.ts';
import { invalidarCacheCredenciales } from '../sifen/credenciales.ts';
import type { z } from 'zod';

const MS_POR_DIA = 86_400_000;
const OID_SERIAL_NUMBER = '2.5.4.5';

/** Días completos que faltan para que venza el certificado; negativo si ya venció. */
export function diasRestantes(validoHasta: Date, ahora: Date): number {
  return Math.floor((validoHasta.getTime() - ahora.getTime()) / MS_POR_DIA);
}

/** Si el RUC del titular del certificado es el del emisor. `null` cuando no se puede saber. */
export function coincideConEmisor(rucTitular: string | null, emisor: { ruc: string } | null): boolean | null {
  if (rucTitular === null || emisor === null) return null;
  return (rucTitular.split('-')[0] ?? '') === emisor.ruc;
}

export function certificadoVigente(c: { validoHasta: Date }, ahora: Date): boolean {
  return c.validoHasta.getTime() > ahora.getTime();
}

export function aInfoCertificado(c: CertificadoListado, emisor: { ruc: string } | null, ahora: Date): InfoCertificado {
  return {
    id: c.id,
    nombreArchivo: c.nombreArchivo,
    titular: c.titular,
    rucTitular: c.rucTitular,
    emisor: c.emisor,
    numeroSerie: c.numeroSerie,
    validoDesde: aIsoUtc(c.validoDesde),
    validoHasta: aIsoUtc(c.validoHasta),
    diasRestantes: diasRestantes(c.validoHasta, ahora),
    activo: c.activo,
    coincideConEmisor: coincideConEmisor(c.rucTitular, emisor),
    cargadoEn: aIsoUtc(c.cargadoEn),
  };
}

export interface DatosP12 {
  titular: string | null;
  rucTitular: string | null;
  emisor: string | null;
  numeroSerie: string;
  validoDesde: Date;
  validoHasta: Date;
}

function textoOpcional(valor: unknown): string | null {
  if (typeof valor !== 'string') return null;
  const t = valor.trim();
  return t === '' ? null : t;
}

/** `dd/MM/yyyy` en hora de Paraguay. */
function fechaParaguay(d: Date): string {
  const [anio, mes, dia] = ahoraParaguay(d).slice(0, 10).split('-');
  return `${dia}/${mes}/${anio}`;
}

/** Abre el .p12 con su clave y lee los datos del certificado de la clave privada. Nunca devuelve ni registra la clave. */
export function leerCertificadoP12(p12: Buffer, clave: string, ahora: Date): DatosP12 {
  try {
    const pfx = forge.pkcs12.pkcs12FromAsn1(forge.asn1.fromDer(p12.toString('binary')), false, clave);

    const bolsasDeClave = [
      ...(pfx.getBags({ bagType: forge.pki.oids['pkcs8ShroudedKeyBag'] })[forge.pki.oids['pkcs8ShroudedKeyBag'] as string] ?? []),
      ...(pfx.getBags({ bagType: forge.pki.oids['keyBag'] })[forge.pki.oids['keyBag'] as string] ?? []),
    ];
    const clavePrivada = bolsasDeClave.find((b) => b.key != null)?.key;
    if (clavePrivada === undefined) throw new ErrorApi('VALIDACION', 'El archivo no contiene la clave privada');

    const bolsasDeCertificado = pfx.getBags({ bagType: forge.pki.oids['certBag'] })[forge.pki.oids['certBag'] as string] ?? [];
    const cert = bolsasDeCertificado
      .map((b) => b.cert)
      .find((c) => c != null && (c.publicKey as forge.pki.rsa.PublicKey).n.compareTo(clavePrivada.n) === 0);
    if (cert === undefined) {
      throw new ErrorApi('VALIDACION', 'El archivo no contiene un certificado para esa clave privada');
    }

    const serie = textoOpcional(cert.subject.getField({ type: OID_SERIAL_NUMBER })?.value);
    const datos: DatosP12 = {
      titular: textoOpcional(cert.subject.getField('CN')?.value),
      rucTitular: serie === null ? null : textoOpcional(serie.replace(/^RUC/i, '')),
      emisor: textoOpcional(cert.issuer.getField('CN')?.value),
      numeroSerie: cert.serialNumber,
      validoDesde: cert.validity.notBefore,
      validoHasta: cert.validity.notAfter,
    };
    if (datos.validoHasta.getTime() < ahora.getTime()) {
      throw new ErrorApi('VALIDACION', `El certificado está vencido (venció el ${fechaParaguay(datos.validoHasta)})`);
    }
    return datos;
  } catch (e) {
    if (e instanceof ErrorApi) throw e;
    throw new ErrorApi('VALIDACION', 'No se pudo abrir el certificado con esa clave');
  }
}

type Ip = string | null;

function esErrorPg(e: unknown, codigo: string): boolean {
  return typeof e === 'object' && e !== null && (e as { code?: unknown }).code === codigo;
}

async function infoDe(id: number): Promise<InfoCertificado> {
  const [c, emisor] = await Promise.all([obtenerCertificadoListado(pool, id), obtenerEmisor(pool)]);
  if (c === null) throw new ErrorApi('NO_ENCONTRADO', 'No existe el certificado');
  return aInfoCertificado(c, emisor, new Date());
}

/** Lo que cambia en la memoria del proceso cuando cambia el certificado activo. */
async function alCambiarElActivo(sha256: string): Promise<void> {
  invalidarCacheCredenciales();
  await limpiarCertificadosMaterializados(sha256);
}

export async function cargarCertificado(
  d: z.infer<typeof esquemaCertificadoNuevo>,
  actor: Actor,
  ip: Ip,
): Promise<InfoCertificado> {
  const contenido = Buffer.from(d.archivoBase64, 'base64');
  const datos = leerCertificadoP12(contenido, d.clave, new Date());
  const sha256 = createHash('sha256').update(contenido).digest('hex');
  const activar = d.activar === true;

  let id: number;
  try {
    id = await conTransaccion(async (c) => {
      await bloquearCertificados(c);
      if (await existeCertificadoConSha256(c, sha256)) throw new ErrorApi('CONFLICTO', 'Ese certificado ya está cargado');
      const nuevoId = await insertarCertificado(c, {
        nombreArchivo: d.nombreArchivo,
        contenido,
        sha256,
        claveCifrada: cifrar(d.clave, `certificado.${sha256}`),
        ...datos,
      }, actor.usuarioId);
      await registrarAuditoria({
        accion: 'certificado.cargar', actor, entidad: 'certificado', entidadId: nuevoId, ip,
        detalle: {
          nombreArchivo: d.nombreArchivo, sha256, titular: datos.titular, rucTitular: datos.rucTitular,
          validoHasta: aIsoUtc(datos.validoHasta),
        },
      }, c);
      if (activar) {
        await fijarCertificadoActivo(c, nuevoId);
        await registrarAuditoria({
          accion: 'certificado.activar', actor, entidad: 'certificado', entidadId: nuevoId, ip, detalle: { id: nuevoId, sha256 },
        }, c);
      }
      return nuevoId;
    });
  } catch (e) {
    // El índice parcial de «un solo activo» es el último respaldo si dos activaciones llegaran a cruzarse.
    if (esErrorPg(e, '23505')) throw new ErrorApi('CONFLICTO', 'Otro certificado se activó al mismo tiempo: intentá de nuevo');
    if (esErrorPg(e, '23514')) throw new ErrorApi('VALIDACION', 'El certificado tiene datos fuera de rango');
    throw e;
  }
  if (activar) await alCambiarElActivo(sha256);
  return infoDe(id);
}

export async function activarCertificado(id: number, actor: Actor, ip: Ip): Promise<InfoCertificado> {
  let sha256: string;
  try {
    sha256 = await conTransaccion(async (c) => {
      await bloquearCertificados(c);
      const cert = await obtenerCertificadoPorId(c, id);
      if (cert === null) throw new ErrorApi('NO_ENCONTRADO', 'No existe el certificado');
      if (!certificadoVigente(cert, new Date())) throw new ErrorApi('CONFLICTO', 'No se puede activar un certificado vencido');
      await fijarCertificadoActivo(c, id);
      await registrarAuditoria({
        accion: 'certificado.activar', actor, entidad: 'certificado', entidadId: id, ip, detalle: { id, sha256: cert.sha256 },
      }, c);
      return cert.sha256;
    });
  } catch (e) {
    if (esErrorPg(e, '23505')) throw new ErrorApi('CONFLICTO', 'Otro certificado se activó al mismo tiempo: intentá de nuevo');
    throw e;
  }
  await alCambiarElActivo(sha256);
  return infoDe(id);
}
