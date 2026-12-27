// Completado del JSON mínimo de factura (§8.1–§8.4). Función pura: no toca la base, la configuración ni el logger.
// ADAPTADO para farmacia: mapearItem copia lote/vencimiento y respeta ivaTipo/ivaBase (SPEC 8.6, T29).
import type { TipoPago } from '../domain/catalogos.ts';
import type { ClienteMinimo, DocumentoMinimo } from '../domain/esquemas.ts';
import { ahoraParaguay } from '../domain/fechas.ts';
import { normalizarRuc, tipoContribuyentePorRuc } from '../domain/ruc.ts';

export interface ValoresEmision { // de la configuración (§12.2)
  establecimientoPorDefecto: string; puntoPorDefecto: string; tipoTransaccion: number; presencia: number;
  unidadMedidaPorDefecto: number; plazoCreditoPorDefecto: string;
}
export interface DocumentoCompletado {
  establecimiento: string; punto: string; fecha: string;
  data: Record<string, unknown>; // sin numero ni codigoSeguridadAleatorio
  pagoPorDefecto: boolean; // true si no vinieron pagos en contado (§8.3)
  advertencias: string[];
}

type PagoMinimo = NonNullable<DocumentoMinimo['pagos']>[number];
type TarjetaMinima = NonNullable<PagoMinimo['tarjeta']>;
type CreditoMinimo = NonNullable<DocumentoMinimo['credito']>;
type ItemMinimo = DocumentoMinimo['items'][number];
type Marca = NonNullable<TarjetaMinima['marca']>;
type Procesamiento = NonNullable<TarjetaMinima['procesamiento']>;
type TasaIva = ItemMinimo['iva'];

// Tablas nombre → código de xmlgen (§8.3, §8.4). Tipadas contra las uniones: un nombre sin código no compila.
const CODIGO_PAGO: Record<TipoPago, number> = {
  efectivo: 1, cheque: 2, tarjeta_credito: 3, tarjeta_debito: 4, transferencia: 5, giro: 6, billetera: 7, pago_electronico: 21, otro: 99,
};
const CODIGO_MARCA: Record<Marca, number> = { visa: 1, mastercard: 2, amex: 3, maestro: 4, panal: 5, cabal: 6, otra: 99 };
const CODIGO_PROCESAMIENTO: Record<Procesamiento, number> = { pos: 1, electronico: 2, otro: 9 };
const CODIGO_CONDICION = { contado: 1, credito: 2 } as const;
const CODIGO_CREDITO = { plazo: 1, cuotas: 2 } as const;
const IVA: Record<TasaIva, { ivaTipo: number; ivaProporcion: number; iva: number }> = {
  10: { ivaTipo: 1, ivaProporcion: 100, iva: 10 },
  5: { ivaTipo: 1, ivaProporcion: 100, iva: 5 },
  0: { ivaTipo: 3, ivaProporcion: 0, iva: 0 },
};

const MARCA_POR_DEFECTO: Marca = 'otra';
const DESCRIPCION_MARCA_POR_DEFECTO = 'Otra tarjeta';
const PROCESAMIENTO_POR_DEFECTO: Procesamiento = 'pos';

const CLIENTE_INNOMINADO: Record<string, unknown> = {
  contribuyente: false, documentoTipo: 5, documentoNumero: '0', razonSocial: 'Sin Nombre', tipoOperacion: 2, pais: 'PRY',
};

/** Receptor innominado: no contribuyente con `documentoTipo` 5 (§8.2). */
export function esReceptorInnominado(cliente: Record<string, unknown>): boolean {
  return cliente.contribuyente !== true && cliente.documentoTipo === CLIENTE_INNOMINADO.documentoTipo;
}

/** Mapeo de `ClienteMinimo` al `data.cliente` de xmlgen (§8.2). Las claves opcionales ausentes no se agregan. */
export function mapearCliente(c: ClienteMinimo): { cliente: Record<string, unknown>; advertencias: string[] } {
  const advertencias: string[] = [];
  const cliente: Record<string, unknown> = {};
  if (c.ruc !== undefined) {
    const { numero, ruc } = normalizarRuc(c.ruc, 'cliente.ruc');
    cliente.contribuyente = true;
    cliente.ruc = ruc;
    cliente.tipoContribuyente = c.tipoContribuyente ?? tipoContribuyentePorRuc(numero);
  } else {
    cliente.contribuyente = false;
    cliente.documentoTipo = c.documentoTipo ?? 1;
    if (c.documentoTipoDescripcion !== undefined) cliente.documentoTipoDescripcion = c.documentoTipoDescripcion;
    cliente.documentoNumero = c.documento;
  }
  cliente.razonSocial = c.nombre;
  if (c.nombreFantasia !== undefined) cliente.nombreFantasia = c.nombreFantasia;
  cliente.tipoOperacion = c.tipoOperacion ?? (c.ruc !== undefined ? 1 : 2);
  cliente.pais = 'PRY';
  if (c.email !== undefined) cliente.email = c.email;
  if (c.telefono !== undefined) cliente.telefono = c.telefono;
  if (c.celular !== undefined) cliente.celular = c.celular;
  if (c.codigo !== undefined) cliente.codigo = c.codigo;
  if (c.direccion !== undefined) {
    if (c.ciudad === undefined) {
      advertencias.push('Se omitió cliente.direccion porque falta cliente.ciudad');
    } else {
      cliente.direccion = c.direccion;
      cliente.numeroCasa = c.numeroCasa ?? '0';
      cliente.ciudad = c.ciudad;
    }
  } else if (c.ciudad !== undefined) {
    cliente.ciudad = c.ciudad;
  }
  return { cliente, advertencias };
}

