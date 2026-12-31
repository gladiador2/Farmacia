'use client'

import { useState } from 'react'
import { motivoDeSoloVer } from '@/lib/sucursales/alcance'
import type { SucursalElegida } from '@/lib/sucursales/alcance'
import { useSesion } from './pos-sesion-provider'
import { AvisoSucursal } from './pos-sucursal'
import propio from './pos-filtro-sucursal.module.css'
import styles from './pos-workspace.module.css'

export interface FiltroDeSucursal {
  /** Quien ve una sola no tiene nada que elegir. */
  hay: boolean
  elegida: SucursalElegida
  elegir: (cual: SucursalElegida) => void
  /** La lista mezcla sucursales: cada renglón dice de cuál es. */
  varias: boolean
  /** El `?sucursal=` del pedido; null si es la de la pantalla, que ya va en la cabecera. */
  parametro: string | null
  /** Por qué con lo que se ve no se puede operar; null si se puede. */
  motivo: string | null
}

/** De qué sucursal es una lista. Empieza en la de la pantalla; las demás se miran. */
export function useFiltroSucursal(): FiltroDeSucursal {
  const { usuario: { alcance }, sucursal } = useSesion()
  const [pedida, elegir] = useState<SucursalElegida>(sucursal.id)
  const hay = alcance.sucursales.length > 1
  // Si le sacan la que estaba mirando, vuelve a la de la pantalla.
  const sigue = hay && (pedida === 'todas' || alcance.sucursales.some((s) => s.id === pedida))
  const elegida = sigue ? pedida : sucursal.id
  return { hay, elegida, elegir, varias: elegida === 'todas', parametro: elegida === sucursal.id ? null : String(elegida), motivo: motivoDeSoloVer(alcance, elegida) }
}

/**
 * El selector, para una barra de filtros. En `onCambio` la pantalla saca lo que mostraba: hasta que llegue lo nuevo, y también si no
 * llega, no puede quedar lo de una sucursal con el nombre de otra. `deAUna`: lo que no se puede mirar junto.
 */
export function FiltroSucursal({ filtro, onCambio, deAUna = false, className = styles.cardSelectLabel }: { filtro: FiltroDeSucursal; onCambio: () => void; deAUna?: boolean; className?: string }) {
  const { usuario: { alcance } } = useSesion()
  if (!filtro.hay) return null
  return <label className={`${className} ${propio.filtro}`}><span>Sucursal</span>
    <select value={filtro.elegida} onChange={(e) => { filtro.elegir(e.target.value === 'todas' ? 'todas' : Number(e.target.value)); onCambio() }}>
      {alcance.sucursales.map((s) => <option key={s.id} value={s.id}>{s.nombre}{s.activa ? '' : ' (cerrada)'}</option>)}
      {!deAUna && <option value="todas">{alcance.todas ? 'Todas' : 'Todas las tuyas'}</option>}
    </select>
  </label>
}

/** Va donde irían los botones de la lista, para quien podría usarlos. */
export function AvisoDelFiltro({ filtro }: { filtro: FiltroDeSucursal }) {
  const { cambiarSucursal } = useSesion()
  return filtro.motivo && <AvisoSucursal className={propio.aviso} texto={filtro.motivo} onCambiar={cambiarSucursal}/>
}
