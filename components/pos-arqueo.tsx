'use client'

import { useEffect, useState } from 'react'
import { Clock, Printer, X } from 'lucide-react'
import { ErrorApiPos, llamarApi } from '@/lib/api-cliente'
import { detalleOperacion, diferenciaEn, diferenciasDe, NOMBRE_FILA, textoDiferencia, TIPOS_MOVIMIENTO_CAJA, tituloOperacion } from '@/lib/caja/cuentas'
import type { Listado } from '@/lib/catalogo/articulos'
import { NOMBRE_PAGO } from '@/lib/comprobantes/ticket'
import { contar, fechaHora, money } from '@/lib/format'
import type { ArqueoDetalle, CuentaMedio, CuentasArqueo, ImporteMedio, OperacionCaja, TipoMovimientoCaja } from '@/lib/pos-types'
import { unaSola } from '@/lib/sucursales/alcance'
import PosPaginas from './pos-paginas'
import { claseSentido, ConSentido, TituloSentido } from './pos-sentido'
import { useSesion } from './pos-sesion-provider'
import PosTicketModal from './pos-ticket-modal'
import { useEscape } from './usar-escape'
import propio from './pos-caja.module.css'
import styles from './pos-workspace.module.css'

/** Lo que todavía espera la respuesta de SIFEN: no está en las cuentas. */
export function PorConfirmar({ arqueo }: { arqueo: ArqueoDetalle }) {
  const { anulaciones, devoluciones } = arqueo.porConfirmar
  const cuantas = anulaciones + devoluciones
  if (cuantas === 0) return null
  const cuales = [anulaciones > 0 && contar(anulaciones, 'anulación'), devoluciones > 0 && contar(devoluciones, 'devolución')].filter(Boolean).join(' y ')
  return <p className={propio.porConfirmar}><Clock size={15} aria-hidden="true"/><span>{cuantas === 1
    ? `${cuales} espera la respuesta de SIFEN y todavía no está en las cuentas. Si llega con la caja cerrada, entra en el próximo arqueo.`
    : `${cuales} esperan la respuesta de SIFEN y todavía no están en las cuentas. Si llega con la caja cerrada, entran en el próximo arqueo.`}</span></p>
}

/** Cómo salió: coincide, o cuánto falta o sobra en cada medio. */
export function ResultadoArqueo({ diferencias }: { diferencias: readonly ImporteMedio[] }) {
  if (diferencias.length === 0) return <span className={styles.moduleTag}>Coincide</span>
  return <span className={propio.resultado}>{diferencias.map((d) => <span key={d.medio} className={`${styles.moduleTag} ${d.monto < 0 ? styles.rejected : styles.contingency}`}>{diferenciaEn(d)}</span>)}</span>
}

const importe = (n: number) => `${n < 0 ? '−' : ''}${money(Math.abs(n))}`
const siHay = (n: number | undefined) => (n ? importe(n) : '')
/** En la tabla los importes van sin «Gs.»: las columnas quedan más angostas. */
const diferencia = (n: number) => <span className={n === 0 ? propio.coincide : propio.difiere}>{textoDiferencia(n).replace('Gs. ', '')}</span>

/** Qué suma y qué resta en cada medio de pago, y cuánto tiene que haber. Cerrado, también lo que se contó. */
export function TablaCuentas({ cuentas }: { cuentas: CuentasArqueo }) {
  const { filas, medios } = cuentas
  const cerrado = cuentas.contado !== null
  const enUso = (m: CuentaMedio) => filas.some((f) => f.montos[m.medio]) || Boolean(m.contado)
  // En una pantalla angosta los medios que no se usaron no ocupan lugar.
  const clase = (m: CuentaMedio) => (enUso(m) ? undefined : propio.sinUso)
  return <div className={propio.cuentasCaja}><table className={propio.cuentas} aria-label="Cuentas del arqueo">
    <thead><tr><th scope="col"><span className={styles.visuallyHidden}>Concepto</span></th>{medios.map((m) => <th key={m.medio} scope="col" className={clase(m)}>{NOMBRE_PAGO[m.medio]}</th>)}<th scope="col">Total</th></tr></thead>
    <tbody>{filas.map((f) => <tr key={f.tipo}>
      <th scope="row">{NOMBRE_FILA[f.tipo]}{f.cantidad !== null && ` (${money(f.cantidad)})`}</th>
      {medios.map((m) => <td key={m.medio} className={clase(m)}>{siHay(f.montos[m.medio])}</td>)}
      <td>{importe(f.total)}</td>
    </tr>)}</tbody>
    <tfoot>
      <tr><th scope="row">Tiene que haber</th>{medios.map((m) => <td key={m.medio} className={clase(m)}>{importe(m.esperado)}</td>)}<td>{importe(cuentas.esperado)}</td></tr>
      {cerrado && <tr><th scope="row">Contado</th>{medios.map((m) => <td key={m.medio} className={clase(m)}>{importe(m.contado ?? 0)}</td>)}<td>{importe(cuentas.contado ?? 0)}</td></tr>}
      {/* Lo que falta en un medio y sobra en otro no se compensa: el total solo coincide si coinciden todos. */}
      {cerrado && <tr><th scope="row">Diferencia</th>{medios.map((m) => <td key={m.medio} className={clase(m)}>{enUso(m) && diferencia(m.diferencia ?? 0)}</td>)}
        <td>{cuentas.diferencia === 0 && diferenciasDe(medios).length > 0 ? '0' : diferencia(cuentas.diferencia ?? 0)}</td></tr>}
    </tfoot>
  </table></div>
}

