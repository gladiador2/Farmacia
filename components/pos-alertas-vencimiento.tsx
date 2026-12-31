'use client'

import { useCallback, useEffect, useRef, useState } from 'react'
import { ErrorApiPos, llamarApi } from '@/lib/api-cliente'
import type { Alertas, LoteAlerta } from '@/lib/farmacia/alertas'
import { contar, fechaDia } from '@/lib/format'
import { impedimento } from '@/lib/sucursales/alcance'
import { TEXTO_MOTIVO } from '@/lib/ventas/carrito'
import { AvisoDelFiltro, FiltroSucursal, useFiltroSucursal } from './pos-filtro-sucursal'
import { useSesion } from './pos-sesion-provider'
import estilos from './pos-alertas-vencimiento.module.css'
import deFiltro from './pos-filtro-sucursal.module.css'
import styles from './pos-workspace.module.css'

/** Lo que cuenta la campana: lo de esa sucursal, aunque se estén mirando todas. */
export function totalAlertas(a: Alertas, sucursalId: number): number {
  return [...a.vencidos, ...a.criticos, ...a.stockBajo].filter((x) => x.sucursal.id === sucursalId).length
}

const vence = (l: LoteAlerta): string => (l.vencimiento ? fechaDia(l.vencimiento) : 'sin vencimiento')

