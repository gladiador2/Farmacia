'use client'

import { useState, type FormEvent, type ReactNode } from 'react'
import { ShieldCheck, X } from 'lucide-react'
import { ErrorApiPos, llamarApi } from '@/lib/api-cliente'
import type { AutorizacionCreada, ContextoAutorizacion, PermisoAutorizable } from '@/lib/auth/autorizaciones'
import { useEscape } from './usar-escape'
import styles from './pos-workspace.module.css'

const TITULO: Record<PermisoAutorizable, string> = {
  'farmacia.controlados.dispensar': 'Dispensa de medicamentos controlados',
  'ventas.cambiar_lote': 'Cambio de lote',
}

/**
 * Autorización de supervisor en el mostrador (SPEC 7.5): el regente escribe SU usuario y clave. La clave no se guarda:
 * se manda una vez a POST /api/autorizaciones y se borra del estado al terminar. `children`: lo que tiene que leer antes
 * de firmar.
 */
export default function PosAutorizacionDialog({ permiso, contexto, detalle, children, onAutorizada, onCancelar }: {
  permiso: PermisoAutorizable
  contexto: ContextoAutorizacion
  detalle?: string
  children?: ReactNode
  onAutorizada: (a: AutorizacionCreada) => void
  onCancelar: () => void
}) {
  const [usuario, setUsuario] = useState('')
  const [clave, setClave] = useState('')
  const [error, setError] = useState<string | null>(null)
  const [enviando, setEnviando] = useState(false)
  useEscape(enviando ? null : onCancelar)
  async function enviar(e: FormEvent) {
    e.preventDefault()
    setEnviando(true)
    setError(null)
    try {
      const a = await llamarApi<AutorizacionCreada>('POST', '/api/autorizaciones', { usuario, clave, permiso, contexto })
      setClave('')
      onAutorizada(a)
    } catch (err) {
      setClave('')
      setError(err instanceof ErrorApiPos ? err.message : 'No se pudo autorizar.')
    } finally {
      setEnviando(false)
    }
  }
  return <div className={styles.modalBackdrop} role="presentation">
    <form className={styles.paymentModal} role="dialog" aria-modal="true" aria-labelledby="autorizacion-titulo" onSubmit={(e) => void enviar(e)}>
      <div className={styles.modalHeading}><div><span className={styles.eyebrow}>AUTORIZACIÓN DE SUPERVISOR</span><h2 id="autorizacion-titulo">{TITULO[permiso]}</h2></div><button type="button" onClick={onCancelar} disabled={enviando} aria-label="Cerrar"><X size={19}/></button></div>
      {detalle && <p className={styles.paymentNote}>{detalle}</p>}
      {children}
      <label className={styles.fieldLabel} htmlFor="aut-usuario">USUARIO DEL SUPERVISOR</label>
      <input id="aut-usuario" className={styles.receivedInput} autoComplete="off" value={usuario} onChange={(e) => setUsuario(e.target.value)} required autoFocus/>
      <label className={styles.fieldLabel} htmlFor="aut-clave">CLAVE</label>
      <input id="aut-clave" className={styles.receivedInput} type="password" autoComplete="off" value={clave} onChange={(e) => setClave(e.target.value)} required/>
      {error && <p className={styles.logoError} role="alert">{error}</p>}
      <button type="submit" className={styles.confirmButton} disabled={enviando || !usuario || !clave}><ShieldCheck size={18}/> {enviando ? 'Verificando…' : 'Autorizar'}</button>
      <p className={styles.paymentNote}>Vale para esta venta y vence en pocos minutos.</p>
    </form>
  </div>
}
