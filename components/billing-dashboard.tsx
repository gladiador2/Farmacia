'use client'

import { useEffect, useState } from 'react'
import { Activity, ArrowDownRight, CheckCircle2, Clock3, FileCheck2, FileWarning, ShieldCheck, Sparkles, XCircle } from 'lucide-react'
import { grupoDe, PERIODOS, rangoDe, resumirFacturacion } from '@/lib/comprobantes/facturacion'
import type { Periodo, Rango, ResumenFacturacion } from '@/lib/comprobantes/facturacion'
import { contar, fechaDe, fechaDia, money } from '@/lib/format'
import { hoyParaguay } from '@/lib/pos/fechas'
import { ErrorSifen, listarDocumentos, resumirDocumentos, urlKude } from '@/lib/sifen-api'
import type { DocumentoResumen } from '@/lib/sifen-api'
import type { AlcanceSucursales } from '@/lib/sucursales/alcance'
import { FiltroSucursal, useFiltroSucursal } from './pos-filtro-sucursal'
import type { FiltroDeSucursal } from './pos-filtro-sucursal'
import PosGraficoFacturacion from './pos-grafico-facturacion'
import { useSesion } from './pos-sesion-provider'
import styles from './billing-dashboard.module.css'
import deFiltro from './pos-filtro-sucursal.module.css'

const RECIENTES = 10
const ICONO_GRUPO = { approved: CheckCircle2, contingency: Clock3, rejected: FileWarning, annulled: XCircle }

interface Datos {
  rango: Rango
  resumen: ResumenFacturacion
  recientes: DocumentoResumen[]
}

/** El motor sabe de establecimientos y no de sucursales: cada una factura con el suyo. */
function establecimientoDe(f: FiltroDeSucursal, a: AlcanceSucursales): string | undefined {
  if (f.parametro === null) return undefined
  return f.varias ? 'todos' : a.sucursales.find((s) => s.id === f.elegida)?.establecimiento ?? 'ninguno'
}

/** De qué sucursal es un comprobante, por el establecimiento de su número (001-001-0000123). */
function sucursalDelNumero(numero: string, a: AlcanceSucursales): string {
  const codigo = numero.slice(0, 3)
  return a.sucursales.find((s) => s.establecimiento === codigo)?.nombre ?? `Establecimiento ${codigo}`
}

function InvoiceRow({ document, sucursal }: { document: DocumentoResumen; sucursal: string | null }) {
  const grupo = grupoDe(document.estado)
  const Icon = ICONO_GRUPO[grupo]
  const receptor = document.receptorTipo === 'innominado' ? 'Sin nombre' : document.receptorDocumento ?? ''
  return <tr><td><b>{document.tipoDocumento === 1 ? '' : `${document.tipoDocumentoNombre} · `}{document.numero}</b><small>CDC {document.cdc}</small></td>{sucursal !== null && <td className={deFiltro.sucursal}>{sucursal}</td>}<td>{document.receptorNombre}<small>{receptor}</small></td><td>{fechaDe(document.fechaEmision)}</td><td className={styles.numeric}>Gs. {money(document.total)}</td><td><span className={`${styles.stateBadge} ${styles[grupo]}`}><Icon size={13}/>{document.estadoEtiqueta}</span></td><td><a href={urlKude(document.id, 'Ticket')} target="_blank" rel="noreferrer" aria-label={`KuDE de ${document.numero}`}><FileCheck2 size={15}/></a></td></tr>
}

