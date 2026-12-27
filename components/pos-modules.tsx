'use client'

import { useCallback, useEffect, useState } from 'react'
import { Boxes, FileJson2, FlaskConical, Plus } from 'lucide-react'
import type { ArticuloCatalogo, PosModules } from '@/lib/pos-types'
import { ErrorApiPos, llamarApi } from '@/lib/api-cliente'
import PosArticuloForm from './pos-articulo-form'
import { useSesion } from './pos-sesion-provider'
import { money } from '@/lib/format'
import styles from './pos-workspace.module.css'

export function ModuleSettingsView({ modules, onChange }: { modules: PosModules; onChange: (next: PosModules) => void }) {
  return <div className={styles.contentView}>
    <div className={styles.sectionTitle}><div><span className={styles.eyebrow}>CONFIGURACIÓN DE RUBRO</span><h1>Módulos del negocio</h1><p>Activa o desactiva campos y procesos del punto de venta al instante.</p></div><span className={styles.moduleCount}>{Object.values(modules).filter(Boolean).length} de 2 activos</span></div>
    <div className={styles.moduleGrid}>
      <article className={styles.moduleCard}><div className={styles.moduleCardHead}><div className={`${styles.moduleIcon} ${styles.pharmacyIcon}`}><FlaskConical size={20}/></div><label className={styles.switchLabel}><input type="checkbox" checked={modules.pharmacy} onChange={event => onChange({ ...modules, pharmacy: event.target.checked })}/><span className={styles.switchTrack}/><span className="sr-only">Activar módulo Farmacia</span></label></div><span className={styles.moduleKicker}>MÓDULO ESPECIALIZADO</span><h2>Farmacia</h2><p>Productos farmacéuticos con control de lote, vencimiento, venta fraccionada y condición de receta.</p><div className={styles.moduleFeatures}><span>Laboratorio y principio activo</span><span>Lotes con vencimiento FEFO</span><span>Caja, blíster y unidad suelta</span><span>Venta libre / receta / controlado</span></div><div className={styles.moduleState}><i className={modules.pharmacy ? styles.enabledDot : ''}/>{modules.pharmacy ? 'Activo en catálogo y productos' : 'Desactivado'}</div></article>
      <article className={styles.moduleCard}><div className={styles.moduleCardHead}><div className={`${styles.moduleIcon} ${styles.warehouseIcon}`}><Boxes size={20}/></div><label className={styles.switchLabel}><input type="checkbox" checked={modules.warehouse} onChange={event => onChange({ ...modules, warehouse: event.target.checked })}/><span className={styles.switchTrack}/><span className="sr-only">Activar módulo Bodega y bebidas</span></label></div><span className={styles.moduleKicker}>MÓDULO ESPECIALIZADO</span><h2>Bodega / Bebidas</h2><p>Empaques configurables con precio propio y equivalencia automática a unidades base.</p><div className={styles.moduleFeatures}><span>Unidad, pack x6 y pack x12</span><span>Caja o fardo personalizado</span><span>Precio por presentación</span><span>Descuento de unidades base</span></div><div className={styles.moduleState}><i className={modules.warehouse ? styles.enabledDot : ''}/>{modules.warehouse ? 'Activo en catálogo y productos' : 'Desactivado'}</div></article>
    </div>
    <div className={styles.moduleNotice}><FileJson2 size={17}/><span>Estos ajustes y los productos se manejan como objetos JSON en el estado de la interfaz. No se envía información a una base de datos.</span></div>
  </div>
}

export function ProductManager() {
  const { tiene } = useSesion()
  const [articulos, setArticulos] = useState<ArticuloCatalogo[]>([])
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
    <div className={styles.productTablePanel}><div className={styles.tableWrap}><table className={styles.dataTable}><thead><tr><th>ARTÍCULO</th><th>CONDICIÓN</th><th>PRESENTACIONES</th><th>STOCK</th><th>IVA</th><th></th></tr></thead><tbody>{articulos.map(a => <tr key={a.id}><td><b>{a.nombreComercial}</b><small>{a.sku}{a.laboratorio ? ` · ${a.laboratorio}` : ''}{a.principios.length ? ` · ${a.principios.map(p => `${p.nombre}${p.concentracion ? ` ${p.concentracion}` : ''}`).join(' + ')}` : ''}</small></td><td><span className={`${styles.moduleTag} ${a.esControlado ? styles.tagControlado : a.condicionVenta === 'venta_libre' ? styles.tagLibre : styles.tagReceta}`}>{a.esControlado ? 'Controlado' : a.condicionVenta === 'venta_libre' ? 'Venta libre' : 'Bajo receta'}</span>{a.requiereCadenaFrio && <small>Cadena de frío</small>}{!a.activo && <small>Inactivo</small>}</td><td>{a.presentaciones.filter(p => p.activo).map(p => `${p.nombre} · Gs. ${money(p.precio)}${p.precioLista ? ` (lista ${money(p.precioLista)})` : ''}`).join(' / ')}</td><td className={styles.numeric}>{money(a.saldoVendible)} {a.unidadBase}</td><td>{ivaTexto(a)}</td><td>{puedeEditar && <div className={styles.productRowActions}><button className={styles.editProductButton} onClick={() => setEditando(a)}>Editar</button></div>}</td></tr>)}</tbody></table>{articulos.length === 0 && !error && <p className={styles.noProducts}>No hay artículos para esta búsqueda.</p>}</div></div>
    {editando && <PosArticuloForm articulo={editando === 'nuevo' ? null : editando} onClose={() => setEditando(null)} onGuardado={() => { setEditando(null); void cargar(query) }}/>}
  </div>
}
