'use client'

import { useCallback, useEffect, useState, type FormEvent } from 'react'
import { LockKeyhole, X } from 'lucide-react'
import { ErrorApiPos, llamarApi, respondio } from '@/lib/api-cliente'
import { diferenciaEn, mediosDelArqueo, textoDiferencia } from '@/lib/caja/cuentas'
import { NOMBRE_PAGO } from '@/lib/comprobantes/ticket'
import { money } from '@/lib/format'
import { leerImporte } from '@/lib/importe'
import type { ArqueoDetalle, MedioCaja } from '@/lib/pos-types'
import { unaSola } from '@/lib/sucursales/alcance'
import { PorConfirmar } from './pos-arqueo'
import PosMonto from './pos-monto'
import PosRevisar from './pos-revisar'
import { useSesion } from './pos-sesion-provider'
import { useEscape } from './usar-escape'
import propio from './pos-caja.module.css'
import styles from './pos-workspace.module.css'

/** Un medio que no coincide. Sin `monto`, quien cierra no puede ver las cuentas: sabe en cuál, no cuánto. */
type Diferencia = { medio: MedioCaja; monto?: number }

/**
 * El cierre: se escribe el total que hay de cada medio de pago y el servidor lo compara con lo que tiene que haber. Un
 * medio en blanco vale cero. Si no coincide, avisa: se cuenta de nuevo o se cierra igual y la diferencia queda anotada.
 */
