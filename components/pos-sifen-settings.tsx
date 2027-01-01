'use client'

import { useCallback, useEffect, useState, type FormEvent, type ReactNode } from 'react'
import { useRouter } from 'next/navigation'
import { ErrorApiPos, llamarApi } from '@/lib/api-cliente'
import { contar, fechaDe, fechaDia } from '@/lib/format'
import {
  activarCertificado, textoFaltante, cambiarAjusteEmision, cambiarAjusteSifen, cambiarCscTimbrado, cambiarEmisor, cargarCertificado, catalogoSifen,
  crearEstablecimiento, crearNumeracion, crearPunto, crearTimbrado, editarEstablecimiento, editarNumeracion, editarPunto, editarTimbrado, ErrorSifen,
  huecosNumeracion, obtenerConfiguracion, saludSifen, semaforoSifen,
  type AjusteEmisionSifen, type ConfiguracionCompleta, type ElementoCatalogo, type HuecosNumeracion, type SaludSistema, type SemaforoSifen,
} from '@/lib/sifen-api'
import { unaSola } from '@/lib/sucursales/alcance'
import { leerArchivoBase64 } from './archivo-base64'
import { useSesion } from './pos-sesion-provider'
import tablas from './pos-caja.module.css'
import styles from './pos-workspace.module.css'

type Pestana = 'general' | 'empresa' | 'timbrados' | 'certificado'
const PESTANAS: Array<[Pestana, string]> = [['general', 'General'], ['empresa', 'Empresa'], ['timbrados', 'Timbrados y numeración'], ['certificado', 'Certificado']]

/** Acá se administran los establecimientos: van todos, no solo el de la sucursal en la que se está. */
const TODOS = { establecimiento: 'todos' }

interface Fallo { mensaje: string; detalles: Array<{ ruta: string; mensaje: string }> }

function falloDe(e: unknown): Fallo {
  if (e instanceof ErrorSifen) return { mensaje: e.message, detalles: e.detalles }
  if (e instanceof ErrorApiPos) return { mensaje: e.message, detalles: [] }
  return { mensaje: 'No se pudo completar la operación.', detalles: [] }
}

/** En columnas y con el marco de los campos. */
const FORMULARIO = `${styles.formGrid} ${styles.productForm}`

function Seccion({ titulo, children }: { titulo: string; children: ReactNode }) {
  return <section className={styles.personalizeSection}><div className={styles.personalizeHeading}><div><h2>{titulo}</h2></div></div>{children}</section>
}