/** Una tabla de lotes con lo que se puede hacer con cada uno. Con `apartados` dice además por qué se apartó cada lote. */
function Franja({ titulo, lotes, onCambio, soloFrio, conSucursal, tono, apartados = false }: { titulo: string; lotes: LoteAlerta[]; onCambio: (aviso: string) => void; soloFrio: boolean; conSucursal: boolean; tono?: 'panelPeligro' | 'panelAviso'; apartados?: boolean }) {
  const { tiene, usuario } = useSesion()
  const [error, setError] = useState<string | null>(null)
  const visibles = soloFrio ? lotes.filter((l) => l.requiereCadenaFrio) : lotes
  async function cuarentena(l: LoteAlerta) {
    const motivo = window.prompt(`Motivo de la cuarentena del lote ${l.numero}`, 'Próximo a vencer: revisión del regente')
    if (!motivo) return
    try {
      await llamarApi('PUT', `/api/lotes/${l.loteId}/estado`, { estado: 'cuarentena', motivo })
      onCambio(`Lote ${l.numero} en cuarentena`)
    } catch (e) { setError(e instanceof ErrorApiPos ? e.message : 'No se pudo cambiar el estado.') }
  }
  /** Vuelve a la venta. En la bitácora queda quién lo habilitó y cómo se resolvió. */
  async function habilitar(l: LoteAlerta) {
    const resultado = window.prompt(`El lote ${l.numero} de ${l.articulo} está ${l.motivoNoVendible ? TEXTO_MOTIVO[l.motivoNoVendible] : 'apartado'}: «${l.motivoEstado}». Si ya se puede vender, escribí cómo se resolvió:`, 'Revisado: apto para la venta')?.trim()
    if (!resultado) return
    try {
      await llamarApi('PUT', `/api/lotes/${l.loteId}/estado`, { estado: 'disponible', motivo: resultado })
      onCambio(`Lote ${l.numero} habilitado para la venta`)
    } catch (e) { setError(e instanceof ErrorApiPos ? e.message : 'No se pudo habilitar el lote.') }
  }
  /** Un lote que todavía se puede vender no sale «por vencimiento»: sale por retiro, y hay que decir por qué. */
  async function baja(l: LoteAlerta) {
    const que = `${contar(l.saldo, 'unidad')} del lote ${l.numero} de ${l.articulo}`
    let motivo: string
    if (l.bajaPorVencimiento) {
      if (!window.confirm(`¿Dar de baja ${que}?`)) return
      motivo = `Baja por vencimiento (${vence(l)})`
    } else {
      const aviso = l.vencimiento ? `Vence el ${vence(l)}: todavía no corresponde la baja por vencimiento. ` : ''
      const escrito = window.prompt(`${aviso}Para retirar ${aviso ? 'igual ' : ''}${que}, escribí el motivo (5 a 200 caracteres):`)?.trim()
      if (!escrito) return
      motivo = escrito
    }
    try {
      await llamarApi('POST', '/api/inventario/ajustes', { loteId: l.loteId, tipo: l.bajaPorVencimiento ? 'baja_vencimiento' : 'baja_retiro', cantidad: l.saldo, motivo })
      onCambio(`Baja registrada del lote ${l.numero}`)
    } catch (e) { setError(e instanceof ErrorApiPos ? e.message : 'No se pudo registrar la baja.') }
  }
  const seOpera = (l: LoteAlerta) => impedimento(usuario.alcance, l.sucursal.id, '') === null
  const puedeBaja = (l: LoteAlerta) => tiene('stock.ajustar') && (!l.esControlado || tiene('farmacia.controlados.ajustar'))
  // Si ya no se puede vender por la fecha, habilitarlo no sirve: lo que queda es la baja.
  const puedeHabilitar = (l: LoteAlerta) => l.estado !== 'disponible' && !l.bajaPorVencimiento
  return <section className={`${styles.tablePanel} ${tono ? styles[tono] ?? '' : ''}`} aria-label={titulo}>
    <h2 className={styles.panelTitulo}>{titulo} <small>{visibles.length}</small></h2>
    {error && <p className={styles.logoError} role="alert">{error}</p>}
    {visibles.length === 0 ? <p className={styles.noProducts}>{apartados ? 'Ningún lote apartado.' : 'Sin lotes en esta franja.'}</p> : <div className={styles.tableWrap}><table className={styles.dataTable}><thead><tr><th>ARTÍCULO</th>{conSucursal && <th>SUCURSAL</th>}<th>LOTE</th><th>VENCE</th><th>DÍAS</th><th>SALDO</th><th>ESTADO</th>{apartados && <th>MOTIVO</th>}<th></th></tr></thead>
      <tbody>{visibles.map((l) => <tr key={l.loteId}><td><b>{l.articulo}</b><small>{l.sku}{l.esControlado ? ' · controlado' : ''}{l.requiereCadenaFrio ? ' · cadena de frío' : ''}</small></td>{conSucursal && <td className={deFiltro.sucursal}>{l.sucursal.nombre}</td>}<td>{l.numero}</td><td>{vence(l)}</td><td className={styles.numeric}>{l.dias ?? '—'}</td><td className={styles.numeric}>{l.saldo}</td><td>{l.motivoNoVendible ? <>{TEXTO_MOTIVO[l.motivoNoVendible]}<small>no se puede vender</small></> : 'disponible'}</td>
        {apartados && <td><span className={estilos.motivo}>{l.motivoEstado}</span></td>}
        <td className={styles.productRowActions}>{seOpera(l) && <>
          {tiene('lotes.cambiar_estado') && l.estado === 'disponible' && <button type="button" className={styles.rowAction} onClick={() => void cuarentena(l)}>Cuarentena</button>}
          {tiene('lotes.cambiar_estado') && puedeHabilitar(l) && <button type="button" className={styles.rowAction} onClick={() => void habilitar(l)}>Habilitar</button>}
          {puedeBaja(l) && <button type="button" className={styles.rowAction} onClick={() => void baja(l)}>{l.bajaPorVencimiento ? 'Baja por vencimiento' : 'Baja por retiro'}</button>}
        </>}</td></tr>)}</tbody></table></div>}
  </section>
}

