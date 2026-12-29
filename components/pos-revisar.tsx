import type { ReactNode } from 'react'
import { AlertTriangle } from 'lucide-react'
import estilos from './pos-revisar.module.css'

/** Lo que hay que leer antes de seguir: qué pasa, los casos y, si hace falta, el botón para seguir igual. */
export default function PosRevisar({ titulo, avisos, children }: { titulo: string; avisos: readonly string[]; children?: ReactNode }) {
  return <div className={estilos.revisar}>
    <div role="alert"><b><AlertTriangle size={16}/> {titulo}</b><ul>{avisos.map((a) => <li key={a}>{a}</li>)}</ul></div>
    {children && <div className={estilos.acciones}>{children}</div>}
  </div>
}
