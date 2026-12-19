export type VatRate = 10 | 5 | 0
export type SifenState = 'approved' | 'contingency' | 'rejected'
export type PosMode = 'touch' | 'keyboard'

export type ProductModule = 'general' | 'pharmacy' | 'warehouse'

export interface ProductPresentation {
  label: string
  factor: number
  price: number
}

export interface PosModules {
  pharmacy: boolean
  warehouse: boolean
}

export interface BatchLot {
  id: string
  expiry: string
  quantity: number
  status: 'available' | 'soon' | 'expired'
}

export interface Product {
  id: string
  name: string
  sku: string
  barcode: string
  category: string
  price: number
  vat: VatRate
  stock: number
  minimumStock: number
  color: string
  icon: string
  module?: ProductModule
  baseUnit?: string
  cost?: number
  laboratory?: string
  activeIngredient?: string
  saleCondition?: 'Venta libre' | 'Bajo receta' | 'Controlado'
  presentations?: ProductPresentation[]
  lots?: BatchLot[]
}

export interface CartItem {
  lineId: string
  product: Product
  quantity: number
  presentation?: ProductPresentation
  batchLotId?: string
}

export interface KardexEntry {
  id: string
  date: string
  kind: 'Entrada' | 'Salida'
  detail: string
  quantity: number
  unitCost: number
  balance: number
}

export interface PurchaseEntry {
  id: string
  supplier: string
  product: string
  presentation: string
  baseUnits: number
  total: number
  date: string
}

export interface SifenDocument {
  id: string
  state: SifenState
  cdc: string
  number: string
  customer: string
  ruc: string
  total: number
  date: string
}
