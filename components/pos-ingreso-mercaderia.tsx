'use client'

import { useState, type FormEvent } from 'react'
import { Plus, Trash2 } from 'lucide-react'
import { ErrorApiPos, llamarApi } from '@/lib/api-cliente'
import type { ArticuloCatalogo } from '@/lib/pos-types'
import styles from './pos-workspace.module.css'

interface Linea {
  articulo: ArticuloCatalogo
  presentacionId: number
  cantidad: number
  lote: string
  vencimiento: string
  costoUnitario: number
}

export default function PosIngresoMercaderia() {
  const [proveedor, setProveedor] = useState('')
  const [comprobante, setComprobante] = useState('')
  const [lineas, setLineas] = useState<Linea[]>([])
  const [q, setQ] = useState('')
  const [resultados, setResultados] = useState<ArticuloCatalogo[]>([])
  const [aviso, setAviso] = useState('')
  const [error, setError] = useState<string | null>(null)

  async function buscar(e: FormEvent) {
    e.preventDefault()
    try {
      const r = await llamarApi<{ coincidencia: { articulo: ArticuloCatalogo; presentacionId: number } | null; articulos: ArticuloCatalogo[] }>('GET', `/api/articulos/buscar?q=${encodeURIComponent(q)}`)
      if (r.coincidencia) {
        agregar(r.coincidencia.articulo, r.coincidencia.presentacionId)
        setQ('')
        setResultados([])
      } else {
        setResultados(r.articulos)
      }
    } catch (err) {
      setError(err instanceof ErrorApiPos ? err.message : 'No se pudo buscar.')
    }
  }
  function agregar(a: ArticuloCatalogo, presentacionId?: number) {
    const pres = a.presentaciones.find((p) => p.id === presentacionId) ?? a.presentaciones.filter((p) => p.activo).sort((x, y) => y.factor - x.factor)[0]
    if (!pres) return
    setLineas((ls) => [...ls, { articulo: a, presentacionId: pres.id, cantidad: 1, lote: '', vencimiento: '', costoUnitario: 0 }])
  }
  const cambiar = (i: number, c: Partial<Linea>) => setLineas((ls) => ls.map((l, j) => (j === i ? { ...l, ...c } : l)))

  async function guardar(e: FormEvent) {
    e.preventDefault()
    setError(null)
    try {
      const r = await llamarApi<{ ingresoId: number }>('POST', '/api/lotes', {
        proveedor, comprobante: comprobante || null,
        items: lineas.map((l) => ({
          articuloId: l.articulo.id, presentacionId: l.presentacionId, cantidad: l.cantidad, costoUnitario: l.costoUnitario,
          lote: l.articulo.controlaLote ? l.lote : null, vencimiento: l.articulo.controlaLote ? l.vencimiento : null,
        })),
      })
      setAviso(`Ingreso ${r.ingresoId} registrado.`)
      setLineas([])
      setComprobante('')
    } catch (err) {
      setError(err instanceof ErrorApiPos ? err.message : 'No se pudo registrar el ingreso.')
    }
  }

  return <div className={styles.contentView}>
    <div className={styles.sectionTitle}><div><span className={styles.eyebrow}>COMPRAS</span><h1>Ingreso de mercadería</h1><p>Cada ítem entra a un lote (nuevo o existente con el mismo vencimiento).</p></div></div>
    {aviso && <p className={styles.moduleNotice} role="status">{aviso}</p>}
    {error && <p className={styles.logoError} role="alert">{error}</p>}
    <form className={styles.tableToolbar} onSubmit={buscar}><div className={styles.searchBox}><input value={q} onChange={(e) => setQ(e.target.value)} placeholder="Buscar artículo o escanear código" aria-label="Buscar artículo"/></div><button className={styles.secondaryButton} type="submit">Buscar</button></form>
    {resultados.length > 0 && <ul className={styles.moduleFeatures}>{resultados.map((a) => <li key={a.id}><button type="button" className={styles.rowAction} onClick={() => { agregar(a); setResultados([]); setQ('') }}><Plus size={14}/> {a.nombreComercial} <small>{a.sku}</small></button></li>)}</ul>}
    <form onSubmit={guardar} className={styles.productForm}>
      <div className={styles.formGrid}>
        <label>Proveedor<input required maxLength={120} value={proveedor} onChange={(e) => setProveedor(e.target.value)}/></label>
        <label>Comprobante<input maxLength={60} value={comprobante} onChange={(e) => setComprobante(e.target.value)} placeholder="001-001-0000123"/></label>
      </div>
      <div className={styles.tableWrap}><table className={styles.dataTable}><thead><tr><th>ARTÍCULO</th><th>PRESENTACIÓN</th><th>CANTIDAD</th><th>LOTE</th><th>VENCIMIENTO</th><th>COSTO POR PRESENTACIÓN</th><th></th></tr></thead>
        <tbody>{lineas.map((l, i) => <tr key={i}>
          <td><b>{l.articulo.nombreComercial}</b><small>{l.articulo.sku}{l.articulo.esControlado ? ' · controlado' : ''}</small></td>
          <td><select value={l.presentacionId} onChange={(e) => cambiar(i, { presentacionId: Number(e.target.value) })}>{l.articulo.presentaciones.filter((p) => p.activo).map((p) => <option key={p.id} value={p.id}>{p.nombre} (x{p.factor})</option>)}</select></td>
          <td><input type="number" min={1} required value={l.cantidad} onChange={(e) => cambiar(i, { cantidad: Number(e.target.value) })} aria-label="Cantidad"/></td>
          <td>{l.articulo.controlaLote ? <input required pattern="[A-Za-z0-9./_-]+" maxLength={40} value={l.lote} onChange={(e) => cambiar(i, { lote: e.target.value })} aria-label="Lote"/> : <small>Sin lote</small>}</td>
          <td>{l.articulo.controlaLote ? <input type="date" required value={l.vencimiento} onChange={(e) => cambiar(i, { vencimiento: e.target.value })} aria-label="Vencimiento (último día válido)"/> : <small>—</small>}</td>
          <td><input type="number" min={0} value={l.costoUnitario} onChange={(e) => cambiar(i, { costoUnitario: Number(e.target.value) })} aria-label="Costo"/></td>
          <td><button type="button" className={styles.removePresentation} onClick={() => setLineas((ls) => ls.filter((_, j) => j !== i))} aria-label="Quitar"><Trash2 size={14}/></button></td>
        </tr>)}</tbody></table>
        {lineas.length === 0 && <p className={styles.noProducts}>Busque artículos para agregarlos al ingreso.</p>}</div>
      <div className={styles.formActions}><button className={styles.primarySmall} type="submit" disabled={lineas.length === 0}>Registrar ingreso</button></div>
    </form>
  </div>
}