export default function PosSifenSettings() {
  const { tiene, usuario } = useSesion()
  const router = useRouter()
  const configura = tiene('facturacion_electronica.configurar')
  const editar = configura && usuario.alcance.todas
  const [pestana, setPestana] = useState<Pestana>('general')
  const [config, setConfig] = useState<ConfiguracionCompleta | null>(null)
  const [fallo, setFallo] = useState<Fallo | null>(null)
  const [aviso, setAviso] = useState('')
  const [ocupado, setOcupado] = useState(false)

  const recargar = useCallback(async () => {
    try { setConfig(await obtenerConfiguracion(TODOS)) } catch (e) { setFallo(falloDe(e)) }
  }, [])
  useEffect(() => { void recargar() }, [recargar])

  async function hacer(accion: () => Promise<ConfiguracionCompleta | void>, ok: string) {
    setOcupado(true)
    setFallo(null)
    setAviso('')
    try {
      const r = await accion()
      if (r) setConfig(r)
      else await recargar()
      setAviso(ok)
      router.refresh() // el encabezado: nombre, RUC y estado de SIFEN
      return true
    } catch (e) {
      setFallo(falloDe(e))
      return false
    } finally {
      setOcupado(false)
    }
  }

  return <div className={styles.contentView}>
    <div className={styles.sectionTitle}><div><span className={styles.eyebrow}>FACTURA ELECTRÓNICA</span><h1>Parámetros de SIFEN</h1>
      <p>{config ? <>Ambiente <b>{config.sifen.ambiente === 'prod' ? 'producción' : 'pruebas'}</b>{config.sifen.simulado ? ' · simulado' : ''} · envío {config.sifen.modoEnvio}</> : 'Cargando…'}</p></div></div>
    {config && config.faltantes.length > 0 && <div className={styles.moduleNotice} role="status"><b>Falta para emitir:</b><ul>{config.faltantes.map((f) => <li key={f}>{textoFaltante(f)}</li>)}</ul></div>}
    {config && config.faltantes.length === 0 && <p className={styles.moduleNotice} role="status">Todo listo para emitir en este ambiente.</p>}
    {aviso && <p className={styles.moduleNotice} role="status">{aviso}</p>}
    {fallo && <div className={styles.logoError} role="alert">{fallo.mensaje}{fallo.detalles.length > 0 && <ul>{fallo.detalles.map((d, i) => <li key={i}><b>{d.ruta}</b>: {d.mensaje}</li>)}</ul>}</div>}
    {!editar && <p className={styles.personalizeHint}>Solo lectura: {configura ? 'es la configuración de toda la empresa y la cambia quien ve todas las sucursales.' : 'para editar hace falta el permiso «facturacion_electronica.configurar».'}</p>}
    <div className={styles.categoryRow} role="tablist">{PESTANAS.map(([id, etiqueta]) => <button key={id} role="tab" aria-selected={pestana === id} className={pestana === id ? styles.categoryActive : ''} onClick={() => setPestana(id)}>{etiqueta}</button>)}</div>
    {/* Sin `minWidth: 0` un fieldset no se achica por debajo de sus tablas, y en el celular ensancha la página. */}
    {config && <fieldset disabled={!editar || ocupado} style={{ minWidth: 0, border: 0, padding: 0, margin: 0 }}>
      {pestana === 'general' && <General config={config} hacer={hacer}/>}
      {pestana === 'empresa' && <Empresa config={config} hacer={hacer}/>}
      {pestana === 'timbrados' && <Timbrados config={config} hacer={hacer}/>}
      {pestana === 'certificado' && <Certificado config={config} hacer={hacer}/>}
    </fieldset>}
  </div>
}

type Hacer = (accion: () => Promise<ConfiguracionCompleta | void>, ok: string) => Promise<boolean>

