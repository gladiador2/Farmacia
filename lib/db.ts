import { Client } from 'pg'
import type {
  KardexEntryInput,
  KardexEntryRow,
  ProductoInput,
  ProductoRow,
  PurchaseEntryInput,
  PurchaseEntryRow,
  SifenDocumentInput,
  SifenDocumentRow,
} from './db-types'

const connectionString = process.env.DATABASE_URL

let client: Client | null = null

async function getClient(): Promise<Client> {
  if (!client) {
    if (!connectionString) {
      throw new Error('La variable de entorno DATABASE_URL no está definida')
    }
    client = new Client({ connectionString })
    await client.connect()
  }
  return client
}

async function query<T>(sql: string, params?: unknown[]): Promise<T[]> {
  const client = await getClient()
  const result = await client.query(sql, params)
  return result.rows as T[]
}

// ---------- Consultas ----------

export async function getProducts(): Promise<ProductoRow[]> {
  return query<ProductoRow>(
    `SELECT id, name, sku, barcode, category, price, cost, vat, stock, minimum_stock, color, icon, module, base_unit, laboratory, active_ingredient, sale_condition
     FROM producto`
  )
}

export async function getKardexEntries(): Promise<KardexEntryRow[]> {
  return query<KardexEntryRow>(
    `SELECT id, date, kind, detail, quantity, unit_cost, balance
     FROM kardex_entry`
  )
}

export async function getPurchaseEntries(): Promise<PurchaseEntryRow[]> {
  return query<PurchaseEntryRow>(
    `SELECT id, supplier, product, presentation, "baseUnits", total, date
     FROM purchase_entry`
  )
}

export async function getSifenDocuments(): Promise<SifenDocumentRow[]> {
  return query<SifenDocumentRow>(
    `SELECT id, state, cdc, number, customer, ruc, total, date
     FROM sifen_document`
  )
}

// ---------- Mutaciones ----------

export async function createProduct(input: ProductoInput): Promise<ProductoRow> {
  const client = await getClient()
  const sql = `INSERT INTO producto (id, name, sku, barcode, category, price, cost, vat, stock, minimum_stock, color, icon, module, base_unit, laboratory, active_ingredient, sale_condition)
    VALUES ($1,$2,$3,$4,$5,$6,$7,$8,$9,$10,$11,$12,$13,$14,$15,$16,$17)
    RETURNING id, name, sku, barcode, category, price, cost, vat, stock, minimum_stock, color, icon, module, base_unit, laboratory, active_ingredient, sale_condition`
  const params: unknown[] = [
    input.id,
    input.name,
    input.sku,
    input.barcode,
    input.category,
    input.price,
    input.cost,
    input.vat,
    input.stock,
    input.minimum_stock,
    input.color,
    input.icon,
    input.module,
    input.base_unit,
    input.laboratory ?? null,
    input.active_ingredient ?? null,
    input.sale_condition ?? null,
  ]
  const result = await client.query(sql, params)
  return result.rows[0] as ProductoRow
}

export async function createKardexEntry(input: KardexEntryInput): Promise<KardexEntryRow> {
  const client = await getClient()
  const sql = `INSERT INTO kardex_entry (id, date, kind, detail, quantity, unit_cost, balance)
    VALUES ($1,$2,$3,$4,$5,$6,$7)
    RETURNING id, date, kind, detail, quantity, unit_cost, balance`
  const params: unknown[] = [input.id, input.date, input.kind, input.detail, input.quantity, input.unit_cost, input.balance]
  const result = await client.query(sql, params)
  return result.rows[0] as KardexEntryRow
}

export async function createPurchaseEntry(input: PurchaseEntryInput): Promise<PurchaseEntryRow> {
  const client = await getClient()
  const sql = `INSERT INTO purchase_entry (id, supplier, product, presentation, "baseUnits", total, date)
    VALUES ($1,$2,$3,$4,$5,$6,$7)
    RETURNING id, supplier, product, presentation, "baseUnits", total, date`
  const params: unknown[] = [input.id, input.supplier, input.product, input.presentation, input.baseUnits, input.total, input.date]
  const result = await client.query(sql, params)
  return result.rows[0] as PurchaseEntryRow
}

export async function createSifenDocument(input: SifenDocumentInput): Promise<SifenDocumentRow> {
  const client = await getClient()
  const sql = `INSERT INTO sifen_document (id, state, cdc, number, customer, ruc, total, date)
    VALUES ($1,$2,$3,$4,$5,$6,$7,$8)
    RETURNING id, state, cdc, number, customer, ruc, total, date`
  const params: unknown[] = [input.id, input.state, input.cdc, input.number, input.customer, input.ruc, input.total, input.date]
  const result = await client.query(sql, params)
  return result.rows[0] as SifenDocumentRow
}
