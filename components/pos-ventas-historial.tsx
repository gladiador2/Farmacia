'use client'

import { useCallback, useEffect, useState, type FormEvent, type ReactNode } from 'react'
import { Ban, ChevronLeft, ChevronRight, Eye, FileText, Printer, RefreshCw, RotateCcw, Search, X } from 'lucide-react'
import { contar, fechaDia, fechaHora, money } from '@/lib/format'
import { ErrorApiPos, llamarApi } from '@/lib/api-cliente'
import type { ConfigTicket } from '@/lib/comprobantes/plantillas'
import { NOMBRE_PAGO } from '@/lib/comprobantes/ticket'
import type { Renglon } from '@/lib/comprobantes/ticket'
import type { AccionVenta, DevolucionResumen, DocumentoVenta, EstadoVenta, VentaDetalle, VentaResumen } from '@/lib/pos-types'
import type { ListadoVentas } from '@/lib/ventas/consultas'
import PosDevolucionDialog from './pos-devolucion-dialog'
import { useSesion } from './pos-sesion-provider'
import PosTicketPreview from './pos-ticket-preview'
import { useEscape } from './usar-escape'
import styles from './pos-workspace.module.css'

const ESTADOS: { valor: EstadoVenta | ''; texto: string }[] = [
  { valor: '', texto: 'Todas' }, { valor: 'confirmada', texto: 'Confirmadas' }, { valor: 'anulacion_pendiente', texto: 'Anulándose' }, { valor: 'anulada', texto: 'Anuladas' },
]
const TEXTO_ESTADO: Record<EstadoVenta, string> = { confirmada: 'Confirmada', anulacion_pendiente: 'Anulación pendiente', anulada: 'Anulada' }
const TEXTO_DEVOLUCION: Record<DevolucionResumen['estado'], string> = { borrador: 'En curso', confirmada: 'Confirmada', fallida: 'Fallida' }

/** Estado de la factura con el mapa de PLAN 8.3: aprobado, en proceso, rechazado o anulado. */
function claseDocumento(d: DocumentoVenta): string {
  if (d.estado === 'aprobado' || d.estado === 'aprobado_observacion') return styles.moduleTag
  if (d.estado === 'pendiente' || d.estado === 'enviando' || d.estado === 'en_lote') return `${styles.moduleTag} ${styles.contingency}`
  return `${styles.moduleTag} ${styles.rejected}`
}

function EstadoFactura({ documento }: { documento: DocumentoVenta | null }) {
  if (!documento) return <small>Sin factura</small>
  return <><b>{documento.numero}</b><span className={claseDocumento(documento)}>{documento.estadoEtiqueta}</span></>
}

function EstadoVentaChip({ estado }: { estado: EstadoVenta }) {
  const clase = estado === 'confirmada' ? styles.moduleTag : estado === 'anulacion_pendiente' ? `${styles.moduleTag} ${styles.contingency}` : `${styles.moduleTag} ${styles.rejected}`
  return <span className={clase}>{TEXTO_ESTADO[estado]}</span>
}

/** Botón de una acción de la venta: deshabilitado con el motivo que dio el servidor. */
function BotonAccion({ accion, permiso, icono, texto, onClick, principal = false }: {
  accion: AccionVenta; permiso: boolean; icono: ReactNode; texto: string; onClick: () => void; principal?: boolean
}) {
  const motivo = !permiso ? 'No tenés permiso para esta acción' : accion.motivo
  const habilitado = permiso && accion.permitido
  return <button type="button" className={principal ? styles.primarySmall : styles.secondaryButton} disabled={!habilitado} title={habilitado ? undefined : (motivo ?? undefined)} onClick={onClick}>{icono} {texto}</button>
}