function General({ config, hacer }: { config: ConfiguracionCompleta; hacer: Hacer }) {
  const { usuario } = useSesion()
  const [ambiente, setAmbiente] = useState(config.sifen.ambiente)
  const [modoEnvio, setModoEnvio] = useState(config.sifen.modoEnvio)
  const [emision, setEmision] = useState<AjusteEmisionSifen>(config.emision)
  const [emitirFactura, setEmitirFactura] = useState<boolean | null>(null)
  /** undefined: todavía no contestó; null: no se pudo saber. */
  const [salud, setSalud] = useState<SaludSistema | null | undefined>(undefined)
  const [semaforo, setSemaforo] = useState<SemaforoSifen | null>(null)
  useEffect(() => {
    llamarApi<Record<string, unknown>>('GET', '/api/ajustes').then((a) => setEmitirFactura(a['ventas.emitirFactura'] !== false)).catch(() => setEmitirFactura(null))
    saludSifen().then(setSalud).catch(() => setSalud(null))
    semaforoSifen().then(setSemaforo).catch(() => setSemaforo(null))
  }, [])
  const num = (k: keyof AjusteEmisionSifen) => (e: { target: { value: string } }) => setEmision({ ...emision, [k]: Number(e.target.value) })
  return <>
    <Seccion titulo="Ambiente y envío">
      <form className={FORMULARIO} onSubmit={(e: FormEvent) => {
        e.preventDefault()
        const prod = ambiente === 'prod' && config.sifen.ambiente !== 'prod'
        if (prod && !window.confirm('¿Pasar a PRODUCCIÓN? Las facturas tendrán validez fiscal.')) return
        void hacer(() => cambiarAjusteSifen({ ambiente, modoEnvio, ...(prod ? { confirmarProduccion: true as const } : {}) }), 'Ambiente guardado')
      }}>
        <label>Ambiente<select value={ambiente} onChange={(e) => setAmbiente(e.target.value === 'prod' ? 'prod' : 'test')}><option value="test">Pruebas</option><option value="prod">Producción</option></select></label>
        <label>Modo de envío<select value={modoEnvio} onChange={(e) => setModoEnvio(e.target.value === 'lote' ? 'lote' : 'sincrono')}><option value="sincrono">Sincrónico</option><option value="lote">Por lotes</option></select></label>
        <div className={styles.formActions}><button className={styles.primarySmall} type="submit">Guardar</button></div>
      </form>
    </Seccion>
    <Seccion titulo="Emisión por defecto">
      {!unaSola(usuario.alcance) && <p className={styles.personalizeHint}>El establecimiento y el punto valen para lo que se emite a mano: en la venta, cada sucursal factura con el suyo.</p>}
      <form className={FORMULARIO} onSubmit={(e) => { e.preventDefault(); void hacer(() => cambiarAjusteEmision(emision), 'Emisión guardada') }}>
        <label>Establecimiento<select value={emision.establecimientoPorDefecto} onChange={(e) => setEmision({ ...emision, establecimientoPorDefecto: e.target.value })}>{config.establecimientos.map((x) => <option key={x.codigo} value={x.codigo}>{x.codigo} · {x.denominacion ?? x.direccion}</option>)}{!config.establecimientos.some((x) => x.codigo === emision.establecimientoPorDefecto) && <option value={emision.establecimientoPorDefecto}>{emision.establecimientoPorDefecto}</option>}</select></label>
        <label>Punto de expedición<input value={emision.puntoPorDefecto} pattern="\d{3}" onChange={(e) => setEmision({ ...emision, puntoPorDefecto: e.target.value })}/></label>
        <label>Tipo de transacción<input type="number" min={1} max={13} value={emision.tipoTransaccion} onChange={num('tipoTransaccion')}/></label>
        <label>Presencia<input type="number" min={1} max={9} value={emision.presencia} onChange={num('presencia')}/></label>
        <label>Unidad de medida por defecto<input type="number" value={emision.unidadMedidaPorDefecto} onChange={num('unidadMedidaPorDefecto')}/></label>
        <label>Plazo de crédito por defecto<input value={emision.plazoCreditoPorDefecto} onChange={(e) => setEmision({ ...emision, plazoCreditoPorDefecto: e.target.value })}/></label>
        <label>Espera máxima del veredicto (s)<input type="number" min={0} max={60} value={emision.esperaMaximaSegundos} onChange={num('esperaMaximaSegundos')}/></label>
        <label className={styles.switchLabel}><input type="checkbox" checked={emision.redondeoSedeco} onChange={(e) => setEmision({ ...emision, redondeoSedeco: e.target.checked })}/> Redondeo SEDECO: el total baja al múltiplo de 50 Gs., en la factura y en lo que se cobra</label>
        <div className={styles.formActions}><button className={styles.primarySmall} type="submit">Guardar</button></div>
      </form>
    </Seccion>
    <Seccion titulo="Venta">
      <label className={styles.switchLabel}><input type="checkbox" checked={emitirFactura === true} disabled={emitirFactura === null}
        onChange={(e) => { const v = e.target.checked; void hacer(async () => { await llamarApi('PUT', '/api/ajustes', { 'ventas.emitirFactura': v }); setEmitirFactura(v) }, v ? 'Las ventas emiten factura electrónica' : 'Las ventas emiten comprobante interno') }}/>
        Emitir factura electrónica al cobrar (apagado: comprobante interno «SIN VALOR FISCAL»)</label>
    </Seccion>
    <Seccion titulo="Salud del sistema">
      {salud ? <ul className={styles.moduleFeatures}>
        <li>Estado: <b>{salud.estado}</b>{salud.simulado ? ' (simulado)' : ''}</li>
        <li>Cola: {contar(salud.cola.trabajadores, 'trabajador')} · {contar(salud.cola.pendientes, 'pendiente')} · {salud.cola.enError} con error</li>
        <li>Certificado: {!salud.certificado.configurado ? 'sin cargar' : salud.certificado.diasRestantes === null ? 'cargado' : `${contar(salud.certificado.diasRestantes, 'día')} de vigencia`}</li>
        {salud.advertencias.map((a) => <li key={a}>{a}</li>)}
      </ul> : <p>{salud === undefined ? 'Cargando…' : 'No disponible.'}</p>}
      {semaforo && <ul className={styles.moduleFeatures}>{semaforo.servicios.map((s) => <li key={s.nombre}>{s.nombre}: <b>{s.estado}</b>{s.tiempoPromedioMs !== null ? ` · ${s.tiempoPromedioMs} ms` : ''}</li>)}</ul>}
    </Seccion>
  </>
}

