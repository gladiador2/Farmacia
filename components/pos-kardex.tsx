'use client'

import { useEffect, useState } from 'react'
import { Search, SlidersHorizontal } from 'lucide-react'
import { ErrorApiPos, llamarApi } from '@/lib/api-cliente'
import type { Listado } from '@/lib/catalogo/articulos'
import { fechaDia, fechaHora, money, plural } from '@/lib/format'
import { NOMBRE_MOVIMIENTO, origenDeMovimiento, sentidoDe } from '@/lib/inventario/kardex-texto'
import type { MovimientoKardex, SentidoMovimiento } from '@/lib/inventario/movimientos'
import PosAjusteStock from './pos-ajuste-stock'
import { AvisoDelFiltro, FiltroSucursal, useFiltroSucursal } from './pos-filtro-sucursal'
import PosPaginas from './pos-paginas'
import PosSentido, { claseSentido, ConSentido, ICONO_SENTIDO, TituloSentido } from './pos-sentido'
import { useSesion } from './pos-sesion-provider'
import { useBuscador } from './usar-buscador'
import deFiltro from './pos-filtro-sucursal.module.css'
import propio from './pos-kardex.module.css'
import styles from './pos-workspace.module.css'

const COLUMNAS = 8

function Fila({ m, conSucursal }: { m: MovimientoKardex; conSucursal: boolean }) {
  const sentido = sentidoDe(m.cantidad)
  const unidades = Math.abs(m.cantidad)
  const origen = origenDeMovimiento(m)
  const cantidad = <><ConSentido valor={m.cantidad}/><small>{unidades === 1 ? m.unidadBase : plural(m.unidadBase)}</small></>
  return <tr className={`${propio.fila} ${claseSentido(sentido)}`}>
    <td><div className={propio.movimiento}><PosSentido sentido={sentido}/><div><b>{NOMBRE_MOVIMIENTO[m.tipo]}</b>{origen && <span className={propio.origen}>{origen}</span>}</div></div></td>
    {conSucursal && <td className={deFiltro.sucursal}>{m.sucursal.nombre}</td>}
    <td><b>{m.articulo}</b><small>Lote {m.lote}{m.vencimiento ? ` · vence ${fechaDia(m.vencimiento)}` : ''}</small></td>
    <td>{fechaHora(m.fecha)}<small>{m.usuario ?? ''}</small></td>
    <td className={styles.numeric}>{sentido === 'entrada' && cantidad}</td>
    <td className={styles.numeric}>{sentido === 'salida' && cantidad}</td>
    <td className={styles.numeric}>{money(m.saldoLote)}</td>
    <td className={styles.numeric}>{money(m.saldoArticulo)}</td>
    <td className={styles.numeric}>Gs. {money(Math.round(m.costoUnitario))}</td>
  </tr>
}