function mapearTarjeta(t: TarjetaMinima): Record<string, unknown> {
  const marca = t.marca ?? MARCA_POR_DEFECTO;
  const info: Record<string, unknown> = { tipo: CODIGO_MARCA[marca] };
  if (marca === 'otra') info.tipoDescripcion = t.marcaDescripcion ?? DESCRIPCION_MARCA_POR_DEFECTO;
  info.medioPago = CODIGO_PROCESAMIENTO[t.procesamiento ?? PROCESAMIENTO_POR_DEFECTO];
  if (t.codigoAutorizacion !== undefined) info.codigoAutorizacion = t.codigoAutorizacion;
  if (t.ultimosDigitos !== undefined) info.numero = t.ultimosDigitos;
  return info;
}

function mapearPago(p: PagoMinimo): Record<string, unknown> {
  const entrega: Record<string, unknown> = { tipo: CODIGO_PAGO[p.tipo], monto: p.monto, moneda: 'PYG' };
  if (p.tipo === 'otro') entrega.tipoDescripcion = p.descripcion;
  if (p.tipo === 'tarjeta_credito' || p.tipo === 'tarjeta_debito') entrega.infoTarjeta = mapearTarjeta(p.tarjeta ?? {});
  if (p.tipo === 'cheque' && p.cheque !== undefined) {
    entrega.infoCheque = { numeroCheque: p.cheque.numero, banco: p.cheque.banco };
  }
  return entrega;
}

function mapearCredito(c: CreditoMinimo | undefined, plazoPorDefecto: string): Record<string, unknown> {
  if (c?.tipo === 'cuotas') {
    return {
      tipo: CODIGO_CREDITO.cuotas,
      cuotas: c.cuotas.length,
      infoCuotas: c.cuotas.map((q) => ({ moneda: 'PYG', monto: q.monto, vencimiento: q.vencimiento })),
    };
  }
  return { tipo: CODIGO_CREDITO.plazo, plazo: c?.plazo ?? plazoPorDefecto };
}

function mapearItem(i: ItemMinimo, unidadPorDefecto: number): Record<string, unknown> {
  const item: Record<string, unknown> = {
    codigo: i.codigo,
    descripcion: i.descripcion,
    cantidad: i.cantidad,
    precioUnitario: i.precioUnitario,
    unidadMedida: i.unidadMedida ?? unidadPorDefecto,
    // ADAPTADO para farmacia: con ivaTipo explícito se arma la afectación (gravado parcial incluido).
    ...(i.ivaTipo === undefined
      ? IVA[i.iva]
      : { ivaTipo: i.ivaTipo, ivaProporcion: i.ivaTipo === 4 ? (i.ivaBase ?? 0) : i.ivaTipo === 1 ? 100 : 0, iva: i.iva }),
  };
  // ADAPTADO para farmacia: xmlgen arma gRasMerc con lote y vencimiento.
  if (i.lote !== undefined) item.lote = i.lote;
  if (i.vencimiento !== undefined) item.vencimiento = i.vencimiento;
  if (i.descuento !== undefined) item.descuento = i.descuento;
  if (i.observacion !== undefined) item.observacion = i.observacion;
  return item;
}

export function completarDocumento(minimo: DocumentoMinimo, valores: ValoresEmision, ahora: Date): DocumentoCompletado {
  const establecimiento = minimo.establecimiento ?? valores.establecimientoPorDefecto;
  const punto = minimo.punto ?? valores.puntoPorDefecto;
  const fecha = minimo.fecha ?? ahoraParaguay(ahora);
  const advertencias: string[] = [];

  let cliente: Record<string, unknown> = { ...CLIENTE_INNOMINADO };
  if (minimo.cliente !== undefined) {
    const mapeado = mapearCliente(minimo.cliente);
    cliente = mapeado.cliente;
    advertencias.push(...mapeado.advertencias);
  }

  const credito = minimo.condicion === 'credito';
  const pagoPorDefecto = !credito && minimo.pagos === undefined;
  let condicion: Record<string, unknown>;
  if (credito) {
    condicion = { tipo: CODIGO_CONDICION.credito, credito: mapearCredito(minimo.credito, valores.plazoCreditoPorDefecto) };
  } else {
    const entregas = minimo.pagos?.map(mapearPago) ?? [{ tipo: CODIGO_PAGO.efectivo, monto: 0, moneda: 'PYG' }];
    condicion = { tipo: CODIGO_CONDICION.contado, entregas };
  }

  const data: Record<string, unknown> = {
    tipoDocumento: 1,
    establecimiento,
    punto,
    fecha,
    tipoEmision: 1,
    tipoTransaccion: valores.tipoTransaccion,
    tipoImpuesto: 1,
    moneda: 'PYG',
    factura: { presencia: valores.presencia },
    cliente,
    condicion,
    items: minimo.items.map((i) => mapearItem(i, valores.unidadMedidaPorDefecto)),
  };
  if (minimo.observacion !== undefined) data.observacion = minimo.observacion;

  return { establecimiento, punto, fecha, data, pagoPorDefecto, advertencias };
}
