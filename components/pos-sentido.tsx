import { ArrowDownToLine, ArrowUpFromLine } from 'lucide-react'
import type { SentidoMovimiento } from '@/lib/inventario/movimientos'
import estilos from './pos-sentido.module.css'

export const ICONO_SENTIDO = { entrada: ArrowDownToLine, salida: ArrowUpFromLine }
/** Pone en `--sentido` y `--sentido-suave` el color de lo que entra o de lo que sale. */
export const claseSentido = (sentido: SentidoMovimiento): string => estilos[sentido]

/** Si las unidades entran o salen: con la flecha y la palabra. El color solo acompaña. */
export default function PosSentido({ sentido }: { sentido: SentidoMovimiento }) {
  const Icono = ICONO_SENTIDO[sentido]
  return <span className={`${estilos.sentido} ${claseSentido(sentido)}`}><Icono size={13} aria-hidden/>{sentido === 'entrada' ? 'Ingreso' : 'Salida'}</span>
}
