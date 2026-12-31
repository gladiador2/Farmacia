'use client'

import { useEffect, useRef, useState, type KeyboardEvent as EventoTeclado, type ReactNode, type RefObject } from 'react'
import { flushSync } from 'react-dom'
import { AlertTriangle, Barcode, Minus, Plus, Search, Snowflake, X } from 'lucide-react'
import { textoIva } from '@/lib/comprobantes/impuestos'
import { TEXTO_CONDICION } from '@/lib/farmacia/condiciones'
import type { ContextoFefo } from '@/lib/farmacia/fefo'
import { money, plural } from '@/lib/format'
import type { ArticuloCatalogo } from '@/lib/pos-types'
import { descuentoLinea, descuentoListaLinea, factorDe, precioListaLinea, presentacionDe, presentacionesEnVenta, totalLinea } from '@/lib/ventas/carrito'
import type { LineaCarrito } from '@/lib/ventas/carrito'
import PosLoteCombobox from './pos-lote-combobox'
import estilos from './pos-venta-clasica.module.css'
import styles from './pos-workspace.module.css'

const tasaIva = (a: ArticuloCatalogo): string => textoIva(a).replace(/^IVA /, '')

/** Desplaza solo la grilla, y lo justo para que la fila se vea entera debajo del encabezado. El píxel de más, porque estas medidas vienen redondeadas. */
function dejarALaVista(fila: HTMLTableRowElement | null | undefined) {
  const caja = fila?.closest('table')?.parentElement
  if (!fila || !caja) return
  const encabezado = fila.closest('table')?.tHead?.offsetHeight ?? 0
  const arriba = fila.offsetTop - encabezado - 1
  const abajo = fila.offsetTop + fila.offsetHeight - caja.clientHeight + 1
  if (caja.scrollTop > arriba) caja.scrollTop = arriba
  else if (caja.scrollTop < abajo) caja.scrollTop = abajo
}

/** El nombre con lo que hay que saber antes de venderlo. La presentación va acá solo cuando no hay lugar para su columna. */
function Producto({ articulo: a, presentacion }: { articulo: ArticuloCatalogo; presentacion: string }) {
  return <>
    <span className={estilos.nombre}>{a.nombreComercial}</span> <small className={estilos.presentacionAbajo}>{presentacion}</small>{' '}
    {a.condicionVenta !== 'venta_libre' && <span className={`${estilos.etiqueta} ${a.esControlado ? estilos.controlado : ''}`}>{TEXTO_CONDICION[a.condicionVenta]}</span>}
    {a.requiereCadenaFrio && <span className={estilos.frio} role="img" aria-label="Cadena de frío" title="Cadena de frío"><Snowflake size={12} aria-hidden="true"/></span>}
  </>
}

/**
 * El buscador y los productos en una grilla, con una fila por presentación. Todo se puede hacer sin sacar el foco del
 * buscador: las flechas eligen la fila y Enter la agrega; sin una fila elegida, Enter es del lector de códigos.
 */
