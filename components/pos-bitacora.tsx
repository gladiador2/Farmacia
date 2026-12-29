'use client'

import { useEffect, useState } from 'react'
import { ChevronLeft, ChevronRight, RefreshCw } from 'lucide-react'
import { ErrorApiPos, llamarApi } from '@/lib/api-cliente'
import type { EntradaBitacora, ListadoBitacora } from '@/lib/pos/bitacora'
import { cambiosDeDetalle } from '@/lib/pos/bitacora-texto'
import propios from './pos-bitacora.module.css'
import styles from './pos-workspace.module.css'

const fechaHora = (iso: string) => new Intl.DateTimeFormat('es-PY', { dateStyle: 'short', timeStyle: 'medium', timeZone: 'America/Asuncion' }).format(new Date(iso))

function Detalle({ entrada }: { entrada: EntradaBitacora }) {
  if (entrada.detalle === null || entrada.detalle === undefined) return null
  const cambios = cambiosDeDetalle(entrada.detalle)
  if (cambios) {
    const { sku } = entrada.detalle as { sku?: unknown }
    return <>
      {typeof sku === 'string' && <small>{sku}</small>}
      {cambios.length === 0 ? <small>Guardado sin cambios</small> : <ul className={propios.cambios}>
        {cambios.map((c) => <li key={c.dato}>{c.dato}: {c.antes} → <span className={propios.nuevo}>{c.despues}</span></li>)}
      </ul>}
    </>
  }
  const texto = JSON.stringify(entrada.detalle, null, 2)
  if (texto.length <= 80) return <code className={propios.detalle}>{JSON.stringify(entrada.detalle)}</code>
  return <details><summary>Ver detalle</summary><pre style={{ whiteSpace: 'pre-wrap', maxWidth: 420, fontSize: 11 }}>{texto}</pre></details>
}

/** Bitácora (T50, permiso auditoria.ver): quién hizo qué y cuándo. Solo lectura: la tabla no admite cambios ni borrados. */
export default function PosBitacora() {
  const [accion, setAccion] = useState('')
  const [usuarioId, setUsuarioId] = useState('')
  const [desde, setDesde] = useState('')
  const [hasta, setHasta] = useState('')
  const [fallidas, setFallidas] = useState(false)
  const [pagina, setPagina] = useState(1)
  const [version, setVersion] = useState(0)
  const [listado, setListado] = useState<ListadoBitacora | null>(null)
  const [cargando, setCargando] = useState(true)
  const [error, setError] = useState<string | null>(null)

  useEffect(() => {
    let vivo = true
    const p = new URLSearchParams({ pagina: String(pagina) })
    if (accion) p.set('accion', accion)
    if (usuarioId) p.set('usuarioId', usuarioId)
    if (desde) p.set('desde', desde)
    if (hasta) p.set('hasta', hasta)
    if (fallidas) p.set('fallidas', '1')
    setCargando(true)
    llamarApi<ListadoBitacora>('GET', `/api/bitacora?${p.toString()}`)
      .then((r) => { if (vivo) { setListado(r); setError(null) } })
      .catch((e: unknown) => { if (vivo) setError(e instanceof ErrorApiPos ? e.message : 'No se pudo cargar la bitácora.') })
      .finally(() => { if (vivo) setCargando(false) })
    return () => { vivo = false }
  }, [accion, usuarioId, desde, hasta, fallidas, pagina, version])

  // Grupos (venta, sesion, libro…) y acciones exactas, para el mismo selector.
  const acciones = listado?.acciones ?? []
  const grupos = [...new Set(acciones.map((a) => a.split('.')[0]))]
  const paginas = listado ? Math.max(1, Math.ceil(listado.total / listado.porPagina)) : 1
  const filtrar = (f: () => void) => { f(); setPagina(1) }

  return <div className={styles.contentView}>
    <div className={styles.sectionTitle}>
      <div><span className={styles.eyebrow}>SEGURIDAD · AUDITORÍA</span><h1>Bitácora</h1><p>Inicios de sesión, ventas, anulaciones, cambios de permisos, ajustes y exportaciones. No se puede modificar ni borrar.</p></div>
      <button className={styles.secondaryButton} onClick={() => setVersion((v) => v + 1)}><RefreshCw size={15}/> Actualizar</button>
    </div>
    <div className={styles.tablePanel}>
      <div className={styles.tableToolbar}>
        <label className={styles.cardSelectLabel}><span>Acción</span>
          <select value={accion} onChange={(e) => filtrar(() => setAccion(e.target.value))}>
            <option value="">Todas</option>
            {grupos.map((g) => <optgroup key={g} label={g}>
              <option value={g}>{g}.* (todas)</option>
              {acciones.filter((a) => a.startsWith(`${g}.`)).map((a) => <option key={a} value={a}>{a}</option>)}
            </optgroup>)}
          </select>
        </label>
        <label className={styles.cardSelectLabel}><span>Usuario</span>
          <select value={usuarioId} onChange={(e) => filtrar(() => setUsuarioId(e.target.value))}>
            <option value="">Todos</option>
            {(listado?.usuarios ?? []).map((u) => <option key={u.id} value={u.id}>{u.nombre}</option>)}
          </select>
        </label>
        <label className={styles.cardSelectLabel}><span>Desde</span><input type="date" value={desde} max={hasta || undefined} onChange={(e) => filtrar(() => setDesde(e.target.value))}/></label>
        <label className={styles.cardSelectLabel}><span>Hasta</span><input type="date" value={hasta} min={desde || undefined} onChange={(e) => filtrar(() => setHasta(e.target.value))}/></label>
        <label className={styles.switchLabel}><input type="checkbox" checked={fallidas} onChange={(e) => filtrar(() => setFallidas(e.target.checked))}/> Solo fallidas</label>
      </div>
      {error && <p className={styles.logoError} role="alert">{error}</p>}
      <div className={styles.tableWrap}><table className={styles.dataTable}>
        <thead><tr><th>FECHA</th><th>ACCIÓN</th><th>RESULTADO</th><th>USUARIO</th><th>SOBRE</th><th>DETALLE</th><th>IP</th></tr></thead>
        <tbody>
          {(listado?.items ?? []).map((b) => <tr key={b.id}>
            <td>{fechaHora(b.fecha)}<small>#{b.id}</small></td>
            <td><b>{b.accion}</b></td>
            <td><span className={b.exito ? styles.moduleTag : `${styles.moduleTag} ${styles.rejected}`}>{b.exito ? 'Correcto' : 'Fallido'}</span></td>
            <td>{b.usuario ?? <small>sistema</small>}</td>
            <td>{b.entidad ? `${b.entidad}${b.entidadId ? ` ${b.entidadId}` : ''}` : ''}</td>
            <td><Detalle entrada={b}/></td>
            <td>{b.ip ?? ''}</td>
          </tr>)}
          {!cargando && listado?.items.length === 0 && <tr><td colSpan={7} className={styles.noProducts}>No hay registros con estos filtros.</td></tr>}
        </tbody>
      </table></div>
      <div className={styles.formActions}>
        <span>{cargando ? 'Cargando…' : `${listado?.total ?? 0} registros · página ${pagina} de ${paginas}`}</span>
        <button type="button" className={styles.secondaryButton} disabled={pagina <= 1} onClick={() => setPagina((p) => p - 1)} aria-label="Página anterior"><ChevronLeft size={15}/></button>
        <button type="button" className={styles.secondaryButton} disabled={pagina >= paginas} onClick={() => setPagina((p) => p + 1)} aria-label="Página siguiente"><ChevronRight size={15}/></button>
      </div>
    </div>
  </div>
}
