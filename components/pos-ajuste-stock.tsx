'use client'

import { useCallback, useEffect, useState, type FormEvent } from 'react'
import { Search, X } from 'lucide-react'
import { ErrorApiPos, llamarApi, respondio } from '@/lib/api-cliente'
import type { ResultadoBusqueda } from '@/lib/catalogo/busqueda'
import { contar, fechaDia, money, plural } from '@/lib/format'
import { LARGO_DETALLE, MOTIVOS_AJUSTE, opcionDeAjuste, planearAjuste } from '@/lib/inventario/ajuste-stock'
import type { MotivoAjuste } from '@/lib/inventario/ajuste-stock'
import type { LoteAjuste } from '@/lib/inventario/lotes'
import type { ResultadoAjuste } from '@/lib/inventario/movimientos'
import type { ArticuloCatalogo } from '@/lib/pos-types'
import { unaSola } from '@/lib/sucursales/alcance'
import { TEXTO_MOTIVO } from '@/lib/ventas/carrito'
import PosSentido, { claseSentido } from './pos-sentido'
import { useSesion } from './pos-sesion-provider'
import { useEscape } from './usar-escape'
import propio from './pos-ajuste-stock.module.css'
import styles from './pos-workspace.module.css'

const ESPERA_BUSQUEDA_MS = 250
const ETIQUETA_CANTIDAD = { conteo: 'Cantidad contada', salida: 'Cantidad que sale', entrada: 'Cantidad que entra' }

function BuscarProducto({ onElegir }: { onElegir: (a: ArticuloCatalogo) => void }) {
  const [q, setQ] = useState('')
  const [resultado, setResultado] = useState<ResultadoBusqueda | null>(null)
  const [error, setError] = useState<string | null>(null)
  useEffect(() => {
    const texto = q.trim()
    setResultado(null)
    if (texto.length < 2) return
    let vivo = true
    const t = window.setTimeout(() => {
      llamarApi<ResultadoBusqueda>('GET', `/api/articulos/buscar?q=${encodeURIComponent(texto)}`)
        // Un código de barras es de un solo producto: escanear ya lo elige.
        .then((r) => { if (vivo) { setError(null); if (r.coincidencia) onElegir(r.coincidencia.articulo); else setResultado(r) } })
        .catch((e: unknown) => { if (vivo) setError(e instanceof ErrorApiPos ? e.message : 'No se pudo buscar.') })
    }, ESPERA_BUSQUEDA_MS)
    return () => { vivo = false; window.clearTimeout(t) }
  }, [q, onElegir])
  return <>
    <div className={styles.searchBox}><Search size={16}/><input value={q} onChange={(e) => setQ(e.target.value)} onKeyDown={(e) => { if (e.key === 'Enter') e.preventDefault() }} maxLength={60} placeholder="Nombre, código o código de barras" aria-label="Producto" autoFocus/></div>
    {error && <p className={styles.logoError} role="alert">{error}</p>}
    {resultado && <ul className={propio.resultados} aria-label="Productos encontrados">
      {resultado.articulos.map((a) => <li key={a.id}><button type="button" onClick={() => onElegir(a)}>
        <span><b>{a.nombreComercial}</b><small>{[a.sku, a.laboratorio, a.esControlado && 'controlado'].filter(Boolean).join(' · ')}</small></span>
        <span>{contar(a.saldoTotal, a.unidadBase)}</span>
      </button></li>)}
      {resultado.total === 0 && <li className={styles.noProducts}>Ningún producto con ese nombre o código.</li>}
      {resultado.total > resultado.articulos.length && <li className={styles.noProducts}>Se ven {resultado.articulos.length} de {resultado.total}: escribí algo más para encontrarlo.</li>}
    </ul>}
  </>
}

function OpcionLote({ lote, unidad }: { lote: LoteAjuste; unidad: string }) {
  const partes = [
    lote.esGenerico ? 'Sin lote' : lote.numero,
    lote.vencimiento && `vence ${fechaDia(lote.vencimiento)}`,
    contar(lote.saldo, unidad),
    lote.motivoNoVendible && lote.motivoNoVendible !== 'sin_saldo' && TEXTO_MOTIVO[lote.motivoNoVendible],
  ]
  return <option value={lote.id}>{partes.filter(Boolean).join(' · ')}</option>
}

/**
 * Ajuste de stock de un lote: un conteo, una rotura, algo que falta o que sobra. El ajuste viaja con el último movimiento
 * del lote que se vio: repetirlo no lo hace dos veces, y si mientras tanto se vendió, el servidor avisa y no toca nada.
 */