/** En el celular, lo que no entra va abajo del código: el botón queda a la vista. */
const TABLA = `${styles.dataTable} ${tablas.compacta}`, ABAJO = `${tablas.detalle} ${tablas.enAngosta}`

/** Con un establecimiento o un punto inactivo no se factura: desactivarlo se pregunta. */
function BotonActivo({ cual, activo, onCambiar }: { cual: string; activo: boolean; onCambiar: () => void }) {
  return <button type="button" className={styles.rowAction} aria-label={`${activo ? 'Desactivar' : 'Activar'} el ${cual}`} onClick={() => {
    if (!activo || window.confirm(`¿Desactivar el ${cual}? Con él no se va a poder facturar hasta que se active de nuevo.`)) onCambiar()
  }}>{activo ? 'Desactivar' : 'Activar'}</button>
}

function Empresa({ config, hacer }: { config: ConfiguracionCompleta; hacer: Hacer }) {
  const e0 = config.emisor
  const [emisor, setEmisor] = useState({ ruc: e0?.ruc ?? '', razonSocial: e0?.razonSocial ?? '', nombreFantasia: e0?.nombreFantasia ?? '', tipoContribuyente: e0?.tipoContribuyente ?? 2, tipoRegimen: e0?.tipoRegimen ?? null })
  const [actividades, setActividades] = useState(config.actividades.map((a) => `${a.codigo} | ${a.descripcion}`).join('\n'))
  const [est, setEst] = useState({ codigo: '', denominacion: '', direccion: '', numeroCasa: 0, ciudad: 0, telefono: '', email: '' })
  const [ciudades, setCiudades] = useState<ElementoCatalogo[]>([])
  const [q, setQ] = useState('')
  const [punto, setPunto] = useState({ establecimiento: config.establecimientos[0]?.codigo ?? '', codigo: '', descripcion: '' })
  return <>
    <Seccion titulo="Emisor">
      <form className={FORMULARIO} onSubmit={(e) => {
        e.preventDefault()
        const acts = actividades.split('\n').map((l) => l.split('|').map((x) => x.trim())).filter(([c]) => c).map(([codigo, descripcion]) => ({ codigo: codigo ?? '', descripcion: descripcion ?? '' }))
        void hacer(() => cambiarEmisor({ ...emisor, nombreFantasia: emisor.nombreFantasia || null, actividades: acts }), 'Emisor guardado')
      }}>
        <label>RUC (con DV)<input required value={emisor.ruc} onChange={(e) => setEmisor({ ...emisor, ruc: e.target.value })} placeholder="80000000-0"/></label>
        <label>Razón social<input required value={emisor.razonSocial} onChange={(e) => setEmisor({ ...emisor, razonSocial: e.target.value })}/></label>
        <label>Nombre de fantasía<input value={emisor.nombreFantasia} onChange={(e) => setEmisor({ ...emisor, nombreFantasia: e.target.value })}/></label>
        <label>Tipo de contribuyente<select value={emisor.tipoContribuyente} onChange={(e) => setEmisor({ ...emisor, tipoContribuyente: e.target.value === '1' ? 1 : 2 })}><option value={1}>Persona física</option><option value={2}>Persona jurídica</option></select></label>
        <label>Actividades económicas (una por renglón: código | descripción)<textarea rows={3} value={actividades} onChange={(e) => setActividades(e.target.value)} placeholder="47721 | Comercio al por menor de productos farmacéuticos"/></label>
        <div className={styles.formActions}><button className={styles.primarySmall} type="submit">Guardar emisor</button></div>
      </form>
    </Seccion>
    <Seccion titulo="Establecimientos">
      <div className={`${styles.tableWrap} ${tablas.lista}`}><table className={TABLA}><thead><tr><th>ESTABLECIMIENTO</th><th className={tablas.enAncha}>DIRECCIÓN</th><th>ESTADO</th><th></th></tr></thead>
        <tbody>{config.establecimientos.map(({ codigo, denominacion, direccion, numeroCasa, complementoDireccion1, complementoDireccion2, ciudad, ciudadDescripcion, telefono, email, activo, puntos }) => {
          const calle = `${direccion} ${numeroCasa}`, ciudadYPuntos = `${ciudadDescripcion}${puntos.length === 0 ? ' · sin punto de expedición' : ''}`
          return <tr key={codigo}>
            <td><b>{codigo}</b>{denominacion && <small>{denominacion}</small>}<span className={ABAJO}>{calle} · {ciudadYPuntos}</span></td>
            <td className={tablas.enAncha}>{calle}<span className={tablas.detalle}>{ciudadYPuntos}</span></td>
            <td>{activo ? 'activo' : 'inactivo'}</td>
            <td><BotonActivo cual={`establecimiento ${codigo}`} activo={activo} onCambiar={() => void hacer(
              () => editarEstablecimiento(codigo, { denominacion, direccion, numeroCasa, complementoDireccion1, complementoDireccion2, ciudad, telefono, email, activo: !activo }),
              `Establecimiento ${codigo} ${activo ? 'desactivado' : 'activado'}`)}/></td>
          </tr>
        })}</tbody></table></div>
      <form className={FORMULARIO} onSubmit={(e) => { e.preventDefault(); void hacer(() => crearEstablecimiento({ ...est, denominacion: est.denominacion || null }), `Establecimiento ${est.codigo} creado`) }}>
        <label>Código<input required pattern="\d{3}" value={est.codigo} onChange={(e) => setEst({ ...est, codigo: e.target.value })} placeholder="001"/></label>
        <label>Denominación<input value={est.denominacion} maxLength={30} onChange={(e) => setEst({ ...est, denominacion: e.target.value })}/></label>
        <label>Dirección<input required value={est.direccion} onChange={(e) => setEst({ ...est, direccion: e.target.value })}/></label>
        <label>N° de casa<input type="number" min={0} value={est.numeroCasa} onChange={(e) => setEst({ ...est, numeroCasa: Number(e.target.value) })}/></label>
        <label>Buscar ciudad<input value={q} onChange={(e) => setQ(e.target.value)} onBlur={() => { if (q.trim().length >= 3) catalogoSifen('ciudades', q.trim()).then(setCiudades).catch(() => setCiudades([])) }} placeholder="asuncion"/></label>
        <label>Ciudad<select required value={est.ciudad || ''} onChange={(e) => setEst({ ...est, ciudad: Number(e.target.value) })}><option value="">Elegir…</option>{ciudades.map((c) => <option key={String(c.codigo)} value={String(c.codigo)}>{c.descripcion}</option>)}</select></label>
        <label>Teléfono<input required minLength={6} maxLength={15} value={est.telefono} onChange={(e) => setEst({ ...est, telefono: e.target.value })}/></label>
        <label>Correo<input required type="email" value={est.email} onChange={(e) => setEst({ ...est, email: e.target.value })}/></label>
        <div className={styles.formActions}><button className={styles.primarySmall} type="submit">Agregar establecimiento</button></div>
      </form>
    </Seccion>
    <Seccion titulo="Puntos de expedición">
      <div className={`${styles.tableWrap} ${tablas.lista}`}><table className={TABLA}><thead><tr><th>PUNTO</th><th className={tablas.enAncha}>DESCRIPCIÓN</th><th>ESTADO</th><th></th></tr></thead>
        <tbody>{config.establecimientos.flatMap((e) => e.puntos.map(({ codigo, descripcion, activo }) => ({ codigo, descripcion, activo, de: e.codigo, cual: `${e.codigo}-${codigo}` }))).map(({ codigo, descripcion, activo, de, cual }) => <tr key={cual}>
          <td><b>{cual}</b>{descripcion && <span className={ABAJO}>{descripcion}</span>}</td>
          <td className={tablas.enAncha}>{descripcion ?? '—'}</td>
          <td>{activo ? 'activo' : 'inactivo'}</td>
          <td><BotonActivo cual={`punto ${cual}`} activo={activo} onCambiar={() => void hacer(() => editarPunto(de, codigo, { descripcion, activo: !activo }), `Punto ${cual} ${activo ? 'desactivado' : 'activado'}`)}/></td></tr>)}</tbody></table></div>
      <form className={FORMULARIO} onSubmit={(e) => { e.preventDefault(); void hacer(() => crearPunto(punto.establecimiento, { codigo: punto.codigo, descripcion: punto.descripcion || null }), `Punto ${punto.codigo} creado`) }}>
        <label>Establecimiento<select value={punto.establecimiento} onChange={(e) => setPunto({ ...punto, establecimiento: e.target.value })}>{config.establecimientos.map((x) => <option key={x.codigo} value={x.codigo}>{x.codigo}</option>)}</select></label>
        <label>Código<input required pattern="\d{3}" value={punto.codigo} onChange={(e) => setPunto({ ...punto, codigo: e.target.value })} placeholder="001"/></label>
        <label>Descripción<input value={punto.descripcion} onChange={(e) => setPunto({ ...punto, descripcion: e.target.value })} placeholder="Caja 1"/></label>
        <div className={styles.formActions}><button className={styles.primarySmall} type="submit" disabled={config.establecimientos.length === 0}>Agregar punto</button></div>
      </form>
    </Seccion>
  </>
}