function Resumen({ rango, resumen, recientes, varias, onOpenDocuments }: Datos & { varias: boolean; onOpenDocuments: () => void }) {
  const { usuario: { alcance } } = useSesion()
  const { emitidos, porGrupo } = resumen
  const statusItems = [
    { label: 'Aprobados', count: porGrupo.approved, kind: 'approved' },
    { label: 'En proceso', count: porGrupo.contingency, kind: 'contingency' },
    { label: 'Rechazados', count: porGrupo.rejected, kind: 'rejected' },
    { label: 'Anulados', count: porGrupo.annulled, kind: 'annulled' },
  ].map(item => ({ ...item, percentage: emitidos > 0 ? Math.round((item.count / emitidos) * 1000) / 10 : 0 }))
  // Un solo día (o un solo mes) no es una evolución: los números ya están arriba.
  const conGrafico = resumen.serie.length > 1

  return <>
    <section className={styles.connectionBanner} aria-label="Estado de integración SIFEN">
      <div className={styles.connectionMark}><ShieldCheck size={20}/></div>
      <div className={styles.connectionText}><b>Flujo de facturación electrónica</b><span>Emisión de DE, recepción de CDC y representación KuDE</span></div>
      <span className={styles.demoLabel}>Datos del motor</span>
    </section>

    <section className={styles.metricGrid} aria-label="Indicadores de facturación">
      <article className={styles.metricCard}><div className={styles.metricTop}><span>Documentos emitidos</span><span className={styles.metricIcon}><FileCheck2 size={17}/></span></div><strong>{money(emitidos)}</strong><small>{contar(resumen.cantidadFacturas, 'factura')} · {contar(resumen.cantidadNotas, 'nota de crédito', 'notas de crédito')}</small></article>
      <article className={styles.metricCard}><div className={styles.metricTop}><span>Total facturado</span><span className={styles.metricIcon}><Activity size={17}/></span></div><strong>Gs. {money(resumen.facturado)}</strong><small>{resumen.notasCredito > 0 ? `Facturas Gs. ${money(resumen.facturas)} − notas de crédito Gs. ${money(resumen.notasCredito)}` : 'Facturas aprobadas menos notas de crédito'}</small></article>
      <article className={styles.metricCard}><div className={styles.metricTop}><span>Aprobados por SIFEN</span><span className={styles.metricIcon}><CheckCircle2 size={17}/></span></div><strong>{money(porGrupo.approved)}</strong><small>Documentos aceptados</small></article>
      <article className={styles.metricCard}><div className={styles.metricTop}><span>Con incidencias</span><span className={styles.metricIcon}><FileWarning size={17}/></span></div><strong>{money(porGrupo.contingency + porGrupo.rejected)}</strong><small><ArrowDownRight size={13}/> {porGrupo.contingency} en proceso · {porGrupo.rejected} rechazados · {porGrupo.annulled} anulados</small></article>
    </section>

    <div className={`${styles.chartGrid} ${conGrafico ? '' : styles.sinGrafico}`}>
      {conGrafico && <section className={styles.trendPanel} aria-labelledby="billing-trend-title">
        <div className={styles.chartHeader}><div><span className={styles.kicker}>{rango.por === 'dia' ? 'ACTIVIDAD POR DÍA' : 'ACTIVIDAD POR MES'}</span><h2 id="billing-trend-title">Evolución de facturación</h2></div><span className={styles.chartCaption}>Facturas aprobadas, en Gs.</span></div>
        <PosGraficoFacturacion serie={resumen.serie} por={rango.por}/>
      </section>}
      <section className={styles.statusPanel} aria-labelledby="billing-status-title">
        <span className={styles.kicker}>RESUMEN DEL PERÍODO</span><h2 id="billing-status-title">Estado de documentos</h2>
        <div className={styles.statusSummary}><b>{money(emitidos)}</b><span>{emitidos === 1 ? 'comprobante' : 'comprobantes'} en el período</span></div>
        <div className={styles.statusBar} role="img" aria-label={statusItems.map(item => `${item.label}: ${item.count}`).join(', ')}>{statusItems.filter(item => item.count > 0).map(item => <span key={item.kind} className={`${styles.statusSegment} ${styles[item.kind]}`} style={{ width: `${item.percentage}%` }}/>)}</div>
        <ul className={styles.statusList}>{statusItems.map(item => <li key={item.kind}><span className={styles.statusLabel}><i className={`${styles.statusDot} ${styles[item.kind]}`}/>{item.label}</span><b>{money(item.count)} · {item.percentage.toLocaleString('es-PY')} %</b></li>)}</ul>
      </section>
    </div>

    <div className={styles.dashboardGrid}>
      <section className={styles.documentsPanel} aria-labelledby="recent-documents-title">
        <div className={styles.panelHeader}><div><span className={styles.kicker}>ACTIVIDAD</span><h2 id="recent-documents-title">Comprobantes recientes</h2></div><button type="button" onClick={onOpenDocuments}>Ver ventas</button></div>
        <p className={styles.demoDisclaimer}>Facturas y notas de crédito del motor SIFEN; la venta de cada una está en «Ventas».</p>
        <div className={styles.tableWrap}><table><thead><tr><th>COMPROBANTE</th>{varias && <th>SUCURSAL</th>}<th>CLIENTE</th><th>FECHA</th><th>TOTAL</th><th>ESTADO</th><th>KUDE</th></tr></thead><tbody>{recientes.map(item => <InvoiceRow key={item.id} document={item} sucursal={varias ? sucursalDelNumero(item.numero, alcance) : null}/>)}</tbody></table></div>
      </section>

      <section className={styles.guidePanel} aria-labelledby="sifen-guide-title">
        <div className={styles.guideHead}><div className={styles.guideIcon}><FileCheck2 size={18}/></div><div><span className={styles.kicker}>GUÍA RÁPIDA</span><h2 id="sifen-guide-title">Ciclo de un documento</h2></div></div>
        <ol className={styles.steps}>
          <li><span>1</span><div><b>Emitir</b><small>Generar el documento electrónico desde una venta.</small></div></li>
          <li><span>2</span><div><b>Transmitir</b><small>Enviar el DE al servicio de SIFEN para validación.</small></div></li>
          <li><span>3</span><div><b>Confirmar</b><small>Registrar el estado y el CDC devuelto.</small></div></li>
          <li><span>4</span><div><b>Entregar KuDE</b><small>Compartir la representación gráfica al cliente.</small></div></li>
        </ol>
        <div className={styles.guideNote}><Sparkles size={15}/><span>Los rechazos y contingencias deben revisarse antes de dar por cerrado el ciclo.</span></div>
      </section>
    </div>
  </>
}

