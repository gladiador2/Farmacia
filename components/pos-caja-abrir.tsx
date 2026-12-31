'use client'

import { useState, type FormEvent } from 'react'
import { LockOpen, X } from 'lucide-react'
import { llamarApi, respondio } from '@/lib/api-cliente'
import { contar, money } from '@/lib/format'
import { leerImporte } from '@/lib/importe'
import type { ArqueoDetalle, CajaEstado } from '@/lib/pos-types'
import PosMonto from './pos-monto'
import { useSesion } from './pos-sesion-provider'
import { useEscape } from './usar-escape'
import propio from './pos-caja.module.css'
import styles from './pos-workspace.module.css'

/** Lo que SIFEN confirmó con la caja cerrada (la cancelación de una factura, una nota de crédito) entra en el arqueo que se abre. */
function EnEspera({ cantidad, efectivo }: { cantidad: number; efectivo: number }) {
  return <p className={propio.nota}>
    {contar(cantidad, 'operación')} se {cantidad === 1 ? 'confirmó con la caja cerrada y entra' : 'confirmaron con la caja cerrada y entran'} en este arqueo.
    {efectivo < 0 && ` Resta Gs. ${money(-efectivo)} en efectivo: si esa plata ya salió de la caja, sumala al fondo.`}
  </p>
}

/** Abre una caja con su fondo o, si hay más de una, elige en cuál trabaja la terminal. */
export default function PosCajaAbrir({ cajas, inicial, soloElegir = false, onElegida, onAbierta, onVolverAMirar, onCancelar }: {
  /** Con más de una, se elige cuál. */
  cajas: CajaEstado[]
  inicial: CajaEstado | null
  /** Solo cambia de caja: no hace falta que esté abierta. */
  soloElegir?: boolean
  onElegida?: (id: number) => void
  onAbierta: (a: ArqueoDetalle) => void
  onVolverAMirar: () => Promise<boolean>
  onCancelar: () => void
}) {
  const { tiene } = useSesion()
  const [id, setId] = useState(inicial?.id ?? null)
  const [fondo, setFondo] = useState('')
  const [enviando, setEnviando] = useState(false)
  const [error, setError] = useState<string | null>(null)
  useEscape(enviando ? null : onCancelar)
  const caja = cajas.find((k) => k.id === id) ?? null
  const cerrada = caja !== null && caja.arqueo === null && !soloElegir
  const puedeAbrir = tiene('caja.operar')

  async function abrir(cajaId: number) {
    const fondoInicial = leerImporte(fondo)
    if (fondoInicial === null) return setError('Escribí el fondo inicial: 0 si la caja arranca sin efectivo')
    try {
      onAbierta(await llamarApi<ArqueoDetalle>('POST', `/api/cajas/${cajaId}/abrir`, { fondoInicial }))
    } catch (e) {
      // Un CONFLICTO es que ya está abierta (la abrieron en otra PC, o se perdió la respuesta de este mismo pedido).
      const abrieron = respondio(e) && e.codigo === 'CONFLICTO' && await onVolverAMirar()
      if (!abrieron) setError(respondio(e) ? e.message : 'No llegó la respuesta del servidor. Volvé a apretar «Abrir caja»: no se abre dos veces.')
    }
  }

  async function enviar(e: FormEvent) {
    e.preventDefault()
    if (!caja) return
    setError(null)
    if (!cerrada) return onElegida?.(caja.id)
    setEnviando(true)
    if (puedeAbrir) await abrir(caja.id)
    else if (!await onVolverAMirar()) setError('No se pudo preguntar. Revisá la conexión.')
    setEnviando(false)
  }

  return <div className={styles.modalBackdrop} role="presentation">
    <form className={styles.paymentModal} role="dialog" aria-modal="true" aria-labelledby="caja-abrir-titulo" onSubmit={(e) => void enviar(e)}>
      <div className={styles.modalHeading}><div><span className={styles.eyebrow}>{(caja?.nombre ?? 'CAJA').toLocaleUpperCase('es')}</span><h2 id="caja-abrir-titulo">{cerrada ? 'Abrir la caja' : 'Elegir la caja'}</h2></div><button type="button" onClick={onCancelar} disabled={enviando} aria-label="Cerrar"><X size={19}/></button></div>
      <div className={propio.campos}>
        {cajas.length > 1 && <label className={styles.fieldLabel}>Caja
          <select value={id ?? ''} onChange={(e) => { setId(Number(e.target.value)); setError(null) }} required autoFocus={caja === null}>
            <option value="" disabled>Elegí en cuál trabaja esta terminal</option>
            {cajas.map((k) => <option key={k.id} value={k.id}>{k.nombre} · {k.arqueo ? 'abierta' : 'cerrada'}</option>)}
          </select>
        </label>}
        {cerrada && puedeAbrir && <>
          <label className={styles.fieldLabel}>Fondo inicial
            {/* Al elegir con las flechas en la lista de cajas, el foco no se va de ahí. */}
            <PosMonto valor={fondo} onValor={setFondo} maxLength={13} placeholder="Gs." aria-describedby="caja-fondo-ayuda" required autoFocus={id === inicial?.id}/>
          </label>
          <p id="caja-fondo-ayuda" className={propio.nota}>El efectivo que ya hay en la caja para dar vuelto. Si no hay nada, poné 0.</p>
          {caja.enEspera && <EnEspera {...caja.enEspera}/>}
        </>}
        {cerrada && !puedeAbrir && <p className={propio.nota}>{caja.nombre} está cerrada y tu usuario no puede abrirla: pedíselo a quien maneja la caja.</p>}
      </div>
      {error && <p className={styles.logoError} role="alert">{error}</p>}
      <div className={styles.modalActions}>
        <button type="button" className={styles.secondaryButton} onClick={onCancelar} disabled={enviando}>Cancelar</button>
        <button type="submit" className={styles.primarySmall} disabled={enviando || !caja}>
          {cerrada && puedeAbrir ? <><LockOpen size={15}/> {enviando ? 'Abriendo…' : 'Abrir caja'}</> : cerrada ? 'Volver a mirar' : 'Usar esta caja'}
        </button>
      </div>
    </form>
  </div>
}
