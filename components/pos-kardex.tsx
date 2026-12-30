'use client'

import { useEffect, useState } from 'react'
import { Search } from 'lucide-react'
import { ErrorApiPos, llamarApi } from '@/lib/api-cliente'
import type { MovimientoKardex } from '@/lib/inventario/movimientos'
import { fechaDia, fechaHora, money } from '@/lib/format'
import styles from './pos-workspace.module.css'

const TIPOS: Record<string, string> = {
  apertura: 'Apertura', ingreso_compra: 'Ingreso de compra', venta: 'Venta', anulacion_venta: 'Anulación de venta',
  devolucion_venta: 'Devolución', ajuste_positivo: 'Ajuste +', ajuste_negativo: 'Ajuste −', baja_vencimiento: 'Baja por vencimiento', baja_retiro: 'Baja por retiro',
}
const ESPERA_BUSQUEDA_MS = 250

export default function PosKardex() {
  const [filas, setFilas] = useState<MovimientoKardex[] | null>(null)
  const [q, setQ] = useState('')
  const [desde, setDesde] = useState('')
  const [hasta, setHasta] = useState('')
  const [error, setError] = useState<string | null>(null)
  useEffect(() => {
    let vivo = true
    const t = window.setTimeout(() => {
      const p = new URLSearchParams()
      if (q.trim()) p.set('q', q.trim())
      if (desde) p.set('desde', desde)
      if (hasta) p.set('hasta', hasta)
      llamarApi<MovimientoKardex[]>('GET', `/api/inventario/movimientos?${p.toString()}`)
        .then((r) => { if (vivo) { setFilas(r); setError(null) } })
        .catch((e: unknown) => { if (vivo) setError(e instanceof ErrorApiPos ? e.message : 'No se pudieron cargar los movimientos.') })
    }, ESPERA_BUSQUEDA_MS)
    return () => { vivo = false; window.clearTimeout(t) }
  }, [q, desde, hasta])
  return <div className={styles.contentView}>
    <div className={styles.sectionTitle}><div><span className={styles.eyebrow}>KARDEX</span><h1>Movimientos de stock</h1><p>Cada entrada y salida por lote, en unidades base, con el saldo resultante.</p></div></div>
    <div className={styles.tablePanel}><div className={styles.tableToolbar}>
      <div className={styles.searchBox}><Search size={16}/><input value={q} onChange={(e) => setQ(e.target.value)} maxLength={60} placeholder="Producto, código o lote" aria-label="Buscar en el kardex"/></div>
      <label className={styles.fieldLabel}>Desde<input type="date" value={desde} onChange={(e) => setDesde(e.target.value)}/></label>
      <label className={styles.fieldLabel}>Hasta<input type="date" value={hasta} onChange={(e) => setHasta(e.target.value)}/></label>
    </div></div>
    {error && <p className={styles.logoError} role="alert">{error}</p>}
    <div className={styles.tableWrap}><table className={styles.dataTable}><thead><tr><th>ARTÍCULO / LOTE</th><th>MOVIMIENTO</th><th>FECHA</th><th>CANTIDAD</th><th>SALDO LOTE</th><th>SALDO ARTÍCULO</th><th>COSTO</th></tr></thead>
      <tbody>{filas?.map((m) => <tr key={m.id}><td><b>{m.articulo}</b><small>Lote {m.lote}{m.vencimiento ? ` · vence ${fechaDia(m.vencimiento)}` : ''}</small></td><td>{TIPOS[m.tipo] ?? m.tipo}{m.motivo && <small>{m.motivo}</small>}{m.ventaId && <small>Venta N° {m.ventaId}</small>}</td><td>{fechaHora(m.fecha)}<small>{m.usuario ?? ''}</small></td><td className={styles.numeric}>{m.cantidad > 0 ? `+${m.cantidad}` : m.cantidad}</td><td className={styles.numeric}>{m.saldoLote}</td><td className={styles.numeric}>{m.saldoArticulo}</td><td className={styles.numeric}>Gs. {money(Math.round(m.costoUnitario))}</td></tr>)}</tbody></table>
      {!error && (filas === null ? <p className={styles.noProducts}>Cargando…</p> : filas.length === 0 && <p className={styles.noProducts}>Sin movimientos para este filtro.</p>)}</div>
  </div>
}
