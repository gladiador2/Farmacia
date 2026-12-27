// Esquemas del JSON mínimo (§8.1–§8.4) y de la nota de crédito (§8.6). Los errores nombran el campo del JSON mínimo.
// ADAPTADO para farmacia: el ítem acepta lote, vencimiento, ivaTipo e ivaBase (SPEC 8.6, T29).
import { z } from 'zod';
import { existeCiudad, existeUnidadMedida, TIPOS_PAGO } from './catalogos.ts';
import { fechaParaguayAUtc } from './fechas.ts';
import { problemaDeRuc } from './ruc.ts';

const ENTERO_MAXIMO = 2147483647;
const MONTO_MAXIMO = 1e12;
const CANTIDAD_MAXIMA = 1e9;

/** Cuenta los decimales sobre String(n); la notación exponencial se rechaza. */
export function tieneHastaDecimales(n: number, max: number): boolean {
  const texto = String(n);
  if (/e/i.test(texto)) return false;
  const punto = texto.indexOf('.');
  return punto === -1 || texto.length - punto - 1 <= max;
}

const FECHA_HORA = /^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}:\d{2}$/;
const DIA = /^\d{4}-\d{2}-\d{2}$/;

/** `YYYY-MM-DDTHH:mm:ss` que existe en el calendario. */
export function esFechaHoraValida(texto: string): boolean {
  if (!FECHA_HORA.test(texto)) return false;
  try {
    fechaParaguayAUtc(texto);
    return true;
  } catch {
    return false;
  }
}

/** `YYYY-MM-DD` que es un día real del calendario. */
export const esquemaDia = z
  .string()
  .regex(DIA)
  .refine((d) => esFechaHoraValida(`${d}T00:00:00`), 'Fecha inválida');

const texto = (min: number, max: number) => z.string().trim().min(min).max(max);
const entero = (min: number, max: number = ENTERO_MAXIMO) => z.number().int().min(min).max(max);
const conDecimales = (max: number, decimales: number) =>
  (n: number): boolean => tieneHastaDecimales(n, decimales) && n <= max;

export const reglaReferencia = texto(1, 64).regex(/^[A-Za-z0-9._\-/]+$/);

// --- Cliente (§8.2) ---

const objetoCliente = z.object({
  ruc: texto(1, 20).optional(),
  documento: z.string().trim()
    .transform((s) => s.replace(/[.\s]/g, ''))
    .pipe(z.string().min(1).max(20).regex(/^[A-Za-z0-9-]+$/))
    .optional(),
  documentoTipo: z.literal([1, 2, 3, 4, 6, 9]).optional(),
  documentoTipoDescripcion: texto(1, 41).optional(),
  nombre: texto(4, 250),
  nombreFantasia: texto(4, 250).optional(),
  tipoContribuyente: z.literal([1, 2]).optional(),
  tipoOperacion: z.literal([1, 2]).optional(),
  email: z.string().trim().pipe(z.email().min(3).max(80)).optional(),
  telefono: texto(6, 15).optional(),
  celular: texto(10, 20).optional(),
  direccion: texto(1, 255).optional(),
  numeroCasa: z.string().trim().regex(/^\d{1,6}$/).optional(),
  ciudad: entero(1).refine(existeCiudad, 'Ciudad inexistente').optional(),
  codigo: texto(3, 15).optional(),
}).strict();

function reglasCliente(c: z.infer<typeof objetoCliente>, ctx: z.RefinementCtx): void {
  const falla = (path: string[], message: string): void => ctx.addIssue({ code: 'custom', path, message });
  const conRuc = c.ruc !== undefined;
  const conDocumento = c.documento !== undefined;
  if (conRuc === conDocumento) {
    falla([], 'Indicá ruc o documento, y solo uno de los dos');
  }
  if (c.ruc !== undefined) {
    const problema = problemaDeRuc(c.ruc);
    if (problema !== null) falla(['ruc'], problema);
  }
  if (conRuc && c.documentoTipo !== undefined) falla(['documentoTipo'], 'documentoTipo solo va con documento');
  if (conDocumento && c.tipoContribuyente !== undefined) falla(['tipoContribuyente'], 'tipoContribuyente solo va con ruc');
  if (conDocumento && c.documentoTipo === 9 && c.documentoTipoDescripcion === undefined) {
    falla(['documentoTipoDescripcion'], 'documentoTipoDescripcion es obligatorio con documentoTipo 9');
  }
  if (conDocumento && c.tipoOperacion === 1) falla(['tipoOperacion'], 'La operación B2B (1) requiere ruc');
}

