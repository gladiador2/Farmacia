export type SifenState = 'approved' | 'contingency' | 'rejected'
export type PosMode = 'touch' | 'keyboard'

// ---------- Catálogo farmacéutico (SPEC 6.1; esquema pos) ----------
export type CondicionVenta = 'venta_libre' | 'bajo_receta' | 'receta_archivada' | 'controlado_psicotropico' | 'controlado_estupefaciente'
export type EstadoLote = 'disponible' | 'cuarentena' | 'bloqueado' | 'retirado'

export interface PresentacionCatalogo {
  id: number
  nombre: string
  factor: number
  /** Lo que se cobra (Gs., IVA incluido). */
  precio: number
  /** Precio de la caja (sugerido por el laboratorio); null = sin descuento predeterminado. Siempre mayor que `precio`. */
  precioLista: number | null
  codigoItem: string
  unidadMedidaSifen: number
  esBase: boolean
  vendible: boolean
  activo: boolean
  orden: number
  codigosBarra: string[]
}

export interface PrincipioCatalogo {
  id: number
  nombre: string
  concentracion: string | null
}

export interface LoteCatalogo {
  id: number
  numero: string
  vencimiento: string | null
  saldo: number
  estado: EstadoLote
  motivoEstado: string | null
  esGenerico: boolean
  recibidoEn: string
  costoUnitario: number
}

export interface ArticuloCatalogo {
  id: number
  sku: string
  nombreComercial: string
  categoria: string
  rubro: 'general' | 'farmacia' | 'bodega'
  laboratorio: string | null
  unidadBase: string
  controlaLote: boolean
  condicionVenta: CondicionVenta
  esControlado: boolean
  listaControl: string | null
  maxUnidadesPorReceta: number | null
  requiereCadenaFrio: boolean
  temperaturaMin: number | null
  temperaturaMax: number | null
  ivaTipo: 1 | 2 | 3 | 4
  ivaTasa: 0 | 5 | 10
  ivaBase: number
  stockMinimo: number
  color: string
  icono: string
  activo: boolean
  principios: PrincipioCatalogo[]
  presentaciones: PresentacionCatalogo[]
  saldoTotal: number
  saldoVendible: number
  proximoVencimiento: string | null
  lotes: LoteCatalogo[]
}

// ---------- Ventas (SPEC 4.7 y 9; esquema pos) ----------
export type EstadoVenta = 'confirmada' | 'anulacion_pendiente' | 'anulada'
export type EstadoDocumentoVenta =
  | 'pendiente' | 'enviando' | 'en_lote' | 'aprobado' | 'aprobado_observacion'
  | 'rechazado' | 'cancelado' | 'inutilizado' | 'error'

export interface DocumentoVenta {
  id: number
  numero: string
  cdc: string
  estado: EstadoDocumentoVenta
  estadoEtiqueta: string
  total: number
  mensajeRespuesta: string | null
  aprobadoEn: string | null
}

export interface VentaResumen {
  id: number
  fecha: string
  estado: EstadoVenta
  total: number
  cantidadItems: number
  usuario: string
  cliente: string | null
  referencia: string | null
  documentoId: number | null
  documento: DocumentoVenta | null
}

export interface VentaItemDetalle {
  id: number
  linea: number
  articuloId: number
  presentacionId: number
  loteId: number
  codigoItem: string
  descripcion: string
  presentacionNombre: string
  numeroLote: string
  vencimiento: string | null
  factor: number
  cantidad: number
  cantidadBase: number
  precioUnitario: number
  /** Descuento por unidad: el predeterminado (precio de lista) más el manual. */
  descuento: number
  /** Parte de `descuento` que viene del precio de lista. */
  descuentoLista: number
  total: number
  ivaTipo: number
  ivaTasa: number
  ivaBase: number
  condicionVenta: CondicionVenta
  esControlado: boolean
  requiereCadenaFrio: boolean
  principios: string | null
  recetaNumero: string | null
  loteSugeridoId: number | null
  loteSugeridoNumero: string | null
  motivoCambioLote: string | null
  autorizadoCambioLotePor: string | null
  autorizadoDispensaPor: string | null
  /** Unidades de la presentación ya devueltas (devoluciones confirmadas o en curso). */
  devuelto: number
}

export interface VentaPagoDetalle {
  tipo: string
  monto: number
  entregado: number | null
  vuelto: number | null
  descripcion: string | null
}

export interface DevolucionResumen {
  id: number
  estado: 'borrador' | 'confirmada' | 'fallida'
  motivo: string
  total: number
  creadaEn: string
  documentoNcId: number | null
  error: string | null
}

export interface AccionVenta {
  permitido: boolean
  motivo: string | null
}

export interface VentaDetalle extends VentaResumen {
  descuentoTotal: number
  /** Lo que el redondeo le bajó al total (lib/ventas/redondeo.ts): la suma de los ítems menos el total. */
  redondeo: number
  /** Una devolución de hoy redondea su importe, como su nota de crédito. */
  redondeoActivo: boolean
  gravada10: number
  iva10: number
  gravada5: number
  iva5: number
  exenta: number
  totalIva: number
  items: VentaItemDetalle[]
  pagos: VentaPagoDetalle[]
  devoluciones: DevolucionResumen[]
  anuladaEn: string | null
  motivoAnulacion: string | null
  anulacionError: string | null
  acciones: { reimprimir: AccionVenta; kude: AccionVenta; anular: AccionVenta; devolver: AccionVenta }
}

export interface ResultadoVenta {
  venta: VentaResumen
  yaExistia: boolean
  documento: DocumentoVenta | null
  advertencias: string[]
}