export default function PosCajaCerrar({ arqueoId, caja, onCerrada, onCancelar }: {
  arqueoId: number
  caja: string
  onCerrada: (a: ArqueoDetalle) => void
  onCancelar: () => void
}) {
  const { usuario, sucursal } = useSesion()
  const [arqueo, setArqueo] = useState<ArqueoDetalle | null>(null)
  const [contado, setContado] = useState<Partial<Record<MedioCaja, string>>>({})
  const [observacion, setObservacion] = useState('')
  const [diferencias, setDiferencias] = useState<Diferencia[] | null>(null)
  const [enviando, setEnviando] = useState(false)
  const [error, setError] = useState<string | null>(null)
  useEscape(enviando ? null : onCancelar)

  const cargar = useCallback(async () => {
    try {
      setArqueo(await llamarApi<ArqueoDetalle>('GET', `/api/arqueos/${arqueoId}`))
    } catch (e) {
      setError(e instanceof ErrorApiPos ? e.message : 'No se pudo cargar la caja. Revisá la conexión.')
    }
  }, [arqueoId])
  useEffect(() => { void cargar() }, [cargar])

  const medios = arqueo?.cuentas?.medios.map((m) => m.medio) ?? mediosDelArqueo(Object.keys(contado) as MedioCaja[])
  const esperado = (medio: MedioCaja) => arqueo?.cuentas?.medios.find((m) => m.medio === medio)?.esperado ?? null
  const total = medios.reduce((s, m) => s + (leerImporte(contado[m] ?? '') ?? 0), 0)

  function escribir(medio: MedioCaja, texto: string) {
    setContado((c) => ({ ...c, [medio]: texto }))
    setDiferencias(null)
    setError(null)
  }

  async function cerrar(confirmar: boolean) {
    if (!arqueo) return
    setEnviando(true)
    setError(null)
    try {
      onCerrada(await llamarApi<ArqueoDetalle>('POST', `/api/arqueos/${arqueoId}/cerrar`, {
        contado: Object.fromEntries(medios.map((m) => [m, leerImporte(contado[m] ?? '') ?? 0])),
        ultimoMovimientoId: arqueo.ultimoMovimientoId,
        ...(observacion.trim() ? { observacion: observacion.trim() } : {}),
        ...(confirmar ? { confirmar } : {}),
      }))
    } catch (e) {
      if (!respondio(e)) setError(`No llegó la respuesta del servidor: puede que la caja ya esté cerrada. Volvé a apretar «${confirmar ? 'Cerrar igual' : 'Cerrar caja'}»; si ya estaba, se muestra el arqueo.`)
      else if (e.codigo === 'REQUIERE_CONFIRMACION') {
        const noCoinciden = e.detalles as Diferencia[]
        setDiferencias(noCoinciden)
        // Quien cuenta sin ver las cuentas se entera recién ahora de un medio que la pantalla de venta no ofrece.
        setContado((c) => ({ ...Object.fromEntries(noCoinciden.map((d) => [d.medio, ''])), ...c }))
      } else {
        setError(e.message)
        if (e.codigo === 'CONFLICTO') {
          setDiferencias(null)
          await cargar()
        }
      }
      setEnviando(false)
    }
  }

  function enviar(e: FormEvent) {
    e.preventDefault()
    void cerrar(false)
  }

  return <div className={styles.modalBackdrop} role="presentation">
    <form className={`${styles.kudeModal} ${propio.cierre}`} role="dialog" aria-modal="true" aria-labelledby="caja-cerrar-titulo" onSubmit={enviar}>
      <div className={styles.modalHeading}><div><span className={styles.eyebrow}>ARQUEO N° {arqueoId}{unaSola(usuario.alcance) ? '' : ` · ${sucursal.nombre.toLocaleUpperCase('es')}`}</span><h2 id="caja-cerrar-titulo">Cerrar {caja}</h2></div><button type="button" onClick={onCancelar} disabled={enviando} aria-label="Cerrar"><X size={19}/></button></div>
      {!arqueo ? !error && <p className={styles.noProducts}>Cargando…</p> : <fieldset className={propio.bloque} disabled={enviando}>
        <p className={propio.nota}>Escribí el total que hay de cada medio de pago, sin separar billetes. El efectivo es todo el que está en la caja, con el fondo inicial.</p>
        <PorConfirmar arqueo={arqueo}/>
        <div className={propio.contar}>
          {medios.map((m, n) => {
            const [debe, hay] = [esperado(m), leerImporte(contado[m] ?? '')]
            return <div key={m} className={propio.medio}>
              <label htmlFor={`contado-${m}`}>{NOMBRE_PAGO[m]}</label>
              <PosMonto id={`contado-${m}`} valor={contado[m] ?? ''} onValor={(t) => escribir(m, t)} conSigno={m !== 'efectivo'} maxLength={14} placeholder={m === 'efectivo' ? 'Gs.' : '0'} aria-describedby={`contado-${m}-nota`} required={m === 'efectivo'} autoFocus={n === 0}/>
              <span id={`contado-${m}-nota`} className={propio.medioNota}>
                {debe !== null && <span>Tiene que haber Gs. {money(debe)}</span>}
                {debe !== null && hay !== null && <b className={hay === debe ? propio.coincide : propio.difiere}>{textoDiferencia(hay - debe)}</b>}
              </span>
            </div>
          })}
          <div className={propio.totalContado}><span>Total contado</span><b>Gs. {money(total)}</b></div>
        </div>
        <p className={propio.nota}>De las tarjetas y las transferencias va el total de los comprobantes, restando los anulados. Lo que quede en blanco vale 0.</p>
        <label className={styles.fieldLabel}>Observación (opcional)
          <input value={observacion} onChange={(e) => setObservacion(e.target.value)} maxLength={500} autoComplete="off"/>
        </label>
        {diferencias && <PosRevisar titulo={arqueo.cuentas ? 'Lo que contaste no coincide' : 'Lo que contaste no coincide en:'} avisos={diferencias.map((d) => (d.monto === undefined ? NOMBRE_PAGO[d.medio] : diferenciaEn({ medio: d.medio, monto: d.monto })))}>
          <button type="button" className={styles.secondaryButton} onClick={() => void cerrar(true)}>Cerrar igual</button>
          <span className={propio.nota}>Contá de nuevo. Si está bien, cerrá igual: la diferencia queda en el arqueo.</span>
        </PosRevisar>}
      </fieldset>}
      {error && <p className={styles.logoError} role="alert">{error}</p>}
      <div className={styles.modalActions}>
        <button type="button" className={styles.secondaryButton} onClick={onCancelar} disabled={enviando}>Cancelar</button>
        <button type="submit" className={styles.primarySmall} disabled={enviando || !arqueo || diferencias !== null}><LockKeyhole size={15}/> {enviando ? 'Cerrando…' : 'Cerrar caja'}</button>
      </div>
    </form>
  </div>
}