export const esquemaClienteMinimo = objetoCliente.superRefine(reglasCliente);
export type ClienteMinimo = z.infer<typeof esquemaClienteMinimo>;

// --- Pagos y crédito (§8.3) ---

const objetoTarjeta = z.object({
  marca: z.enum(['visa', 'mastercard', 'amex', 'maestro', 'panal', 'cabal', 'otra']).optional(),
  marcaDescripcion: texto(4, 20).optional(),
  procesamiento: z.enum(['pos', 'electronico', 'otro']).optional(),
  codigoAutorizacion: z.string().trim().regex(/^[1-9]\d{5,9}$/).optional(),
  ultimosDigitos: z.string().trim().regex(/^\d{4}$/).optional(),
}).strict();

const objetoCheque = z.object({
  numero: z.string().trim().regex(/^\d{8}$/),
  banco: texto(4, 20),
}).strict();

const objetoPago = z.object({
  tipo: z.enum(TIPOS_PAGO),
  monto: z.number().gt(0).refine(conDecimales(MONTO_MAXIMO, 4), 'Hasta 4 decimales y no más de 1.000.000.000.000'),
  descripcion: texto(4, 30).optional(),
  tarjeta: objetoTarjeta.optional(),
  cheque: objetoCheque.optional(),
}).strict();

function reglasPago(p: z.infer<typeof objetoPago>, ctx: z.RefinementCtx): void {
  const falla = (path: string[], message: string): void => ctx.addIssue({ code: 'custom', path, message });
  if (p.tipo === 'otro' && p.descripcion === undefined) falla(['descripcion'], 'descripcion es obligatoria con tipo "otro"');
  if (p.tipo === 'cheque' && p.cheque === undefined) falla(['cheque'], 'cheque es obligatorio con tipo "cheque"');
  if (p.tipo !== 'cheque' && p.cheque !== undefined) falla(['cheque'], 'cheque solo va con tipo "cheque"');
  if (p.tarjeta !== undefined && p.tipo !== 'tarjeta_credito' && p.tipo !== 'tarjeta_debito') {
    falla(['tarjeta'], 'tarjeta solo va con tarjeta_credito o tarjeta_debito');
  }
}

export const esquemaPagoMinimo = objetoPago.superRefine(reglasPago);

const objetoCuota = z.object({
  monto: z.number().gt(0).refine(conDecimales(MONTO_MAXIMO, 4), 'Hasta 4 decimales y no más de 1.000.000.000.000'),
  vencimiento: esquemaDia,
}).strict();

export const esquemaCreditoMinimo = z.discriminatedUnion('tipo', [
  z.object({ tipo: z.literal('plazo'), plazo: texto(2, 15).optional() }).strict(),
  z.object({ tipo: z.literal('cuotas'), cuotas: z.array(objetoCuota).min(1).max(999) }).strict(),
]);

// --- Ítems (§8.4) ---

const objetoItem = z.object({
  codigo: texto(1, 50),
  descripcion: texto(1, 2000).refine((s) => !/<[^>]*>/.test(s), 'No puede contener etiquetas <...>'),
  cantidad: z.number().gt(0).refine(conDecimales(CANTIDAD_MAXIMA, 8), 'Hasta 8 decimales y no más de 1.000.000.000'),
  precioUnitario: z.number().min(0).refine(conDecimales(MONTO_MAXIMO, 8), 'Hasta 8 decimales y no más de 1.000.000.000.000'),
  iva: z.literal([10, 5, 0]),
  unidadMedida: entero(1).refine(existeUnidadMedida, 'Unidad de medida inexistente').optional(),
  descuento: z.number().min(0).refine(conDecimales(MONTO_MAXIMO, 8), 'Hasta 8 decimales y no más de 1.000.000.000.000').optional(),
  observacion: texto(1, 500).optional(),
  // ADAPTADO para farmacia: rastreo de mercadería (E751 dNumLote, E752 dVencMerc) y afectación de IVA.
  lote: texto(1, 80).optional(),
  vencimiento: esquemaDia.optional(),
  ivaTipo: z.literal([1, 2, 3, 4]).optional(),
  ivaBase: entero(1, 99).optional(),
}).strict();

