'use client'

import { useEffect, useState } from 'react'
import { LockKeyhole, LockOpen, RefreshCw } from 'lucide-react'
import { ErrorApiPos, llamarApi } from '@/lib/api-cliente'
import { fechaHora, money } from '@/lib/format'
import type { ArqueoDetalle } from '@/lib/pos-types'
import { textoSoloMira } from '@/lib/sucursales/alcance'
import PosArqueoDetalle, { OperacionesCaja, PorConfirmar, TablaCuentas } from './pos-arqueo'
import PosArqueosAnteriores from './pos-arqueos-anteriores'
import PosCajaAbrir from './pos-caja-abrir'
import PosCajaCerrar from './pos-caja-cerrar'
import PosCajaMovimiento from './pos-caja-movimiento'
import { useCaja } from './pos-caja-provider'
import PosCajasAdmin from './pos-cajas-admin'
import { ICONO_SENTIDO } from './pos-sentido'
import { useSesion } from './pos-sesion-provider'
import { AvisoSucursal } from './pos-sucursal'
import propio from './pos-caja.module.css'
import styles from './pos-workspace.module.css'

/** La caja como está ahora. Quien solo la opera cuenta sin ver lo que tiene que haber: eso aparece después de cerrarla. */
function CajaActual() {
  const { tiene, sucursal, cambiarSucursal } = useSesion()
  const { cajas, caja, recargar, elegir, abierta } = useCaja()
  const opera = tiene('caja.operar') && sucursal.propia
  const [mirada, setMirada] = useState<number | null>(null)
  const [arqueo, setArqueo] = useState<ArqueoDetalle | null>(null)
  const [version, setVersion] = useState(0)
  const [error, setError] = useState<string | null>(null)
  const [aviso, setAviso] = useState('')
  const [dialogo, setDialogo] = useState<'abrir' | 'ingreso' | 'retiro' | 'cerrar' | null>(null)
  const [cerrado, setCerrado] = useState<ArqueoDetalle | null>(null)

  const activas = cajas.filter((k) => k.activa)
  const vista = activas.find((k) => k.id === mirada) ?? caja ?? activas[0]
  const arqueoId = vista?.arqueo?.id ?? null
  const actual = arqueo?.id === arqueoId ? arqueo : null

  useEffect(() => { void recargar() }, [recargar])
  useEffect(() => {
    if (arqueoId === null) return
    let vivo = true
    llamarApi<ArqueoDetalle>('GET', `/api/arqueos/${arqueoId}`)
      .then((a) => {
        if (!vivo) return
        setError(null)
        // La cerraron en otra PC.
        if (a.cerradoEn) void recargar()
        else setArqueo(a)
      })
      .catch((e: unknown) => { if (vivo) setError(e instanceof ErrorApiPos ? e.message : 'No se pudo cargar la caja. Revisá la conexión.') })
    return () => { vivo = false }
  }, [arqueoId, version, recargar])

  function actualizar(texto = '') {
    setDialogo(null)
    setAviso(texto)
    setVersion((v) => v + 1)
    void recargar()
  }
  function abrir(cual: NonNullable<typeof dialogo>) {
    setAviso('')
    setDialogo(cual)
  }

  if (!vista) return null
  return <>
    {tiene('caja.operar') && !sucursal.propia && <AvisoSucursal className={propio.aviso} texto={textoSoloMira(sucursal)} onCambiar={cambiarSucursal}/>}
    {activas.length > 1 && <div className={`${styles.filterPills} ${propio.cajas}`} role="group" aria-label="Qué caja se ve">
      {activas.map((k) => <button key={k.id} type="button" className={k.id === vista.id ? styles.filterSelected : ''} aria-pressed={k.id === vista.id} onClick={() => { setMirada(k.id); setAviso(''); setError(null) }}>{k.nombre} · {k.arqueo ? 'abierta' : 'cerrada'}</button>)}
    </div>}
    {aviso && <p className={`${styles.moduleNotice} ${propio.aviso}`} role="status">{aviso}</p>}
    {error && <p className={styles.logoError} role="alert">{error}</p>}

    {!vista.arqueo ? <div className={`${styles.tablePanel} ${propio.cerrada}`}>
      <LockKeyhole size={26} aria-hidden="true"/>
      <b>{vista.nombre} está cerrada</b>
      {sucursal.propia && <span>Para cobrar, anular una venta o recibir una devolución hay que abrirla con su fondo inicial.</span>}
      {opera && <button type="button" className={styles.primarySmall} onClick={() => abrir('abrir')}><LockOpen size={15}/> Abrir caja</button>}
    </div> : <>
      <div className={`${styles.tablePanel} ${propio.estado}`}>
        <div className={propio.estadoTexto}>
          <div><b>{vista.nombre}</b> <span className={styles.moduleTag}>Abierta</span></div>
          <span>Desde {fechaHora(vista.arqueo.abiertoEn)} · la abrió {vista.arqueo.abiertoPor}</span>
          {actual && !actual.cuentas && <span>Fondo inicial <b>Gs. {money(actual.fondoInicial)}</b></span>}
        </div>
        <div className={propio.acciones}>
          <button type="button" className={styles.secondaryButton} onClick={() => actualizar()}><RefreshCw size={15}/> Actualizar</button>
          {opera && <>
            <button type="button" className={styles.secondaryButton} onClick={() => abrir('ingreso')}><ICONO_SENTIDO.entrada size={15}/> Ingreso</button>
            <button type="button" className={styles.secondaryButton} onClick={() => abrir('retiro')}><ICONO_SENTIDO.salida size={15}/> Retiro</button>
            <button type="button" className={styles.primarySmall} onClick={() => abrir('cerrar')}><LockKeyhole size={15}/> Cerrar caja</button>
          </>}
        </div>
      </div>
      {!actual ? !error && <p className={styles.noProducts}>Cargando…</p> : <>
        <PorConfirmar arqueo={actual}/>
        {actual.cuentas ? <div className={styles.tablePanel}><TablaCuentas cuentas={actual.cuentas}/></div>
          : <p className={propio.nota}>Las ventas, las anulaciones y las notas de crédito se cuentan solas. Cuánto tiene que haber se ve después de cerrar: primero se cuenta.</p>}
        <OperacionesCaja key={actual.id} arqueoId={actual.id} soloManuales={actual.cuentas === null} version={version}/>
      </>}
    </>}

    {dialogo === 'abrir' && <PosCajaAbrir cajas={[vista]} inicial={vista} onVolverAMirar={async () => { const sePudo = await recargar(); if (sePudo) setDialogo(null); return sePudo }} onCancelar={() => setDialogo(null)}
      onAbierta={(a) => { abierta(a); if (!caja) elegir(a.cajaId); setDialogo(null) }}/>}
    {(dialogo === 'ingreso' || dialogo === 'retiro') && <PosCajaMovimiento caja={vista} tipo={dialogo} onHecho={actualizar} onCancelar={() => actualizar()}/>}
    {dialogo === 'cerrar' && arqueoId !== null && <PosCajaCerrar arqueoId={arqueoId} caja={vista.nombre} onCerrada={(a) => { setCerrado(a); actualizar() }} onCancelar={() => actualizar()}/>}
    {cerrado && <PosArqueoDetalle id={cerrado.id} inicial={cerrado} onCerrar={() => setCerrado(null)}/>}
  </>
}

