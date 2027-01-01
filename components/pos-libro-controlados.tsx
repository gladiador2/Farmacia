'use client'

import { useEffect, useRef, useState } from 'react'
import { Download, ShieldCheck, ShieldAlert } from 'lucide-react'
import { ErrorApiPos, llamarApi } from '@/lib/api-cliente'
import { TEXTO_CONDICION } from '@/lib/farmacia/condiciones'
import type { ArticuloControlado, LibroPeriodo, VerificacionLibro } from '@/lib/farmacia/libro'
import { contar, fechaDia, fechaHoraSegundos } from '@/lib/format'
import { hoyParaguay } from '@/lib/pos/fechas'
import { unaSola } from '@/lib/sucursales/alcance'
import { FiltroSucursal, useFiltroSucursal } from './pos-filtro-sucursal'
import { useSesion } from './pos-sesion-provider'
import deFiltro from './pos-filtro-sucursal.module.css'
import styles from './pos-workspace.module.css'

const conParentesis = (a: string | null, b: string | null) => (a === null ? '' : b ? `${a} (${b})` : a)

/** Libro de medicamentos controlados (SPEC 6.4, T50): consulta por período, exportar CSV y verificar la integridad. */
export default function PosLibroControlados() {
  const hoy = hoyParaguay()
  const [articulos, setArticulos] = useState<ArticuloControlado[] | null>(null)
  const [articuloId, setArticuloId] = useState<number | null>(null)
  const [desde, setDesde] = useState(`${hoy.slice(0, 8)}01`)
  const [hasta, setHasta] = useState(hoy)
  const [libro, setLibro] = useState<LibroPeriodo | null>(null)
  const [cargando, setCargando] = useState(true)
  const [error, setError] = useState<string | null>(null)
  const [verificacion, setVerificacion] = useState<VerificacionLibro | null>(null)
  const [verificando, setVerificando] = useState(false)
  const { usuario: { alcance } } = useSesion()
  const filtro = useFiltroSucursal()
  const { parametro } = filtro
  const pedida = useRef(0)

  useEffect(() => {
    let vivo = true
    const p = new URLSearchParams()
    if (parametro) p.set('sucursal', parametro)
    if (articuloId !== null) {
      p.set('articuloId', String(articuloId))
      if (desde) p.set('desde', desde)
      if (hasta) p.set('hasta', hasta)
    }
    setCargando(true)
    llamarApi<{ articulos: ArticuloControlado[]; libro: LibroPeriodo | null }>('GET', `/api/farmacia/libro?${p.toString()}`)
      .then((r) => {
        if (!vivo) return
        setArticulos(r.articulos)
        setLibro(r.libro)
        setError(null)
        if (articuloId === null && r.articulos.length > 0) setArticuloId(r.articulos[0].id)
      })
      .catch((e: unknown) => { if (vivo) { setLibro(null); setError(e instanceof ErrorApiPos ? e.message : 'No se pudo cargar el libro.') } })
      .finally(() => { if (vivo) setCargando(false) })
    return () => { vivo = false }
  }, [parametro, articuloId, desde, hasta])

  // Lo que se verificó era de otro artículo o de otra sucursal; lo que todavía se está verificando, también.
  useEffect(() => {
    pedida.current++
    setVerificacion(null)
  }, [parametro, articuloId])

  /** El mismo artículo en la otra, para comparar. Uno que ya no es controlado puede no tener libro ahí. */
  function alCambiarDeSucursal() {
    setLibro(null)
    if (!articulos?.find((a) => a.id === articuloId)?.esControlado) setArticuloId(null)
  }

  async function verificar(todos: boolean) {
    const esta = ++pedida.current
    const p = new URLSearchParams()
    if (parametro) p.set('sucursal', parametro)
    if (!todos && articuloId !== null) p.set('articuloId', String(articuloId))
    setVerificando(true)
    try {
      const r = await llamarApi<VerificacionLibro>('GET', `/api/farmacia/libro/verificar?${p.toString()}`)
      if (esta === pedida.current) setVerificacion(r)
    } catch (e) {
      if (esta === pedida.current) setError(e instanceof ErrorApiPos ? e.message : 'No se pudo verificar el libro.')
    } finally {
      setVerificando(false)
    }
  }

  // Un enlace no lleva la sucursal de la pestaña: la dice el libro que está en pantalla.
  const exportar = libro ? `/api/farmacia/libro/exportar?${new URLSearchParams({ articuloId: String(libro.articulo.id), desde: libro.desde, hasta: libro.hasta, sucursal: String(libro.sucursal.id) }).toString()}` : null

  const sinArticulos = articulos ? 'No hay artículos controlados' : error ? 'No se pudieron cargar' : 'Cargando…'

  return <div className={styles.contentView}>
    <div className={styles.sectionTitle}>
      <div><span className={styles.eyebrow}>FARMACIA · AUDITORÍA</span><h1>Libro de controlados</h1><p>Entradas y salidas de psicotrópicos y estupefacientes, con receta, paciente y cadena de integridad.</p></div>
      <div className={styles.productRowActions}>
        <button className={styles.secondaryButton} onClick={() => void verificar(true)} disabled={verificando}><ShieldCheck size={15}/> Verificar todo</button>
        {exportar ? <a className={styles.primarySmall} href={exportar} download><Download size={15}/> Exportar CSV</a> : <button className={styles.primarySmall} disabled><Download size={15}/> Exportar CSV</button>}
      </div>
    </div>

    <div className={styles.tablePanel}>
      <div className={styles.tableToolbar}>
        <FiltroSucursal filtro={filtro} onCambio={alCambiarDeSucursal} deAUna/>
        <label className={styles.cardSelectLabel}><span>Artículo</span>
          <select value={articuloId ?? ''} onChange={(e) => setArticuloId(e.target.value ? Number(e.target.value) : null)} disabled={!articulos?.length}>
            {!articulos?.length && <option value="">{sinArticulos}</option>}
            {articulos?.map((a) => <option key={a.id} value={a.id}>{a.nombre} · {a.sku}{a.esControlado ? '' : ' (ya no es controlado)'}</option>)}
          </select>
        </label>
        <div className={deFiltro.grupo}>
          <label className={styles.cardSelectLabel}><span>Desde</span><input type="date" value={desde} max={hasta || undefined} onChange={(e) => setDesde(e.target.value)}/></label>
          <label className={styles.cardSelectLabel}><span>Hasta</span><input type="date" value={hasta} min={desde || undefined} onChange={(e) => setHasta(e.target.value)}/></label>
        </div>
        <button className={styles.secondaryButton} onClick={() => void verificar(false)} disabled={verificando || articuloId === null}><ShieldCheck size={15}/> {verificando ? 'Verificando…' : 'Verificar este artículo'}</button>
      </div>

      {error && <p className={styles.logoError} role="alert">{error}</p>}

      {verificacion && <div className={styles.moduleNotice} role="status">
        {verificacion.integro
          ? <p><ShieldCheck size={15}/> Libro{unaSola(alcance) ? '' : ` de «${alcance.sucursales.find((s) => s.id === filtro.elegida)?.nombre}»`} íntegro: {contar(verificacion.articulosVerificados, 'artículo verificado', 'artículos verificados')}, sin folios faltantes ni alterados y con saldos que coinciden con el stock.</p>
          : <>
            <p className={styles.logoError}><ShieldAlert size={15}/> {verificacion.problemas.length === 1 ? 'Se encontró' : 'Se encontraron'} {contar(verificacion.problemas.length, 'problema')} en {contar(verificacion.articulosVerificados, 'artículo verificado', 'artículos verificados')}. Avisá al regente: el libro no debe corregirse a mano.</p>
            <ul>{verificacion.problemas.map((p, n) => <li key={n}><b>{p.articulo}</b>{p.folio !== null ? ` · folio ${p.folio}` : ''}: {p.problema}</li>)}</ul>
          </>}
      </div>}

      {libro && <div className={styles.moduleFeatures}>
        <span>{TEXTO_CONDICION[libro.articulo.condicionVenta]} · unidad: {libro.articulo.unidadBase}</span>
        <span>Saldo inicial: <b>{libro.saldoInicial}</b></span>
        <span>Entradas: <b>{libro.entradas}</b></span>
        <span>Salidas: <b>{libro.salidas}</b></span>
        <span>Saldo final: <b>{libro.saldoFinal}</b></span>
      </div>}

      <div className={styles.tableWrap}><table className={styles.dataTable}>
        <thead><tr><th>FOLIO</th><th>FECHA</th><th>TIPO</th><th>LOTE</th><th className={styles.numeric}>ENTRADA</th><th className={styles.numeric}>SALIDA</th><th className={styles.numeric}>SALDO</th><th>RECETA</th><th>PRESCRIPTOR</th><th>PACIENTE</th><th>USUARIO</th></tr></thead>
        <tbody>
          {libro?.renglones.map((r) => <tr key={r.folio}>
            <td><b>{r.folio}</b></td>
            <td>{fechaHoraSegundos(r.fecha)}</td>
            <td>{r.tipoEtiqueta}{r.ventaId ? <small>venta N° {r.ventaId}</small> : null}{r.observacion ? <small>{r.observacion}</small> : null}</td>
            <td>{r.numeroLote}{r.vencimiento ? <small>vto. {fechaDia(r.vencimiento)}</small> : null}<small>saldo lote {r.saldoLote}</small></td>
            <td className={styles.numeric}>{r.entrada || ''}</td>
            <td className={styles.numeric}>{r.salida || ''}</td>
            <td className={styles.numeric}><b>{r.saldoArticulo}</b></td>
            <td>{r.recetaNumero ?? ''}</td>
            <td>{conParentesis(r.prescriptorNombre, r.prescriptorRegistro)}</td>
            <td>{conParentesis(r.pacienteNombre, r.pacienteDocumento)}</td>
            <td>{r.usuario}{r.autorizadoPor ? <small>autorizó {r.autorizadoPor}</small> : null}<small title={r.hash}>hash {r.hash.slice(0, 12)}…</small></td>
          </tr>)}
          {!cargando && libro && libro.renglones.length === 0 && <tr><td colSpan={11} className={styles.noProducts}>Sin movimientos en el período. El saldo se mantiene en {libro.saldoFinal}.</td></tr>}
          {cargando && <tr><td colSpan={11} className={styles.noProducts}>Cargando…</td></tr>}
        </tbody>
      </table></div>
      <p className={styles.paymentNote}>Datos de salud: solo para quienes auditan el libro. El CSV abre en Excel (separado por «;») y su exportación queda en la bitácora.</p>
    </div>
  </div>
}
