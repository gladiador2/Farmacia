'use client'

import { useEffect, useLayoutEffect, useRef, useState } from 'react'
import { ChevronDown, Eye, Store, X } from 'lucide-react'
import { contar } from '@/lib/format'
import { textoSoloMira } from '@/lib/sucursales/alcance'
import type { AlcanceSucursales, SucursalVisible } from '@/lib/sucursales/alcance'
import { cookieDeSucursal } from '@/lib/sucursales/terminal'
import type { CarritoGuardado } from '@/lib/ventas/carrito-guardado'
import PosRevisar from './pos-revisar'
import { useEscape } from './usar-escape'
import { leerVenta } from './venta-guardada'
import propio from './pos-sucursal.module.css'
import styles from './pos-workspace.module.css'

/** Todo lo que hay en pantalla es de una sucursal: para pasar a otra se carga de nuevo, y no queda a la vista nada de la anterior. */
export function irASucursal(id: number): void {
  document.cookie = cookieDeSucursal(id)
  window.location.reload()
}

/** En el encabezado: de qué sucursal es la pantalla. Se cambia ahí mismo si hay otra para ver. */
export function SucursalDelEncabezado({ alcance, sucursal, onCambiar }: { alcance: AlcanceSucursales; sucursal: SucursalVisible; onCambiar: () => void }) {
  const texto = <><Store size={15} aria-hidden="true"/><span className={styles.visuallyHidden}>Sucursal </span><span className={propio.nombre}>{sucursal.nombre}</span>{!sucursal.propia && <small>solo ver</small>}</>
  if (alcance.sucursales.length < 2) return <div className={propio.actual} title={sucursal.nombre}>{texto}</div>
  return <button type="button" className={propio.actual} onClick={onCambiar} title={`${sucursal.nombre}: cambiar de sucursal`} aria-haspopup="dialog">{texto}<ChevronDown size={14} aria-hidden="true"/></button>
}

/** En la venta, en lugar del aviso de la caja: acá no se puede cobrar. */
export function AvisoSoloVer({ sucursal, onCambiar, className = '' }: { sucursal: SucursalVisible; onCambiar: () => void; className?: string }) {
  return <div className={`${propio.aviso} ${className}`} role="status">
    <Eye size={16} aria-hidden="true"/>
    <span>{textoSoloMira(sucursal)}</span>
    <button type="button" className={styles.secondaryButton} onClick={onCambiar}>Cambiar de sucursal</button>
  </div>
}

function nota(s: SucursalVisible, actual: SucursalVisible | null): string {
  if (s.id === actual?.id) return 'Estás acá'
  if (!s.activa) return 'Cerrada: solo ver'
  return s.propia ? '' : 'Solo ver'
}

/** Elegir la sucursal. Con `actual` null (todavía no hay, o se la sacaron) no se puede cerrar: se elige una o se sale. */
export default function PosElegirSucursal({ usuarioId, actual, mensaje, opciones, onCancelar, onSalir }: {
  usuarioId: number
  actual: SucursalVisible | null
  /** Por qué hay que elegirla; null si la quiere cambiar quien está usando la pantalla. */
  mensaje: string | null
  opciones: readonly SucursalVisible[]
  onCancelar: () => void
  onSalir: () => void
}) {
  const [yendo, setYendo] = useState(false)
  const [guardada, setGuardada] = useState<CarritoGuardado | null>(null)
  const dialogo = useRef<HTMLElement>(null)
  useEscape(actual === null || yendo ? null : onCancelar)
  // El foco va al diálogo y no a una sucursal: el Enter de un lector que siguió leyendo la elegiría.
  useEffect(() => dialogo.current?.focus(), [])
  useLayoutEffect(() => setGuardada(leerVenta(usuarioId)), [usuarioId])

  const deAca = actual !== null && guardada?.sucursalId === actual.id ? guardada : null
  const lineas = deAca?.lineas.length ?? 0
  const enDuda = deAca !== null && deAca.idempotencia !== null
  // Con la venta todavía en el carrito el cobro se resuelve ahí, y acá: en la otra sucursal se cobraría de nuevo.
  const primeroCobrar = enDuda && lineas > 0

  return <div className={`${styles.appShell} ${propio.capa}`}><div className={styles.modalBackdrop} role="presentation">
    <section ref={dialogo} tabIndex={-1} className={`${styles.paymentModal} ${propio.dialogo}`} role="dialog" aria-modal="true" aria-labelledby="sucursal-titulo">
      <div className={styles.modalHeading}><div><span className={styles.eyebrow}>{(actual?.nombre ?? 'SUCURSAL').toLocaleUpperCase('es')}</span><h2 id="sucursal-titulo">Elegir la sucursal</h2></div>{actual && <button type="button" onClick={onCancelar} disabled={yendo} aria-label="Cerrar"><X size={19}/></button>}</div>
      {mensaje && <p className={propio.mensaje}>{mensaje}</p>}
      {primeroCobrar
        ? <PosRevisar titulo={`Quedó un cobro sin confirmar en «${actual?.nombre}»`} avisos={['Volvé a la venta y apretá «Confirmar cobro»: si ya estaba registrado, no se cobra otra vez.', 'Después vas a poder cambiar de sucursal.']}/>
        : <>
          <ul className={propio.opciones}>
            {opciones.map((s) => <li key={s.id}><button type="button" disabled={yendo || s.id === actual?.id} onClick={() => { setYendo(true); irASucursal(s.id) }}><Store size={17} aria-hidden="true"/><b>{s.nombre}</b> <small>{nota(s, actual)}</small></button></li>)}
          </ul>
          {enDuda && <p className={propio.nota}>Quedó un cobro sin confirmar en «{actual?.nombre}»: antes de cobrarlo de nuevo, fijate en «Ventas» si se registró.</p>}
          {lineas > 0 && <p className={propio.nota}>La venta sin cobrar ({contar(lineas, 'línea')}) queda guardada: la vas a encontrar al volver a «{actual?.nombre}».</p>}
        </>}
      <div className={styles.modalActions}>
        {actual ? <button type="button" className={styles.secondaryButton} onClick={onCancelar} disabled={yendo}>Cancelar</button>
          : <button type="button" className={styles.secondaryButton} onClick={onSalir} disabled={yendo}>Salir</button>}
      </div>
    </section>
  </div></div>
}