function Timbrados({ config, hacer }: { config: ConfiguracionCompleta; hacer: Hacer }) {
  const [t, setT] = useState({ numero: config.timbradoPruebas.numero ?? '', fechaInicio: '', fechaFin: '', ambiente: config.sifen.ambiente, observacion: '' })
  const [n, setN] = useState({ timbradoId: config.timbrados[0]?.id ?? 0, tipoDocumento: 1 as 1 | 5, establecimiento: config.emision.establecimientoPorDefecto, punto: config.emision.puntoPorDefecto, ultimoNumero: '' })
  const [csc, setCsc] = useState<Record<number, { idCsc: string; csc: string }>>({})
  const [huecos, setHuecos] = useState<HuecosNumeracion[] | null>(null)
  return <>
    <Seccion titulo="Timbrados">
      {config.sifen.ambiente === 'test' && config.timbradoPruebas.numero && <p className={styles.personalizeHint}>En pruebas, el timbrado es el RUC sin DV: <b>{config.timbradoPruebas.numero}</b>; el CSC genérico ({config.timbradoPruebas.idCsc}) no hace falta cargarlo.</p>}
      <div className={styles.tableWrap}><table className={styles.dataTable}><thead><tr><th>NÚMERO</th><th>AMBIENTE</th><th>VIGENCIA</th><th>CSC</th><th></th></tr></thead>
        <tbody>{config.timbrados.map((x) => <tr key={x.id}><td><b>{x.numero}</b>{x.observacion && <small>{x.observacion}</small>}</td><td>{x.ambiente}</td><td>{fechaDia(x.fechaInicio)} → {x.fechaFin ? fechaDia(x.fechaFin) : 'sin fin'}{x.activo ? '' : ' (inactivo)'}</td>
          <td>{x.cscConfigurado ? `id ${x.idCsc}` : 'sin CSC'}{x.ambiente === 'prod' && <span> <input aria-label="Id CSC" size={4} value={csc[x.id]?.idCsc ?? ''} onChange={(e) => setCsc({ ...csc, [x.id]: { idCsc: e.target.value, csc: csc[x.id]?.csc ?? '' } })} placeholder="0001"/><input aria-label="CSC" type="password" size={12} value={csc[x.id]?.csc ?? ''} onChange={(e) => setCsc({ ...csc, [x.id]: { idCsc: csc[x.id]?.idCsc ?? '', csc: e.target.value } })} placeholder="CSC"/><button type="button" className={styles.rowAction} onClick={() => { const v = csc[x.id]; if (v) void hacer(() => cambiarCscTimbrado(x.id, v), 'CSC guardado').then((ok) => { if (ok) setCsc({ ...csc, [x.id]: { idCsc: '', csc: '' } }) }) }}>Guardar CSC</button></span>}</td>
          <td><button type="button" className={styles.rowAction} onClick={() => void hacer(() => editarTimbrado(x.id, { fechaInicio: x.fechaInicio, fechaFin: x.fechaFin, activo: !x.activo, observacion: x.observacion }), x.activo ? 'Timbrado desactivado' : 'Timbrado activado')}>{x.activo ? 'Desactivar' : 'Activar'}</button></td></tr>)}</tbody></table></div>
      <form className={FORMULARIO} onSubmit={(e) => { e.preventDefault(); void hacer(() => crearTimbrado({ numero: t.numero, fechaInicio: t.fechaInicio, fechaFin: t.fechaFin || null, ambiente: t.ambiente, observacion: t.observacion || null }), 'Timbrado creado') }}>
        <label>Número (8 dígitos)<input required pattern="\d{8}" value={t.numero} onChange={(e) => setT({ ...t, numero: e.target.value })}/></label>
        <label>Inicio de vigencia<input required type="date" value={t.fechaInicio} onChange={(e) => setT({ ...t, fechaInicio: e.target.value })}/></label>
        <label>Fin de vigencia<input type="date" value={t.fechaFin} onChange={(e) => setT({ ...t, fechaFin: e.target.value })}/></label>
        <label>Ambiente<select value={t.ambiente} onChange={(e) => setT({ ...t, ambiente: e.target.value === 'prod' ? 'prod' : 'test' })}><option value="test">Pruebas</option><option value="prod">Producción</option></select></label>
        <label>Observación<input value={t.observacion} onChange={(e) => setT({ ...t, observacion: e.target.value })}/></label>
        <div className={styles.formActions}><button className={styles.primarySmall} type="submit">Agregar timbrado</button></div>
      </form>
    </Seccion>
    <Seccion titulo="Numeraciones">
      <div className={styles.tableWrap}><table className={styles.dataTable}><thead><tr><th>DOCUMENTO</th><th>TIMBRADO</th><th>PRÓXIMO</th><th>ESTADO</th><th></th></tr></thead>
        <tbody>{config.numeraciones.map((x) => <tr key={x.id}><td>{x.tipoDocumentoNombre}</td><td>{x.timbradoNumero} ({x.ambiente})</td><td><b>{x.proximoNumero}</b></td><td>{x.activo ? (x.vigente ? 'vigente' : 'fuera de vigencia') : 'inactiva'}</td>
          <td><button type="button" className={styles.rowAction} onClick={() => void hacer(() => editarNumeracion(x.id, { activo: !x.activo }), x.activo ? 'Numeración desactivada' : 'Numeración activada')}>{x.activo ? 'Desactivar' : 'Activar'}</button></td></tr>)}</tbody></table></div>
      <form className={FORMULARIO} onSubmit={(e) => { e.preventDefault(); void hacer(() => crearNumeracion({ timbradoId: n.timbradoId, tipoDocumento: n.tipoDocumento, establecimiento: n.establecimiento, punto: n.punto, ...(n.ultimoNumero ? { ultimoNumero: Number(n.ultimoNumero) } : {}) }), 'Numeración creada') }}>
        <label>Timbrado<select value={n.timbradoId} onChange={(e) => setN({ ...n, timbradoId: Number(e.target.value) })}>{config.timbrados.map((x) => <option key={x.id} value={x.id}>{x.numero} ({x.ambiente})</option>)}</select></label>
        <label>Documento<select value={n.tipoDocumento} onChange={(e) => setN({ ...n, tipoDocumento: e.target.value === '5' ? 5 : 1 })}><option value={1}>Factura</option><option value={5}>Nota de crédito</option></select></label>
        <label>Establecimiento<input required pattern="\d{3}" value={n.establecimiento} onChange={(e) => setN({ ...n, establecimiento: e.target.value })}/></label>
        <label>Punto<input required pattern="\d{3}" value={n.punto} onChange={(e) => setN({ ...n, punto: e.target.value })}/></label>
        <label>Último número usado (si continúa una existente)<input type="number" min={0} value={n.ultimoNumero} onChange={(e) => setN({ ...n, ultimoNumero: e.target.value })}/></label>
        <div className={styles.formActions}><button className={styles.primarySmall} type="submit" disabled={config.timbrados.length === 0}>Agregar numeración</button></div>
      </form>
    </Seccion>
    <Seccion titulo="Huecos de numeración">
      <button type="button" className={styles.secondaryButton} onClick={() => void hacer(async () => { setHuecos(await huecosNumeracion(TODOS)) }, 'Huecos actualizados')}>Revisar huecos</button>
      {huecos && (huecos.length === 0 ? <p>Sin numeraciones.</p> : <ul className={styles.moduleFeatures}>{huecos.map((h) => <li key={h.numeracion.id}>{h.numeracion.tipoDocumentoNombre} {h.numeracion.establecimiento}-{h.numeracion.punto}: {h.sinDocumento.length === 0 && h.rechazados.length === 0 ? 'sin huecos' : `sin documento: ${h.sinDocumento.join(', ') || '—'}${h.truncado ? '…' : ''} · rechazados: ${h.rechazados.map((r) => r.numero).join(', ') || '—'}`}</li>)}</ul>)}
    </Seccion>
  </>
}

