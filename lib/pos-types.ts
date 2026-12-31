import type { SucursalRef } from './sucursales/alcance.ts'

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
  sucursal: SucursalRef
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
  /** En qué caja y en qué arqueo se cobró; null en las ventas de antes de las cajas. */
  caja: { nombre: string; arqueoId: number } | null
  /** Lo que falta devolverle al cliente si se anula o se devuelve, por medio de pago. */
  porDevolver: ImporteMedio[]
  devoluciones: DevolucionResumen[]
  anuladaEn: string | null
  motivoAnulacion: string | null
  anulacionError: string | null
  acciones: { reimprimir: AccionVenta; kude: AccionVenta; anular: AccionVenta; devolver: AccionVenta }
}

// ---------- Caja (esquema pos; lib/caja) ----------
export type MedioCaja = 'efectivo' | 'tarjeta_debito' | 'tarjeta_credito' | 'transferencia' | 'billetera' | 'pago_electronico' | 'otro'
export type TipoMovimientoCaja = 'venta' | 'anulacion' | 'devolucion' | 'ingreso' | 'retiro'

export interface ImporteMedio {
  medio: MedioCaja
  monto: number
}

/** Una sucursal, para administrarla. Lo que ve cada usuario de ellas va en su sesión (lib/sucursales/alcance.ts). */
export interface SucursalDetalle {
  id: number
  nombre: string
  activa: boolean
  /** Con qué factura; null = con «Emisión por defecto»: es la que ya estaba y todavía no hay otra. */
  establecimiento: string | null
  punto: string | null
  /** Cuántos trabajan ahí, de los que pueden entrar al sistema. */
  usuarios: number
  /** Lo que le falta para abrir, o para seguir facturando si ya está abierta. */
  faltantes: string[]
}

/** Un punto de expedición de un establecimiento con el que no factura ninguna sucursal. */
export interface PuntoLibre {
  establecimiento: string
  punto: string
  nombre: string | null
}

export interface ListaSucursales {
  sucursales: SucursalDetalle[]
  /** Falso mientras la base admite una sola. */
  puedeCrear: boolean
  puntosLibres: PuntoLibre[]
}

/** Una caja y, si está abierta, el arqueo que tiene en curso. */
export interface CajaEstado {
  id: number
  sucursalId: number
  nombre: string
  activa: boolean
  arqueo: { id: number; abiertoEn: string; abiertoPor: string } | null
  /** Lo que se confirmó con la caja cerrada: entra en su próximo arqueo. Null si no hay nada. */
  enEspera: { cantidad: number; efectivo: number } | null
}

/** Un renglón de las cuentas: el fondo, o todas las operaciones de un tipo. Lo que sale va en negativo. */
export interface FilaArqueo {
  tipo: 'fondo' | TipoMovimientoCaja
  /** Cuántas operaciones; null en el fondo. */
  cantidad: number | null
  montos: Partial<Record<MedioCaja, number>>
  total: number
}

export interface CuentaMedio {
  medio: MedioCaja
  /** Lo que tiene que haber. */
  esperado: number
  /** Lo que se contó y la diferencia (contado menos esperado): solo con el arqueo cerrado. */
  contado: number | null
  diferencia: number | null
}

export interface CuentasArqueo {
  filas: FilaArqueo[]
  medios: CuentaMedio[]
  esperado: number
  contado: number | null
  diferencia: number | null
}

export interface ArqueoDetalle {
  id: number
  sucursal: SucursalRef
  cajaId: number
  caja: string
  abiertoEn: string
  abiertoPor: string
  cerradoEn: string | null
  cerradoPor: string | null
  fondoInicial: number
  observacion: string | null
  /** Null: la caja está abierta y quien la mira cuenta sin ver lo que tiene que haber. */
  cuentas: CuentasArqueo | null
  /** El último movimiento que entró. El cierre lo manda: si entró otro mientras se contaba, hay que contar de nuevo. */
  ultimoMovimientoId: number
  /** Lo que todavía espera la respuesta de SIFEN en esta caja: entra cuando se confirme. */
  porConfirmar: { anulaciones: number; devoluciones: number }
}

export interface ArqueoResumen {
  id: number
  sucursal: SucursalRef
  cajaId: number
  caja: string
  abiertoEn: string
  abiertoPor: string
  cerradoEn: string | null
  cerradoPor: string | null
  /** Null mientras está abierto. */
  esperado: number | null
  contado: number | null
  /** Los medios que no coincidieron (contado menos esperado). */
  diferencias: ImporteMedio[]
}

/** Una operación del arqueo. Una venta pagada con dos medios son dos renglones. */
export interface OperacionCaja {
  id: number
  fecha: string
  tipo: TipoMovimientoCaja
  medio: MedioCaja
  /** Con signo: lo que sale va en negativo. */
  monto: number
  ventaId: number | null
  devolucionId: number | null
  factura: string | null
  notaCredito: string | null
  cliente: string | null
  usuario: string
  motivo: string | null
}

export interface ResultadoVenta {
  venta: VentaResumen
  yaExistia: boolean
  documento: DocumentoVenta | null
  advertencias: string[]
}
