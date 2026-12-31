'use client'

import { useState, type FormEvent } from 'react'
import { Plus } from 'lucide-react'
import { ErrorApiPos, llamarApi } from '@/lib/api-cliente'
import type { CajaEstado } from '@/lib/pos-types'
import { textoSoloMira, unaSola } from '@/lib/sucursales/alcance'
import { useCaja } from './pos-caja-provider'
import { useSesion } from './pos-sesion-provider'
import { AvisoSucursal } from './pos-sucursal'
import propio from './pos-caja.module.css'
import styles from './pos-workspace.module.css'

const LARGO_NOMBRE = 40

function EstadoCaja({ caja }: { caja: CajaEstado }) {
  if (!caja.activa) return <span className={`${styles.moduleTag} ${styles.rejected}`}>Desactivada</span>
  return caja.arqueo ? <span className={styles.moduleTag}>Abierta</span> : <span className={`${styles.moduleTag} ${styles.tagLibre}`}>Cerrada</span>
}

/** Las cajas de la farmacia. No se borran: sus arqueos quedan. */
export default function PosCajasAdmin() {
  const { usuario, sucursal, cambiarSucursal } = useSesion()
  const { cajas, recargar } = useCaja()
  const [nueva, setNueva] = useState('')
  const [editando, setEditando] = useState<{ id: number; nombre: string } | null>(null)
  const [ocupado, setOcupado] = useState(false)
  const [error, setError] = useState<string | null>(null)

  async function guardar(metodo: 'POST' | 'PUT', ruta: string, datos: { nombre?: string; activa?: boolean }): Promise<boolean> {
    setOcupado(true)
    setError(null)
    try {
      await llamarApi<CajaEstado>(metodo, ruta, datos)
      await recargar()
      return true
    } catch (e) {
      setError(e instanceof ErrorApiPos ? e.message : 'No se pudo guardar. Revisá la conexión y reintentá.')
      return false
    } finally {
      setOcupado(false)
    }
  }

  async function agregar(e: FormEvent) {
    e.preventDefault()
    if (await guardar('POST', '/api/cajas', { nombre: nueva })) setNueva('')
  }

  async function renombrar() {
    if (editando && await guardar('PUT', `/api/cajas/${editando.id}`, { nombre: editando.nombre })) setEditando(null)
  }

  const lista = <div className={styles.tablePanel}>
    {sucursal.propia && <form className={propio.nuevaCaja} onSubmit={(e) => void agregar(e)}>
      <label className={styles.fieldLabel}>Nombre de la caja nueva
        <input value={nueva} onChange={(e) => setNueva(e.target.value)} maxLength={LARGO_NOMBRE} placeholder="Ej.: Caja 2" autoComplete="off" required/>
      </label>
      <button type="submit" className={styles.primarySmall} disabled={ocupado}><Plus size={15}/> Agregar caja</button>
      <p className={propio.nota}>Con más de una, cada terminal elige la suya la primera vez que cobra. Cada caja tiene su fondo y su arqueo.{!unaSola(usuario.alcance) && ` Son las cajas de «${sucursal.nombre}»: cada sucursal tiene las suyas.`}</p>
    </form>}
    {error && <p className={styles.logoError} role="alert">{error}</p>}
    <div className={`${styles.tableWrap} ${propio.lista}`}><table className={`${styles.dataTable} ${propio.compacta}`} aria-label="Cajas">
      <thead><tr><th>CAJA</th><th>ESTADO</th><th></th></tr></thead>
      <tbody>{cajas.map((k) => <tr key={k.id}>
        <td>{editando?.id === k.id
          ? <input className={propio.nombreCaja} value={editando.nombre} onChange={(e) => setEditando({ id: k.id, nombre: e.target.value })} onKeyDown={(e) => { if (e.key === 'Enter') void renombrar() }} maxLength={LARGO_NOMBRE} aria-label={`Nombre de ${k.nombre}`} autoFocus/>
          : <b>{k.nombre}</b>}</td>
        <td><EstadoCaja caja={k}/></td>
        <td>{sucursal.propia && <div className={propio.accionesCaja}>{editando?.id === k.id
          ? <><button type="button" className={styles.rowAction} disabled={ocupado} onClick={() => void renombrar()}>Guardar</button><button type="button" className={styles.rowAction} disabled={ocupado} onClick={() => setEditando(null)}>Cancelar</button></>
          : <><button type="button" className={styles.rowAction} disabled={ocupado} onClick={() => { setError(null); setEditando({ id: k.id, nombre: k.nombre }) }}>Cambiar nombre</button><button type="button" className={styles.rowAction} disabled={ocupado} onClick={() => void guardar('PUT', `/api/cajas/${k.id}`, { activa: !k.activa })}>{k.activa ? 'Desactivar' : 'Activar'}</button></>}</div>}</td>
      </tr>)}</tbody>
    </table></div>
  </div>
  if (sucursal.propia) return lista
  return <><AvisoSucursal className={propio.aviso} texto={textoSoloMira(sucursal)} onCambiar={cambiarSucursal}/>{lista}</>
}
