'use client'

import { useState } from 'react'
import { etiquetaPeriodo, llevaEtiqueta, nombrePeriodo } from '@/lib/comprobantes/facturacion'
import type { PuntoFacturacion } from '@/lib/comprobantes/facturacion'
import { contar, money } from '@/lib/format'
import propio from './pos-grafico-facturacion.module.css'

/** Hasta esta cantidad de barras entra un monto arriba de cada una; con más, solo en la más alta. */
const POCAS_BARRAS = 7

/** Monto corto para la etiqueta de una barra: «1,5 M», «148 mil» o el monto entero. */
function montoCorto(monto: number): string {
  if (monto >= 1_000_000) return `${(monto / 1_000_000).toLocaleString('es-PY', { maximumFractionDigits: 1 })} M`
  if (monto >= 1_000) return `${Math.round(monto / 1_000).toLocaleString('es-PY')} mil`
  return money(monto)
}

const cuanto = (p: PuntoFacturacion): string => (p.cantidad > 0 ? `Gs. ${money(p.total)} en ${contar(p.cantidad, 'factura')}` : 'sin facturas aprobadas')

/** Las facturas aprobadas por día o por mes. Lo que suma cada barra se lee abajo, al pasar por ella o al tocarla. */
export default function PosGraficoFacturacion({ serie, por }: { serie: PuntoFacturacion[]; por: 'dia' | 'mes' }) {
  const [elegido, setElegido] = useState<string | null>(null)
  const unidad = por === 'dia' ? 'día' : 'mes'
  const mejor = serie.reduce((a, b) => (b.total > a.total ? b : a))
  if (mejor.total === 0) return <p className={propio.vacio}>Sin facturas aprobadas en este período.</p>
  const punto = serie.find((p) => p.periodo === elegido)
  const resumen = serie.filter((p) => p.cantidad > 0).map((p) => `${nombrePeriodo(p.periodo)}: ${cuanto(p)}`).join('; ')

  return <>
    {/* Con el dedo no hay «pasar por encima»: lo último que se tocó queda elegido. */}
    <div className={propio.grafico} role="img" aria-label={`Facturas aprobadas por ${unidad}. ${resumen}`} onPointerLeave={(e) => { if (e.pointerType === 'mouse') setElegido(null) }}>
      {serie.map((p, i) => <div key={p.periodo} className={`${propio.columna} ${p === punto ? propio.elegida : ''}`} onPointerEnter={() => setElegido(p.periodo)}>
        <div className={propio.area}>
          {p.total > 0 && (p === mejor || serie.length <= POCAS_BARRAS) && <span className={propio.monto}>{montoCorto(p.total)}</span>}
          {p.total > 0 && <span className={propio.barra} style={{ height: `${(p.total / mejor.total) * 100}%` }}/>}
        </div>
        <span className={propio.fecha}>{(por === 'mes' || llevaEtiqueta(i, serie.length)) && etiquetaPeriodo(p.periodo)}</span>
      </div>)}
    </div>
    <p className={propio.lectura}>{punto ? <><b>{nombrePeriodo(punto.periodo)}</b>: {cuanto(punto)}</> : <>Mejor {unidad}: <b>{nombrePeriodo(mejor.periodo)}</b>, {cuanto(mejor)}</>}</p>
  </>
}