export default function PosAjusteStock({ onHecho, onCancelar }: { onHecho: (texto: string) => void; onCancelar: () => void }) {
  const { tiene, usuario, sucursal } = useSesion()
  const [articulo, setArticulo] = useState<ArticuloCatalogo | null>(null)
  const [lotes, setLotes] = useState<LoteAjuste[] | null>(null)
  const [loteId, setLoteId] = useState<number | null>(null)
  const [motivo, setMotivo] = useState<MotivoAjuste | ''>('')
  const [cantidad, setCantidad] = useState('')
  const [detalle, setDetalle] = useState('')
  const [enviando, setEnviando] = useState(false)
  const [error, setError] = useState<string | null>(null)
  useEscape(enviando ? null : onCancelar)

  const elegir = useCallback((a: ArticuloCatalogo) => { setArticulo(a); setError(null) }, [])
  const cargarLotes = useCallback(async (articuloId: number) => {
    try {
      const r = await llamarApi<LoteAjuste[]>('GET', `/api/lotes?articuloId=${articuloId}`)
      setLotes(r)
      if (r.length === 1) setLoteId(r[0].id)
    } catch (e) {
      setError(e instanceof ErrorApiPos ? e.message : 'No se pudieron cargar los lotes.')
    }
  }, [])
  const sinPermiso = articulo?.esControlado === true && !tiene('farmacia.controlados.ajustar')
  useEffect(() => { if (articulo && !sinPermiso) void cargarLotes(articulo.id) }, [articulo, sinPermiso, cargarLotes])

  function cambiarProducto() {
    setArticulo(null)
    setLotes(null)
    setLoteId(null)
    setCantidad('')
    setError(null)
  }

  const lote = lotes?.find((l) => l.id === loteId) ?? null
  const opcion = motivo ? opcionDeAjuste(motivo) : null
  const cuenta = !lote ? { falta: 'Elegí el lote.' } : !motivo ? { falta: 'Elegí el motivo.' } : planearAjuste({ motivo, cantidad, detalle, saldo: lote.saldo })
  const plan = 'falta' in cuenta ? null : cuenta
  const unidad = articulo?.unidadBase ?? 'unidad'
  const envases = articulo?.presentaciones.filter((p) => p.activo && p.factor > 1) ?? []

  async function enviar(e: FormEvent) {
    e.preventDefault()
    if (!articulo || !lote || !plan) return
    setEnviando(true)
    setError(null)
    const cual = lote.esGenerico ? articulo.nombreComercial : `El lote ${lote.numero} de ${articulo.nombreComercial}`
    try {
      const r = await llamarApi<ResultadoAjuste>('POST', '/api/inventario/ajustes', { loteId: lote.id, tipo: plan.tipo, cantidad: plan.cantidad, motivo: plan.motivo, despuesDe: lote.ultimoMovimientoId })
      onHecho(r.yaExistia ? `Ese ajuste ya estaba hecho y no se repitió. ${cual} había quedado con ${contar(r.saldoLote, unidad)}.` : `${cual} quedó con ${contar(r.saldoLote, unidad)}.`)
    } catch (err) {
      if (!respondio(err)) {
        setError('No llegó la respuesta del servidor: puede que el ajuste ya esté hecho. Volvé a apretar «Registrar ajuste»; si ya estaba, no se hace otra vez.')
      } else {
        setError(err.message)
        if (err.codigo === 'CONFLICTO') {
          // Lo que se contó antes de esa venta ya no sirve: hay que volver a mirar cuántas quedan.
          if (motivo === 'conteo') setCantidad('')
          await cargarLotes(articulo.id)
        }
      }
      setEnviando(false)
    }
  }

  const [conSaldo, agotados] = [lotes?.filter((l) => l.saldo > 0) ?? [], lotes?.filter((l) => l.saldo === 0) ?? []]
  return <div className={styles.modalBackdrop} role="presentation">
    <form className={styles.productModal} role="dialog" aria-modal="true" aria-labelledby="ajuste-titulo" onSubmit={enviar}>
      <div className={styles.modalHeading}><div><span className={styles.eyebrow}>KARDEX{unaSola(usuario.alcance) ? '' : ` · ${sucursal.nombre.toLocaleUpperCase('es')}`}</span><h2 id="ajuste-titulo">Ajustar stock</h2></div><button type="button" onClick={onCancelar} disabled={enviando} aria-label="Cerrar"><X size={19}/></button></div>
      {!articulo ? <BuscarProducto onElegir={elegir}/> : <fieldset className={propio.bloque} disabled={enviando}>
        <div className={propio.producto}><span><b>{articulo.nombreComercial}</b><small>{articulo.sku}{articulo.esControlado ? ' · controlado: el ajuste queda en el libro' : ''}</small></span><button type="button" className={styles.secondaryButton} onClick={cambiarProducto}>Cambiar</button></div>
        {sinPermiso && <p className={styles.logoError} role="alert">Es un medicamento controlado: lo ajusta el regente o quien tenga ese permiso.</p>}
        {!sinPermiso && lotes === null && !error && <p className={styles.noProducts}>Cargando los lotes…</p>}
        {lotes?.length === 0 && <p className={styles.noProducts}>Todavía no tiene lotes: el stock nuevo entra por «Compras».</p>}
        {lotes !== null && lotes.length > 0 && <div className={propio.campos}>
          <label className={`${styles.fieldLabel} ${propio.ancho}`}>Lote
            <select value={loteId ?? ''} onChange={(e) => setLoteId(Number(e.target.value))} required autoFocus={lotes.length > 1}>
              <option value="" disabled>Elegí el lote</option>
              {conSaldo.map((l) => <OpcionLote key={l.id} lote={l} unidad={unidad}/>)}
              {agotados.length > 0 && <optgroup label="Agotados">{agotados.map((l) => <OpcionLote key={l.id} lote={l} unidad={unidad}/>)}</optgroup>}
            </select>
          </label>
          <label className={styles.fieldLabel}>Motivo
            <select value={motivo} onChange={(e) => { setMotivo(e.target.value as MotivoAjuste); setCantidad('') }} required autoFocus={lotes.length === 1}>
              <option value="" disabled>Elegí el motivo</option>
              {MOTIVOS_AJUSTE.map((m) => <option key={m.valor} value={m.valor}>{m.texto}</option>)}
            </select>
          </label>
          <label className={styles.fieldLabel}>{opcion ? ETIQUETA_CANTIDAD[opcion.sentido ?? 'conteo'] : 'Cantidad'}
            <input inputMode="numeric" value={cantidad} onChange={(e) => setCantidad(e.target.value)} maxLength={12} placeholder={`En ${plural(unidad)}`} autoComplete="off" required/>
          </label>
          <label className={`${styles.fieldLabel} ${propio.ancho}`}>{opcion?.pideDetalle ? 'Detalle' : 'Detalle (opcional)'}
            <input value={detalle} onChange={(e) => setDetalle(e.target.value)} maxLength={LARGO_DETALLE} placeholder="Qué pasó: queda en el kardex y en la bitácora" required={opcion?.pideDetalle}/>
          </label>
          {envases.length > 0 && <p className={`${propio.nota} ${propio.ancho}`}>La cantidad va en {plural(unidad)}: {envases.map((p) => `${p.nombre} = ${money(p.factor)}`).join(', ')}.</p>}
          {lote?.bajaPorVencimiento && lote.saldo > 0 && <p className={`${propio.nota} ${propio.ancho}`}>Este lote está {lote.motivoNoVendible === 'vencido' ? 'vencido' : 'por vencer'}. Si sale por eso, dalo de baja en «Alertas de stock»: ahí queda anotado como vencimiento.</p>}
          <div className={`${propio.cuenta} ${propio.ancho} ${plan ? claseSentido(plan.sentido) : ''}`} role="status">
            {plan && lote ? <><PosSentido sentido={plan.sentido}/><span>{plan.sentido === 'entrada' ? (plan.cantidad === 1 ? 'Entra' : 'Entran') : (plan.cantidad === 1 ? 'Sale' : 'Salen')} {contar(plan.cantidad, unidad)}: {lote.esGenerico ? 'el stock' : 'el lote'} pasa <b>de {money(lote.saldo)} a {money(plan.queda)}</b>.</span></>
              : 'falta' in cuenta && <span>{lote && `Ahora tiene ${contar(lote.saldo, unidad)}. `}{cuenta.falta}</span>}
          </div>
        </div>}
      </fieldset>}
      {error && <p className={styles.logoError} role="alert">{error}</p>}
      <div className={styles.modalActions}><button type="button" className={styles.secondaryButton} onClick={onCancelar} disabled={enviando}>Cancelar</button><button type="submit" className={styles.primarySmall} disabled={enviando || !plan}>{enviando ? 'Registrando…' : 'Registrar ajuste'}</button></div>
    </form>
  </div>
}