export default function PosAlertasVencimiento({ onTotal }: { onTotal?: (n: number) => void }) {
  const [a, setA] = useState<Alertas | null>(null)
  const [error, setError] = useState<string | null>(null)
  const [aviso, setAviso] = useState('')
  const [soloFrio, setSoloFrio] = useState(false)
  const { tiene, sucursal } = useSesion()
  const filtro = useFiltroSucursal()
  const { parametro, varias } = filtro
  // Lo que se pidió antes de cambiar de sucursal, si llega última, mostraría la anterior.
  const ultima = useRef(0)
  const cargar = useCallback(async () => {
    const esta = ++ultima.current
    try {
      const r = await llamarApi<Alertas>('GET', `/api/farmacia/alertas${parametro ? `?sucursal=${parametro}` : ''}`)
      if (esta !== ultima.current) return
      setA(r)
      if (parametro === null || varias) onTotal?.(totalAlertas(r, sucursal.id))
      setError(null)
    } catch (e) { if (esta === ultima.current) setError(e instanceof ErrorApiPos ? e.message : 'No se pudieron cargar las alertas.') }
  }, [onTotal, parametro, varias, sucursal.id])
  useEffect(() => { void cargar() }, [cargar])
  const cambio = (t: string) => { setAviso(t); void cargar() }
  const deFrio = <label className={styles.checkLabel}><input type="checkbox" checked={soloFrio} onChange={(e) => setSoloFrio(e.target.checked)}/> Solo cadena de frío</label>
  return <div className={styles.contentView}>
    <div className={`${styles.sectionTitle} ${filtro.hay ? deFiltro.titulo : ''}`}><div><span className={styles.eyebrow}>ALERTAS</span><h1>Vencimientos y stock bajo</h1><p>Lotes con saldo por franja de vencimiento{a ? ` (${a.umbrales.join(' / ')} días)` : ''}, los apartados de la venta y los artículos bajo el mínimo.</p></div>
      {filtro.hay ? <div className={deFiltro.grupo}><FiltroSucursal filtro={filtro} onCambio={() => { setA(null); setAviso('') }}/>{deFrio}</div> : deFrio}</div>
    {aviso && <p className={styles.moduleNotice} role="status">{aviso}</p>}
    {(tiene('stock.ajustar') || tiene('lotes.cambiar_estado')) && <AvisoDelFiltro filtro={filtro}/>}
    {error && <p className={styles.logoError} role="alert">{error}</p>}
    {!a && !error && <p className={styles.noProducts}>Cargando…</p>}
    {a && <>
      <Franja titulo="Vencidos con saldo" tono="panelPeligro" lotes={a.vencidos} onCambio={cambio} soloFrio={soloFrio} conSucursal={varias}/>
      <Franja titulo={`Críticos (≤ ${a.umbrales[2]} días)`} tono="panelPeligro" lotes={a.criticos} onCambio={cambio} soloFrio={soloFrio} conSucursal={varias}/>
      <Franja titulo={`Alerta (≤ ${a.umbrales[1]} días)`} tono="panelAviso" lotes={a.alertas} onCambio={cambio} soloFrio={soloFrio} conSucursal={varias}/>
      <Franja titulo={`Aviso (≤ ${a.umbrales[0]} días)`} lotes={a.avisos} onCambio={cambio} soloFrio={soloFrio} conSucursal={varias}/>
      <Franja titulo="Apartados de la venta" lotes={a.apartados} onCambio={cambio} soloFrio={soloFrio} conSucursal={varias} apartados/>
      <section className={styles.tablePanel} aria-label="Stock bajo"><h2 className={styles.panelTitulo}>Stock bajo <small>{a.stockBajo.filter((s) => !soloFrio || s.requiereCadenaFrio).length}</small></h2>
        <div className={styles.tableWrap}><table className={styles.dataTable}><thead><tr><th>ARTÍCULO</th>{varias && <th>SUCURSAL</th>}<th>VENDIBLE</th><th>MÍNIMO</th></tr></thead>
          <tbody>{a.stockBajo.filter((s) => !soloFrio || s.requiereCadenaFrio).map((s) => <tr key={`${s.sucursal.id}-${s.articuloId}`}><td><b>{s.articulo}</b><small>{s.sku}</small></td>{varias && <td className={deFiltro.sucursal}>{s.sucursal.nombre}</td>}<td className={styles.numeric}>{s.saldoVendible}</td><td className={styles.numeric}>{s.stockMinimo}</td></tr>)}</tbody></table></div></section>
    </>}
  </div>
}
