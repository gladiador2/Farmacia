'use client'

import { useState, type FormEvent } from 'react'
import { Activity, ArrowDownRight, ArrowUpRight, Bot, CheckCircle2, Clock3, Database, FileCheck2, FileWarning, LockKeyhole, Send, ShieldCheck, Sparkles } from 'lucide-react'
import { money } from '@/lib/pos-data'
import { billingDemoDocuments, billingDemoStatus, billingDemoSummary, billingDemoTrend, billingDemoVat } from '@/lib/billing-demo-data'
import type { SifenDocument } from '@/lib/pos-types'
import styles from './billing-dashboard.module.css'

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
      {suggestions.map(item => <button type="button" key={item} onClick={() => { setQuestion(item); setNotice('') }}>{item}</button>)}
    </div>
    <form className={styles.askForm} onSubmit={submitQuestion}>
      <label className="sr-only" htmlFor="sqlcoder-question">Escribe una consulta sobre tus datos</label>
      <input id="sqlcoder-question" value={question} onChange={event => { setQuestion(event.target.value); setNotice('') }} placeholder="Pregunta sobre tus datos…" maxLength={300}/>
      <button type="submit" disabled={!question.trim()} aria-label="Preparar consulta"><Send size={16}/></button>
    </form>
    {notice && <p className={styles.queryNotice} role="status">{notice}</p>}
    <div className={styles.safetyNote}><LockKeyhole size={15}/><span>Diseño previsto: solo lectura, vistas permitidas y límites de filas. No se ejecutará SQL arbitrario.</span></div>
    <div className={styles.integrationStrip}><Database size={15}/><span>Próximo paso de integración</span><b>Modelo SQLCoder + conexión de datos</b></div>
  </section>
}

function InvoiceRow({ document }: { document: SifenDocument }) {
  const config = {
    approved: { text: 'Aprobado', icon: CheckCircle2, className: styles.approved },
    contingency: { text: 'Contingencia', icon: Clock3, className: styles.contingency },
    rejected: { text: 'Rechazado', icon: FileWarning, className: styles.rejected },
  }[document.state]
  const Icon = config.icon
  return <tr><td><b>{document.number}</b><small>CDC {document.cdc}</small></td><td>{document.customer}<small>RUC {document.ruc}</small></td><td>{document.date}</td><td className={styles.numeric}>Gs. {money(document.total)}</td><td><span className={`${styles.stateBadge} ${config.className}`}><Icon size={13}/>{config.text}</span></td></tr>
}

export function SqlCoderView() {
  return <div className={styles.dashboard}>
    <header className={styles.pageHeader}><div><span className={styles.kicker}>ASISTENTE DE DATOS</span><h1>Consultas con IA</h1><p>Prepara preguntas de negocio para SQLCoder usando lenguaje natural.</p></div><div className={styles.period}><LockKeyhole size={15}/><span>Solo lectura</span></div></header>
    <SqlCoderPanel/>
  </div>
}

