'use client'

import { useState, type FormEvent } from 'react'
import { X } from 'lucide-react'
import { llamarApi, respondio } from '@/lib/api-cliente'
import { money } from '@/lib/format'
import { leerImporte } from '@/lib/importe'
import { uuidNuevo } from '@/lib/pos/uuid'
import type { CajaEstado } from '@/lib/pos-types'
import PosMonto from './pos-monto'
import { ICONO_SENTIDO } from './pos-sentido'
import { useEscape } from './usar-escape'
import propio from './pos-caja.module.css'
import styles from './pos-workspace.module.css'

const TEXTO = {
  ingreso: { titulo: 'Ingreso de efectivo', boton: 'Anotar ingreso', hecho: 'Ingreso', ejemplo: 'Ej.: cambio para dar vuelto', Icono: ICONO_SENTIDO.entrada },
  retiro: { titulo: 'Retiro de efectivo', boton: 'Anotar retiro', hecho: 'Retiro', ejemplo: 'Ej.: depósito en el banco, pago a un proveedor', Icono: ICONO_SENTIDO.salida },
}

/** Efectivo que entra o sale de la caja y no es de una venta. */
export default function PosCajaMovimiento({ caja, tipo, onHecho, onCancelar }: {
  caja: CajaEstado
  tipo: 'ingreso' | 'retiro'
  onHecho: (texto: string) => void
  onCancelar: () => void
}) {
  const texto = TEXTO[tipo]
  const [importe, setImporte] = useState('')
  const [motivo, setMotivo] = useState('')
  // Si se pierde la respuesta y se vuelve a anotar, el servidor lo reconoce y no lo anota otra vez.
  const [idempotencia, setIdempotencia] = useState(uuidNuevo)
  const [enviando, setEnviando] = useState(false)
  const [error, setError] = useState<string | null>(null)
  useEscape(enviando ? null : onCancelar)

  async function enviar(e: FormEvent) {
    e.preventDefault()
    const monto = leerImporte(importe)
    if (!monto) return setError('Escribí el importe')
    if (motivo.trim().length < 3) return setError('Escribí el motivo')
    setEnviando(true)
    setError(null)
    try {
      const r = await llamarApi<{ yaExistia: boolean }>('POST', `/api/cajas/${caja.id}/movimientos`, { idempotencia, tipo, monto, motivo: motivo.trim() })
      onHecho(r.yaExistia ? `Ese ${tipo} ya estaba anotado y no se repitió.` : `${texto.hecho} de Gs. ${money(monto)} anotado.`)
    } catch (err) {
      if (!respondio(err)) setError(`No llegó la respuesta del servidor: puede que ya esté anotado. Volvé a apretar «${texto.boton}»; si ya estaba, no se anota otra vez.`)
      else if (err.detalles.some((d) => (d as { arqueoId?: number }).arqueoId !== undefined)) {
        // El anterior sí se anotó y después cambió el pedido: lo que se anote ahora es otro.
        setIdempotencia(uuidNuevo())
        setError(`${err.message}. Si lo anotás de nuevo, queda otro ${tipo}.`)
      } else setError(err.message)
      setEnviando(false)
    }
  }

  return <div className={styles.modalBackdrop} role="presentation">
    <form className={styles.paymentModal} role="dialog" aria-modal="true" aria-labelledby="caja-movimiento-titulo" onSubmit={(e) => void enviar(e)}>
      <div className={styles.modalHeading}><div><span className={styles.eyebrow}>{caja.nombre.toLocaleUpperCase('es')}</span><h2 id="caja-movimiento-titulo">{texto.titulo}</h2></div><button type="button" onClick={onCancelar} disabled={enviando} aria-label="Cerrar"><X size={19}/></button></div>
      <div className={propio.campos}>
        <label className={styles.fieldLabel}>Importe
          <PosMonto valor={importe} onValor={setImporte} maxLength={13} placeholder="Gs." required autoFocus/>
        </label>
        <label className={styles.fieldLabel}>Motivo
          <input value={motivo} onChange={(e) => setMotivo(e.target.value)} minLength={3} maxLength={200} placeholder={texto.ejemplo} autoComplete="off" required/>
        </label>
        <p className={propio.nota}>Queda en el arqueo de la caja, con tu usuario. Un vuelto o una venta no se anotan acá.</p>
      </div>
      {error && <p className={styles.logoError} role="alert">{error}</p>}
      <div className={styles.modalActions}>
        <button type="button" className={styles.secondaryButton} onClick={onCancelar} disabled={enviando}>Cancelar</button>
        <button type="submit" className={styles.primarySmall} disabled={enviando}><texto.Icono size={15}/> {enviando ? 'Anotando…' : texto.boton}</button>
      </div>
    </form>
  </div>
}