const COLUMNAS = 5

function FilaOperacion({ o }: { o: OperacionCaja }) {
  const detalle = detalleOperacion(o)
  return <tr className={claseSentido(o.monto < 0 ? 'salida' : 'entrada')}>
    <td><b>{tituloOperacion(o)}</b>{detalle && <span className={propio.detalle}>{detalle}</span>}
      <span className={`${propio.detalle} ${propio.enAngosta}`}>{NOMBRE_PAGO[o.medio]} · {fechaHora(o.fecha)} · {o.usuario}</span></td>
    <td className={propio.enAncha}>{fechaHora(o.fecha)}<small>{o.usuario}</small></td>
    <td className={propio.enAncha}>{NOMBRE_PAGO[o.medio]}</td>
    <td className={`${styles.numeric} ${propio.importe}`}>{o.monto > 0 && <ConSentido valor={o.monto}/>}</td>
    <td className={`${styles.numeric} ${propio.importe}`}>{o.monto < 0 && <ConSentido valor={o.monto}/>}</td>
  </tr>
}

/** Todo lo que pasó en la caja, lo último primero. `soloManuales`: quien cuenta sin ver las cuentas ve sus ingresos y retiros. */
export function OperacionesCaja({ arqueoId, soloManuales, version = 0 }: { arqueoId: number; soloManuales: boolean; version?: number }) {
  const [tipo, setTipo] = useState<TipoMovimientoCaja | null>(null)
  const [pagina, setPagina] = useState(1)
  const [listado, setListado] = useState<Listado<OperacionCaja> | null>(null)
  const [cargando, setCargando] = useState(true)
  const [error, setError] = useState<string | null>(null)

  useEffect(() => {
    let vivo = true
    const p = new URLSearchParams({ pagina: String(pagina), ...(tipo ? { tipo } : {}) })
    setCargando(true)
    llamarApi<Listado<OperacionCaja>>('GET', `/api/arqueos/${arqueoId}/movimientos?${p.toString()}`)
      .then((r) => { if (vivo) { setListado(r); setError(null) } })
      .catch((e: unknown) => { if (vivo) setError(e instanceof ErrorApiPos ? e.message : 'No se pudieron cargar las operaciones.') })
      .finally(() => { if (vivo) setCargando(false) })
    return () => { vivo = false }
  }, [arqueoId, tipo, pagina, version])

  const filtro = (valor: TipoMovimientoCaja | null, texto: string) => <button key={texto} type="button" className={tipo === valor ? styles.filterSelected : ''} aria-pressed={tipo === valor} onClick={() => { setTipo(valor); setPagina(1) }}>{texto}</button>
  return <div className={styles.tablePanel}>
    <div className={`${styles.tableToolbar} ${propio.barra}`}>
      <b>{soloManuales ? 'Ingresos y retiros' : 'Operaciones'}</b>
      {!soloManuales && <div className={`${styles.filterPills} ${propio.filtros}`} role="group" aria-label="Ver un tipo de operación">{filtro(null, 'Todas')}{TIPOS_MOVIMIENTO_CAJA.map((t) => filtro(t, NOMBRE_FILA[t]))}</div>}
    </div>
    {error && <p className={styles.logoError} role="alert">{error}</p>}
    <div className={`${styles.tableWrap} ${propio.lista}`}><table className={`${styles.dataTable} ${propio.compacta}`} aria-label="Operaciones de la caja">
      <thead><tr><th>OPERACIÓN</th><th className={propio.enAncha}>FECHA</th><th className={propio.enAncha}>MEDIO DE PAGO</th><TituloSentido sentido="entrada" texto="ENTRÓ"/><TituloSentido sentido="salida" texto="SALIÓ"/></tr></thead>
      <tbody>
        {listado?.items.map((o) => <FilaOperacion key={o.id} o={o}/>)}
        {!cargando && !error && listado?.items.length === 0 && <tr><td colSpan={COLUMNAS} className={styles.noProducts}>Sin operaciones para mostrar.</td></tr>}
      </tbody>
    </table></div>
    <PosPaginas listado={listado} uno="movimiento" pagina={pagina} cargando={cargando} onCambiar={setPagina}/>
  </div>
}

