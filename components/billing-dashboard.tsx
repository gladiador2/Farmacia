'use client'

import { useEffect, useState, type FormEvent } from 'react'
import { Activity, ArrowDownRight, ArrowUpRight, Bot, CheckCircle2, Clock3, Database, FileCheck2, FileWarning, LockKeyhole, Send, ShieldCheck, Sparkles, XCircle } from 'lucide-react'
import { money } from '@/lib/format'
import { listarDocumentos, urlKude } from '@/lib/sifen-api'
import type { DocumentoResumen, EstadoDocumento } from '@/lib/sifen-api'
import styles from './billing-dashboard.module.css'

const MUESTRA = 100

const suggestions = [
  '¿Cuántos comprobantes están pendientes?',
  '¿Cuál fue el total facturado?',
  '¿Qué productos tienen stock bajo?',
]

export function SqlCoderPanel() {
  const [question, setQuestion] = useState('')
  const [notice, setNotice] = useState('')

  const submitQuestion = (event: FormEvent<HTMLFormElement>) => {
    event.preventDefault()
    if (!question.trim()) return
    setNotice('Consulta guardada en el campo. SQLCoder y la base de datos todavía no están conectados; no se ejecutó ninguna consulta.')
  }

  return <section className={styles.aiPanel} aria-labelledby="sqlcoder-title">
    <div className={styles.aiHeading}>
      <div className={styles.aiIcon}><Bot size={20}/></div>
      <div><span className={styles.kicker}>ASISTENTE DE DATOS</span><h2 id="sqlcoder-title">Consulta con SQLCoder</h2></div>
      <span className={styles.pendingBadge}><span/>Preparación</span>
    </div>
    <p className={styles.aiIntro}>Prepara preguntas en lenguaje natural sobre ventas, comprobantes e inventario. La integración todavía no está conectada.</p>
    <div className={styles.suggestions} aria-label="Consultas sugeridas">
      {suggestions.map(item => <button key={item} onClick={() => { setQuestion(item); setNotice('') }}>{item}</button>)}
    </div>
    <form className={styles.askForm} onSubmit={submitQuestion}>
      <label className="sr-only" htmlFor="sqlcoder-question">Escribe una consulta sobre tus datos</label>
      <input id="sqlcoder-question" value={question} onChange={event => setQuestion(event.target.value)} placeholder="Pregunta sobre tus datos…" maxLength={300}/>
      <button type="submit" disabled={!question.trim()}>Preparar consulta</button>
    </form>
    {notice && <p className={styles.queryNotice} role="status">{notice}</p>}
    <div className={styles.safetyNote}><LockKeyhole size={15}/><span>Diseño previsto: solo lectura, vistas permitidas y límites de filas. No se ejecutará SQL arbitrario.</span></div>
    <div className={styles.integrationStrip}><Database size={15}/><span>Próximo paso de integración</span><b>Modelo SQLCoder + conexión de datos</b></div>
  </section>
}

type Grupo = 'approved' | 'contingency' | 'rejected' | 'annulled'

/** Mapa de PLAN 8.3: el estado del motor en cuatro grupos para la interfaz. */
function grupoDe(estado: EstadoDocumento): Grupo {
  if (estado === 'aprobado' || estado === 'aprobado_observacion') return 'approved'
  if (estado === 'pendiente' || estado === 'enviando' || estado === 'en_lote') return 'contingency'
  if (estado === 'cancelado' || estado === 'inutilizado') return 'annulled'
  return 'rejected'
}

const ICONO_GRUPO = { approved: CheckCircle2, contingency: Clock3, rejected: FileWarning, annulled: XCircle }
const dia = (iso: string) => new Intl.DateTimeFormat('es-PY', { day: '2-digit', month: 'short', timeZone: 'America/Asuncion' }).format(new Date(iso))

function InvoiceRow({ document }: { document: DocumentoResumen }) {
  const grupo = grupoDe(document.estado)
  const Icon = ICONO_GRUPO[grupo]
  const receptor = document.receptorTipo === 'innominado' ? 'Sin nombre' : document.receptorDocumento ?? ''
  return <tr><td><b>{document.tipoDocumento === 1 ? '' : `${document.tipoDocumentoNombre} · `}{document.numero}</b><small>CDC {document.cdc}</small></td><td>{document.receptorNombre}<small>{receptor}</small></td><td>{dia(document.fechaEmision)}</td><td className={styles.numeric}>Gs. {money(document.total)}</td><td><span className={`${styles.stateBadge} ${styles[grupo]}`}><Icon size={13}/>{document.estadoEtiqueta}</span></td><td><a href={urlKude(document.id, 'Ticket')} target="_blank" rel="noreferrer" aria-label={`KuDE de ${document.numero}`}><FileCheck2 size={15}/></a></td></tr>
}

