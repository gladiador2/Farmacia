// NUEVO en farmacia (T13): datos de prueba de SIFEN extraídos de flujo-completo.test.ts, para reusarlos en las
// pruebas del POS. Solo con SIFEN_SIMULADO=true: bases *_test y los datos de prueba de desarrollo (scripts/pos-datos-prueba.mjs).
import forge from 'node-forge';

export const CLAVE_CERTIFICADO = 'clave-de-prueba';
export const RUC = '80069563-1';
const MS_DIA = 24 * 60 * 60 * 1000;

/** Igual que BackendApp tests/utilidades/certificadoPrueba.ts: RSA 2048 autofirmado en un PKCS#12. No es real. */
export function crearCertificadoPrueba(): Buffer {
  const claves = forge.pki.rsa.generateKeyPair({ bits: 2048, e: 0x10001 });
  const cert = forge.pki.createCertificate();
  cert.publicKey = claves.publicKey;
  cert.serialNumber = '01';
  cert.validity.notBefore = new Date(Date.now() - MS_DIA);
  cert.validity.notAfter = new Date(Date.now() + 365 * MS_DIA);
  const atributos = [
    { name: 'commonName', value: 'EMPRESA DE PRUEBA S.A.' },
    { name: 'serialNumber', value: `RUC${RUC}` },
    { name: 'countryName', value: 'PY' },
  ];
  cert.setSubject(atributos);
  cert.setIssuer(atributos);
  cert.sign(claves.privateKey, forge.md.sha256.create());
  const asn1 = forge.pkcs12.toPkcs12Asn1(claves.privateKey, [cert], CLAVE_CERTIFICADO, { algorithm: '3des' });
  return Buffer.from(forge.asn1.toDer(asn1).getBytes(), 'binary');
}


/**
 * NUEVO en farmacia (T30): configura emisor, establecimiento 001, punto 001, timbrado de prueba, numeraciones (factura y
 * nota de crédito) y certificado, en este proceso y con una sesión sintética de administrador. Para las pruebas del POS
 * (pos-puente, ventas). Lanza si algún paso no responde 2xx.
 */
export async function configurarSifenPrueba(usuarioId: number): Promise<void> {
  // Varias pruebas del POS corren en paralelo sobre la misma base: la primera configura, las demás esperan y siguen.
  const { pool } = await import('../db/pool.ts');
  const cliente = await pool.connect();
  try {
    await cliente.query('SELECT pg_advisory_lock(7100002)');
    const ya = await cliente.query("SELECT 1 FROM certificados WHERE activo LIMIT 1");
    if ((ya.rowCount ?? 0) > 0) return;
    await configurarSifenPruebaSinBloqueo(usuarioId);
  } finally {
    await cliente.query('SELECT pg_advisory_unlock(7100002)').catch(() => undefined);
    cliente.release();
  }
}

/** Un pedido a la configuración del motor, como administrador. Lanza si no responde 2xx. */
async function pedidosDePrueba(usuarioId: number): Promise<(metodo: string, ruta: string, cuerpo: unknown) => Promise<unknown>> {
  const { atenderPedidoSifen } = await import('../rutas/index.ts');
  const { PERMISO_DE_CAPACIDAD } = await import('../seguridad/requerirCapacidad.ts');
  const sesion = { usuarioId, permisos: new Set(Object.values(PERMISO_DE_CAPACIDAD).filter((p): p is string => p !== null)), debeCambiarClave: false, alcance: null };
  return async (metodo, ruta, cuerpo) => {
    const r = await atenderPedidoSifen(
      new Request(`http://localhost:3000/api/sifen${ruta}`, {
        method: metodo,
        headers: { host: 'localhost:3000', 'content-type': 'application/json' },
        body: JSON.stringify(cuerpo),
      }),
      sesion,
    );
    const json = (await r.json()) as { ok: boolean; data?: unknown; error?: unknown };
    if (r.status >= 300) throw new Error(`${metodo} ${ruta} → ${r.status} ${JSON.stringify(json.error)}`);
    return json.data;
  };
}

/** Agrega un establecimiento con su punto 001 y sus numeraciones (factura y nota de crédito) al timbrado de prueba. */
export async function agregarEstablecimientoPrueba(
  usuarioId: number,
  e: { codigo: string; denominacion: string; direccion: string },
  { conNumeracion = true }: { conNumeracion?: boolean } = {},
): Promise<void> {
  const { pool } = await import('../db/pool.ts');
  const ya = await pool.query('SELECT 1 FROM establecimientos WHERE codigo = $1', [e.codigo]);
  if ((ya.rowCount ?? 0) > 0) return;
  const pedir = await pedidosDePrueba(usuarioId);
  await pedir('POST', '/configuracion/establecimientos', { ...e, numeroCasa: 55, ciudad: 1, telefono: '0982000000', email: 'sucursal@prueba.com.py' });
  await pedir('POST', `/configuracion/establecimientos/${e.codigo}/puntos`, { codigo: '001', descripcion: 'Caja 1' });
  if (conNumeracion) for (const tipoDocumento of [1, 5] as const) await agregarNumeracionPrueba(usuarioId, e.codigo, tipoDocumento);
}

/** Desde el 1, para el punto 001 de ese establecimiento, en el timbrado de prueba. */
export async function agregarNumeracionPrueba(usuarioId: number, establecimiento: string, tipoDocumento: 1 | 5): Promise<void> {
  const { pool } = await import('../db/pool.ts');
  const pedir = await pedidosDePrueba(usuarioId);
  const { rows: [timbrado] } = await pool.query<{ id: number }>("SELECT id FROM timbrados WHERE ambiente = 'test' ORDER BY id LIMIT 1");
  await pedir('POST', '/configuracion/numeraciones', { timbradoId: timbrado?.id, tipoDocumento, establecimiento, punto: '001' });
}

async function configurarSifenPruebaSinBloqueo(usuarioId: number): Promise<void> {
  const pedir = await pedidosDePrueba(usuarioId);
  await pedir('PUT', '/configuracion/emisor', {
    ruc: RUC, razonSocial: 'EMPRESA DE PRUEBA S.A.', nombreFantasia: 'FARMACIA DE PRUEBA', tipoContribuyente: 2, tipoRegimen: null,
    actividades: [{ codigo: '47721', descripcion: 'Comercio al por menor de productos farmacéuticos' }],
  });
  await pedir('POST', '/configuracion/establecimientos', {
    codigo: '001', denominacion: 'Casa central', direccion: 'Avda. de Prueba', numeroCasa: 123, ciudad: 1,
    telefono: '0981000000', email: 'ventas@prueba.com.py',
  });
  await pedir('POST', '/configuracion/establecimientos/001/puntos', { codigo: '001', descripcion: 'Caja 1' });
  const conTimbrado = (await pedir('POST', '/configuracion/timbrados', {
    numero: '80069563', fechaInicio: '2026-01-01', fechaFin: null, ambiente: 'test', observacion: null,
  })) as { timbrados: Array<{ id: number; numero: string }> };
  const timbrado = conTimbrado.timbrados.find((t) => t.numero === '80069563');
  if (timbrado === undefined) throw new Error('No aparece el timbrado creado');
  for (const tipoDocumento of [1, 5]) {
    await pedir('POST', '/configuracion/numeraciones', { timbradoId: timbrado.id, tipoDocumento, establecimiento: '001', punto: '001' });
  }
  await pedir('POST', '/configuracion/certificados', {
    nombreArchivo: 'prueba.p12', archivoBase64: crearCertificadoPrueba().toString('base64'), clave: CLAVE_CERTIFICADO, activar: true,
  });
}
