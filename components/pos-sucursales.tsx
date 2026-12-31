'use client'

import { useCallback, useEffect, useState, type FormEvent } from 'react'
import { Plus } from 'lucide-react'
import { ErrorApiPos, llamarApi } from '@/lib/api-cliente'
import { contar } from '@/lib/format'
import type { ListaSucursales, PuntoLibre, SucursalDetalle } from '@/lib/pos-types'
import PosRevisar from './pos-revisar'
import { useSesion } from './pos-sesion-provider'
import propio from './pos-sucursales.module.css'
import styles from './pos-workspace.module.css'

const LARGO_NOMBRE = 60

const textoDe = (e: unknown): string => (e instanceof ErrorApiPos ? e.message : 'No se pudo guardar. Revisá la conexión y reintentá.')
const codigoDe = (p: { establecimiento: string; punto: string }): string => `${p.establecimiento}-${p.punto}`

function SucursalNueva({ puntos, onCreada }: { puntos: readonly PuntoLibre[]; onCreada: () => Promise<void> }) {
  const [nombre, setNombre] = useState('')
  const [codigo, setCodigo] = useState('')
  const [ocupado, setOcupado] = useState(false)
  const [error, setError] = useState<string | null>(null)

  async function agregar(e: FormEvent) {
    e.preventDefault()
    const elegido = puntos.find((p) => codigoDe(p) === codigo)
    if (!elegido) return
    setOcupado(true)
    setError(null)
    try {
      await llamarApi<SucursalDetalle>('POST', '/api/sucursales', { nombre, establecimiento: elegido.establecimiento, punto: elegido.punto })
      setNombre('')
      setCodigo('')
    } catch (err) {
      setError(textoDe(err))
    }
    await onCreada()
    setOcupado(false)
  }

  if (puntos.length === 0) return <p className={`${propio.nota} ${propio.sola}`}>Para agregar otra hace falta un establecimiento, con su punto de expedición, con el que no facture ninguna: se carga en «Factura electrónica».</p>
  return <form className={propio.nueva} onSubmit={(e) => void agregar(e)}>
    <label className={styles.fieldLabel}>Nombre de la sucursal nueva
      <input value={nombre} onChange={(e) => setNombre(e.target.value)} maxLength={LARGO_NOMBRE} placeholder="Ej.: San Lorenzo" autoComplete="off" required/>
    </label>
    <label className={styles.fieldLabel}>Con qué factura
      <select value={codigo} onChange={(e) => setCodigo(e.target.value)} required>
        <option value="" disabled>Elegí un punto de expedición</option>
        {puntos.map((p) => <option key={codigoDe(p)} value={codigoDe(p)}>{codigoDe(p)}{p.nombre && ` · ${p.nombre}`}</option>)}
      </select>
    </label>
    <button type="submit" className={styles.primarySmall} disabled={ocupado}><Plus size={15}/> Agregar sucursal</button>
    <p className={propio.nota}>Empieza cerrada, sin stock y con una caja: se activa cuando no le falta nada. Con qué establecimiento factura no se puede cambiar después.</p>
    {error && <p className={styles.logoError} role="alert">{error}</p>}
  </form>
}