export function SqlCoderView() {
  return <div className={styles.dashboard}>
    <header className={styles.pageHeader}><div><span className={styles.kicker}>ASISTENTE DE DATOS</span><h1>Consultas con IA</h1><p>Prepara preguntas de negocio para SQLCoder usando lenguaje natural.</p></div><div className={styles.period}><LockKeyhole size={15}/><span>Solo lectura</span></div></header>
    <SqlCoderPanel/>
  </div>
}

/** Monto corto para la etiqueta de una barra: «1,5 M», «148 mil» o el monto entero. */
function montoCorto(monto: number): string {
  if (monto >= 1_000_000) return `${(monto / 1_000_000).toLocaleString('es-PY', { maximumFractionDigits: 1 })} M`
  if (monto >= 1_000) return `${Math.round(monto / 1_000).toLocaleString('es-PY')} mil`
  return money(monto)
}

export default function BillingDashboard({ onOpenDocuments }: { onOpenDocuments: () => void }) {
  const [documents, setDocuments] = useState<DocumentoResumen[]>([])
  const [error, setError] = useState<string | null>(null)

  useEffect(() => {
    let cancelled = false
    listarDocumentos({ porPagina: MUESTRA, orden: 'fecha_desc' })
      .then((r) => { if (!cancelled) setDocuments(r.items) })
      .catch((e: unknown) => { if (!cancelled) setError(e instanceof Error ? e.message : 'Error desconocido') })
    return () => {
      cancelled = true
    }
  }, [])

  if (error) {
    return <div className={styles.dashboard}><header className={styles.pageHeader}><div><span className={styles.kicker}>FACTURACIÓN ELECTRÓNICA · SIFEN</span><h1>Resumen de facturación</h1><p>Estado de tus comprobantes electrónicos y actividad reciente.</p></div><div className={styles.period}><Activity size={15}/><span>Error al cargar datos</span></div></header><p role="alert">{error}</p></div>
  }

  const cuenta = (g: Grupo) => documents.filter((doc) => grupoDe(doc.estado) === g).length
  // Facturado: facturas aprobadas menos notas de crédito aprobadas.
  const total = documents.filter((doc) => grupoDe(doc.estado) === 'approved').reduce((sum, doc) => sum + (doc.tipoDocumento === 5 ? -doc.total : doc.total), 0)
  const approved = cuenta('approved')
  const contingencies = cuenta('contingency')
  const rejected = cuenta('rejected')
  const annulled = cuenta('annulled')

  const trendMap = new Map<string, number>()
  for (const doc of [...documents].reverse()) {
    if (doc.tipoDocumento !== 1 || grupoDe(doc.estado) !== 'approved') continue
    const d = dia(doc.fechaEmision)
    trendMap.set(d, (trendMap.get(d) ?? 0) + doc.total)
  }
  const trend = Array.from(trendMap.entries()).map(([day, amount]) => ({ day, amount }))
  const peakAmount = trend.length > 0 ? Math.max(...trend.map(item => item.amount)) : 0
  const statusItems = [
    { label: 'Aprobados', count: approved, kind: 'approved' },
    { label: 'En proceso', count: contingencies, kind: 'contingency' },
    { label: 'Rechazados', count: rejected, kind: 'rejected' },
    { label: 'Anulados', count: annulled, kind: 'annulled' },
  ].map(item => ({ ...item, percentage: documents.length > 0 ? Math.round((item.count / documents.length) * 1000) / 10 : 0 }))

  return <div className={styles.dashboard}>
    <header className={styles.pageHeader}>
      <div><span className={styles.kicker}>FACTURACIÓN ELECTRÓNICA · SIFEN</span><h1>Resumen de facturación</h1><p>Estado de tus comprobantes electrónicos y actividad reciente.</p></div>
      <div className={styles.period}><Activity size={15}/><span>Datos de la base</span></div>
    </header>

    <section className={styles.connectionBanner} aria-label="Estado de integración SIFEN">
      <div className={styles.connectionMark}><ShieldCheck size={20}/></div>
      <div className={styles.connectionText}><b>Flujo de facturación electrónica</b><span>Emisión de DE, recepción de CDC y representación KuDE</span></div>
      <span className={styles.demoLabel}>Datos del motor</span>
    </section>

    <section className={styles.metricGrid} aria-label="Indicadores de facturación">
      <article className={styles.metricCard}><div className={styles.metricTop}><span>Documentos emitidos</span><span className={styles.metricIcon}><FileCheck2 size={17}/></span></div><strong>{documents.length}</strong><small>Últimos {MUESTRA} comprobantes</small></article>
      <article className={styles.metricCard}><div className={styles.metricTop}><span>Total facturado</span><span className={styles.metricIcon}><Activity size={17}/></span></div><strong>Gs. {money(total)}</strong><small>Facturas aprobadas menos notas de crédito</small></article>
      <article className={styles.metricCard}><div className={styles.metricTop}><span>Aprobados por SIFEN</span><span className={styles.metricIcon}><CheckCircle2 size={17}/></span></div><strong>{approved}</strong><small>Documentos aceptados</small></article>
      <article className={styles.metricCard}><div className={styles.metricTop}><span>Con incidencias</span><span className={styles.metricIcon}><FileWarning size={17}/></span></div><strong>{contingencies + rejected}</strong><small><ArrowDownRight size={13}/> {contingencies} en proceso · {rejected} rechazados · {annulled} anulados</small></article>
    </section>

    <div className={styles.chartGrid}>
      <section className={styles.trendPanel} aria-labelledby="billing-trend-title">
        <div className={styles.chartHeader}><div><span className={styles.kicker}>ACTIVIDAD POR FECHA</span><h2 id="billing-trend-title">Evolución de facturación</h2></div><span className={styles.chartCaption}>Gs. · por fecha</span></div>
        <div className={styles.barChart} role="img" aria-label={`Facturación por día: ${trend.map(item => `${item.day} ${money(item.amount)} guaraníes`).join(', ')}`}>
          {trend.map(item => <div className={styles.barColumn} key={item.day}><span className={styles.barValue}>{montoCorto(item.amount)}</span><div className={styles.barTrack}><span className={styles.bar} style={{ height: `${Math.max(8, item.amount / peakAmount * 100)}%` }}/></div><span className={styles.barLabel}>{item.day}</span></div>)}
        </div>
        <div className={styles.chartLegend}><span>Facturación bruta por día</span><b>Máximo: Gs. {money(peakAmount)}</b></div>
      </section>
      <section className={styles.statusPanel} aria-labelledby="billing-status-title">
        <span className={styles.kicker}>RESUMEN DEL PERIODO</span><h2 id="billing-status-title">Estado de documentos</h2>
        <div className={styles.statusSummary}><b>{documents.length}</b><span>de los últimos {MUESTRA} comprobantes</span></div>
        <div className={styles.statusBar} role="img" aria-label={statusItems.map(item => `${item.label}: ${item.count}`).join(', ')}>{statusItems.map(item => <span key={item.kind} className={`${styles.statusSegment} ${styles[item.kind]}`} style={{ width: `${item.percentage}%` }}/>)}</div>
        <ul className={styles.statusList}>{statusItems.map(item => <li key={item.kind}><span className={styles.statusLabel}><i className={`${styles.statusDot} ${styles[item.kind]}`}/>{item.label}</span><b>{item.count} · {item.percentage}%</b></li>)}</ul>
      </section>
    </div>

    <div className={styles.dashboardGrid}>
      <section className={styles.documentsPanel} aria-labelledby="recent-documents-title">
        <div className={styles.panelHeader}><div><span className={styles.kicker}>ACTIVIDAD</span><h2 id="recent-documents-title">Comprobantes recientes</h2></div><button type="button" onClick={onOpenDocuments}>Ver ventas</button></div>
        <p className={styles.demoDisclaimer}>Facturas y notas de crédito del motor SIFEN; la venta de cada una está en «Ventas».</p>
        <div className={styles.tableWrap}><table><thead><tr><th>COMPROBANTE</th><th>CLIENTE</th><th>FECHA</th><th>TOTAL</th><th>ESTADO</th><th>KUDE</th></tr></thead><tbody>{documents.slice(0, 10).map(item => <InvoiceRow key={item.id} document={item}/>)}</tbody></table></div>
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

    <SqlCoderPanel/>
  </div>
}