function ImprimirArqueo({ arqueo, onCerrar }: { arqueo: ArqueoDetalle; onCerrar: () => void }) {
  const [conDetalle, setConDetalle] = useState(false)
  return <PosTicketModal ruta={`/api/arqueos/${arqueo.id}/ticket${conDetalle ? '?detalle=1' : ''}`} antetitulo={`ARQUEO N° ${arqueo.id}`} titulo="Imprimir el arqueo" onCerrar={onCerrar}>
    <label className={`${styles.checkLabel} ${propio.opcionImpresion}`}><input type="checkbox" checked={conDetalle} onChange={(e) => setConDetalle(e.target.checked)}/> Con el detalle de las operaciones</label>
  </PosTicketModal>
}

/** Un arqueo cerrado: cómo salió, sus cuentas, cada operación y el papel para firmar. */
export default function PosArqueoDetalle({ id, inicial = null, onCerrar }: { id: number; inicial?: ArqueoDetalle | null; onCerrar: () => void }) {
  const { usuario } = useSesion()
  const [arqueo, setArqueo] = useState(inicial)
  const [error, setError] = useState<string | null>(null)
  const [imprimiendo, setImprimiendo] = useState(false)
  useEscape(onCerrar)
  useEffect(() => {
    if (inicial) return
    let vivo = true
    llamarApi<ArqueoDetalle>('GET', `/api/arqueos/${id}`)
      .then((a) => { if (vivo) setArqueo(a) })
      .catch((e: unknown) => { if (vivo) setError(e instanceof ErrorApiPos ? e.message : 'No se pudo cargar el arqueo.') })
    return () => { vivo = false }
  }, [id, inicial])

  return <div className={styles.modalBackdrop} role="presentation">
    <section className={`${styles.kudeModal} ${propio.ancho}`} role="dialog" aria-modal="true" aria-labelledby="arqueo-titulo">
      <div className={styles.modalHeading}><div><span className={styles.eyebrow}>{arqueo ? (unaSola(usuario.alcance) ? arqueo.caja : `${arqueo.caja} · ${arqueo.sucursal.nombre}`).toLocaleUpperCase('es') : 'CARGANDO'}</span><h2 id="arqueo-titulo">Arqueo N° {id}</h2></div><button type="button" onClick={onCerrar} aria-label="Cerrar"><X size={19}/></button></div>
      {error && <p className={styles.logoError} role="alert">{error}</p>}
      {arqueo?.cuentas && <>
        <div className={propio.resumen}>
          <ResultadoArqueo diferencias={diferenciasDe(arqueo.cuentas.medios)}/>
          <span>Abrió <b>{arqueo.abiertoPor}</b>, {fechaHora(arqueo.abiertoEn)}</span>
          {arqueo.cerradoEn && <span>Cerró <b>{arqueo.cerradoPor}</b>, {fechaHora(arqueo.cerradoEn)}</span>}
          {arqueo.observacion && <span>Observación: <b>{arqueo.observacion}</b></span>}
        </div>
        <div className={styles.tablePanel}><TablaCuentas cuentas={arqueo.cuentas}/></div>
        <OperacionesCaja arqueoId={id} soloManuales={false}/>
      </>}
      <div className={styles.modalActions}><button type="button" className={styles.secondaryButton} onClick={onCerrar}>Volver</button><button type="button" className={styles.primarySmall} onClick={() => setImprimiendo(true)} disabled={!arqueo}><Printer size={15}/> Imprimir</button></div>
    </section>
    {imprimiendo && arqueo && <ImprimirArqueo arqueo={arqueo} onCerrar={() => setImprimiendo(false)}/>}
  </div>
}