function Certificado({ config, hacer }: { config: ConfiguracionCompleta; hacer: Hacer }) {
  const [archivo, setArchivo] = useState<File | null>(null)
  const [clave, setClave] = useState('')
  return <>
    <Seccion titulo="Certificados de firma">
      <div className={styles.tableWrap}><table className={styles.dataTable}><thead><tr><th>ARCHIVO</th><th>TITULAR</th><th>VIGENCIA</th><th>ESTADO</th><th></th></tr></thead>
        <tbody>{config.certificados.map((c) => <tr key={c.id}><td><b>{c.nombreArchivo}</b><small>{c.numeroSerie ?? ''}</small></td><td>{c.titular ?? '—'}<small>{c.rucTitular ?? ''}{c.coincideConEmisor === false ? ' · NO coincide con el emisor' : ''}</small></td>
          <td>{fechaDe(c.validoDesde)} → {fechaDe(c.validoHasta)}<small>{contar(c.diasRestantes, 'día')}</small></td><td>{c.activo ? <b>activo</b> : 'inactivo'}</td>
          <td>{!c.activo && <button type="button" className={styles.rowAction} onClick={() => void hacer(() => activarCertificado(c.id), 'Certificado activado')}>Activar</button>}</td></tr>)}</tbody></table>
        {config.certificados.length === 0 && <p className={styles.noProducts}>No hay certificados cargados.</p>}</div>
      <form className={FORMULARIO} onSubmit={(e) => {
        e.preventDefault()
        if (!archivo) return
        void hacer(async () => {
          const r = await cargarCertificado({ nombreArchivo: archivo.name, archivoBase64: await leerArchivoBase64(archivo), clave, activar: true })
          setClave('')
          return r
        }, 'Certificado cargado y activado')
      }}>
        <label>Archivo .p12<input required type="file" accept=".p12,.pfx,application/x-pkcs12" onChange={(e) => setArchivo(e.target.files?.[0] ?? null)}/></label>
        <label>Clave del certificado<input required type="password" autoComplete="off" value={clave} onChange={(e) => setClave(e.target.value)}/></label>
        <div className={styles.formActions}><button className={styles.primarySmall} type="submit">Cargar y activar</button></div>
      </form>
      <p className={styles.personalizeHint}>La clave se guarda cifrada en el servidor y nunca se vuelve a mostrar.</p>
    </Seccion>
  </>
}
