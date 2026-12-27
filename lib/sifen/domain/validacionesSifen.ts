import type { DetalleError } from './contratos.ts';
import { fechaParaguayAUtc, horasDesde } from './fechas.ts';

export interface ResultadoValidacion { errores: DetalleError[]; advertencias: string[] }

type Obj = Record<string, unknown>;

const esObjeto = (v: unknown): v is Obj => typeof v === 'object' && v !== null && !Array.isArray(v);
const esTexto = (v: unknown): v is string => typeof v === 'string';
const vacio = (v: unknown): boolean => !esTexto(v) || v.trim().length === 0;
const largoEntre = (v: unknown, min: number, max: number): boolean => esTexto(v) && v.length >= min && v.length <= max;

const MAX_ITEMS = 999;
const HORAS_EXTEMPORANEA = 120;
const HORAS_MAXIMA = 720;
const TOTAL_INNOMINADO_MAXIMO = 60_000_000;

function esInnominado(cliente: unknown): boolean {
  return esObjeto(cliente) && cliente['contribuyente'] !== true && cliente['documentoTipo'] === 5;
}

function validarItems(data: Obj, errores: DetalleError[]): void {
  const items = data['items'];
  if (!Array.isArray(items) || items.length < 1 || items.length > MAX_ITEMS) {
    errores.push({ ruta: 'items', mensaje: `debe tener entre 1 y ${MAX_ITEMS} ítems` });
    return;
  }
  items.forEach((it: unknown, i) => {
    const o = esObjeto(it) ? it : {};
    if (vacio(o['codigo'])) {
      errores.push({ ruta: `items[${i}].codigo`, mensaje: 'el código del ítem es obligatorio y no puede estar vacío ni tener solo espacios' });
    }
    if (vacio(o['descripcion'])) {
      errores.push({ ruta: `items[${i}].descripcion`, mensaje: 'la descripción del ítem es obligatoria y no puede estar vacía ni tener solo espacios' });
    }
  });
}

function validarIdentificadores(data: Obj, errores: DetalleError[]): void {
  const numero = data['numero'];
  if (numero !== undefined && !(typeof numero === 'number' && Number.isInteger(numero) && numero >= 1 && numero <= 9999999)) {
    errores.push({ ruta: 'numero', mensaje: 'el número debe ser un entero entre 1 y 9999999' });
  }
  const csa = data['codigoSeguridadAleatorio'];
  if (csa !== undefined && !(esTexto(csa) && /^\d{9}$/.test(csa) && csa !== '000000000')) {
    errores.push({ ruta: 'codigoSeguridadAleatorio', mensaje: 'el código de seguridad debe tener 9 dígitos y ser distinto de 000000000' });
  }
}

function validarCliente(data: Obj, errores: DetalleError[]): void {
  const c = data['cliente'];
  if (!esObjeto(c)) return;
  if (c['contribuyente'] === true && c['tipoContribuyente'] !== 1 && c['tipoContribuyente'] !== 2) {
    errores.push({ ruta: 'cliente.tipoContribuyente', mensaje: 'el tipo de contribuyente debe ser 1 (persona física) o 2 (persona jurídica)' });
  }
  if (c['documentoTipo'] === 9 && vacio(c['documentoTipoDescripcion'])) {
    errores.push({ ruta: 'cliente.documentoTipoDescripcion', mensaje: 'con documentoTipo 9 (otro) hay que indicar la descripción del tipo de documento' });
  }
  if (c['tipoOperacion'] !== 1 && c['tipoOperacion'] !== 2) {
    errores.push({ ruta: 'cliente.tipoOperacion', mensaje: 'el tipo de operación debe ser 1 (B2B) o 2 (B2C); B2G queda fuera de alcance' });
  } else if (esInnominado(c) && c['tipoOperacion'] !== 2) {
    errores.push({ ruta: 'cliente.tipoOperacion', mensaje: 'un receptor innominado solo admite tipoOperacion 2 (B2C)' });
  }
  if (esInnominado(c) && data['tipoDocumento'] === 5) {
    errores.push({ ruta: 'cliente', mensaje: 'no se puede emitir una nota de crédito a un receptor innominado; hay que identificar al cliente' });
  }
}

