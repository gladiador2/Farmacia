import { ArrowDownToLine, ArrowUpFromLine } from 'lucide-react'
import { money } from '@/lib/format'
import type { SentidoMovimiento } from '@/lib/inventario/movimientos'
import estilos from './pos-sentido.module.css'
import styles from './pos-workspace.module.css'

export const ICONO_SENTIDO = { entrada: ArrowDownToLine, salida: ArrowUpFromLine }
/** Pone en `--sentido` y `--sentido-suave` el color de lo que entra o de lo que sale. */
export const claseSentido = (sentido: SentidoMovimiento): string => estilos[sentido]

/** Si las unidades entran o salen: con la flecha y la palabra. El color solo acompaña. */
export default function PosSentido({ sentido }: { sentido: SentidoMovimiento }) {
  const Icono = ICONO_SENTIDO[sentido]
  return <span className={`${estilos.sentido} ${claseSentido(sentido)}`}><Icono size={13} aria-hidden/>{sentido === 'entrada' ? 'Ingreso' : 'Salida'}</span>
}

/** Encabezado de la columna de lo que entra o de lo que sale, con su flecha. */
export function TituloSentido({ sentido, texto }: { sentido: SentidoMovimiento; texto: string }) {
  const Icono = ICONO_SENTIDO[sentido]
  return <th className={`${styles.numeric} ${claseSentido(sentido)} ${estilos.titulo}`}><Icono size={11} aria-hidden/>{texto}</th>
}

/** Una cantidad o un importe con «+» o «−». Va adentro de algo con `claseSentido`, que le da el color. */
export function ConSentido({ valor }: { valor: number }) {
  return <span className={estilos.conSentido}>{valor < 0 ? '−' : '+'}{money(Math.abs(valor))}</span>
}