export const esquemaItemMinimo = objetoItem.refine(
  (i) => i.descuento === undefined || i.descuento <= i.precioUnitario,
  { path: ['descuento'], message: 'El descuento no puede superar el precio unitario' },
).superRefine((i, ctx) => {
  // ADAPTADO para farmacia: reglas cruzadas de ivaTipo (sin ivaTipo, como en BackendApp).
  if (i.ivaTipo === undefined) {
    if (i.ivaBase !== undefined) ctx.addIssue({ code: 'custom', path: ['ivaBase'], message: 'ivaBase solo va con ivaTipo 4' });
    return;
  }
  if (i.ivaTipo === 2 || i.ivaTipo === 3) {
    if (i.iva !== 0) ctx.addIssue({ code: 'custom', path: ['iva'], message: 'Exonerado o exento: iva 0' });
    if (i.ivaBase !== undefined) ctx.addIssue({ code: 'custom', path: ['ivaBase'], message: 'ivaBase solo va con ivaTipo 4' });
  } else if (i.ivaTipo === 1) {
    if (i.iva === 0) ctx.addIssue({ code: 'custom', path: ['iva'], message: 'Gravado: iva 5 o 10' });
    if (i.ivaBase !== undefined) ctx.addIssue({ code: 'custom', path: ['ivaBase'], message: 'ivaBase solo va con ivaTipo 4' });
  } else {
    if (i.iva === 0) ctx.addIssue({ code: 'custom', path: ['iva'], message: 'Gravado parcial: iva 5 o 10' });
    if (i.ivaBase === undefined) ctx.addIssue({ code: 'custom', path: ['ivaBase'], message: 'Gravado parcial: ivaBase obligatorio (1 a 99)' });
  }
});

// --- Documento (§8.1) ---

const objetoDocumentoMinimo = z.object({
  referencia: reglaReferencia,
  fecha: z.string().trim().regex(FECHA_HORA).refine(esFechaHoraValida, 'Fecha inválida').optional(),
  establecimiento: z.string().trim().regex(/^\d{3}$/).optional(),
  punto: z.string().trim().regex(/^\d{3}$/).optional(),
  cliente: esquemaClienteMinimo.optional(),
  condicion: z.enum(['contado', 'credito']).optional(),
  pagos: z.array(esquemaPagoMinimo).min(1).max(20).optional(),
  credito: esquemaCreditoMinimo.optional(),
  items: z.array(esquemaItemMinimo).min(1).max(999),
  observacion: texto(1, 3000).optional(),
}).strict();

/** Reglas cruzadas del documento. No leen `referencia`, así la corrección las reutiliza. */
function reglasDocumento(d: Omit<z.infer<typeof objetoDocumentoMinimo>, 'referencia'>, ctx: z.RefinementCtx): void {
  const credito = d.condicion === 'credito';
  if (credito && d.pagos !== undefined) {
    ctx.addIssue({ code: 'custom', path: ['pagos'], message: 'Los pagos solo van con condición contado' });
  }
  if (!credito && d.credito !== undefined) {
    ctx.addIssue({ code: 'custom', path: ['credito'], message: 'credito solo va con condición credito' });
  }
}

export const esquemaDocumentoMinimo = objetoDocumentoMinimo.superRefine(reglasDocumento);
export type DocumentoMinimo = z.infer<typeof esquemaDocumentoMinimo>;

// --- Nota de crédito (§8.6) ---

export const esquemaNotaCreditoMinima = z.object({
  referencia: reglaReferencia,
  motivo: entero(1, 8),
  items: z.array(z.object({
    codigo: texto(1, 50),
    cantidad: z.number().gt(0).refine(conDecimales(CANTIDAD_MAXIMA, 8), 'Hasta 8 decimales y no más de 1.000.000.000'),
    precioUnitario: z.number().min(0).refine(conDecimales(MONTO_MAXIMO, 8), 'Hasta 8 decimales y no más de 1.000.000.000.000').optional(),
  }).strict()).min(1).max(999),
  observacion: texto(1, 3000).optional(),
  cliente: esquemaClienteMinimo.optional(),
}).strict();
export type NotaCreditoMinima = z.infer<typeof esquemaNotaCreditoMinima>;

// --- Formas de entrada de la API (documento mínimo o completo) ---

const campoData = z.record(z.string(), z.unknown());