/** Los comprobantes electrónicos de un período. Las cuentas las hace la base con todos, no con los que entran en una lista. */
export default function BillingDashboard({ onOpenDocuments }: { onOpenDocuments: () => void }) {
  const [periodo, setPeriodo] = useState<Periodo>('ultimos_30')
  const [datos, setDatos] = useState<Datos | null>(null)
  const [cargando, setCargando] = useState(true)
  const [error, setError] = useState<string | null>(null)
  const { usuario: { alcance } } = useSesion()
  const filtro = useFiltroSucursal()
  const establecimiento = establecimientoDe(filtro, alcance)

  useEffect(() => {
    let vivo = true
    const rango = rangoDe(periodo, hoyParaguay())
    setCargando(true)
    setError(null)
    Promise.all([resumirDocumentos({ ...rango, establecimiento }), listarDocumentos({ porPagina: RECIENTES, establecimiento })])
      .then(([renglones, { items }]) => { if (vivo) setDatos({ rango, resumen: resumirFacturacion(renglones, rango), recientes: items }) })
      .catch((e: unknown) => {
        if (!vivo) return
        setDatos(null)
        setError(e instanceof ErrorSifen ? e.message : 'No se pudieron cargar los comprobantes.')
      })
      .finally(() => { if (vivo) setCargando(false) })
    return () => { vivo = false }
  }, [periodo, establecimiento])

  const dePeriodo = <label>Período <select value={periodo} onChange={(e) => setPeriodo(e.target.value as Periodo)} aria-describedby="facturacion-fechas">{PERIODOS.map((p) => <option key={p.valor} value={p.valor}>{p.texto}</option>)}</select></label>
  const fechas = datos && (datos.rango.desde === datos.rango.hasta ? [datos.rango.desde] : [datos.rango.desde, datos.rango.hasta])
  return <div className={styles.dashboard}>
    <header className={styles.pageHeader}>
      <div><span className={styles.kicker}>FACTURACIÓN ELECTRÓNICA · SIFEN</span><h1>Resumen de facturación</h1><p>Estado de tus comprobantes electrónicos y actividad reciente.</p></div>
      <div className={`${styles.periodo} ${filtro.hay ? styles.conSucursal : ''}`}>
        {filtro.hay ? <div><FiltroSucursal filtro={filtro} onCambio={() => setDatos(null)} className=""/>{dePeriodo}</div> : dePeriodo}
        <small id="facturacion-fechas">{fechas?.map(fechaDia).join(' al ')}</small>
      </div>
    </header>
    {error && <p role="alert">{error}</p>}
    {!datos && cargando && <p role="status">Cargando comprobantes…</p>}
    {/* Al cambiar de período, lo anterior queda atenuado hasta que llega lo nuevo. */}
    {datos && <div className={cargando ? styles.anterior : undefined} aria-busy={cargando}><Resumen {...datos} varias={filtro.varias} onOpenDocuments={onOpenDocuments}/></div>}
  </div>
}