function AnularDialog({ venta, onHecha, onCancelar }: { venta: VentaDetalle; onHecha: (v: VentaDetalle) => void; onCancelar: () => void }) {
  const [motivo, setMotivo] = useState('')
  const [enviando, setEnviando] = useState(false)
  const [error, setError] = useState<string | null>(null)
  useEscape(enviando ? null : onCancelar)
  async function enviar(e: FormEvent) {
    e.preventDefault()
    if (motivo.trim().length < 5) return setError('El motivo debe tener al menos 5 caracteres')
    setEnviando(true)
    setError(null)
    try {
      onHecha(await llamarApi<VentaDetalle>('POST', `/api/ventas/${venta.id}/anular`, { motivo: motivo.trim() }))
    } catch (err) {
      setError(err instanceof ErrorApiPos ? err.message : 'No se pudo anular. Revisá la conexión y reintentá.')
    } finally {
      setEnviando(false)
    }
  }
  const aviso = venta.documento === null
    ? 'La venta no tiene factura: se anula y el stock vuelve a cada lote.'
    : venta.documento.estado === 'aprobado' || venta.documento.estado === 'aprobado_observacion'
      ? `Se cancela la factura ${venta.documento.numero} ante SIFEN. Cuando SIFEN la registre, el stock vuelve a cada lote.`
      : `La factura ${venta.documento.numero} no fue aprobada: se inutiliza su número y el stock vuelve a cada lote.`
  return <div className={styles.modalBackdrop} role="presentation">
    <form className={styles.paymentModal} role="dialog" aria-modal="true" aria-labelledby="anular-titulo" onSubmit={enviar}>
      <div className={styles.modalHeading}><div><span className={styles.eyebrow}>VENTA N° {venta.id} · Gs. {money(venta.total)}</span><h2 id="anular-titulo">Anular venta</h2></div><button type="button" onClick={onCancelar} disabled={enviando} aria-label="Cerrar"><X size={19}/></button></div>
      <p className={styles.paymentNote}>{aviso}</p>
      <label className={styles.fieldLabel} htmlFor="motivo-anulacion">MOTIVO (5 A 500 CARACTERES)</label>
      <textarea id="motivo-anulacion" value={motivo} onChange={(e) => setMotivo(e.target.value)} minLength={5} maxLength={500} rows={3} required style={{ width: '100%' }}/>
      {error && <p className={styles.logoError} role="alert">{error}</p>}
      <button type="submit" className={styles.confirmButton} disabled={enviando}><Ban size={17}/> {enviando ? 'Anulando…' : 'Confirmar anulación'}</button>
    </form>
  </div>
}

function TicketModal({ ventaId, onCerrar }: { ventaId: number; onCerrar: () => void }) {
  const [ticket, setTicket] = useState<{ renglones: Renglon[]; config: ConfigTicket } | null>(null)
  const [error, setError] = useState<string | null>(null)
  useEscape(onCerrar)
  useEffect(() => {
    llamarApi<{ renglones: Renglon[]; config: ConfigTicket }>('GET', `/api/ventas/${ventaId}/ticket`).then(setTicket).catch((e: unknown) => setError(e instanceof ErrorApiPos ? e.message : 'No se pudo armar el ticket.'))
  }, [ventaId])
  return <div className={styles.modalBackdrop} role="presentation">
    <section className={styles.kudeModal} role="dialog" aria-modal="true" aria-labelledby="ticket-titulo">
      <div className={styles.modalHeading}><div><span className={styles.eyebrow}>REIMPRESIÓN · COPIA FIEL</span><h2 id="ticket-titulo">Ticket de la venta N° {ventaId}</h2></div><button onClick={onCerrar} aria-label="Cerrar"><X size={19}/></button></div>
      {error && <p className={styles.logoError} role="alert">{error}</p>}
      {ticket && <div style={{ display: 'flex', justifyContent: 'center', maxHeight: '60vh', overflow: 'auto' }}><PosTicketPreview renglones={ticket.renglones} anchoPapel={ticket.config.anchoPapel}/></div>}
      <div className={styles.modalActions}><button className={styles.secondaryButton} onClick={onCerrar}>Cerrar</button><button className={styles.primarySmall} onClick={() => window.print()} disabled={!ticket}><Printer size={15}/> Imprimir</button></div>
    </section>
  </div>
}