function validarEntrega(e: unknown, ruta: string, errores: DetalleError[]): void {
  if (!esObjeto(e)) return;
  const monto = e['monto'];
  if (typeof monto !== 'number' || !Number.isFinite(monto) || monto < 0) {
    errores.push({ ruta: `${ruta}.monto`, mensaje: 'el monto debe ser un número finito mayor o igual a 0' });
  }
  if (e['tipo'] === 99 && !largoEntre(e['tipoDescripcion'], 4, 30)) {
    errores.push({ ruta: `${ruta}.tipoDescripcion`, mensaje: 'con el tipo de pago 99 la descripción debe tener entre 4 y 30 caracteres' });
  }
  const t = e['infoTarjeta'];
  if (esObjeto(t)) {
    const rt = `${ruta}.infoTarjeta`;
    // ADAPTADO para farmacia: infoTarjeta.tipo es la MARCA de la tarjeta (iDenTarj de xmlgen: 1 Visa, 2 Mastercard,
    // 3 Amex, 4 Maestro, 5 Panal, 6 Cabal, 99 otra), no «crédito/débito» (eso lo da el tipo de pago: 3 crédito, 4 débito).
    // Antes se exigía {1,2,99} y rechazaba amex/maestro/panal/cabal (y aceptaba mastercard como si fuera «débito»).
    const marca = t['tipo'];
    if (marca !== 1 && marca !== 2 && marca !== 3 && marca !== 4 && marca !== 5 && marca !== 6 && marca !== 99) {
      errores.push({ ruta: `${rt}.tipo`, mensaje: 'la marca de la tarjeta debe ser 1 (Visa), 2 (Mastercard), 3 (Amex), 4 (Maestro), 5 (Panal), 6 (Cabal) o 99 (otra)' });
    } else if (marca === 99 && !largoEntre(t['tipoDescripcion'], 4, 20)) {
      errores.push({ ruta: `${rt}.tipoDescripcion`, mensaje: 'con la marca de tarjeta 99 la descripción debe tener entre 4 y 20 caracteres' });
    }
    if (t['medioPago'] !== 1 && t['medioPago'] !== 2 && t['medioPago'] !== 9) {
      errores.push({ ruta: `${rt}.medioPago`, mensaje: 'el medio de procesamiento debe ser 1 (POS), 2 (electrónico) o 9 (otro)' });
    }
    const ca = t['codigoAutorizacion'];
    if (ca !== undefined && !(esTexto(ca) && /^[1-9]\d{5,9}$/.test(ca))) {
      errores.push({ ruta: `${rt}.codigoAutorizacion`, mensaje: 'el código de autorización debe tener de 6 a 10 dígitos y no empezar con 0' });
    }
  }
  const ch = e['infoCheque'];
  if (esObjeto(ch)) {
    const rc = `${ruta}.infoCheque`;
    if (!(esTexto(ch['numeroCheque']) && /^\d{8}$/.test(ch['numeroCheque']))) {
      errores.push({ ruta: `${rc}.numeroCheque`, mensaje: 'el número de cheque debe tener exactamente 8 dígitos' });
    }
    if (!largoEntre(ch['banco'], 4, 20)) {
      errores.push({ ruta: `${rc}.banco`, mensaje: 'el banco emisor debe tener entre 4 y 20 caracteres' });
    }
  }
}

function validarCondicion(data: Obj, errores: DetalleError[]): void {
  const cond = data['condicion'];
  if (!esObjeto(cond)) return;
  if (Array.isArray(cond['entregas'])) {
    cond['entregas'].forEach((e: unknown, i) => validarEntrega(e, `condicion.entregas[${i}]`, errores));
  }
  const credito = cond['credito'];
  if (esObjeto(credito) && Array.isArray(credito['infoCuotas'])) {
    credito['infoCuotas'].forEach((q: unknown, i) => {
      const monto = esObjeto(q) ? q['monto'] : undefined;
      if (typeof monto !== 'number' || !Number.isFinite(monto) || monto <= 0) {
        errores.push({ ruta: `condicion.credito.infoCuotas[${i}].monto`, mensaje: 'el monto de la cuota debe ser un número mayor a 0' });
      }
    });
  }
}

function validarTextos(data: Obj, errores: DetalleError[]): void {
  const obs = data['observacion'];
  if (obs !== undefined && !(esTexto(obs) && obs.length <= 3000)) {
    errores.push({ ruta: 'observacion', mensaje: 'la observación no puede superar los 3000 caracteres' });
  }
  const desc = data['descripcion'];
  if (desc !== undefined && vacio(desc)) {
    errores.push({ ruta: 'descripcion', mensaje: 'la descripción del documento no puede estar vacía ni tener solo espacios' });
  }
}

function validarFecha(data: Obj, ahora: Date, errores: DetalleError[], advertencias: string[]): void {
  const fecha = data['fecha'];
  let utc: Date | null = null;
  if (esTexto(fecha)) {
    try { utc = fechaParaguayAUtc(fecha); } catch { utc = null; }
  }
  if (!utc) {
    errores.push({ ruta: 'fecha', mensaje: 'la fecha debe tener el formato exacto YYYY-MM-DDTHH:mm:ss y existir' });
    return;
  }
  const horas = horasDesde(utc, ahora);
  if (horas > HORAS_MAXIMA) {
    errores.push({ ruta: 'fecha', mensaje: `la fecha de emisión tiene más de ${HORAS_MAXIMA} horas de antigüedad; SIFEN no la admite` });
  } else if (horas > HORAS_EXTEMPORANEA) {
    advertencias.push(`La fecha de emisión tiene más de ${HORAS_EXTEMPORANEA} horas: será una transmisión extemporánea`);
  }
}

// Reglas del XSD y del Manual Técnico que xmlgen no controla (§8.5). Pura: no consulta base ni xmlgen.
export function validarDataSifen(data: Record<string, unknown>, ahora: Date): ResultadoValidacion {
  const errores: DetalleError[] = [];
  const advertencias: string[] = [];
  validarItems(data, errores);
  validarIdentificadores(data, errores);
  validarCliente(data, errores);
  if (data['moneda'] !== 'PYG') errores.push({ ruta: 'moneda', mensaje: "solo se admite la moneda 'PYG'" });
  validarCondicion(data, errores);
  validarTextos(data, errores);
  validarFecha(data, ahora, errores, advertencias);
  return { errores, advertencias };
}

// Después de la primera generación, cuando ya se conoce el total general. La advertencia de redondeo la agrega la emisión.
export function validarTotales(data: Record<string, unknown>, totalGeneral: number): ResultadoValidacion {
  const errores: DetalleError[] = [];
  if (esInnominado(data['cliente']) && totalGeneral >= TOTAL_INNOMINADO_MAXIMO) {
    errores.push({ ruta: 'cliente', mensaje: 'para ventas de 60.000.000 Gs. o más hay que identificar al cliente' });
  }
  return { errores, advertencias: [] };
}