export const esquemaDocumentoCompleto = z.object({
  data: campoData,
  config: z.unknown().optional(),
  referencia: reglaReferencia.optional(),
}).strict();

const formaCompleta = z.object({ tipo: z.literal('completo'), data: campoData, config: z.unknown().optional() }).strict();

export const esquemaVistaPrevia = z.discriminatedUnion('tipo', [
  z.object({ tipo: z.literal('minimo'), documento: esquemaDocumentoMinimo }).strict(),
  formaCompleta,
]);

const documentoDeCorreccion = objetoDocumentoMinimo
  .extend({ referencia: reglaReferencia.optional() })
  .superRefine(reglasDocumento);

export const esquemaCorreccion = z.discriminatedUnion('tipo', [
  z.object({ tipo: z.literal('minimo'), documento: documentoDeCorreccion }).strict(),
  formaCompleta,
]);

// --- Configuración (§10.7) ---
// Cada esquema repite los CHECK de la tabla que escribe, para que un dato fuera de rango dé VALIDACION y no un error de la base.

const sinNada = <T extends z.ZodType>(esquema: T) => esquema.nullish().transform((v) => v ?? null);
const idEntero = entero(1);
const codigoDeTresDigitos = z.string().regex(/^\d{3}$/, 'Debe tener 3 dígitos').refine((c) => c !== '000', 'No puede ser 000');

export const esquemaEmisor = z.strictObject({
  ruc: z.string().trim().min(1).max(20).superRefine((ruc, ctx) => {
    const problema = problemaDeRuc(ruc);
    if (problema !== null) ctx.addIssue({ code: 'custom', message: problema });
    // emisor_ruc_formato: el número no empieza con 0.
    else if (ruc.startsWith('0')) ctx.addIssue({ code: 'custom', message: 'El número de RUC no puede empezar con 0' });
  }),
  razonSocial: texto(4, 255),
  nombreFantasia: sinNada(texto(4, 255)),
  tipoContribuyente: z.literal([1, 2]),
  tipoRegimen: sinNada(entero(1, 8)),
  actividades: z.array(z.strictObject({
    codigo: z.string().regex(/^[0-9A-Z]{1,8}$/, 'Hasta 8 caracteres: dígitos y letras mayúsculas'),
    descripcion: texto(1, 300),
  })).min(1).max(9).refine((a) => new Set(a.map((x) => x.codigo)).size === a.length, 'Hay códigos de actividad repetidos'),
});
export type DatosEmisor = z.infer<typeof esquemaEmisor>;

const camposEstablecimiento = {
  denominacion: sinNada(texto(1, 30)),
  direccion: texto(1, 255),
  numeroCasa: entero(0, 999999),
  complementoDireccion1: sinNada(texto(1, 255)),
  complementoDireccion2: sinNada(texto(1, 255)),
  ciudad: entero(1, 99999).refine(existeCiudad, 'Ciudad inexistente'),
  telefono: texto(6, 15),
  email: texto(3, 80).regex(/^[^@\s]+@[^@\s]+$/, 'Correo electrónico no válido'),
};

export const esquemaEstablecimientoNuevo = z.strictObject({ codigo: codigoDeTresDigitos, ...camposEstablecimiento });
export const esquemaEstablecimientoEditar = z.strictObject({ ...camposEstablecimiento, activo: z.boolean() });
export const esquemaPuntoNuevo = z.strictObject({ codigo: codigoDeTresDigitos, descripcion: sinNada(texto(1, 80)) });
export const esquemaPuntoEditar = z.strictObject({ descripcion: sinNada(texto(1, 80)), activo: z.boolean() });

const observacionTimbrado = sinNada(texto(1, 255));
const vigenciaOrdenada = (b: { fechaInicio: string; fechaFin: string | null }): boolean => b.fechaFin === null || b.fechaFin >= b.fechaInicio;
const mensajeVigencia = { path: ['fechaFin'], message: 'No puede ser anterior a fechaInicio' };

export const esquemaTimbradoNuevo = z.strictObject({
  numero: z.string().regex(/^\d{8}$/, 'Debe tener 8 dígitos'),
  fechaInicio: esquemaDia,
  fechaFin: sinNada(esquemaDia),
  ambiente: z.enum(['test', 'prod']),
  observacion: observacionTimbrado,
}).refine(vigenciaOrdenada, mensajeVigencia);

