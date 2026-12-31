'use client'

import { useEffect, useState } from 'react'
import { Eye } from 'lucide-react'
import { ErrorApiPos, llamarApi } from '@/lib/api-cliente'
import type { Listado } from '@/lib/catalogo/articulos'
import { fechaHora, money } from '@/lib/format'
import type { ArqueoResumen } from '@/lib/pos-types'
import PosArqueoDetalle, { ResultadoArqueo } from './pos-arqueo'
import { useCaja } from './pos-caja-provider'
import PosPaginas from './pos-paginas'
import propio from './pos-caja.module.css'
import styles from './pos-workspace.module.css'

const COLUMNAS = 7
const numero = `${styles.numeric} ${propio.enAncha}`

/** Los arqueos cerrados, el último primero. Quien no puede ver los de todos ve los que abrió o cerró. */
export default function PosArqueosAnteriores() {
  const { cajas } = useCaja()
  const [cajaId, setCajaId] = useState('')
  const [desde, setDesde] = useState('')
  const [hasta, setHasta] = useState('')
  const [conDiferencia, setConDiferencia] = useState(false)
  const [pagina, setPagina] = useState(1)
  const [listado, setListado] = useState<Listado<ArqueoResumen> | null>(null)
  const [cargando, setCargando] = useState(true)
  const [error, setError] = useState<string | null>(null)
  const [visto, setVisto] = useState<number | null>(null)

  useEffect(() => {
    let vivo = true
    const p = new URLSearchParams({ pagina: String(pagina) })
    if (cajaId) p.set('cajaId', cajaId)
    if (desde) p.set('desde', desde)
    if (hasta) p.set('hasta', hasta)
    if (conDiferencia) p.set('diferencia', '1')
    setCargando(true)
    llamarApi<Listado<ArqueoResumen>>('GET', `/api/arqueos?${p.toString()}`)
      .then((r) => { if (vivo) { setListado(r); setError(null) } })
      .catch((e: unknown) => { if (vivo) setError(e instanceof ErrorApiPos ? e.message : 'No se pudieron cargar los arqueos.') })
      .finally(() => { if (vivo) setCargando(false) })
    return () => { vivo = false }
  }, [cajaId, desde, hasta, conDiferencia, pagina])

  const filtrar = (cambiar: () => void) => { cambiar(); setPagina(1) }
  return <div className={styles.tablePanel}>
    <div className={styles.tableToolbar}>
      <div className={propio.filtrosArqueo}>
        {cajas.length > 1 && <label className={styles.cardSelectLabel}><span>Caja</span><select value={cajaId} onChange={(e) => filtrar(() => setCajaId(e.target.value))}><option value="">Todas</option>{cajas.map((k) => <option key={k.id} value={k.id}>{k.nombre}</option>)}</select></label>}
        <label className={styles.cardSelectLabel}><span>Desde</span><input type="date" value={desde} max={hasta || undefined} onChange={(e) => filtrar(() => setDesde(e.target.value))}/></label>
        <label className={styles.cardSelectLabel}><span>Hasta</span><input type="date" value={hasta} min={desde || undefined} onChange={(e) => filtrar(() => setHasta(e.target.value))}/></label>
      </div>
      <label className={styles.checkLabel}><input type="checkbox" checked={conDiferencia} onChange={(e) => filtrar(() => setConDiferencia(e.target.checked))}/> Solo los que no coincidieron</label>
    </div>
    {error && <p className={styles.logoError} role="alert">{error}</p>}
    <div className={`${styles.tableWrap} ${propio.lista}`}><table className={`${styles.dataTable} ${propio.compacta}`} aria-label="Arqueos anteriores">
      <thead><tr><th>ARQUEO</th><th className={propio.enAncha}>ABIERTA</th><th className={propio.enAncha}>CERRADA</th><th className={numero}>TIENE QUE HABER</th><th className={numero}>CONTADO</th><th>RESULTADO</th><th></th></tr></thead>
      <tbody>
        {listado?.items.map((a) => <tr key={a.id}>
          <td><b>N° {a.id}</b><small>{a.caja}</small><span className={`${propio.detalle} ${propio.enAngosta}`}>{a.cerradoEn && fechaHora(a.cerradoEn)} · {a.cerradoPor}</span></td>
          <td className={propio.enAncha}>{fechaHora(a.abiertoEn)}<small>{a.abiertoPor}</small></td>
          <td className={propio.enAncha}>{a.cerradoEn && fechaHora(a.cerradoEn)}<small>{a.cerradoPor}</small></td>
          <td className={numero}>Gs. {money(a.esperado ?? 0)}</td>
          <td className={numero}>Gs. {money(a.contado ?? 0)}</td>
          <td><ResultadoArqueo diferencias={a.diferencias}/></td>
          <td><button type="button" className={styles.rowAction} onClick={() => setVisto(a.id)} aria-label={`Ver el arqueo ${a.id}`} title="Ver el arqueo"><Eye size={16}/></button></td>
        </tr>)}
        {!cargando && !error && listado?.items.length === 0 && <tr><td colSpan={COLUMNAS} className={styles.noProducts}>No hay arqueos cerrados con estos filtros.</td></tr>}
      </tbody>
    </table></div>
    <PosPaginas listado={listado} uno="arqueo" pagina={pagina} cargando={cargando} onCambiar={setPagina}/>
    {visto !== null && <PosArqueoDetalle id={visto} onCerrar={() => setVisto(null)}/>}
  </div>
}
