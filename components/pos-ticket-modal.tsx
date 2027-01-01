'use client'

import { useEffect, useState, type ReactNode } from 'react'
import { Printer, X } from 'lucide-react'
import { ErrorApiPos, llamarApi } from '@/lib/api-cliente'
import type { ConfigTicket } from '@/lib/comprobantes/plantillas'
import type { Renglon } from '@/lib/comprobantes/ticket'
import PosTicketPreview from './pos-ticket-preview'
import { useEscape } from './usar-escape'
import styles from './pos-workspace.module.css'

/** Vista previa de algo que se imprime en el papel del ticket: una venta o un arqueo. `children`: opciones de lo que sale. */
export default function PosTicketModal({ ruta, antetitulo, titulo, onCerrar, children }: { ruta: string; antetitulo: string; titulo: string; onCerrar: () => void; children?: ReactNode }) {
  const [ticket, setTicket] = useState<{ renglones: Renglon[]; config: ConfigTicket } | null>(null)
  const [error, setError] = useState<string | null>(null)
  useEscape(onCerrar)
  useEffect(() => {
    let vivo = true
    llamarApi<{ renglones: Renglon[]; config: ConfigTicket }>('GET', ruta)
      .then((t) => { if (vivo) { setTicket(t); setError(null) } })
      .catch((e: unknown) => { if (vivo) setError(e instanceof ErrorApiPos ? e.message : 'No se pudo armar el ticket.') })
    return () => { vivo = false }
  }, [ruta])
  return <div className={styles.modalBackdrop} role="presentation">
    <section className={styles.kudeModal} role="dialog" aria-modal="true" aria-labelledby="ticket-titulo">
      <div className={styles.modalHeading}><div><span className={styles.eyebrow}>{antetitulo}</span><h2 id="ticket-titulo">{titulo}</h2></div><button onClick={onCerrar} aria-label="Cerrar"><X size={19}/></button></div>
      {children}
      {error && <p className={styles.logoError} role="alert">{error}</p>}
      {ticket && <div style={{ display: 'flex', justifyContent: 'center', maxHeight: 'calc(var(--alto-ventana) * 0.6)', overflow: 'auto' }}><PosTicketPreview renglones={ticket.renglones} anchoPapel={ticket.config.anchoPapel}/></div>}
      <div className={styles.modalActions}><button className={styles.secondaryButton} onClick={onCerrar}>Cerrar</button><button className={styles.primarySmall} onClick={() => window.print()} disabled={!ticket}><Printer size={15}/> Imprimir</button></div>
    </section>
  </div>
}
