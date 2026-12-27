'use client'

import { disponiblePara, loteSugerido, motivoNoVendible } from '@/lib/farmacia/fefo'
import type { ContextoFefo } from '@/lib/farmacia/fefo'
import { nivelVencimiento } from '@/lib/farmacia/vencimientos'
import type { NivelVencimiento } from '@/lib/farmacia/vencimientos'
import { TEXTO_MOTIVO, lotesFefo, reservado } from '@/lib/ventas/carrito'
import type { LineaCarrito } from '@/lib/ventas/carrito'
import styles from './pos-workspace.module.css'

const MARCA_NIVEL: Record<NivelVencimiento, string> = {
  vencido: '⛔', critico: '🔴', alerta: '🟠', aviso: '🟡', ok: '', sin_vencimiento: '',
}

const mesAnio = (d: string | null) => (d ? `${d.slice(5, 7)}/${d.slice(0, 4)}` : 'sin vto.')

/**
 * Selector de lote de una línea del carrito (SPEC 5.3): arriba los vendibles en orden FEFO con lo disponible en la
 * presentación y la marca «FEFO» en el sugerido; abajo los no vendibles, deshabilitados y con su motivo.
 * Elegir otro lote lo decide la pantalla de venta (puede pedir motivo y autorización).
 */
export default function PosLoteCombobox({ linea, lineas, ctx, umbrales, factor, onElegir }: {
  linea: LineaCarrito
  lineas: readonly LineaCarrito[]
  ctx: ContextoFefo
  umbrales: readonly [number, number, number]
  factor: number
  onElegir: (loteId: number) => void
}) {
  const lotes = lotesFefo(linea.articulo)
  const otros = reservado(lineas, linea.idLinea)
  const sugerido = loteSugerido(lotes, factor, otros, ctx)
  const vendibles = lotes.filter((l) => motivoNoVendible(l, ctx) === null)
  const bloqueados = lotes.filter((l) => motivoNoVendible(l, ctx) !== null && motivoNoVendible(l, ctx) !== 'sin_saldo')
  return <label className={styles.cardSelectLabel}>
    <span>Lote</span>
    <select aria-label={`Lote de ${linea.articulo.nombreComercial}`} value={linea.loteId} onChange={(e) => onElegir(Number(e.target.value))}>
      <optgroup label="Vendibles (FEFO)">
        {vendibles.map((l) => {
          const nivel = nivelVencimiento(l.vencimiento, ctx.hoy, umbrales).nivel
          return <option key={l.id} value={l.id}>
            {`${MARCA_NIVEL[nivel]} ${l.numero} · vto ${mesAnio(l.vencimiento)} · disp. ${disponiblePara(l, factor, otros)}${l.id === sugerido ? ' · FEFO' : ''}`.trim()}
          </option>
        })}
      </optgroup>
      {bloqueados.length > 0 && <optgroup label="No vendibles">
        {bloqueados.map((l) => <option key={l.id} value={l.id} disabled>{`${l.numero} · vto ${mesAnio(l.vencimiento)} · ${TEXTO_MOTIVO[motivoNoVendible(l, ctx) ?? 'sin_saldo']}`}</option>)}
      </optgroup>}
    </select>
  </label>
}
