// Tipos de fila y de entrada para la capa de datos (PostgreSQL).
// Deben coincidir con el esquema definido en db/schema.sql.

export interface ProductoRow {
  id: string
  name: string
  sku: string
  barcode: string
  category: string
  price: number
  cost: number
  vat: number
  stock: number
  minimum_stock: number
  color: string
  icon: string
  module: string
  base_unit: string
  laboratory: string | null
  active_ingredient: string | null
  sale_condition: string | null
}

export interface ProductoInput {
  id: string
  name: string
  sku: string
  barcode: string
  category: string
  price: number
  cost: number
  vat: number
  stock: number
  minimum_stock: number
  color: string
  icon: string
  module: string
  base_unit: string
  laboratory?: string | null
  active_ingredient?: string | null
  sale_condition?: string | null
}

export interface LoteRow {
  id: string
  producto_id: string
  expiry: string
  quantity: number
  status: string
}

export interface KardexEntryRow {
  id: string
  date: string
  kind: string
  detail: string
  quantity: number
  unit_cost: number
  balance: number
}

export interface KardexEntryInput {
  id: string
  date: string
  kind: string
  detail: string
  quantity: number
  unit_cost: number
  balance: number
}

export interface PurchaseEntryRow {
  id: string
  supplier: string
  product: string
  presentation: string
  baseUnits: number
  total: number
  date: string
}

export interface PurchaseEntryInput {
  id: string
  supplier: string
  product: string
  presentation: string
  baseUnits: number
  total: number
  date: string
}

export interface SifenDocumentRow {
  id: string
  state: string
  cdc: string
  number: string
  customer: string
  ruc: string
  total: number
  date: string
}

export interface SifenDocumentInput {
  id: string
  state: string
  cdc: string
  number: string
  customer: string
  ruc: string
  total: number
  date: string
}
