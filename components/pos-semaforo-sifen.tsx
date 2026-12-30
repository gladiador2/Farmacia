'use client'

import { useCallback, useEffect, useState } from 'react'
import { ExternalLink, RefreshCw, ShieldAlert } from 'lucide-react'
import { contar, fechaHoraSegundos } from '@/lib/format'
import { ErrorSifen, obtenerConfiguracion, semaforoSifen, type SemaforoSifen } from '@/lib/sifen-api'
import styles from './pos-workspace.module.css'

const URL_DNIT = 'https://semaforo-sifen.dnit.gov.py/semaforo/'

type Servicio = SemaforoSifen['servicios'][number]
type Estado = Servicio['estado']
type Ambiente = Exclude<Servicio['ambiente'], null>

// verde reusa el verde base de .sifenBadge; amarillo → .contingency (ámbar); rojo → .rejected (rojo).
const CLASE: Record<Estado, string> = { verde: '', amarillo: styles.contingency, rojo: styles.rejected, desconocido: styles.contingency }
const ETIQUETA: Record<Estado, string> = { verde: 'Operativo', amarillo: 'Intermitente', rojo: 'Caído', desconocido: 'Sin datos' }
const PESO: Record<Estado, number> = { rojo: 3, amarillo: 2, verde: 1, desconocido: 0 }
const AMBIENTE: Record<Ambiente, string> = { test: 'Pruebas', prod: 'Producción' }

function Badge({ estado }: { estado: Estado }) {
  return <span className={`${styles.sifenBadge} ${CLASE[estado]}`} title={ETIQUETA[estado]}><span className={styles.statusDot} />{ETIQUETA[estado]}</span>
}

/** El peor estado de un grupo de servicios: si alguno está en rojo, el grupo está en rojo. */
function peor(servicios: readonly Servicio[]): Estado {
  return servicios.reduce<Estado>((acc, s) => (PESO[s.estado] > PESO[acc] ? s.estado : acc), 'desconocido')
}

export default function PosSemaforoSifen() {
  const [data, setData] = useState<SemaforoSifen | null>(null)
  // Ambiente en el que factura la farmacia: el estado general se mide sobre ESOS servicios. Si producción está verde,
  // que pruebas esté caído no debe alarmar a quien factura en producción, y a la inversa.
  const [config, setConfig] = useState<{ ambiente: Ambiente; simulado: boolean } | null>(null)
  const [error, setError] = useState<string | null>(null)
  const [cargando, setCargando] = useState(true)

  const cargar = useCallback(() => {
    setCargando(true)
    semaforoSifen()
      .then((d) => { setData(d); setError(null) })
      .catch((e) => setError(e instanceof ErrorSifen ? e.message : 'No se pudo consultar el semáforo de SIFEN.'))
      .finally(() => setCargando(false))
    obtenerConfiguracion().then((c) => setConfig({ ambiente: c.sifen.ambiente, simulado: c.sifen.simulado })).catch(() => {})
  }, [])

  // La DNIT refresca cada 60 s; el servidor cachea 30 s, así que un pedido por minuto alcanza.
  useEffect(() => {
    cargar()
    const t = setInterval(cargar, 60_000)
    return () => clearInterval(t)
  }, [cargar])

  const esMio = (s: Servicio) => config !== null && (s.ambiente === config.ambiente || s.ambiente === null)
  const relevantes = data ? (config ? data.servicios.filter(esMio) : data.servicios) : []
  const general: Estado = error ? 'rojo' : peor(relevantes)
  const consultado = data ? fechaHoraSegundos(data.consultadoEn).slice(11) : '—'
  const subtituloGeneral = error ? 'No se pudo consultar' : !data ? 'Consultando…' : config ? `ambiente de ${AMBIENTE[config.ambiente]}` : contar(data.servicios.length, 'servicio')

  return <div className={styles.contentView}>
    <div className={styles.sectionTitle}>
      <div>
        <span className={styles.eyebrow}>FACTURACIÓN ELECTRÓNICA</span>
        <h1>Estado de SIFEN</h1>
        <p>Disponibilidad de los servicios de la SET/DNIT. Si están en rojo, las facturas pueden demorar o no enviarse en ese momento.</p>
      </div>
      <div className={styles.productRowActions}>
        <button className={styles.secondaryButton} onClick={cargar} disabled={cargando}><RefreshCw size={15} /> {cargando ? 'Actualizando…' : 'Actualizar'}</button>
        <a className={styles.secondaryButton} style={{ textDecoration: 'none' }} href={URL_DNIT} target="_blank" rel="noopener noreferrer"><ExternalLink size={15} /> Ver en la DNIT</a>
      </div>
    </div>

    {config?.simulado
      ? <div className={styles.metricStrip}><div style={{ gridColumn: '1 / -1', borderRight: 0 }}><span>MODO SIMULADO</span><b style={{ fontSize: 13 }}>Las facturas no se envían a la SET</b><small>Una caída de SIFEN no te afecta ahora; el estado de abajo es para cuando factures de verdad.</small></div></div>
      : null}

    <div className={styles.metricStrip}>
      <div><span>ESTADO GENERAL</span><b><Badge estado={general} /></b><small>{subtituloGeneral}</small></div>
      <div><span>ACTUALIZADO EN LA DNIT</span><b>{data?.actualizadoSifen ?? '—'}</b><small>hora de Paraguay</small></div>
      <div><span>CONSULTADO</span><b>{consultado}</b><small>se actualiza cada 60 s</small></div>
    </div>

    {error
      ? <div className={styles.tablePanel}><div className={styles.emptyProducts}><ShieldAlert size={22} /><p><b>{error}</b></p><p>Puede que el sitio de la SET esté caído o sin conexión. Reintentá en unos minutos.</p></div></div>
      : <div className={styles.tablePanel}><div className={styles.tableWrap}><table className={styles.dataTable}>
          <thead><tr><th>Servicio</th><th>Ambiente</th><th>Estado</th><th className={styles.numeric}>Tiempo prom.</th></tr></thead>
          <tbody>
            {(data?.servicios ?? []).map((s) => <tr key={s.nombre}>
              <td><b>{s.servicio}</b>{s.esLote ? <small>envío por lote</small> : null}</td>
              <td>{s.ambiente ? AMBIENTE[s.ambiente] : '—'}{esMio(s) ? <small>el que usás</small> : null}</td>
              <td><Badge estado={s.estado} /></td>
              <td className={styles.numeric}>{s.tiempoPromedioMs !== null ? `${s.tiempoPromedioMs} ms` : '—'}</td>
            </tr>)}
            {data && data.servicios.length === 0 ? <tr><td colSpan={4}>La DNIT no publicó el estado de ningún servicio.</td></tr> : null}
            {!data && !error ? <tr><td colSpan={4}>Cargando…</td></tr> : null}
          </tbody>
        </table></div></div>}

    <div className={styles.catalogFoot}>
      <span>Fuente: semáforo oficial de la DNIT. El estado general mira solo el ambiente en el que facturás.</span>
    </div>
  </div>
}