function DetalleVenta({ id, onCerrar, onCambio }: { id: number; onCerrar: () => void; onCambio: () => void }) {
  const { tiene } = useSesion()
  const [venta, setVenta] = useState<VentaDetalle | null>(null)
  const [error, setError] = useState<string | null>(null)
  const [aviso, setAviso] = useState<string | null>(null)
  const [dialogo, setDialogo] = useState<'anular' | 'devolver' | 'ticket' | null>(null)
  const [reintentando, setReintentando] = useState<number | null>(null)
  useEscape(onCerrar)

  const cargar = useCallback(() => {
    setError(null)
    llamarApi<VentaDetalle>('GET', `/api/ventas/${id}`).then(setVenta).catch((e: unknown) => setError(e instanceof ErrorApiPos ? e.message : 'No se pudo cargar la venta.'))
  }, [id])
  useEffect(cargar, [cargar])

  async function reintentar(d: DevolucionResumen) {
    setReintentando(d.id)
    try {
      const r = await llamarApi<DevolucionResumen>('POST', `/api/devoluciones/${d.id}/reintentar`)
      setAviso(r.estado === 'confirmada' ? `Devolución N° ${r.id} confirmada` : `La devolución N° ${r.id} sigue en curso${r.error ? `: ${r.error}` : ''}`)
    } catch (e) {
      setAviso(e instanceof ErrorApiPos ? e.message : 'No se pudo reintentar la devolución.')
    } finally {
      setReintentando(null)
      cargar()
      onCambio()
    }
  }

  return <div className={styles.modalBackdrop} role="presentation">
    <section className={styles.kudeModal} role="dialog" aria-modal="true" aria-labelledby="venta-titulo" style={{ maxWidth: 980, width: '95vw', maxHeight: '92vh', overflow: 'auto' }}>
      <div className={styles.modalHeading}>
        <div><span className={styles.eyebrow}>{venta ? `${fechaHora(venta.fecha)} · ${venta.usuario}` : 'CARGANDO'}</span><h2 id="venta-titulo">Venta N° {id}</h2></div>
        <button onClick={onCerrar} aria-label="Cerrar"><X size={19}/></button>
      </div>
      {error && <p className={styles.logoError} role="alert">{error}</p>}
      {aviso && <p className={styles.paymentNote} role="status">{aviso}</p>}
      {venta && <>
        <div className={styles.formActions}>
          <EstadoVentaChip estado={venta.estado}/>
          <span>Cliente: <b>{venta.cliente ?? 'Sin nombre'}</b></span>
          {venta.documento ? <span>Factura <b>{venta.documento.numero}</b> <span className={claseDocumento(venta.documento)}>{venta.documento.estadoEtiqueta}</span></span> : <span>Sin factura electrónica</span>}
          <button type="button" className={styles.rowAction} onClick={cargar} aria-label="Actualizar" title="Actualizar"><RefreshCw size={15}/></button>
        </div>
        {venta.documento && <p className={styles.paymentNote}>CDC {venta.documento.cdc}{venta.documento.mensajeRespuesta ? ` · ${venta.documento.mensajeRespuesta}` : ''}</p>}
        {venta.estado !== 'confirmada' && venta.motivoAnulacion && <p className={styles.paymentNote}>Anulación: {venta.motivoAnulacion}{venta.anuladaEn ? ` (${fechaHora(venta.anuladaEn)})` : ''}</p>}
        {venta.anulacionError && <p className={styles.logoError}>La última anulación falló: {venta.anulacionError}</p>}

        <div className={styles.tableWrap}><table className={styles.dataTable}>
          <thead><tr><th>PRODUCTO</th><th>LOTE</th><th className={styles.numeric}>CANT.</th><th className={styles.numeric}>DEVUELTO</th><th className={styles.numeric}>PRECIO</th><th className={styles.numeric}>TOTAL</th></tr></thead>
          <tbody>{venta.items.map((i) => <tr key={i.id}>
            <td>
              <b>{i.descripcion}</b>
              <small>{i.presentacionNombre} · IVA {i.ivaTasa === 0 ? 'exento' : `${i.ivaTasa}%`}{i.esControlado ? ' · controlado' : ''}{i.recetaNumero ? ` · receta ${i.recetaNumero}` : ''}</small>
              {i.motivoCambioLote && <small>Cambio de lote (sugerido {i.loteSugeridoNumero ?? '—'}): {i.motivoCambioLote}{i.autorizadoCambioLotePor ? ` · autorizó ${i.autorizadoCambioLotePor}` : ''}</small>}
              {i.autorizadoDispensaPor && <small>Dispensa autorizada por {i.autorizadoDispensaPor}</small>}
            </td>
            <td>{i.numeroLote}{i.vencimiento ? <small>vto. {fechaDia(i.vencimiento)}</small> : null}</td>
            <td className={styles.numeric}>{i.cantidad}</td>
            <td className={styles.numeric}>{i.devuelto || ''}</td>
            <td className={styles.numeric}>{money(i.precioUnitario)}{i.descuento > 0 ? <small>− {money(i.descuento)} c/u{i.descuentoLista > 0 ? ' (lista)' : ''}</small> : null}</td>
            <td className={styles.numeric}>{money(i.total)}</td>
          </tr>)}</tbody>
        </table></div>

        <div className={styles.cartTotals}>
          {venta.descuentoTotal > 0 && <div><span>Descuento</span><b>Gs. {money(venta.descuentoTotal)}</b></div>}
          {venta.iva5 > 0 && <div><span>IVA 5% <small>incluido</small></span><b>Gs. {money(venta.iva5)}</b></div>}
          {venta.iva10 > 0 && <div><span>IVA 10% <small>incluido</small></span><b>Gs. {money(venta.iva10)}</b></div>}
          {venta.exenta > 0 && <div><span>Exentas</span><b>Gs. {money(venta.exenta)}</b></div>}
          {venta.pagos.map((p, n) => <div key={n}><span>{NOMBRE_PAGO[p.tipo] ?? p.tipo}{p.descripcion ? ` · ${p.descripcion}` : ''}{p.vuelto ? <small> · vuelto Gs. {money(p.vuelto)}</small> : null}</span><b>Gs. {money(p.monto)}</b></div>)}
          <div className={styles.grandTotal}><span>Total</span><b><small>Gs.</small> {money(venta.total)}</b></div>
        </div>

        {venta.devoluciones.length > 0 && <>
          <label className={styles.fieldLabel}>DEVOLUCIONES</label>
          <div className={styles.tableWrap}><table className={styles.dataTable}>
            <thead><tr><th>N°</th><th>FECHA</th><th>MOTIVO</th><th className={styles.numeric}>TOTAL</th><th>ESTADO</th><th></th></tr></thead>
            <tbody>{venta.devoluciones.map((d) => <tr key={d.id}>
              <td>{d.id}</td><td>{fechaHora(d.creadaEn)}</td>
              <td>{d.motivo}{d.error ? <small className={styles.logoError}>{d.error}</small> : null}</td>
              <td className={styles.numeric}>{money(d.total)}</td>
              <td><span className={d.estado === 'confirmada' ? styles.moduleTag : `${styles.moduleTag} ${d.estado === 'borrador' ? styles.contingency : styles.rejected}`}>{TEXTO_DEVOLUCION[d.estado]}</span>{d.documentoNcId ? <small>con nota de crédito</small> : null}</td>
              <td>{d.estado === 'borrador' && tiene('devoluciones.crear') && <button type="button" className={styles.secondaryButton} disabled={reintentando !== null} onClick={() => void reintentar(d)}><RefreshCw size={14}/> {reintentando === d.id ? 'Reintentando…' : 'Reintentar'}</button>}</td>
            </tr>)}</tbody>
          </table></div>
        </>}

        <div className={styles.modalActions}>
          <BotonAccion accion={venta.acciones.reimprimir} permiso icono={<Printer size={15}/>} texto="Reimprimir ticket" onClick={() => setDialogo('ticket')}/>
          {venta.documentoId !== null && <BotonAccion accion={venta.acciones.kude} permiso icono={<FileText size={15}/>} texto="KuDE" onClick={() => window.open(`/api/ventas/${venta.id}/kude`, '_blank', 'noopener')}/>}
          <BotonAccion accion={venta.acciones.devolver} permiso={tiene('devoluciones.crear')} icono={<RotateCcw size={15}/>} texto="Devolver" onClick={() => setDialogo('devolver')}/>
          <BotonAccion accion={venta.acciones.anular} permiso={tiene('ventas.anular')} icono={<Ban size={15}/>} texto="Anular" onClick={() => setDialogo('anular')} principal/>
        </div>
        {!venta.acciones.anular.permitido && venta.estado === 'confirmada' && <p className={styles.paymentNote}>Anular: {venta.acciones.anular.motivo}</p>}
        {!venta.acciones.devolver.permitido && venta.estado === 'confirmada' && <p className={styles.paymentNote}>Devolver: {venta.acciones.devolver.motivo}</p>}
      </>}
    </section>
    {venta && dialogo === 'ticket' && <TicketModal ventaId={venta.id} onCerrar={() => setDialogo(null)}/>}
    {venta && dialogo === 'anular' && <AnularDialog venta={venta} onCancelar={() => setDialogo(null)} onHecha={(v) => {
      setVenta(v)
      setDialogo(null)
      setAviso(v.estado === 'anulada' ? 'Venta anulada: el stock volvió a cada lote.' : 'Anulación pedida a SIFEN: la venta queda pendiente hasta su respuesta.')
      onCambio()
    }}/>}
    {/* Al cerrar sin terminar se relee la venta: si se perdió la respuesta de una devolución que sí se hizo, se tiene que ver. */}
    {venta && dialogo === 'devolver' && <PosDevolucionDialog venta={venta} onCancelar={() => { setDialogo(null); cargar(); onCambio() }} onHecha={(d) => {
      setDialogo(null)
      setAviso(d.estado === 'confirmada' ? `Devolución N° ${d.id} confirmada: el stock volvió a cada lote.` : `La devolución N° ${d.id} quedó en curso${d.error ? `: ${d.error}` : ''}. Reintentala desde aquí.`)
      cargar()
      onCambio()
    }}/>}
  </div>
}