/** Todos los movimientos de stock, los últimos primero y por páginas. Desde acá se ajusta el stock. */
export default function PosKardex() {
  const { tiene } = useSesion()
  const { q, setQ, buscar, pagina, setPagina } = useBuscador()
  const [sentido, setSentido] = useState<SentidoMovimiento | ''>('')
  const [desde, setDesde] = useState('')
  const [hasta, setHasta] = useState('')
  const [version, setVersion] = useState(0)
  const [listado, setListado] = useState<Listado<MovimientoKardex> | null>(null)
  const [cargando, setCargando] = useState(true)
  const [error, setError] = useState<string | null>(null)
  const [aviso, setAviso] = useState('')
  const [ajustando, setAjustando] = useState(false)
  const filtro = useFiltroSucursal()
  const { parametro } = filtro
  const ajusta = tiene('stock.ajustar')

  useEffect(() => {
    let vivo = true
    const p = new URLSearchParams({ pagina: String(pagina) })
    if (parametro) p.set('sucursal', parametro)
    if (buscar) p.set('q', buscar)
    if (sentido) p.set('sentido', sentido)
    if (desde) p.set('desde', desde)
    if (hasta) p.set('hasta', hasta)
    setCargando(true)
    llamarApi<Listado<MovimientoKardex>>('GET', `/api/inventario/movimientos?${p.toString()}`)
      .then((r) => { if (vivo) { setListado(r); setError(null) } })
      .catch((e: unknown) => { if (vivo) setError(e instanceof ErrorApiPos ? e.message : 'No se pudieron cargar los movimientos.') })
      .finally(() => { if (vivo) setCargando(false) })
    return () => { vivo = false }
  }, [parametro, buscar, sentido, desde, hasta, pagina, version])

  function ajustado(texto: string) {
    setAjustando(false)
    setAviso(texto)
    setPagina(1)
    setVersion((v) => v + 1)
  }

  const porSentido = (valor: SentidoMovimiento | '', texto: string) => {
    const Icono = valor && ICONO_SENTIDO[valor]
    return <button type="button" className={`${propio.filtro} ${valor ? claseSentido(valor) : ''} ${sentido === valor ? styles.filterSelected : ''}`} aria-pressed={sentido === valor} onClick={() => { setSentido(valor); setPagina(1) }}>{Icono && <Icono size={13} aria-hidden/>}{texto}</button>
  }

  return <div className={styles.contentView}>
    <div className={styles.sectionTitle}>
      <div><span className={styles.eyebrow}>KARDEX</span><h1>Movimientos de stock</h1><p>Qué ingresó y qué salió de cada lote, y con cuánto quedó.</p></div>
      {ajusta && !filtro.motivo && <button type="button" className={styles.primarySmall} onClick={() => { setAviso(''); setAjustando(true) }}><SlidersHorizontal size={15}/> Ajustar stock</button>}
    </div>
    {aviso && <p className={styles.moduleNotice} role="status">{aviso}</p>}
    {ajusta && <AvisoDelFiltro filtro={filtro}/>}
    <div className={styles.tablePanel}>
      <div className={styles.tableToolbar}>
        <div className={styles.searchBox}><Search size={16}/><input value={q} onChange={(e) => setQ(e.target.value)} maxLength={60} placeholder="Producto, código o lote" aria-label="Buscar en el kardex"/></div>
        <div className={styles.filterPills} role="group" aria-label="Ver ingresos o salidas">{porSentido('', 'Todos')}{porSentido('entrada', 'Ingresos')}{porSentido('salida', 'Salidas')}</div>
        <FiltroSucursal filtro={filtro} onCambio={() => { setPagina(1); setListado(null); setAviso('') }}/>
        <div className={deFiltro.grupo}>
          <label className={styles.cardSelectLabel}><span>Desde</span><input type="date" value={desde} max={hasta || undefined} onChange={(e) => { setDesde(e.target.value); setPagina(1) }}/></label>
          <label className={styles.cardSelectLabel}><span>Hasta</span><input type="date" value={hasta} min={desde || undefined} onChange={(e) => { setHasta(e.target.value); setPagina(1) }}/></label>
        </div>
      </div>
      {error && <p className={styles.logoError} role="alert">{error}</p>}
      <div className={styles.tableWrap}><table className={styles.dataTable}>
        <thead><tr><th>MOVIMIENTO</th>{filtro.varias && <th>SUCURSAL</th>}<th>ARTÍCULO / LOTE</th><th>FECHA</th><TituloSentido sentido="entrada" texto="INGRESO"/><TituloSentido sentido="salida" texto="SALIDA"/><th className={styles.numeric}>SALDO LOTE</th><th className={styles.numeric}>SALDO ARTÍCULO</th><th className={styles.numeric}>COSTO</th></tr></thead>
        <tbody>
          {listado?.items.map((m) => <Fila key={m.id} m={m} conSucursal={filtro.varias}/>)}
          {!cargando && !error && listado?.items.length === 0 && <tr><td colSpan={filtro.varias ? COLUMNAS + 1 : COLUMNAS} className={styles.noProducts}>Sin movimientos para este filtro.</td></tr>}
        </tbody>
      </table></div>
      <PosPaginas listado={listado} uno="movimiento" pagina={pagina} cargando={cargando} onCambiar={setPagina}/>
    </div>
    {ajustando && <PosAjusteStock onHecho={ajustado} onCancelar={() => setAjustando(false)}/>}
  </div>
}