export function GrillaProductos({ entrada, query, onQuery, onCodigo, articulos, conteo, mensaje, onAgregar, children }: {
  entrada: RefObject<HTMLInputElement | null>
  query: string
  onQuery: (q: string) => void
  onCodigo: (e: EventoTeclado<HTMLInputElement>) => void
  articulos: ArticuloCatalogo[]
  conteo: string
  /** Lo que se dice cuando no hay productos para mostrar. */
  mensaje: string
  onAgregar: (articulo: ArticuloCatalogo, presentacionId: number) => void
  children: ReactNode
}) {
  // La fila elegida va por presentación, no por posición: si la lista cambia, Enter no agrega la que quedó en su lugar.
  const [elegida, setElegida] = useState<number | null>(null)
  const filaElegida = useRef<HTMLTableRowElement>(null)
  useEffect(() => dejarALaVista(filaElegida.current), [elegida])
  const filas = articulos.flatMap((articulo) => presentacionesEnVenta(articulo).map((presentacion) => ({ articulo, presentacion })))

  function alTeclear(e: EventoTeclado<HTMLInputElement>) {
    const actual = filas.findIndex((f) => f.presentacion.id === elegida)
    if (e.key === 'ArrowDown' || e.key === 'ArrowUp') {
      e.preventDefault()
      const otra = filas[e.key === 'ArrowDown' ? actual + 1 : actual - 1]
      if (otra) setElegida(otra.presentacion.id)
    } else if (e.key === 'Enter' && filas[actual]) {
      e.preventDefault()
      if (e.repeat) return
      onAgregar(filas[actual].articulo, filas[actual].presentacion.id)
      e.currentTarget.select()
    } else onCodigo(e)
  }

  return <>
    <div className={estilos.barra}>
      <div className={`${styles.searchBox} ${estilos.buscador}`}>
        <Search size={17} aria-hidden="true"/>
        <input ref={entrada} value={query} onChange={(e) => { setElegida(null); onQuery(e.target.value) }} onKeyDown={alTeclear} onBlur={() => setElegida(null)} autoComplete="off"
          placeholder="Escanear código de barras o buscar por nombre, principio activo o SKU" aria-label="Buscar producto" aria-controls="grilla-productos" aria-activedescendant={elegida === null ? undefined : `presentacion-${elegida}`}/>
        <Barcode size={18} className={styles.barcodeIcon} aria-hidden="true"/>
      </div>
      <span className={estilos.conteo}>{conteo}</span>
      {children}
    </div>
    <div className={`${estilos.caja} ${estilos.cajaProductos}`}>
      <table id="grilla-productos" role="grid" aria-label="Productos" className={`${estilos.grilla} ${estilos.productos}`}>
        <thead><tr>
          <th className={estilos.agregar}><span className={styles.visuallyHidden}>Agregar</span></th>
          <th className={estilos.codigo}>Código</th>
          <th>Producto</th>
          <th className={estilos.principio}>Principio activo</th>
          <th className={estilos.laboratorio}>Laboratorio</th>
          <th className={estilos.presentacion}>Presentación</th>
          <th className={estilos.iva}>IVA</th>
          <th className={`${estilos.stock} ${estilos.numero}`}>Stock</th>
          <th className={`${estilos.precio} ${estilos.numero}`}>Precio</th>
        </tr></thead>
        <tbody>
          {filas.map(({ articulo: a, presentacion: p }) => {
            const sinStock = a.saldoVendible < p.factor
            const poco = a.saldoVendible <= a.stockMinimo
            return <tr key={p.id} id={`presentacion-${p.id}`} ref={p.id === elegida ? filaElegida : undefined} aria-selected={p.id === elegida} className={sinStock ? estilos.sinStock : ''}
              onClick={() => setElegida(p.id)} onDoubleClick={(e) => { if (!(e.target as Element).closest('button')) onAgregar(a, p.id) }}>
              <td className={estilos.agregar}><button type="button" className={estilos.mas} tabIndex={-1} disabled={sinStock} onClick={() => onAgregar(a, p.id)} aria-label={`Agregar ${a.nombreComercial} ${p.nombre}`}><Plus size={14} aria-hidden="true"/></button></td>
              <td className={estilos.codigo}>{a.sku}</td>
              <td><Producto articulo={a} presentacion={p.nombre}/></td>
              <td className={estilos.principio}>{a.principios.map((x) => [x.nombre, x.concentracion].filter(Boolean).join(' ')).join(' + ')}</td>
              <td className={estilos.laboratorio}>{a.laboratorio}</td>
              <td className={estilos.presentacion}>{p.nombre}</td>
              <td className={estilos.iva}>{tasaIva(a)}</td>
              <td className={`${estilos.stock} ${estilos.numero} ${poco ? estilos.poco : ''}`} title={poco ? `Stock bajo: el mínimo es ${money(a.stockMinimo)}` : undefined}>{poco && <AlertTriangle size={11} aria-hidden="true"/>}{money(a.saldoVendible)} <small>{a.saldoVendible === 1 ? a.unidadBase : plural(a.unidadBase)}</small></td>
              <td className={`${estilos.precio} ${estilos.numero}`}>{p.precioLista ? <><s title="Precio de lista (caja)">{money(p.precioLista)}</s> </> : null}<b>{money(p.precio)}</b></td>
            </tr>
          })}
        </tbody>
      </table>
      {filas.length === 0 && <p className={estilos.mensaje}>{mensaje}</p>}
    </div>
  </>
}