export const esquemaTimbradoEditar = z.strictObject({
  fechaInicio: esquemaDia,
  fechaFin: sinNada(esquemaDia),
  activo: z.boolean(),
  observacion: observacionTimbrado,
}).refine(vigenciaOrdenada, mensajeVigencia);

export const esquemaNumeracionNueva = z.strictObject({
  timbradoId: idEntero,
  tipoDocumento: z.literal([1, 5]),
  establecimiento: codigoDeTresDigitos,
  punto: codigoDeTresDigitos,
  ultimoNumero: entero(0, 9999999).optional(),
});

export const esquemaNumeracionEditar = z.strictObject({
  ultimoNumero: entero(0, 9999999).optional(),
  activo: z.boolean().optional(),
});

// --- Configuración: CSC, certificados, ajustes, logo y correo de prueba (§10.7) ---

const BASE64_ESTRICTO = /^(?:[A-Za-z0-9+/]{4})*(?:[A-Za-z0-9+/]{2}==|[A-Za-z0-9+/]{3}=)?$/;

/** Base64 estricto (sin espacios ni saltos) cuyo contenido decodificado pesa entre 1 y `maxBytes`. El mensaje nunca lleva el valor. */
const archivoBase64 = (maxBytes: number) => z.string().superRefine((s, ctx) => {
  if (!BASE64_ESTRICTO.test(s)) {
    ctx.addIssue({ code: 'custom', message: 'No es base64 válido' });
    return;
  }
  const bytes = Buffer.byteLength(s, 'base64');
  if (bytes < 1 || bytes > maxBytes) ctx.addIssue({ code: 'custom', message: `El archivo debe pesar de 1 a ${maxBytes} bytes` });
});

export const BYTES_MAXIMOS_CERTIFICADO = 65536;
export const BYTES_MAXIMOS_LOGO = 512000;

export const esquemaCsc = z.strictObject({
  idCsc: z.string().regex(/^\d{1,4}$/, 'Debe tener de 1 a 4 dígitos'),
  csc: z.string().min(1).max(64),
});

/** CSC propio de un timbrado: mismas reglas que el CSC de ambiente. */
export const esquemaCscTimbrado = esquemaCsc;

export const esquemaCertificadoNuevo = z.strictObject({
  nombreArchivo: texto(1, 255),
  archivoBase64: archivoBase64(BYTES_MAXIMOS_CERTIFICADO),
  clave: z.string().min(1).max(256),
  activar: z.boolean().optional(),
});

export const esquemaAjusteSifen = z.strictObject({
  ambiente: z.enum(['test', 'prod']),
  modoEnvio: z.enum(['sincrono', 'lote']),
  confirmarProduccion: z.literal(true).optional(),
});

export const esquemaAjusteEmision = z.strictObject({
  establecimientoPorDefecto: z.string().regex(/^\d{3}$/, 'Debe tener 3 dígitos'),
  puntoPorDefecto: z.string().regex(/^\d{3}$/, 'Debe tener 3 dígitos'),
  tipoTransaccion: entero(1, 13),
  presencia: entero(1).refine((n) => n <= 6 || n === 9, 'Debe ser de 1 a 6 o 9'),
  unidadMedidaPorDefecto: z.number().int().refine(existeUnidadMedida, 'Código de unidad de medida desconocido'),
  redondeoSedeco: z.boolean(),
  plazoCreditoPorDefecto: z.string().min(2).max(15),
  esperaMaximaSegundos: entero(0, 60),
});

export const esquemaAjusteLotes = z.strictObject({ intervaloSegundos: entero(30, 3600) });
export const esquemaAjusteKude = z.strictObject({ formato: z.enum(['A4', 'Ticket']) });
export const esquemaAjusteCorreo = z.strictObject({
  activo: z.boolean(),
  alAprobarse: z.boolean(),
  remitente: z.union([z.literal(''), z.email()]),
});
export const esquemaAjusteSeguridad = z.strictObject({
  sesionHoras: entero(1, 24),
  maxIntentosLogin: entero(3, 20),
  bloqueoMinutos: entero(1, 1440),
});

export const esquemaLogo = z.strictObject({
  archivoBase64: archivoBase64(BYTES_MAXIMOS_LOGO),
  tipoMime: z.enum(['image/png', 'image/jpeg']),
});

export const esquemaCorreoPrueba = z.strictObject({ para: z.string().trim().pipe(z.email().max(254)) });
