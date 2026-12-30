'use client'

import { useCallback, useEffect, useState } from 'react'
import { Plus } from 'lucide-react'
import type { ArticuloCatalogo } from '@/lib/pos-types'
import { ErrorApiPos, llamarApi } from '@/lib/api-cliente'
import PosArticuloForm from './pos-articulo-form'
import { useSesion } from './pos-sesion-provider'
import { TEXTO_CONDICION } from '@/lib/farmacia/condiciones'
import { contar, money } from '@/lib/format'
import styles from './pos-workspace.module.css'

export function ProductManager() {
  const { tiene } = useSesion()
  const [articulos, setArticulos] = useState<ArticuloCatalogo[] | null>(null)
  const [editando, setEditando] = useState<ArticuloCatalogo | 'nuevo' | null>(null)
  const [query, setQuery] = useState('')
  const [error, setError] = useState<string | null>(null)
  const puedeEditar = tiene('articulos.editar')
  const cargar = useCallback(async (q: string) => {
    try {
      const r = await llamarApi<{ items: ArticuloCatalogo[] }>('GET', `/api/articulos?q=${encodeURIComponent(q)}&inactivos=1`)
      setArticulos(r.items)
      setError(null)
    } catch (e) {
      setError(e instanceof ErrorApiPos ? e.message : 'No se pudo cargar el catálogo.')
    }
  }, [])
  useEffect(() => {
    const t = window.setTimeout(() => void cargar(query), 250)
    return () => window.clearTimeout(t)
  }, [query, cargar])
  const ivaTexto = (a: ArticuloCatalogo) => a.ivaTipo === 3 ? 'Exento' : a.ivaTipo === 2 ? 'Exonerado' : a.ivaTipo === 4 ? `IVA ${a.ivaTasa}% (${a.ivaBase}%)` : `IVA ${a.ivaTasa}%`
  return <div className={styles.contentView}>
    <div className={styles.sectionTitle}><div><span className={styles.eyebrow}>CATÁLOGO</span><h1>Productos</h1><p>Artículos, presentaciones, principios activos y datos farmacéuticos.</p></div>{puedeEditar && <button className={styles.primarySmall} onClick={() => setEditando('nuevo')}><Plus size={16}/> Crear artículo</button>}</div>
    <div className={styles.productToolbar}><div className={`${styles.searchBox} ${styles.managerSearch}`}><span>⌕</span><input value={query} onChange={event => setQuery(event.target.value)} placeholder="Buscar por nombre, principio activo, laboratorio o SKU" aria-label="Buscar productos"/></div></div>
    {error && <p className={styles.logoError} role="alert">{error}</p>}
    <div className={styles.productTablePanel}><div className={styles.tableWrap}><table className={styles.dataTable}><thead><tr><th>ARTÍCULO</th><th>CONDICIÓN</th><th>PRESENTACIONES</th><th>STOCK</th><th>IVA</th><th></th></tr></thead><tbody>{articulos?.map(a => <tr key={a.id}><td><b>{a.nombreComercial}</b><small>{a.sku}{a.laboratorio ? ` · ${a.laboratorio}` : ''}{a.principios.length ? ` · ${a.principios.map(p => `${p.nombre}${p.concentracion ? ` ${p.concentracion}` : ''}`).join(' + ')}` : ''}</small></td><td><span className={`${styles.moduleTag} ${a.esControlado ? styles.tagControlado : a.condicionVenta === 'venta_libre' ? styles.tagLibre : styles.tagReceta}`}>{TEXTO_CONDICION[a.condicionVenta]}</span>{a.esControlado && <small>Controlado</small>}{a.requiereCadenaFrio && <small>Cadena de frío</small>}{!a.activo && <small>Inactivo</small>}</td><td>{a.presentaciones.filter(p => p.activo).map(p => `${p.nombre} · Gs. ${money(p.precio)}${p.precioLista ? ` (lista ${money(p.precioLista)})` : ''}`).join(' / ')}</td><td className={styles.numeric}>{contar(a.saldoVendible, a.unidadBase)}</td><td>{ivaTexto(a)}</td><td>{puedeEditar && <div className={styles.productRowActions}><button className={styles.editProductButton} onClick={() => setEditando(a)}>Editar</button></div>}</td></tr>)}</tbody></table>{!error && (articulos === null ? <p className={styles.noProducts}>Cargando…</p> : articulos.length === 0 && <p className={styles.noProducts}>No hay artículos para esta búsqueda.</p>)}</div></div>
    {editando && <PosArticuloForm articulo={editando === 'nuevo' ? null : editando} onClose={() => setEditando(null)} onGuardado={() => { setEditando(null); void cargar(query) }}/>}
  </div>
}
