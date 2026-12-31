'use client'

import { reintegroDe, textoReintegro } from '@/lib/caja/reintegro'
import type { ModoReintegro } from '@/lib/caja/reintegro'
import { money } from '@/lib/format'
import type { ImporteMedio } from '@/lib/pos-types'
import { useCaja } from './pos-caja-provider'
import propio from './pos-caja.module.css'

/** Con qué se le devuelve la plata al cliente, y de qué caja sale. Solo se elige si pagó con algo más que efectivo. */
export default function PosReintegro({ quedan, monto, modo, onModo }: {
  /** Lo que falta devolver de la venta, por medio de pago. */
  quedan: readonly ImporteMedio[]
  monto: number
  modo: ModoReintegro
  onModo: (modo: ModoReintegro) => void
}) {
  const { caja, varias } = useCaja()
  if (monto <= 0) return null
  const comoPago = reintegroDe(quedan, monto, 'mismo')
  const deDonde = varias && caja ? ` de ${caja.nombre}` : ''
  if (comoPago.every((i) => i.medio === 'efectivo')) return <p className={propio.reintegro}>Se le devuelven Gs. {money(monto)} en efectivo{deDonde}.</p>
  const opcion = (valor: ModoReintegro, texto: string) => <label><input type="radio" name="reintegro" checked={modo === valor} onChange={() => onModo(valor)}/> {texto}</label>
  return <fieldset className={propio.reintegro}>
    <legend>Cómo se le devuelve la plata{deDonde}</legend>
    {opcion('mismo', `Como pagó: ${textoReintegro(comoPago)}`)}
    {opcion('efectivo', `Todo en efectivo: Gs. ${money(monto)}`)}
  </fieldset>
}