export default function BillingDashboard({ onOpenDocuments }: { onOpenDocuments: () => void }) {
  const peakAmount = Math.max(...billingDemoTrend.map(item => item.amount))

  return <div className={styles.dashboard}>
    <header className={styles.pageHeader}>
      <div><span className={styles.kicker}>FACTURACIÓN ELECTRÓNICA · SIFEN</span><h1>Resumen de facturación</h1><p>Estado de tus comprobantes electrónicos y actividad reciente.</p></div>
      <div className={styles.period}><Activity size={15}/><span>Datos de demostración</span></div>
    </header>

    <section className={styles.connectionBanner} aria-label="Estado de integración SIFEN">
      <div className={styles.connectionMark}><ShieldCheck size={20}/></div>
      <div className={styles.connectionText}><b>Flujo de facturación electrónica</b><span>Emisión de DE, recepción de CDC y representación KuDE</span></div>
      <span className={styles.demoLabel}>Vista informativa</span>
    </section>

    <section className={styles.metricGrid} aria-label="Indicadores de facturación">
      <article className={styles.metricCard}><div className={styles.metricTop}><span>Documentos emitidos</span><span className={styles.metricIcon}><FileCheck2 size={17}/></span></div><strong>{billingDemoSummary.documents}</strong><small><ArrowUpRight size={13}/> Ciclo simulado de facturación</small></article>
      <article className={styles.metricCard}><div className={styles.metricTop}><span>Total facturado</span><span className={styles.metricIcon}><Activity size={17}/></span></div><strong>Gs. {money(billingDemoSummary.issuedTotal)}</strong><small>Importe bruto · periodo demo</small></article>
      <article className={styles.metricCard}><div className={styles.metricTop}><span>Aprobados por SIFEN</span><span className={styles.metricIcon}><CheckCircle2 size={17}/></span></div><strong>{billingDemoSummary.approved}</strong><small>Documentos aceptados · demo</small></article>
      <article className={styles.metricCard}><div className={styles.metricTop}><span>Con incidencias</span><span className={styles.metricIcon}><FileWarning size={17}/></span></div><strong>{billingDemoSummary.contingency + billingDemoSummary.rejected}</strong><small><ArrowDownRight size={13}/> {billingDemoSummary.contingency} en contingencia · {billingDemoSummary.rejected} rechazado</small></article>
    </section>

    <div className={styles.chartGrid}>
      <section className={styles.trendPanel} aria-labelledby="billing-trend-title">
        <div className={styles.chartHeader}><div><span className={styles.kicker}>ÚLTIMOS 7 DÍAS</span><h2 id="billing-trend-title">Evolución de facturación</h2></div><span className={styles.chartCaption}>Gs. · valores simulados</span></div>
        <div className={styles.barChart} role="img" aria-label={`Facturación demo por día: ${billingDemoTrend.map(item => `${item.day} ${money(item.amount)} guaraníes`).join(', ')}`}>
          {billingDemoTrend.map(item => <div className={styles.barColumn} key={item.day}><span className={styles.barValue}>{money(item.amount / 1_000_000)} M</span><div className={styles.barTrack}><span className={styles.bar} style={{ height: `${Math.max(8, item.amount / peakAmount * 100)}%` }}/></div><span className={styles.barLabel}>{item.day}</span></div>)}
        </div>
        <div className={styles.chartLegend}><span>Facturación bruta por día</span><b>Máximo: Gs. {money(peakAmount)}</b></div>
      </section>
      <section className={styles.statusPanel} aria-labelledby="billing-status-title">
        <span className={styles.kicker}>RESUMEN DEL PERIODO</span><h2 id="billing-status-title">Estado de documentos</h2>
        <div className={styles.statusSummary}><b>{billingDemoSummary.documents}</b><span>documentos simulados</span></div>
        <div className={styles.statusBar} role="img" aria-label="Distribución demo: 21 aprobados, 2 en contingencia y 1 rechazado">{billingDemoStatus.map(item => <span key={item.kind} className={`${styles.statusSegment} ${styles[item.kind]}`} style={{ width: `${item.percentage}%` }}/>)}</div>
        <ul className={styles.statusList}>{billingDemoStatus.map(item => <li key={item.kind}><span className={styles.statusLabel}><i className={`${styles.statusDot} ${styles[item.kind]}`}/>{item.label}</span><b>{item.count} · {item.percentage}%</b></li>)}</ul>
        <div className={styles.vatBreakdown}>{billingDemoVat.map(item => <div key={item.label}><span>{item.label} · {item.percentage}%</span><b>Gs. {money(item.amount)}</b></div>)}</div>
      </section>
    </div>

    <div className={styles.dashboardGrid}>
      <section className={styles.documentsPanel} aria-labelledby="recent-documents-title">
        <div className={styles.panelHeader}><div><span className={styles.kicker}>ACTIVIDAD</span><h2 id="recent-documents-title">Comprobantes recientes</h2></div><button type="button" onClick={onOpenDocuments}>Ver comprobantes</button></div>
        <p className={styles.demoDisclaimer}>Datos y CDC ficticios para demostración. No representan comprobantes reales ni fueron enviados a SIFEN.</p>
        <div className={styles.tableWrap}><table><thead><tr><th>COMPROBANTE</th><th>CLIENTE</th><th>FECHA</th><th>TOTAL</th><th>ESTADO</th></tr></thead><tbody>{billingDemoDocuments.map(item => <InvoiceRow key={item.id} document={item}/>)}</tbody></table></div>
        <p className={styles.dataFootnote}>Los indicadores, importes, RUC y estados de esta pantalla son ficticios y solo ilustrativos.</p>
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
