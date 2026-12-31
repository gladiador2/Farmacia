import { LayoutGrid, Table2 } from 'lucide-react'
import type { PosMode } from '@/lib/pos-types'
import styles from './pos-workspace.module.css'

const MODOS = [
  { modo: 'touch', texto: 'Táctil', Icono: LayoutGrid, detalle: 'Tarjetas grandes, para pantalla táctil' },
  { modo: 'keyboard', texto: 'Clásico', Icono: Table2, detalle: 'Grillas, para teclado, mouse y lector' },
] as const

/** Cómo se ve el punto de venta en esta terminal. Va solo ahí: en las demás secciones no cambia nada. */
export default function PosModoVenta({ modo, onModo }: { modo: PosMode; onModo: (modo: PosMode) => void }) {
  return <div className={styles.modeSwitch} role="group" aria-label="Modo de operación">
    {MODOS.map(({ modo: m, texto, Icono, detalle }) => <button key={m} type="button" title={detalle} className={modo === m ? styles.modeActive : ''} aria-pressed={modo === m} onClick={() => onModo(m)}><Icono size={14} aria-hidden="true"/> <span>{texto}</span></button>)}
  </div>
}