/** No se borran: sus ventas y sus libros quedan. `puedeCerrar`: hay otra abierta. */
function Sucursal({ s, puedeCerrar, onCambio }: { s: SucursalDetalle; puedeCerrar: boolean; onCambio: () => Promise<void> }) {
  const [nombre, setNombre] = useState<string | null>(null)
  /** Lo que hay que leer antes de cerrarla. */
  const [porCerrar, setPorCerrar] = useState<string | null>(null)
  const [ocupado, setOcupado] = useState(false)
  const [error, setError] = useState<string | null>(null)

  async function guardar(datos: { nombre?: string; activa?: boolean; confirmar?: true }) {
    setOcupado(true)
    setError(null)
    setPorCerrar(null)
    try {
      await llamarApi<SucursalDetalle>('PUT', `/api/sucursales/${s.id}`, datos)
      setNombre(null)
    } catch (err) {
      if (err instanceof ErrorApiPos && err.codigo === 'REQUIERE_CONFIRMACION') setPorCerrar(err.message)
      else setError(textoDe(err))
    }
    // También si no se pudo: lo que le falta puede haber cambiado desde otra pantalla.
    await onCambio()
    setOcupado(false)
  }

  const titulo = s.activa ? 'Para seguir vendiendo' : 'Para activarla'
  return <li>
    <div className={propio.renglon}>
      <div className={propio.datos}>
        {nombre === null ? <b>{s.nombre}</b>
          : <input value={nombre} onChange={(e) => setNombre(e.target.value)} onKeyDown={(e) => { if (e.key === 'Enter') void guardar({ nombre }) }} maxLength={LARGO_NOMBRE} aria-label={`Nombre de ${s.nombre}`} autoFocus/>}
        <span>Factura con {s.establecimiento && s.punto ? codigoDe({ establecimiento: s.establecimiento, punto: s.punto }) : '«Emisión por defecto»'} · {s.usuarios === 0 ? 'nadie asignado' : contar(s.usuarios, 'usuario asignado', 'usuarios asignados')}</span>
      </div>
      <span className={s.activa ? styles.moduleTag : `${styles.moduleTag} ${styles.tagLibre}`}>{s.activa ? 'Activa' : 'Cerrada'}</span>
      <div className={propio.acciones}>{nombre !== null
        ? <><button type="button" className={styles.rowAction} disabled={ocupado} onClick={() => void guardar({ nombre })}>Guardar</button><button type="button" className={styles.rowAction} disabled={ocupado} onClick={() => setNombre(null)}>Cancelar</button></>
        : <><button type="button" className={styles.rowAction} disabled={ocupado} onClick={() => { setError(null); setNombre(s.nombre) }}>Cambiar nombre</button>
          {(!s.activa || puedeCerrar) && <button type="button" className={styles.rowAction} disabled={ocupado} onClick={() => void guardar({ activa: !s.activa })}>{s.activa ? 'Cerrar' : 'Activar'}</button>}</>}</div>
    </div>
    {s.faltantes.length > 0 && <div className={s.activa ? `${propio.faltantes} ${propio.urgente}` : propio.faltantes}><b>{titulo}</b><ul aria-label={titulo}>{s.faltantes.map((f) => <li key={f}>{f}</li>)}</ul></div>}
    {error && <p className={styles.logoError} role="alert">{error}</p>}
    {porCerrar && <PosRevisar titulo={`Antes de cerrar «${s.nombre}»`} avisos={[porCerrar]}>
      <button type="button" className={styles.secondaryButton} disabled={ocupado} onClick={() => setPorCerrar(null)}>Cancelar</button>
      <button type="button" className={styles.primarySmall} disabled={ocupado} onClick={() => void guardar({ activa: false, confirmar: true })}>Cerrar igual</button>
    </PosRevisar>}
  </li>
}

export default function PosSucursales() {
  const { actualizar } = useSesion()
  const [lista, setLista] = useState<ListaSucursales | null>(null)
  const [error, setError] = useState<string | null>(null)
  const cargar = useCallback(async () => {
    try {
      setLista(await llamarApi<ListaSucursales>('GET', '/api/sucursales'))
      setError(null)
    } catch (e) {
      setError(e instanceof ErrorApiPos ? e.message : 'No se pudo preguntar por las sucursales. Revisá la conexión.')
    }
  }, [])
  useEffect(() => { void cargar() }, [cargar])
  // El encabezado y las demás pantallas saben cuáles hay por la sesión.
  const cambio = async () => { await Promise.all([cargar(), actualizar()]) }
  const activas = lista?.sucursales.filter((s) => s.activa).length ?? 0
  const deUna = lista !== null && !lista.puedeCrear && lista.sucursales.length === 1

  return <section className={styles.contentView} aria-labelledby="titulo-sucursales">
    <div className={styles.sectionTitle}><div>
      <span className={styles.eyebrow}>SISTEMA · SUCURSALES</span>
      <h1 id="titulo-sucursales">Sucursales</h1>
      <p>{deUna ? 'La farmacia tiene una sola: su nombre se muestra recién cuando hay otra.' : 'Cada una tiene su stock, sus cajas, su libro de controlados y el establecimiento con el que factura. Los productos y sus precios son los mismos en todas.'}</p>
    </div></div>
    {error && <p className={styles.logoError} role="alert">{error}</p>}
    <div className={styles.tablePanel}>
      {lista === null ? !error && <p className={`${propio.nota} ${propio.sola}`}>Cargando…</p> : <>
        {lista.puedeCrear && <SucursalNueva puntos={lista.puntosLibres} onCreada={cambio}/>}
        <ul className={propio.lista} aria-label="Sucursales">{lista.sucursales.map((s) => <Sucursal key={s.id} s={s} puedeCerrar={activas > 1} onCambio={cambio}/>)}</ul>
      </>}
    </div>
  </section>
}
