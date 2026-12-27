// Completado de la nota de crédito (§8.6). Funciones puras: los datos de la factura los carga src/nucleo/emision.ts.
import type { DetalleError } from '../domain/contratos.ts';
import { ErrorApi } from '../domain/errores.ts';
import type { NotaCreditoMinima } from '../domain/esquemas.ts';
import { ahoraParaguay } from '../domain/fechas.ts';
import { esReceptorInnominado, mapearCliente, type DocumentoCompletado, type ValoresEmision } from './documento.ts';

export interface FacturaOrigen {
  cdc: string;
  data: Record<string, unknown>; // json_completo.data de la factura
  clienteNominado: Record<string, unknown> | null; // eventos.datos.cliente de la nominación registrada, si la hay
  // Cantidad ya acreditada por código en notas de crédito activas. Un Map y no un objeto: un código como `constructor` o
  // `__proto__` leería una propiedad heredada de Object.prototype y se saltaría la regla 3 de §8.6.
  acreditado: ReadonlyMap<string, number>;
}

const TOLERANCIA = 1e-6; // §8.6 regla 3
const MENSAJE_SIN_DETALLE = 'La factura no tiene el detalle guardado';
/** Mensaje del 422 de una nota de crédito que no cumple §8.6, al emitirla y al corregirla. */
export const MENSAJE_NOTA_INVALIDA = 'La nota de crédito no es válida';
const CAMPOS_COPIADOS = ['descripcion', 'unidadMedida', 'ivaTipo', 'ivaProporcion', 'iva'] as const;

interface LineaFactura {
  primera: Record<string, unknown>; // datos de la primera línea con el código
  cantidad: number; // suma de las líneas
  precioMaximo: number; // mayor precioUnitario − descuento
}

function esRegistro(v: unknown): v is Record<string, unknown> {
  return typeof v === 'object' && v !== null && !Array.isArray(v);
}
function esNumero(v: unknown): v is number {
  return typeof v === 'number' && Number.isFinite(v);
}
function redondear(n: number): number {
  return Number(n.toFixed(8));
}

/** Agrupa por código los ítems guardados de la factura. */
function agruparItems(data: Record<string, unknown>): Map<string, LineaFactura> {
  const items = data.items;
  if (!Array.isArray(items)) throw new ErrorApi('ESTADO_NO_PERMITE', MENSAJE_SIN_DETALLE);
  const porCodigo = new Map<string, LineaFactura>();
  for (const item of items as unknown[]) {
    if (!esRegistro(item) || typeof item.codigo !== 'string' || !esNumero(item.cantidad) || !esNumero(item.precioUnitario)) {
      throw new ErrorApi('ESTADO_NO_PERMITE', MENSAJE_SIN_DETALLE);
    }
    const descuento = esNumero(item.descuento) ? item.descuento : 0;
    const precio = item.precioUnitario - descuento;
    const previa = porCodigo.get(item.codigo);
    if (previa === undefined) {
      porCodigo.set(item.codigo, { primera: item, cantidad: item.cantidad, precioMaximo: precio });
    } else {
      previa.cantidad += item.cantidad;
      previa.precioMaximo = Math.max(previa.precioMaximo, precio);
    }
  }
  return porCodigo;
}

function resolverCliente(nc: NotaCreditoMinima, factura: FacturaOrigen): { cliente: Record<string, unknown>; advertencias: string[] } {
  if (nc.cliente !== undefined) return mapearCliente(nc.cliente);
  if (factura.clienteNominado !== null) return { cliente: structuredClone(factura.clienteNominado), advertencias: [] };
  const cliente = factura.data.cliente;
  if (!esRegistro(cliente)) throw new ErrorApi('ESTADO_NO_PERMITE', MENSAJE_SIN_DETALLE);
  return { cliente: structuredClone(cliente), advertencias: [] };
}

/** `data.documentoAsociado` de una nota de crédito: la factura electrónica de origen, por su CDC (§8.6 regla 5). */
export function documentoAsociadoDe(cdc: string): Record<string, unknown> {
  return { formato: 1, tipo: 1, cdc };
}

/** Lo resuelto para una línea de la nota: la primera línea de la factura con ese código y el precio unitario de la nota. */
export interface LineaResuelta {
  primera: Record<string, unknown>;
  precioUnitario: number;
}

/**
 * §8.6 regla 2: una línea de la nota de crédito como la arma la emisión. Código y cantidad del pedido, el precio unitario
 * resuelto, y de la primera línea de la factura con ese código, `descripcion`, `unidadMedida`, `ivaTipo`, `ivaProporcion`
 * e `iva` (solo los que esa línea tiene). Nada más: un campo que el pedido agregue no pasa.
 */
export function lineaDeNotaCredito(pedido: { codigo: string; cantidad: number }, linea: LineaResuelta): Record<string, unknown> {
  const item: Record<string, unknown> = { codigo: pedido.codigo, cantidad: pedido.cantidad, precioUnitario: linea.precioUnitario };
  for (const campo of CAMPOS_COPIADOS) {
    if (linea.primera[campo] !== undefined) item[campo] = linea.primera[campo];
  }
  return item;
}