/** La cantidad se escribe en la celda: Enter, F8 o salir de ella la confirman; Esc deja la que estaba. */
function Cantidad({ linea, nombre, onPoner, alTerminar }: { linea: LineaCarrito; nombre: string; onPoner: (cantidad: number) => void; alTerminar: () => void }) {
  const [texto, setTexto] = useState<string | null>(null)
  function confirmar() {
    setTexto(null)
    if (texto && (Number(texto) !== linea.cantidad || linea.revisar)) onPoner(Number(texto))
  }
  function alTeclear(e: EventoTeclado<HTMLInputElement>) {
    // Lo escrito tiene que quedar resuelto antes de seguir: F8 abre el cobro con esta misma tecla, y al sacar el foco se confirma.
    if (e.key === 'Escape') flushSync(() => setTexto(null))
    else if (e.key === 'Enter' || e.key === 'F8') flushSync(confirmar)
    else return
    if (e.key !== 'F8') alTerminar()
  }
  return <input inputMode="numeric" value={texto ?? String(linea.cantidad)} aria-label={`Cantidad de ${nombre}`}
    onFocus={(e) => e.target.select()} onChange={(e) => setTexto(e.target.value.replace(/\D/g, ''))} onBlur={confirmar} onKeyDown={alTeclear}/>
}