/** Historial de ventas (SPEC T48): lista con filtros, detalle, reimprimir, KuDE, anular y devolver según `acciones`. */
export default function PosVentasHistorial() {
  const [q, setQ] = useState('')
  const [buscar, setBuscar] = useState('')
  const [estado, setEstado] = useState<EstadoVenta | ''>('')
  const [desde, setDesde] = useState('')
  const [hasta, setHasta] = useState('')
  const [pagina, setPagina] = useState(1)
  const [listado, setListado] = useState<ListadoVentas | null>(null)
  const [cargando, setCargando] = useState(true)
  const [error, setError] = useState<string | null>(null)
  const [abierta, setAbierta] = useState<number | null>(null)
  const [version, setVersion] = useState(0)

  useEffect(() => {
    const t = window.setTimeout(() => { setBuscar(q.trim()); setPagina(1) }, 300)
    return () => window.clearTimeout(t)
  }, [q])

  useEffect(() => {
    let vivo = true
    const p = new URLSearchParams({ pagina: String(pagina) })
    if (buscar) p.set('q', buscar)
    if (estado) p.set('estado', estado)
    if (desde) p.set('desde', desde)
    if (hasta) p.set('hasta', hasta)
    setCargando(true)
    llamarApi<ListadoVentas>('GET', `/api/ventas?${p.toString()}`)
      .then((r) => { if (vivo) { setListado(r); setError(null) } })
      .catch((e: unknown) => { if (vivo) setError(e instanceof ErrorApiPos ? e.message : 'No se pudo cargar el historial.') })
      .finally(() => { if (vivo) setCargando(false) })
    return () => { vivo = false }
  }, [buscar, estado, desde, hasta, pagina, version])

  const paginas = listado ? Math.max(1, Math.ceil(listado.total / listado.porPagina)) : 1
  const ventas: VentaResumen[] = listado?.items ?? []

  return <div className={styles.contentView}>
    <div className={styles.sectionTitle}><div><span className={styles.eyebrow}>VENTAS Y COMPROBANTES</span><h1>Historial de ventas</h1><p>Cada venta con su factura electrónica, devoluciones y anulación.</p></div>
      <button className={styles.secondaryButton} onClick={() => setVersion((v) => v + 1)}><RefreshCw size={15}/> Actualizar</button></div>
    <div className={styles.tablePanel}>
      <div className={styles.tableToolbar}>
        <div className={styles.searchBox}><Search size={16}/><input value={q} onChange={(e) => setQ(e.target.value)} placeholder="N° de venta o factura, RUC, cédula o cliente" aria-label="Buscar ventas"/></div>
        <div className={styles.filterPills} role="group" aria-label="Filtrar por estado">{ESTADOS.map((e) => <button key={e.valor} type="button" className={estado === e.valor ? styles.filterSelected : ''} onClick={() => { setEstado(e.valor); setPagina(1) }}>{e.texto}{estado === e.valor && listado ? <span>{listado.total}</span> : null}</button>)}</div>
        <label className={styles.cardSelectLabel}><span>Desde</span><input type="date" value={desde} max={hasta || undefined} onChange={(e) => { setDesde(e.target.value); setPagina(1) }}/></label>
        <label className={styles.cardSelectLabel}><span>Hasta</span><input type="date" value={hasta} min={desde || undefined} onChange={(e) => { setHasta(e.target.value); setPagina(1) }}/></label>
      </div>
      {error && <p className={styles.logoError} role="alert">{error}</p>}
      <div className={styles.tableWrap}><table className={styles.dataTable}>
        <thead><tr><th>VENTA</th><th>FECHA</th><th>CLIENTE</th><th>CAJERO</th><th className={styles.numeric}>TOTAL</th><th>FACTURA</th><th>ESTADO</th><th></th></tr></thead>
        <tbody>
          {ventas.map((v) => <tr key={v.id}>
            <td><b>N° {v.id}</b><small>{contar(v.cantidadItems, 'producto')}</small></td>
            <td>{fechaHora(v.fecha)}</td>
            <td>{v.cliente ?? <small>Sin nombre</small>}</td>
            <td>{v.usuario}</td>
            <td className={styles.numeric}>Gs. {money(v.total)}</td>
            <td><EstadoFactura documento={v.documento}/></td>
            <td><EstadoVentaChip estado={v.estado}/></td>
            <td><button className={styles.rowAction} onClick={() => setAbierta(v.id)} aria-label={`Ver la venta ${v.id}`} title="Ver detalle"><Eye size={16}/></button></td>
          </tr>)}
          {!cargando && listado?.items.length === 0 && <tr><td colSpan={8} className={styles.noProducts}>No hay ventas con estos filtros.</td></tr>}
        </tbody>
      </table></div>
      <div className={styles.formActions}>
        <span>{cargando ? 'Cargando…' : listado && `${contar(listado.total, 'venta')} · página ${pagina} de ${paginas}`}</span>
        <button type="button" className={styles.secondaryButton} disabled={pagina <= 1} onClick={() => setPagina((p) => p - 1)} aria-label="Página anterior"><ChevronLeft size={15}/></button>
        <button type="button" className={styles.secondaryButton} disabled={pagina >= paginas} onClick={() => setPagina((p) => p + 1)} aria-label="Página siguiente"><ChevronRight size={15}/></button>
      </div>
    </div>
    {abierta !== null && <DetalleVenta id={abierta} onCerrar={() => setAbierta(null)} onCambio={() => setVersion((v) => v + 1)}/>}
  </div>
}