/**
 * §8.6 reglas 2 y 3 sobre las líneas `{ codigo, cantidad, precioUnitario?, descuento? }` de una nota de crédito, contra el
 * detalle guardado de la factura y lo ya acreditado en sus notas activas. Es la única copia de estas reglas: la usan la
 * emisión (`completarNotaCredito`) y la corrección de una nota rechazada (§9.4), cuyos ítems llegan sin tipar y que, como la
 * emisión, arma sus líneas con `lineaDeNotaCredito`; por eso una
 * cantidad o un precio que no son números se rechazan (xmlgen los convertiría y saltarían el control). Sin `precioUnitario`
 * vale el precio efectivo. La nota no lleva descuento. Devuelve los detalles (rutas `items[i].<campo>`) y, por línea, lo
 * resuelto (null si el código o el precio no sirven); lo resuelto solo vale si no hay detalles. Todo lo que se busca por
 * código está en un Map, nunca en un objeto: así un código como `constructor` o `__proto__` no lee nada heredado.
 */
export function validarItemsNotaCredito(
  items: readonly unknown[],
  factura: Pick<FacturaOrigen, 'data' | 'acreditado'>,
): { detalles: DetalleError[]; lineas: Array<LineaResuelta | null> } {
  const facturados = agruparItems(factura.data);
  const detalles: DetalleError[] = [];
  const lineas: Array<LineaResuelta | null> = [];
  const pedidoAntes = new Map<string, number>(); // cantidad de ese código en las líneas anteriores de esta nota

  items.forEach((item, i) => {
    const pedido: Record<string, unknown> = esRegistro(item) ? item : {};
    const codigo = typeof pedido.codigo === 'string' ? pedido.codigo : null;
    const linea = codigo === null ? undefined : facturados.get(codigo);
    let resuelta: LineaResuelta | null = null;
    if (codigo === null || linea === undefined) {
      detalles.push({ ruta: `items[${i}].codigo`, mensaje: `El código ${String(pedido.codigo)} no está en la factura` });
    } else {
      const precio = pedido.precioUnitario ?? linea.precioMaximo;
      if (!esNumero(precio) || precio < 0) {
        detalles.push({ ruta: `items[${i}].precioUnitario`, mensaje: 'El precio unitario debe ser un número mayor o igual a 0' });
      } else {
        if (precio > linea.precioMaximo + TOLERANCIA) {
          detalles.push({ ruta: `items[${i}].precioUnitario`, mensaje: `No puede superar el precio facturado (${linea.precioMaximo})` });
        }
        resuelta = { primera: linea.primera, precioUnitario: precio };
      }
      const cantidad = pedido.cantidad;
      if (!esNumero(cantidad) || cantidad <= 0) {
        detalles.push({ ruta: `items[${i}].cantidad`, mensaje: 'La cantidad debe ser un número mayor que 0' });
      } else {
        const yaAcreditado = (factura.acreditado.get(codigo) ?? 0) + (pedidoAntes.get(codigo) ?? 0);
        const disponible = linea.cantidad - yaAcreditado;
        if (cantidad > disponible + TOLERANCIA) {
          detalles.push({
            ruta: `items[${i}].cantidad`,
            mensaje: `Para ${codigo} quedan ${redondear(disponible)} disponibles (facturado ${linea.cantidad}, ya acreditado ${redondear(yaAcreditado)})`,
          });
        }
        pedidoAntes.set(codigo, (pedidoAntes.get(codigo) ?? 0) + cantidad);
      }
    }
    const descuento = pedido.descuento;
    if (descuento !== undefined && descuento !== null && descuento !== 0) {
      detalles.push({ ruta: `items[${i}].descuento`, mensaje: 'La nota de crédito no lleva descuento' });
    }
    lineas.push(resuelta);
  });
  return { detalles, lineas };
}

export function completarNotaCredito(
  nc: NotaCreditoMinima, factura: FacturaOrigen, valores: ValoresEmision, ahora: Date,
): DocumentoCompletado {
  const { detalles, lineas } = validarItemsNotaCredito(nc.items, factura);
  const items: Record<string, unknown>[] = [];
  nc.items.forEach((pedido, i) => {
    const linea = lineas[i];
    if (linea === null || linea === undefined) return;
    items.push(lineaDeNotaCredito(pedido, linea));
  });

  const { cliente, advertencias } = resolverCliente(nc, factura);
  if (esReceptorInnominado(cliente)) {
    detalles.push({ ruta: 'cliente', mensaje: 'SIFEN no admite notas de crédito a un receptor innominado: indicá el cliente' });
  }
  if (detalles.length > 0) throw new ErrorApi('VALIDACION_SIFEN', MENSAJE_NOTA_INVALIDA, detalles);

  const fecha = ahoraParaguay(ahora);
  const data: Record<string, unknown> = {
    tipoDocumento: 5,
    establecimiento: valores.establecimientoPorDefecto,
    punto: valores.puntoPorDefecto,
    fecha,
    tipoEmision: 1,
    tipoImpuesto: 1,
    moneda: 'PYG',
    cliente,
    items,
    documentoAsociado: documentoAsociadoDe(factura.cdc),
    notaCreditoDebito: { motivo: nc.motivo },
  };
  if (nc.observacion !== undefined) data.observacion = nc.observacion;
  return {
    establecimiento: valores.establecimientoPorDefecto, punto: valores.puntoPorDefecto, fecha, data, pagoPorDefecto: false, advertencias,
  };
}