/** La venta en una grilla. La última línea agregada o cambiada queda marcada y a la vista. */
export function GrillaVenta({ lineas, ctx, umbrales, children, onCantidad, onPoner, onLote, onDescuento, onQuitar, alTerminar }: {
  lineas: LineaCarrito[]
  ctx: ContextoFefo
  umbrales: readonly [number, number, number]
  /** Lo que se muestra mientras no hay líneas. */
  children: ReactNode
  onCantidad: (idLinea: string, delta: number) => void
  onPoner: (idLinea: string, cantidad: number) => void
  onLote: (linea: LineaCarrito, loteId: number) => void
  /** Null: quien vende no puede dar descuentos. */
  onDescuento: ((linea: LineaCarrito) => void) | null
  onQuitar: (idLinea: string) => void
  alTerminar: () => void
}) {
  const [ultima, setUltima] = useState<string | null>(null)
  const filaUltima = useRef<HTMLTableRowElement>(null)
  const antes = useRef<ReadonlyMap<string, string>>(new Map())
  useEffect(() => {
    const ahora = new Map(lineas.map((l) => [l.idLinea, `${l.cantidad} ${l.revisar ?? ''}`]))
    const cambiada = lineas.findLast((l) => antes.current.get(l.idLinea) !== ahora.get(l.idLinea))
    antes.current = ahora
    if (cambiada) setUltima(cambiada.idLinea)
  }, [lineas])
  useEffect(() => dejarALaVista(filaUltima.current), [ultima, lineas])

  return <div className={estilos.caja}>
    <table aria-label="Venta actual" className={`${estilos.grilla} ${estilos.venta}`}>
      <thead><tr>
        <th className={`${estilos.orden} ${estilos.numero}`}>N°</th>
        <th className={estilos.codigo}>Código</th>
        <th>Producto</th>
        <th className={estilos.presentacion}>Presentación</th>
        <th className={estilos.lote}>Lote</th>
        <th className={estilos.cantidad}>Cantidad</th>
        <th className={`${estilos.precio} ${estilos.numero}`}>Precio</th>
        <th className={`${estilos.descuento} ${estilos.numero}`}>Desc. c/u</th>
        <th className={estilos.iva}>IVA</th>
        <th className={`${estilos.importe} ${estilos.numero}`}>Importe</th>
        <th className={estilos.quitar}><span className={styles.visuallyHidden}>Quitar</span></th>
      </tr></thead>
      <tbody>
        {lineas.map((l, i) => {
          const a = l.articulo
          const presentacion = presentacionDe(a, l.presentacionId)?.nombre ?? ''
          const descuento = descuentoLinea(l)
          const deLista = descuentoListaLinea(l)
          const montoDescuento = descuento > 0 ? `−${money(descuento)}` : '0'
          const detalle = [deLista > 0 && `Descuento de lista Gs. ${money(deLista)}`, l.descuento && `descuento extra Gs. ${money(l.descuento)}`].filter(Boolean).join(' + ')
          return <tr key={l.idLinea} ref={l.idLinea === ultima ? filaUltima : undefined} className={l.revisar ? estilos.revisar : l.idLinea === ultima ? estilos.ultima : ''}>
            <td className={`${estilos.orden} ${estilos.numero}`}>{i + 1}</td>
            <td className={estilos.codigo}>{a.sku}</td>
            <td className={estilos.producto}><Producto articulo={a} presentacion={presentacion}/>
              {l.revisar && <small className={estilos.motivo} role="alert"><AlertTriangle size={12} aria-hidden="true"/> {l.revisar}</small>}</td>
            <td className={estilos.presentacion}>{presentacion}</td>
            <td className={estilos.lote}>{a.controlaLote ? <PosLoteCombobox linea={l} lineas={lineas} ctx={ctx} umbrales={umbrales} factor={factorDe(l)} onElegir={(id) => { onLote(l, id); alTerminar() }}/> : 'Sin lote'}
              {l.motivoCambioLote && <small>Cambio de lote: {l.motivoCambioLote}</small>}</td>
            <td className={estilos.cantidad}><div>
              <button type="button" aria-label="Reducir cantidad" onClick={() => onCantidad(l.idLinea, -1)}><Minus size={13} aria-hidden="true"/></button>
              <Cantidad linea={l} nombre={`${a.nombreComercial} ${presentacion}`} onPoner={(n) => onPoner(l.idLinea, n)} alTerminar={alTerminar}/>
              <button type="button" aria-label="Aumentar cantidad" onClick={() => onCantidad(l.idLinea, 1)}><Plus size={13} aria-hidden="true"/></button>
            </div></td>
            <td className={`${estilos.precio} ${estilos.numero}`}><small className={estilos.rotulo}>c/u</small> {money(precioListaLinea(l))}</td>
            <td className={`${estilos.descuento} ${estilos.numero}`} title={detalle || undefined}>{onDescuento ? <button type="button" onClick={() => onDescuento(l)} aria-label={`Descuento de ${a.nombreComercial}: ${montoDescuento}`}><small className={estilos.rotulo}>Desc.</small> {montoDescuento}</button> : <><small className={estilos.rotulo}>Desc.</small> {montoDescuento}</>}</td>
            <td className={estilos.iva}>{tasaIva(a)}</td>
            <td className={`${estilos.importe} ${estilos.numero}`}><b>{money(totalLinea(l))}</b></td>
            <td className={estilos.quitar}><button type="button" className={styles.removeItem} onClick={() => onQuitar(l.idLinea)} aria-label={`Quitar ${a.nombreComercial}`}><X size={14} aria-hidden="true"/></button></td>
          </tr>
        })}
      </tbody>
    </table>
    {children}
  </div>
}