type Pestana = 'actual' | 'anteriores' | 'cajas'

/** Caja: abrirla, anotar lo que entra y sale, y cerrarla comparando el total de cada medio de pago con lo que tiene que haber. */
export default function PosCaja() {
  const { tiene } = useSesion()
  const [pestana, setPestana] = useState<Pestana>('actual')
  const pestanas: [Pestana, string][] = [['actual', 'Caja actual'], ['anteriores', 'Arqueos anteriores'], ...(tiene('ajustes.editar') ? [['cajas', 'Cajas'] as [Pestana, string]] : [])]
  return <div className={styles.contentView}>
    <div className={`${styles.sectionTitle} ${propio.titulo}`}><div><span className={styles.eyebrow}>CAJA</span><h1>Arqueo de caja</h1><p>Todo lo que entró y salió de la caja, y si coincide con lo que hay.</p></div></div>
    <div className={styles.categoryRow} role="tablist">{pestanas.map(([id, texto]) => <button key={id} type="button" role="tab" aria-selected={pestana === id} className={pestana === id ? styles.categoryActive : ''} onClick={() => setPestana(id)}>{texto}</button>)}</div>
    {pestana === 'actual' ? <CajaActual/> : pestana === 'anteriores' ? <PosArqueosAnteriores/> : <PosCajasAdmin/>}
  </div>
}
