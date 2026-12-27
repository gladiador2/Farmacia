'use client'

import { useCallback, useEffect, useState } from 'react'
import { Search } from 'lucide-react'
import { ErrorApiPos, llamarApi } from '@/lib/api-cliente'
import type { MovimientoKardex } from '@/lib/inventario/movimientos'
import { money } from '@/lib/format'
import styles from './pos-workspace.module.css'

const TIPOS: Record<string, string> = {
  apertura: 'Apertura', ingreso_compra: 'Ingreso de compra', venta: 'Venta', anulacion_venta: 'Anulación de venta',
  devolucion_venta: 'Devolución', ajuste_positivo: 'Ajuste +', ajuste_negativo: 'Ajuste −', baja_vencimiento: 'Baja por vencimiento', baja_retiro: 'Baja por retiro',
}
const fechaHora = (iso: string) => new Intl.DateTimeFormat('es-PY', { timeZone: 'America/Asuncion', dateStyle: 'short', timeStyle: 'short' }).format(new Date(iso))

export default function PosKardex() {
  const [filas, setFilas] = useState<MovimientoKardex[]>([])
  const [articuloId, setArticuloId] = useState('')
  const [desde, setDesde] = useState('')
  const [hasta, setHasta] = useState('')
  const [error, setError] = useState<string | null>(null)
  const cargar = useCallback(async () => {
    const p = new URLSearchParams()
    if (articuloId.trim()) p.set('articuloId', articuloId.trim())
    if (desde) p.set('desde', desde)
    if (hasta) p.set('hasta', hasta)
    try {
      setFilas(await llamarApi<MovimientoKardex[]>('GET', `/api/inventario/movimientos?${p.toString()}`))
      setError(null)
    } catch (e) {
      setError(e instanceof ErrorApiPos ? e.message : 'No se pudieron cargar los movimientos.')
    }
  }, [articuloId, desde, hasta])
  useEffect(() => { void cargar() }, [cargar])
  return <div className={styles.contentView}>
    <div className={styles.sectionTitle}><div><span className={styles.eyebrow}>KARDEX</span><h1>Movimientos de stock</h1><p>Cada entrada y salida por lote, en unidades base, con el saldo resultante.</p></div></div>
    <div className={styles.tablePanel}><div className={styles.tableToolbar}>
      <div className={styles.searchBox}><Search size={16}/><input inputMode="numeric" value={articuloId} onChange={(e) => setArticuloId(e.target.value.replace(/\D/g, ''))} placeholder="Id de artículo" aria-label="Filtrar por id de artículo"/></div>
      <label className={styles.fieldLabel}>Desde<input type="date" value={desde} onChange={(e) => setDesde(e.target.value)}/></label>
      <label className={styles.fieldLabel}>Hasta<input type="date" value={hasta} onChange={(e) => setHasta(e.target.value)}/></label>
    </div></div>
    {error && <p className={styles.logoError} role="alert">{error}</p>}
    <div className={styles.tableWrap}><table className={styles.dataTable}><thead><tr><th>ARTÍCULO / LOTE</th><th>MOVIMIENTO</th><th>FECHA</th><th>CANTIDAD</th><th>SALDO LOTE</th><th>SALDO ARTÍCULO</th><th>COSTO</th></tr></thead>
      <tbody>{filas.map((m) => <tr key={m.id}><td><b>{m.articulo}</b><small>Lote {m.lote}{m.vencimiento ? ` · vence ${m.vencimiento}` : ''}</small></td><td>{TIPOS[m.tipo] ?? m.tipo}{m.motivo && <small>{m.motivo}</small>}{m.ventaId && <small>Venta {m.ventaId}</small>}</td><td>{fechaHora(m.fecha)}<small>{m.usuario ?? ''}</small></td><td className={styles.numeric}>{m.cantidad > 0 ? `+${m.cantidad}` : m.cantidad}</td><td className={styles.numeric}>{m.saldoLote}</td><td className={styles.numeric}>{m.saldoArticulo}</td><td className={styles.numeric}>Gs. {money(Math.round(m.costoUnitario))}</td></tr>)}</tbody></table>
      {filas.length === 0 && !error && <p className={styles.noProducts}>Sin movimientos para este filtro.</p>}</div>
  </div>
}
