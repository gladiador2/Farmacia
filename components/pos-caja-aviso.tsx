'use client'

import { LockKeyhole, Wallet } from 'lucide-react'
import { useCaja } from './pos-caja-provider'
import propio from './pos-caja.module.css'
import styles from './pos-workspace.module.css'

/** En la venta: que la caja está cerrada, o que falta elegir en cuál se cobra. Con la caja abierta no aparece. */
export function AvisoCaja({ className = '' }: { className?: string }) {
  const { caja, conCaja } = useCaja()
  if (caja?.arqueo) return null
  return <div className={`${propio.avisoVenta} ${className}`} role="status">
    <LockKeyhole size={16} aria-hidden="true"/>
    <span>{caja ? `${caja.nombre} está cerrada: para cobrar hay que abrirla.` : 'Elegí en qué caja vas a cobrar.'}</span>
    <button type="button" className={styles.secondaryButton} onClick={() => conCaja(() => {})}>{caja ? 'Abrir caja' : 'Elegir caja'}</button>
  </div>
}

/** En cuál se cobra, y para cambiarla. Con una sola caja no hace falta decirlo. */
export function CajaDeLaTerminal() {
  const { caja, varias, cambiar } = useCaja()
  if (!varias || !caja) return null
  return <button type="button" className={`${styles.secondaryButton} ${propio.terminal}`} onClick={cambiar} title="Cambiar la caja de esta terminal"><Wallet size={15} aria-hidden="true"/> {caja.nombre}</button>
}
