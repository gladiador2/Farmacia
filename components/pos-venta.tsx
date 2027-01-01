'use client'

import { useCallback, useEffect, useMemo, useRef, useState, type KeyboardEvent as EventoTeclado, type MouseEvent as EventoMouse, type ReactNode } from 'react'
import { AlertTriangle, Barcode, Check, CreditCard, RefreshCw, FileText, Minus, Plus, Printer, Search, ShieldCheck, ShoppingBag, Snowflake, X } from 'lucide-react'
import { contar, money } from '@/lib/format'
import { ErrorApiPos, llamarApi, respondio } from '@/lib/api-cliente'
import type { AutorizacionCreada, ContextoAutorizacion, PermisoAutorizable } from '@/lib/auth/autorizaciones'
import type { Listado } from '@/lib/catalogo/articulos'
import type { ResultadoBusqueda } from '@/lib/catalogo/busqueda'
import { CODIGO_BARRAS } from '@/lib/catalogo/codigo-barras'
import type { ConfigTicket } from '@/lib/comprobantes/plantillas'
import type { Renglon } from '@/lib/comprobantes/ticket'
import { textoIva } from '@/lib/comprobantes/impuestos'
import { NOMBRE_PAGO } from '@/lib/comprobantes/ticket'
import { TEXTO_CONDICION } from '@/lib/farmacia/condiciones'
import type { ContextoFefo } from '@/lib/farmacia/fefo'
import type { AvisoReceta } from '@/lib/farmacia/recetas-usadas'
import { hoyParaguay } from '@/lib/pos/fechas'
import { uuidNuevo } from '@/lib/pos/uuid'
import type { ArticuloCatalogo, PosMode, ResultadoVenta } from '@/lib/pos-types'
import { enCual, textoSoloMira } from '@/lib/sucursales/alcance'
import {
  agregarPresentacion, aplicarDescuento, aplicarLote, articulosConReceta, cambiarCantidad, elegirLote, factorDe, itemsPedido, liquidacionCarrito, ponerCantidad,
  descuentoListaLinea, descuentoMaximo, descuentosCarrito, precioListaLinea, presentacionDe, presentacionesEnVenta, refrescarArticulos, totalCarrito, totalLinea,
} from '@/lib/ventas/carrito'
import type { LineaCarrito, ResultadoCarrito } from '@/lib/ventas/carrito'
import { reponerCarrito } from '@/lib/ventas/carrito-guardado'
import type { AutorizacionVenta, CarritoGuardado } from '@/lib/ventas/carrito-guardado'
import { clienteDelCobro } from '@/lib/ventas/cliente-cobro'
import type { ClienteCobro, DatosCliente } from '@/lib/ventas/cliente-cobro'
import type { PedidoVentaEntrada, RecetaPedido } from '@/lib/ventas/esquemas'
import { pagosDelCobro } from '@/lib/ventas/pagos-cobro'
import type { MedioPago, OtroPago } from '@/lib/ventas/pagos-cobro'
import { redondeoDe } from '@/lib/ventas/redondeo'
import PosAutorizacionDialog from './pos-autorizacion-dialog'
import { AvisoCaja, CajaDeLaTerminal } from './pos-caja-aviso'
import { useCaja } from './pos-caja-provider'
import PosLoteCombobox from './pos-lote-combobox'
import PosModoVenta from './pos-modo-venta'
import PosRecetaDialog from './pos-receta-dialog'
import PosRevisar from './pos-revisar'
import { useSesion } from './pos-sesion-provider'
import { AvisoSucursal, irASucursal } from './pos-sucursal'
import PosTicketPreview from './pos-ticket-preview'
import { GrillaProductos, GrillaVenta } from './pos-venta-clasica'
import { useEscape } from './usar-escape'
import { guardarVenta, leerVenta } from './venta-guardada'
import estilos from './pos-venta.module.css'
import estilosClasica from './pos-venta-clasica.module.css'
import styles from './pos-workspace.module.css'

interface AjustesVenta {
  diasBloqueo: number
  umbrales: readonly [number, number, number]
  recetaValidezDias: number
  impresionFactura: 'kude_pdf' | 'ticket'
  descuentoMaximo: number
  redondeo: boolean
}

const AJUSTES_POR_DEFECTO: AjustesVenta = { diasBloqueo: 0, umbrales: [90, 60, 30], recetaValidezDias: 30, impresionFactura: 'kude_pdf', descuentoMaximo: 10, redondeo: true }
const ESPERA_BUSQUEDA_MS = 250
/** El servidor acepta diez pagos por venta: el principal y nueve más. */
const MAXIMO_OTROS_PAGOS = 9

const MEDIOS: { valor: MedioPago; texto: string }[] = [
  { valor: 'efectivo', texto: 'Efectivo' }, { valor: 'tarjeta_debito', texto: 'Débito' }, { valor: 'tarjeta_credito', texto: 'Crédito' }, { valor: 'transferencia', texto: 'Transferencia / QR' },
]

type PedidoAutorizacion = { permiso: PermisoAutorizable; contexto: ContextoAutorizacion; detalle: string; recetaUsada?: AvisoReceta; alAutorizar: (a: AutorizacionCreada) => void }

function aAjustes(a: Record<string, unknown>): AjustesVenta {
  const u = a['farmacia.alertasVencimientoDias']
  return {
    diasBloqueo: Number(a['farmacia.bloqueoVentaDiasAntesVencimiento'] ?? 0),
    umbrales: Array.isArray(u) && u.length === 3 ? [Number(u[0]), Number(u[1]), Number(u[2])] : AJUSTES_POR_DEFECTO.umbrales,
    recetaValidezDias: Number(a['farmacia.recetaValidezDias'] ?? 30),
    impresionFactura: a['comprobantes.impresionFactura'] === 'ticket' ? 'ticket' : 'kude_pdf',
    descuentoMaximo: Number(a['ventas.descuentoMaximoPorcentaje'] ?? 10),
    redondeo: a['emision.redondeoSedeco'] !== false,
  }
}

/** Listo para escribir o para el lector: lo que venga reemplaza lo que había. */
function esperarLector(buscador: HTMLInputElement | null) {
  buscador?.focus()
  buscador?.select()
}

function TarjetaArticulo({ articulo, onAgregar }: { articulo: ArticuloCatalogo; onAgregar: (presentacionId: number) => void }) {
  const presentaciones = presentacionesEnVenta(articulo)
  const principios = articulo.principios.map((p) => [p.nombre, p.concentracion].filter(Boolean).join(' ')).join(' + ')
  return <article className={`${styles.productCard} ${styles[articulo.color] ?? ''}`}>
    <div className={styles.productVisual}>
      <span>{articulo.icono}</span>
      <div className={styles.productTags}>
        <small>{articulo.categoria}</small>
        {articulo.saldoVendible <= articulo.stockMinimo && <div className={styles.stockWarning}><AlertTriangle size={12}/> {contar(articulo.saldoVendible, articulo.unidadBase)}</div>}
      </div>
    </div>
    <div className={styles.productInfo}>
      <strong>{articulo.nombreComercial}</strong>
      <span className={styles.productMeta}>{articulo.sku}{articulo.laboratorio ? ` · ${articulo.laboratorio}` : ''}</span>
      {(principios || articulo.condicionVenta !== 'venta_libre') && <span className={styles.pharmacyMeta}>{principios}{articulo.condicionVenta !== 'venta_libre' ? ` · ${TEXTO_CONDICION[articulo.condicionVenta]}` : ''}</span>}
      {articulo.requiereCadenaFrio && <span className={styles.pharmacyMeta}><Snowflake size={12}/> Cadena de frío</span>}
      <div className={styles.productBottom}><span>{contar(articulo.saldoVendible, articulo.unidadBase)} {articulo.saldoVendible === 1 ? 'vendible' : 'vendibles'}</span><span className={`${styles.vatBadge} ${articulo.ivaTasa === 10 ? styles.vat10 : articulo.ivaTasa === 5 ? styles.vat5 : styles.vat0}`}>{textoIva(articulo)}</span></div>
      {presentaciones.map((p) => <button key={p.id} type="button" className={styles.addProductButton} disabled={articulo.saldoVendible < p.factor} onClick={() => onAgregar(p.id)} aria-label={`Agregar ${articulo.nombreComercial} ${p.nombre}`}>
        <Plus size={15}/>
        <span className={styles.addNombre}>{p.nombre}</span>
        <span className={styles.addPrecio}>{p.precioLista ? <s title="Precio de lista (caja)">{money(p.precioLista)}</s> : null}Gs. {money(p.precio)}</span>
      </button>)}
    </div>
  </article>
}

function RecetaUsada({ aviso, children }: { aviso: AvisoReceta; children?: ReactNode }) {
  return <PosRevisar titulo={`La receta N° ${aviso.receta} ya se usó`} avisos={aviso.usos}>{children}</PosRevisar>
}

function ResultadoModal({ resultado, impresion, onCerrar }: { resultado: ResultadoVenta; impresion: 'kude_pdf' | 'ticket'; onCerrar: () => void }) {
  const [ticket, setTicket] = useState<{ renglones: Renglon[]; config: ConfigTicket } | null>(null)
  const [error, setError] = useState<string | null>(null)
  useEscape(onCerrar)
  const id = resultado.venta.id
  const conKude = resultado.documento !== null && impresion === 'kude_pdf' && resultado.documento.estado !== 'rechazado'
  useEffect(() => {
    if (conKude) return
    llamarApi<{ renglones: Renglon[]; config: ConfigTicket }>('GET', `/api/ventas/${id}/ticket`).then(setTicket).catch((e: unknown) => setError(e instanceof ErrorApiPos ? e.message : 'No se pudo armar el ticket.'))
  }, [id, conKude])
  const doc = resultado.documento
  return <div className={styles.modalBackdrop} role="presentation">
    <section className={styles.kudeModal} role="dialog" aria-modal="true" aria-labelledby="resultado-titulo">
      <div className={styles.modalHeading}><div><span className={styles.eyebrow}>VENTA N° {id}{resultado.yaExistia ? ' · YA REGISTRADA' : ''}</span><h2 id="resultado-titulo">{doc ? `Factura ${doc.numero}` : 'Comprobante interno'}</h2></div><button onClick={onCerrar} aria-label="Cerrar"><X size={19}/></button></div>
      {resultado.yaExistia && <p className={styles.paymentNote}>Este cobro ya estaba registrado: no se cobró otra vez. Si es otra venta igual, cargala de nuevo.</p>}
      {doc && <p className={styles.paymentNote}><ShieldCheck size={14}/> SIFEN: {doc.estadoEtiqueta}{doc.mensajeRespuesta ? ` · ${doc.mensajeRespuesta}` : ''}</p>}
      {resultado.advertencias.map((a) => <p key={a} className={styles.paymentNote}>{a}</p>)}
      {error && <p className={styles.logoError} role="alert">{error}</p>}
      {conKude
        ? <iframe title={`KuDE de la venta ${id}`} src={`/api/ventas/${id}/kude`} style={{ width: '100%', height: 'calc(var(--alto-ventana) * 0.6)', border: 0 }}/>
        : ticket && <div style={{ display: 'flex', justifyContent: 'center', maxHeight: 'calc(var(--alto-ventana) * 0.6)', overflow: 'auto' }}><PosTicketPreview renglones={ticket.renglones} anchoPapel={ticket.config.anchoPapel}/></div>}
      <div className={styles.modalActions}>
        <button className={styles.secondaryButton} onClick={onCerrar}>Nueva venta</button>
        {conKude ? <a className={styles.primarySmall} href={`/api/ventas/${id}/kude`} target="_blank" rel="noreferrer"><Printer size={15}/> Abrir KuDE</a>
          : <button className={styles.primarySmall} onClick={() => window.print()}><Printer size={15}/> Imprimir ticket</button>}
      </div>
    </section>
  </div>
}

/** Pantalla de venta (SPEC 5.3, T44–T45): catálogo del esquema pos, carrito con un lote por línea y cobro real. Es la misma
 *  venta en los dos modos: Táctil la dibuja con tarjetas y Clásico con grillas (pos-venta-clasica.tsx). */
export default function PosVenta({ mode, onMode }: { mode: PosMode; onMode: (mode: PosMode) => void }) {
  const { usuario, tiene, sucursal, cambiarSucursal, eligiendoSucursal } = useSesion()
  const { caja, varias: variasCajas, recargar: recargarCajas, conCaja, porLaCaja, pidiendo: pidiendoCaja } = useCaja()
  const [ajustes, setAjustes] = useState<AjustesVenta>(AJUSTES_POR_DEFECTO)
  const [ajustesLeidos, setAjustesLeidos] = useState(false)
  const [query, setQuery] = useState('')
  const [articulos, setArticulos] = useState<ArticuloCatalogo[]>([])
  // Cuántos hay en total: la lista muestra solo los primeros.
  const [encontrados, setEncontrados] = useState(0)
  const [cargando, setCargando] = useState(true)
  const [errorCatalogo, setErrorCatalogo] = useState<string | null>(null)
  const [lineas, setLineas] = useState<LineaCarrito[]>([])
  const [aviso, setAviso] = useState<{ texto: string; bien: boolean } | null>(null)
  // La venta que había antes de recargar la página: undefined hasta leerla; null cuando ya está en el carrito (o no había).
  const [porRecuperar, setPorRecuperar] = useState<CarritoGuardado | null | undefined>(undefined)
  const [errorRecuperar, setErrorRecuperar] = useState(false)
  // Quedó en otra sucursal: acá no se repone, porque los lotes y la caja son de allá. Se vuelve a ella o se descarta.
  const quedoEnOtra = porRecuperar && porRecuperar.sucursalId !== sucursal.id ? porRecuperar : null
  const [cobroAbierto, setCobroAbierto] = useState(false)
  // La clave del cobro no cambia con el carrito: si se pierde la respuesta puede que la venta ya esté registrada, y con la
  // misma clave el servidor dice cuál es en lugar de cobrar otra.
  const [idempotencia, setIdempotencia] = useState(uuidNuevo)
  // Se mandó un cobro con esa clave y no se sabe si entró: solo entonces la clave tiene que sobrevivir a una recarga.
  const [sinRespuesta, setSinRespuesta] = useState(false)
  const [autorizaciones, setAutorizaciones] = useState<AutorizacionVenta[]>([])
  const [receta, setReceta] = useState<RecetaPedido | null>(null)
  const [recetaAbierta, setRecetaAbierta] = useState(false)
  // La receta de un controlado ya se usó: quien puede dispensar la acepta en el cobro; si vende otro, firma el regente.
  const [porAceptar, setPorAceptar] = useState<AvisoReceta | null>(null)
  const [recetaAceptada, setRecetaAceptada] = useState<string | null>(null)
  const [pedidoAutorizacion, setPedidoAutorizacion] = useState<PedidoAutorizacion | null>(null)
  const [medio, setMedio] = useState<MedioPago>('efectivo')
  const [entregado, setEntregado] = useState('')
  const [otrosPagos, setOtrosPagos] = useState<OtroPago[]>([])
  const [cliente, setCliente] = useState<DatosCliente>({ tipo: 'ci', documento: '', nombre: '' })
  const [cobrando, setCobrando] = useState(false)
  const [errorCobro, setErrorCobro] = useState<string | null>(null)
  const [resultado, setResultado] = useState<ResultadoVenta | null>(null)
  const entrada = useRef<HTMLInputElement>(null)
  const carrito = useRef<HTMLElement>(null)
  const [verCarrito, setVerCarrito] = useState(false)
  const clasico = mode === 'keyboard'
  const hayDialogo = cobroAbierto || recetaAbierta || pedidoAutorizacion !== null || resultado !== null || pidiendoCaja || eligiendoSucursal

  const ctx: ContextoFefo = useMemo(() => ({ hoy: hoyParaguay(), diasBloqueo: ajustes.diasBloqueo }), [ajustes.diasBloqueo])
  const suma = totalCarrito(lineas)
  const redondeo = redondeoDe(suma, ajustes.redondeo)
  const total = suma - redondeo
  const descuentos = descuentosCarrito(lineas)
  const liquidacion = liquidacionCarrito(lineas)
  const conReceta = articulosConReceta(lineas)
  const controlados = [...new Set(lineas.filter((l) => l.articulo.esControlado).map((l) => l.articulo.id))]

  /** `bien`: salió como se pidió. Lo demás es algo para mirar y lleva otro icono y otro color. */
  const avisar = useCallback((texto: string, bien = false) => {
    const nuevo = { texto, bien }
    setAviso(nuevo)
    window.setTimeout(() => setAviso((actual) => (actual === nuevo ? null : actual)), 4500)
  }, [])

  const traerAjustes = useCallback(() => llamarApi<Record<string, unknown>>('GET', '/api/ajustes').then((a) => setAjustes(aAjustes(a))).catch(() => {}), [])
  useEffect(() => { void traerAjustes().finally(() => setAjustesLeidos(true)) }, [traerAjustes])
  useEffect(() => { void recargarCajas() }, [recargarCajas])

  // Recargar la página (F5) no pierde la venta. Si había un cobro sin respuesta vuelve también su clave: el servidor
  // reconoce la venta en lugar de cobrarla otra vez.
  useEffect(() => {
    const guardada = leerVenta(usuario.id)
    if (guardada && guardada.sucursalId !== sucursal.id) {
      setPorRecuperar(guardada.lineas.length > 0 || guardada.idempotencia ? guardada : null)
      return
    }
    if (guardada?.idempotencia) {
      setIdempotencia(guardada.idempotencia)
      setSinRespuesta(true)
    }
    if (guardada) setAutorizaciones(guardada.autorizaciones)
    setPorRecuperar(guardada && guardada.lineas.length > 0 ? guardada : null)
  }, [usuario.id, sucursal.id])

  useEffect(() => {
    if (!porRecuperar || quedoEnOtra || !ajustesLeidos || errorRecuperar) return
    let vivo = true
    const ids = [...new Set(porRecuperar.lineas.map((l) => l.articuloId))]
    Promise.all(ids.map((id) => llamarApi<ArticuloCatalogo>('GET', `/api/articulos/${id}`).catch((e: unknown) => {
      if (e instanceof ErrorApiPos && e.status === 404) return null
      throw e
    })))
      .then((articulos) => {
        if (!vivo) return
        const r = reponerCarrito(porRecuperar, articulos.filter((a): a is ArticuloCatalogo => a !== null), ctx)
        setLineas(r.lineas)
        setPorRecuperar(null)
        if (r.perdidas > 0) avisar(`${contar(r.perdidas, 'línea')} de la venta ya no se ${r.perdidas === 1 ? 'puede' : 'pueden'} vender: ${r.perdidas === 1 ? 'se quitó' : 'se quitaron'}`)
      })
      .catch(() => { if (vivo) setErrorRecuperar(true) })
    return () => { vivo = false }
  }, [porRecuperar, quedoEnOtra, ajustesLeidos, errorRecuperar, ctx, avisar])

  useEffect(() => {
    if (porRecuperar === null) guardarVenta(usuario.id, sucursal.id, { idempotencia: sinRespuesta ? idempotencia : null, lineas, autorizaciones })
  }, [porRecuperar, usuario.id, sucursal.id, idempotencia, sinRespuesta, lineas, autorizaciones])

  // Catálogo: sin texto, la primera página; con texto, la búsqueda rápida (código de barras o nombre/principio).
  useEffect(() => {
    let vivo = true
    const q = query.trim()
    const t = window.setTimeout(() => {
      setCargando(true)
      const pedido = q.length >= 2
        ? llamarApi<ResultadoBusqueda>('GET', `/api/articulos/buscar?q=${encodeURIComponent(q)}`).then((r) => ({ items: r.articulos, total: r.total }))
        : llamarApi<Listado<ArticuloCatalogo>>('GET', '/api/articulos?pagina=1')
      pedido
        .then((r) => { if (vivo) { setArticulos(r.items); setEncontrados(r.total); setErrorCatalogo(null) } })
        .catch((e: unknown) => { if (vivo) setErrorCatalogo(e instanceof ErrorApiPos ? e.message : 'No se pudo cargar el catálogo.') })
        .finally(() => { if (vivo) setCargando(false) })
    }, ESPERA_BUSQUEDA_MS)
    return () => { vivo = false; window.clearTimeout(t) }
  }, [query])

  // En Clásico el buscador espera siempre al lector: al entrar, al cerrarse cada diálogo y, si el foco quedó en algo que no es un
  // campo (un botón de la barra, el lote), con la primera tecla. Si no, el Enter del lector volvería a apretar ese botón.
  useEffect(() => {
    if (!clasico || hayDialogo) return
    esperarLector(entrada.current)
    const tecla = (e: KeyboardEvent) => {
      if ((e.target as Element).closest('input, textarea')) return
      if (e.key.length === 1 && e.key !== ' ' && !e.ctrlKey && !e.altKey && !e.metaKey) esperarLector(entrada.current)
    }
    window.addEventListener('keydown', tecla)
    return () => window.removeEventListener('keydown', tecla)
  }, [clasico, hayDialogo])

  // En el celular la lista está arriba del carrito: si llega después de bajar hasta él, lo corre fuera de la pantalla.
  // Por eso, mientras carga, el pedido de verlo sigue en pie y se baja otra vez cuando está completa.
  useEffect(() => {
    if (!verCarrito) return
    carrito.current?.scrollIntoView({ block: 'end' })
    if (!cargando) setVerCarrito(false)
  }, [verCarrito, cargando])

  const agregar = useCallback((articulo: ArticuloCatalogo, presentacionId: number) => {
    if (porRecuperar) return avisar('Primero hay que recuperar o descartar la venta que estaba en curso')
    setLineas((actuales) => {
      const r = agregarPresentacion(actuales, articulo, presentacionId, ctx)
      if (r.aviso) avisar(r.aviso)
      return r.lineas
    })
  }, [ctx, avisar, porRecuperar])

  /** Enter en el buscador: un código de barras agrega la presentación escaneada con su lote FEFO. Solo si coincide entero:
      con un nombre, Enter no agrega nada (los resultados ya están a la vista). */
  async function alEnter(e: EventoTeclado<HTMLInputElement>) {
    if (e.key !== 'Enter') return
    const q = query.trim()
    if (!CODIGO_BARRAS.test(q)) return
    e.preventDefault()
    try {
      const r = await llamarApi<ResultadoBusqueda>('GET', `/api/articulos/buscar?q=${encodeURIComponent(q)}`)
      if (r.coincidencia) {
        agregar(r.coincidencia.articulo, r.coincidencia.presentacionId)
        setQuery('')
      } else if (/^\d+$/.test(q)) avisar(`Ningún producto tiene el código ${q}`)
    } catch (err) { avisar(err instanceof ErrorApiPos ? err.message : 'No se pudo buscar el código.') }
  }

  function aplicar(r: ResultadoCarrito) {
    setLineas(r.lineas)
    if (r.aviso) avisar(r.aviso)
  }

  const cantidad = (idLinea: string, delta: number) => aplicar(cambiarCantidad(lineas, idLinea, delta, ctx))
  const quitar = (idLinea: string) => setLineas((actuales) => actuales.filter((l) => l.idLinea !== idLinea))

  function descuento(linea: LineaCarrito) {
    const maximo = descuentoMaximo(linea, ajustes.descuentoMaximo)
    const extra = descuentoListaLinea(linea) > 0 ? ' extra, además del de lista,' : ''
    const texto = window.prompt(`Descuento${extra} por unidad en Gs. para ${linea.articulo.nombreComercial} (máximo ${ajustes.descuentoMaximo} % del precio de venta: Gs. ${money(maximo)}). 0 para quitarlo:`, String(linea.descuento ?? 0))
    if (texto === null) return
    aplicar(aplicarDescuento(lineas, linea.idLinea, Number(texto.replace(/\./g, '').trim()), ajustes.descuentoMaximo))
  }

  function cambiarLote(linea: LineaCarrito, loteId: number) {
    const r = elegirLote(lineas, linea.idLinea, loteId, ctx)
    if (r.tipo === 'no_alcanza') return avisar(r.aviso)
    if (r.tipo === 'aplicado') return setLineas(r.lineas)
    const numero = linea.articulo.lotes.find((l) => l.id === loteId)?.numero ?? ''
    const motivo = window.prompt(`El lote ${numero} no es el que vence primero. Motivo del cambio de lote (5 a 200 caracteres):`)?.trim()
    if (!motivo) return
    if (motivo.length < 5 || motivo.length > 200) return avisar('El motivo debe tener de 5 a 200 caracteres')
    const cambio = { loteSugeridoId: r.loteSugeridoId, motivo }
    if (tiene('ventas.cambiar_lote')) return setLineas((actuales) => aplicarLote(actuales, linea.idLinea, loteId, cambio))
    setPedidoAutorizacion({
      permiso: 'ventas.cambiar_lote',
      contexto: { lotes: [{ articuloId: linea.articulo.id, loteId }], motivo },
      detalle: `${linea.articulo.nombreComercial}: vender el lote ${numero} en lugar del que vence primero.`,
      alAutorizar: (a) => {
        setAutorizaciones((x) => [...x, { id: a.id, permiso: 'ventas.cambiar_lote', articuloIds: [linea.articulo.id] }])
        setLineas((actuales) => aplicarLote(actuales, linea.idLinea, loteId, { ...cambio, autorizacion: a.id }))
        avisar(`Cambio de lote autorizado por ${a.autorizadoPor}`, true)
      },
    })
  }

  const abrirCobro = useCallback(() => {
    if (lineas.length === 0) return
    if (!sucursal.propia) return avisar(textoSoloMira(sucursal))
    if (lineas.some((l) => l.revisar)) return avisar('Revisá las líneas marcadas antes de cobrar')
    conCaja(() => {
      setEntregado(String(total))
      setOtrosPagos([])
      setErrorCobro(null)
      setPorAceptar(null)
      setCobroAbierto(true)
    })
  }, [lineas, total, avisar, conCaja, sucursal])

  useEffect(() => {
    const tecla = (e: KeyboardEvent) => {
      if (e.key === 'F8' && lineas.length && !hayDialogo) { e.preventDefault(); abrirCobro() }
    }
    window.addEventListener('keydown', tecla)
    return () => window.removeEventListener('keydown', tecla)
  }, [lineas.length, hayDialogo, abrirCobro])

  useEscape(cobrando ? null : () => setCobroAbierto(false), cobroAbierto)

  /** Recarga los artículos del carrito (lotes y saldos) y marca las líneas a revisar. No cobra solo. */
  async function refrescarCarrito() {
    const ids = [...new Set(lineas.map((l) => l.articulo.id))]
    const frescos = await Promise.all(ids.map((id) => llamarApi<ArticuloCatalogo>('GET', `/api/articulos/${id}`).catch(() => null)))
    setLineas((actuales) => refrescarArticulos(actuales, frescos.filter((a): a is ArticuloCatalogo => a !== null), ctx))
  }

  /** Con una receta que ya se usó, la firma la nombra: el regente ve en el diálogo en qué ventas. */
  function pedirDispensa(recetaUsada?: AvisoReceta) {
    setPedidoAutorizacion({
      permiso: 'farmacia.controlados.dispensar',
      contexto: { articuloIds: controlados, ...(recetaUsada ? { recetasRepetidas: [recetaUsada.receta] } : {}) },
      detalle: 'La venta tiene medicamentos controlados: el regente debe autorizar la dispensa.',
      recetaUsada,
      alAutorizar: (a) => {
        setAutorizaciones((x) => [...x, { id: a.id, permiso: 'farmacia.controlados.dispensar', articuloIds: controlados }])
        avisar(`Dispensa autorizada por ${a.autorizadoPor}`, true)
      },
    })
  }

  function armarPedido(receptor: ClienteCobro['cliente'], aceptada: string | null): PedidoVentaEntrada {
    // Una dispensa firmada antes de agregar otro controlado no alcanza: sin ella, el servidor pide la que los cubre a todos.
    const vigentes = autorizaciones.filter((a) => a.permiso !== 'farmacia.controlados.dispensar' || controlados.every((id) => a.articuloIds.includes(id)))
    return {
      idempotencia,
      ...(caja ? { cajaId: caja.id } : {}),
      ...(receptor ? { cliente: receptor } : {}),
      items: itemsPedido(lineas, (articuloId) => (receta && conReceta.some((a) => a.id === articuloId) ? receta.ref : undefined)),
      ...(receta && conReceta.length > 0 ? { recetas: [receta] } : {}),
      ...(aceptada ? { recetasRepetidas: [aceptada] } : {}),
      ...(vigentes.length > 0 ? { autorizaciones: vigentes.map((a) => a.id) } : {}),
      pagos: cobro.pagos,
    }
  }

  function vaciar() {
    setLineas([])
    cambiarReceta(null)
    setAutorizaciones([])
  }

  function limpiar() {
    if (window.confirm(`¿Quitar ${lineas.length === 1 ? 'la línea' : `las ${lineas.length} líneas`} de la venta?`)) vaciar()
  }

  /** Con otro medio cambia lo que paga el principal: el monto recibido arranca de nuevo en esa parte. */
  function cambiarOtrosPagos(otros: OtroPago[]) {
    setOtrosPagos(otros)
    setEntregado(String(pagosDelCobro(total, medio, '', otros).resto))
    setErrorCobro(null)
  }

  /** Lo que se aceptó era de la receta anterior. */
  function cambiarReceta(r: RecetaPedido | null) {
    setReceta(r)
    setPorAceptar(null)
    setRecetaAceptada(null)
  }

  /** Ya se sabe qué pasó con el último cobro: el que sigue va con otra clave. */
  function otraVenta() {
    setIdempotencia(uuidNuevo())
    setSinRespuesta(false)
  }

  async function cobrar(aceptada = recetaAceptada) {
    const receptor = clienteDelCobro(cliente)
    if (receptor.error) { setErrorCobro(receptor.error); return }
    if (conReceta.length > 0 && !receta) { setRecetaAbierta(true); return }
    if (cobro.error) { setErrorCobro(cobro.error); return }
    const enDuda = sinRespuesta
    setSinRespuesta(true)
    setCobrando(true)
    setErrorCobro(null)
    setPorAceptar(null)
    try {
      const r = await llamarApi<ResultadoVenta>('POST', '/api/ventas', armarPedido(receptor.cliente, aceptada))
      setResultado(r)
      setCobroAbierto(false)
      vaciar()
      setCliente({ tipo: 'ci', documento: '', nombre: '' })
      otraVenta()
      setQuery('')
    } catch (e) {
      if (!respondio(e)) { setErrorCobro('No llegó la respuesta del servidor: puede que la venta ya esté registrada. Volvé a apretar «Confirmar cobro»; si ya estaba, no se cobra otra vez.'); return }
      // Este intento no registró nada (con un 5xx no se sabe); si uno anterior quedó sin respuesta, sigue en duda.
      if (e.status < 500) setSinRespuesta(enDuda)
      // Cerraron la caja mientras tanto: se abre ahí mismo y se confirma de nuevo.
      if (porLaCaja(e, () => setErrorCobro(null))) setErrorCobro(e.message)
      else if (e.codigo === 'STOCK_INSUFICIENTE' || e.codigo === 'LOTE_NO_VENDIBLE') {
        await refrescarCarrito()
        setCobroAbierto(false)
        avisar(`${e.message}. Se actualizaron los lotes: revisá el carrito.`)
      } else if (e.detalles.some((d) => (d as { total?: number }).total !== undefined)) {
        // Los pagos siempre suman el total que se ve: si el servidor llega a otro, cambió un precio o el redondeo.
        await Promise.all([refrescarCarrito(), traerAjustes()])
        setCobroAbierto(false)
        avisar('El total de la venta cambió: revisá el carrito antes de cobrar.')
      } else if (e.codigo === 'REQUIERE_CONFIRMACION') {
        setPorAceptar(e.detalles[0] as AvisoReceta)
      } else if (e.codigo === 'REQUIERE_AUTORIZACION') {
        const falta = e.detalles[0] as { permiso: PermisoAutorizable } & Partial<AvisoReceta>
        if (falta.permiso !== 'farmacia.controlados.dispensar') setErrorCobro(e.message)
        else pedirDispensa(falta.receta && falta.usos ? { receta: falta.receta, usos: falta.usos } : undefined)
      } else if (e.codigo === 'AUTORIZACION_INVALIDA') {
        setAutorizaciones([])
        setErrorCobro(`${e.message}. Pedí la autorización de nuevo.`)
      } else if (e.codigo === 'RECETA_REQUERIDA' || e.codigo === 'RECETA_INVALIDA') {
        setErrorCobro(e.message)
        setRecetaAbierta(true)
      } else if (e.codigo === 'CONFLICTO' && e.detalles.some((d) => (d as { ventaId?: number }).ventaId !== undefined)) {
        // El cobro anterior sí se registró y después cambió el pedido: lo que se cobre ahora es otra venta.
        otraVenta()
        setErrorCobro(`${e.message} Si confirmás de nuevo, se registra otra venta.`)
      } else setErrorCobro(e.message)
    } finally {
      setCobrando(false)
    }
  }

  const cobro = pagosDelCobro(total, medio, entregado, otrosPagos)
  const fecha = new Intl.DateTimeFormat('es-PY', { weekday: 'long', day: 'numeric', month: 'long', timeZone: 'America/Asuncion' }).format(new Date()).toUpperCase()

  // Lo que se muestra igual en los dos modos.
  const avisoCaja = (clase?: string) => (sucursal.propia ? <AvisoCaja className={clase}/> : <AvisoSucursal className={clase} texto={textoSoloMira(sucursal)} onCambiar={cambiarSucursal}/>)
  const elegirModo = <>{sucursal.propia && <CajaDeLaTerminal/>}<PosModoVenta modo={mode} onModo={onMode}/></>
  const conteo = cargando ? 'Buscando…' : encontrados > articulos.length ? `${articulos.length} de ${contar(encontrados, 'producto')} · escribí para encontrar los demás` : contar(encontrados, 'producto')
  const sinProductos = 'No se encontraron productos para esta búsqueda.'
  const botonLimpiar = <button onClick={limpiar} disabled={!lineas.length} className={styles.clearButton}>Limpiar</button>
  const dondeQuedo = quedoEnOtra && usuario.alcance.sucursales.find((s) => s.id === quedoEnOtra.sucursalId && s.propia)
  const sinLineas = quedoEnOtra ? <div className={styles.emptyCart}>
    <div><AlertTriangle size={22}/></div>
    <b>{quedoEnOtra.idempotencia ? 'Quedó un cobro sin confirmar' : 'Hay una venta sin cobrar'} {enCual(usuario.alcance, quedoEnOtra.sucursalId)}</b>
    <span>{!quedoEnOtra.idempotencia ? `Tiene ${contar(quedoEnOtra.lineas.length, 'línea')}`
      : dondeQuedo && quedoEnOtra.lineas.length > 0 ? 'Si ya estaba registrado, al confirmarlo allá no se cobra otra vez' : 'Antes de cobrarlo de nuevo, hay que fijarse en «Ventas» si se registró'}</span>
    <p className={estilos.recuperar}>
      {dondeQuedo && <button type="button" className={styles.primarySmall} onClick={() => irASucursal(dondeQuedo.id)}>Volver a «{dondeQuedo.nombre}»</button>}
      <button type="button" className={styles.secondaryButton} onClick={() => setPorRecuperar(null)}>Descartar</button>
    </p>
  </div>
    : porRecuperar ? <div className={styles.emptyCart}>
    <div>{errorRecuperar ? <AlertTriangle size={22}/> : <RefreshCw size={22}/>}</div>
    <b>{errorRecuperar ? 'No se pudo recuperar la venta' : 'Recuperando la venta…'}</b>
    <span>{errorRecuperar ? `Quedó sin cobrar una venta de ${contar(porRecuperar.lineas.length, 'línea')}. Revisá la conexión.` : 'Estaba sin cobrar cuando se recargó la página'}</span>
    {errorRecuperar && <p className={estilos.recuperar}>
      <button type="button" className={styles.primarySmall} onClick={() => setErrorRecuperar(false)}>Reintentar</button>
      <button type="button" className={styles.secondaryButton} onClick={() => { setPorRecuperar(null); setErrorRecuperar(false) }}>Descartar</button>
    </p>}
  </div>
    : lineas.length === 0 ? <div className={styles.emptyCart}><div><ShoppingBag size={22}/></div><b>Tu venta comienza aquí</b><span>Buscá o escaneá un producto para agregarlo</span></div> : null
  const lineaReceta = conReceta.length > 0 && <div className={styles.customerLine}><div className={styles.customerAvatar}><FileText size={15}/></div><div><b>{receta ? `Receta N° ${receta.numero}` : 'Falta la receta'}</b><small>{conReceta.map((a) => a.nombreComercial).join(', ')}</small></div><button className={styles.customerChange} onClick={() => setRecetaAbierta(true)}>{receta ? 'Editar' : 'Cargar'}</button></div>
  const desglose = <>
    {descuentos > 0 && <div><span>Subtotal <small>a precio de lista</small></span><b>Gs. {money(suma + descuentos)}</b></div>}
    {descuentos > 0 && <div><span>Descuentos</span><b>− Gs. {money(descuentos)}</b></div>}
    {liquidacion.gravada5 + liquidacion.iva5 > 0 && <div><span>IVA 5% <small>incluido</small></span><b>Gs. {money(liquidacion.iva5)}</b></div>}
    {liquidacion.gravada10 + liquidacion.iva10 > 0 && <div><span>IVA 10% <small>incluido</small></span><b>Gs. {money(liquidacion.iva10)}</b></div>}
    {liquidacion.exenta > 0 && <div><span>Exentas</span><b>Gs. {money(liquidacion.exenta)}</b></div>}
    {redondeo > 0 && <div><span>Redondeo <small>a favor del cliente</small></span><b>− Gs. {money(redondeo)}</b></div>}
  </>

  /** En Clásico el mouse no le saca el foco al buscador, salvo para escribir en otro campo. Con un diálogo abierto está inerte. */
  function alClic(e: EventoMouse) {
    if (clasico && (e.nativeEvent as PointerEvent).pointerType === 'mouse' && !(e.target as Element).closest('input, select')) esperarLector(entrada.current)
  }

  const clasica = () => <div className={estilosClasica.contenido} inert={hayDialogo}>
    <h1 className={styles.visuallyHidden}>Punto de venta</h1>
    {avisoCaja()}
    <GrillaProductos entrada={entrada} query={query} onQuery={setQuery} onCodigo={(e) => void alEnter(e)} articulos={errorCatalogo ? [] : articulos} conteo={conteo}
      mensaje={errorCatalogo ?? (cargando ? 'Buscando…' : sinProductos)} onAgregar={agregar}>{elegirModo}</GrillaProductos>
    <section className={estilosClasica.panelVenta}>
      <div className={estilosClasica.titulo}><h2>Venta actual</h2><span>{contar(lineas.length, 'línea')}</span>{botonLimpiar}</div>
      <GrillaVenta lineas={lineas} ctx={ctx} umbrales={ajustes.umbrales} onCantidad={cantidad} onPoner={(id, n) => aplicar(ponerCantidad(lineas, id, n, ctx))} onLote={cambiarLote}
        onDescuento={tiene('ventas.descuento') ? descuento : null} onQuitar={quitar} alTerminar={() => esperarLector(entrada.current)}>{sinLineas}</GrillaVenta>
    </section>
    {lineaReceta && <div className={estilosClasica.receta}>{lineaReceta}</div>}
    <div className={estilosClasica.pie}>
      <div className={estilosClasica.desglose}>{desglose}</div>
      <div className={estilosClasica.total}><span>Total a pagar</span><b><small>Gs.</small> {money(total)}</b></div>
      <button className={styles.payButton} onClick={abrirCobro} disabled={!lineas.length}><CreditCard size={18}/> Cobrar <kbd>F8</kbd></button>
    </div>
    <div className={estilosClasica.ayuda}><span><kbd>F2</kbd> Buscar</span><span><kbd>↑</kbd> <kbd>↓</kbd> Elegir producto</span><span><kbd>Enter</kbd> Agregar</span><span><kbd>F8</kbd> Cobrar</span><span><kbd>Esc</kbd> Cerrar</span></div>
  </div>

  const tactil = () => <div className={estilos.zona}><div className={styles.workspace}>
    <section className={styles.catalogPane}>
      {avisoCaja(estilos.avisoCaja)}
      <div className={styles.pageHeading}><div><span className={styles.eyebrow}>{fecha}</span><h1>Hola, {usuario.nombre.split(' ')[0]}</h1><p>{sucursal.propia ? 'Lista para una nueva venta.' : 'Precios y stock de esta sucursal.'}</p></div><div className={estilos.modo}>{elegirModo}</div></div>
      <div className={styles.searchBox}>
        <Search size={17}/>
        <input ref={entrada} value={query} onChange={(e) => setQuery(e.target.value)} onKeyDown={(e) => void alEnter(e)} placeholder="Escanear código de barras o buscar por nombre, principio activo o SKU" aria-label="Buscar producto"/>
        <Barcode size={18} className={styles.barcodeIcon}/>
      </div>
      <div className={styles.catalogTitle}><div><h2>Productos</h2><span>{conteo}</span></div></div>
      {errorCatalogo ? <div className={styles.emptyProducts}>{errorCatalogo}</div>
        : <div className={styles.productGrid}>
          {articulos.map((a) => <TarjetaArticulo key={a.id} articulo={a} onAgregar={(p) => agregar(a, p)}/>)}
          {!cargando && articulos.length === 0 && <div className={styles.emptyProducts}>{sinProductos}</div>}
        </div>}
    </section>

    {(lineas.length > 0 || errorRecuperar || quedoEnOtra) && <button type="button" className={estilos.resumen} onClick={() => setVerCarrito(true)}>
      <ShoppingBag size={17} aria-hidden="true"/> {errorRecuperar || quedoEnOtra ? <span>Hay una venta sin recuperar</span> : <><span>Ver la venta ({lineas.length})</span> <b>Gs. {money(total)}</b></>}
    </button>}

    <section ref={carrito} className={`${styles.cartPanel} ${estilos.carrito}`}>
      <div className={styles.cartHeader}><div><h2>Venta actual</h2><span>{contar(lineas.length, 'línea')}</span></div>{botonLimpiar}</div>
      <div className={styles.cartColumns}><span>PRODUCTO</span><span>CANT.</span><span>IMPORTE</span></div>
      <div className={styles.cartItems}>
        {sinLineas ?? lineas.map((l) => {
            const p = presentacionDe(l.articulo, l.presentacionId)
            return <div className={styles.cartRow} key={l.idLinea}>
              <div className={styles.cartProduct}>
                <span className={`${styles.miniIcon} ${styles[l.articulo.color] ?? ''}`}>{l.articulo.icono}</span>
                <div>
                  <b>{l.articulo.nombreComercial}</b>
                  <small>{p?.nombre ?? ''} · {textoIva(l.articulo)}{l.articulo.esControlado ? ' · controlado' : l.articulo.condicionVenta !== 'venta_libre' ? ' · con receta' : ''}{l.articulo.requiereCadenaFrio ? ' · ❄ frío' : ''}</small>
                </div>
                <button className={styles.removeItem} onClick={() => quitar(l.idLinea)} aria-label={`Quitar ${l.articulo.nombreComercial}`}><X size={14}/></button>
              </div>
              <div className={styles.qtyControl}><button aria-label="Reducir cantidad" onClick={() => cantidad(l.idLinea, -1)}><Minus size={13}/></button><span>{l.cantidad}</span><button aria-label="Aumentar cantidad" onClick={() => cantidad(l.idLinea, 1)}><Plus size={13}/></button></div>
              <b className={styles.lineTotal}>{money(totalLinea(l))}</b>
              {/* El lote, los avisos y el descuento van en su propio renglón: el número de lote y el vencimiento
                  se tienen que leer enteros, también en una pantalla de mostrador angosta. */}
              <div className={styles.cartRowExtra}>
                {l.articulo.controlaLote && <PosLoteCombobox linea={l} lineas={lineas} ctx={ctx} umbrales={ajustes.umbrales} factor={factorDe(l)} onElegir={(id) => cambiarLote(l, id)}/>}
                <div className={styles.cartRowNotas}>
                  {l.motivoCambioLote && <small>Cambio de lote: {l.motivoCambioLote}</small>}
                  {descuentoListaLinea(l) > 0 && <small title={`Precio de lista Gs. ${money(precioListaLinea(l))} · descuento Gs. ${money(descuentoListaLinea(l))} c/u`}>Lista Gs. {money(precioListaLinea(l))} · −{Math.round((descuentoListaLinea(l) * 100) / precioListaLinea(l))} %</small>}
                  {l.descuento ? <small>Descuento{descuentoListaLinea(l) > 0 ? ' extra' : ''} Gs. {money(l.descuento)} c/u</small> : null}
                  {tiene('ventas.descuento') && <button type="button" className={styles.customerChange} onClick={() => descuento(l)} aria-label={`Descuento de ${l.articulo.nombreComercial}`}>{l.descuento ? 'Cambiar descuento' : 'Descuento'}</button>}
                </div>
                {l.revisar && <small className={styles.logoError} role="alert"><AlertTriangle size={12}/> {l.revisar}</small>}
              </div>
            </div>
          })}
      </div>
      {lineaReceta}
      <div className={styles.cartTotals}>
        {desglose}
        <div className={styles.grandTotal}><span>Total a pagar</span><b><small>Gs.</small> {money(total)}</b></div>
      </div>
      <div className={styles.cartActions}><button className={styles.payButton} onClick={abrirCobro} disabled={!lineas.length}><CreditCard size={18}/> Cobrar <kbd>F8</kbd><span>Gs. {money(total)}</span></button></div>
    </section>
  </div></div>

  return <div className={estilos.raiz} onClick={alClic}>
    {clasico ? clasica() : tactil()}

    {aviso && <div role="status" className={`${styles.toast} ${aviso.bien ? '' : estilos.avisoAtencion} ${clasico ? estilosClasica.aviso : ''}`}>{aviso.bien ? <Check size={17}/> : <AlertTriangle size={17}/>}{aviso.texto}<button onClick={() => setAviso(null)} aria-label="Cerrar aviso"><X size={15}/></button></div>}

    {cobroAbierto && <div className={styles.modalBackdrop} role="presentation">
      <section className={`${styles.paymentModal} ${estilos.cobro}`} role="dialog" aria-modal="true" aria-labelledby="cobro-titulo">
        <div className={estilos.cobroTitulo}><div className={styles.modalHeading}><div><span className={styles.eyebrow}>FINALIZAR VENTA{variasCajas && caja ? ` · ${caja.nombre.toLocaleUpperCase('es')}` : ''}</span><h2 id="cobro-titulo">Cobrar venta</h2></div><button onClick={() => setCobroAbierto(false)} disabled={cobrando} aria-label="Cerrar"><X size={19}/></button></div></div>
        <div className={estilos.cobroCuerpo}>
          <div className={`${styles.paymentTotal} ${estilos.cobroTotal}`}><span>Total a pagar</span><b>Gs. {money(total)}</b></div>
          <div>
            <label className={styles.fieldLabel}>MEDIO DE PAGO</label>
            <div className={styles.methodGrid}>{MEDIOS.map((m) => <button key={m.valor} type="button" className={medio === m.valor ? styles.methodActive : ''} onClick={() => setMedio(m.valor)} aria-pressed={medio === m.valor}>{m.texto}</button>)}</div>
            {otrosPagos.map((o, n) => {
              const cambiar = (cambio: Partial<OtroPago>) => cambiarOtrosPagos(otrosPagos.map((x) => (x.clave === o.clave ? { ...x, ...cambio } : x)))
              return <div key={o.clave} className={estilos.otroPago} role="group" aria-label={`Otro medio de pago ${n + 1}`}>
                <select value={o.medio} onChange={(e) => cambiar({ medio: e.target.value as OtroPago['medio'] })} aria-label="Medio">{MEDIOS.filter((m) => m.valor !== 'efectivo').map((m) => <option key={m.valor} value={m.valor}>{m.texto}</option>)}</select>
                <input inputMode="numeric" value={o.monto} onChange={(e) => cambiar({ monto: e.target.value.replace(/\D/g, '') })} aria-label="Monto en Gs." placeholder="Monto en Gs." autoFocus/>
                <button type="button" className={styles.removeItem} onClick={() => cambiarOtrosPagos(otrosPagos.filter((x) => x.clave !== o.clave))} aria-label="Quitar este medio de pago"><X size={15}/></button>
              </div>
            })}
            {otrosPagos.length < MAXIMO_OTROS_PAGOS && <button type="button" className={`${styles.secondaryButton} ${estilos.agregarPago}`} onClick={() => cambiarOtrosPagos([...otrosPagos, { clave: uuidNuevo(), medio: medio === 'tarjeta_debito' ? 'tarjeta_credito' : 'tarjeta_debito', monto: '' }])}><Plus size={14}/> Agregar otro medio de pago</button>}
            {otrosPagos.length > 0 && <div className={styles.changeRow}><span>{NOMBRE_PAGO[medio]} paga el resto</span><b>Gs. {money(cobro.resto)}</b></div>}
            {medio === 'efectivo' && <>
              <label className={styles.fieldLabel} htmlFor="entregado">MONTO RECIBIDO</label>
              <input id="entregado" className={styles.receivedInput} inputMode="numeric" value={entregado} onChange={(e) => setEntregado(e.target.value.replace(/\D/g, ''))}/>
              <div className={styles.changeRow}><span>Vuelto</span><b>Gs. {money(cobro.vuelto)}</b></div>
              <div className={styles.numpad}>{['1', '2', '3', '4', '5', '6', '7', '8', '9', '00', '0', '⌫'].map((k) => <button key={k} type="button" onClick={() => setEntregado((x) => (k === '⌫' ? x.slice(0, -1) : `${x}${k}`))}>{k}</button>)}</div>
            </>}
          </div>
          <div>
            <label className={styles.fieldLabel}>CLIENTE (opcional: sin datos sale innominado)</label>
            <div className={styles.formGrid}>
              <label className={styles.cardSelectLabel}><span>Documento</span><select value={cliente.tipo} onChange={(e) => setCliente((c) => ({ ...c, tipo: e.target.value as 'ruc' | 'ci' }))}><option value="ci">Cédula</option><option value="ruc">RUC (con DV)</option></select></label>
              <label className={styles.cardSelectLabel}><span>Número</span><input value={cliente.documento} onChange={(e) => setCliente((c) => ({ ...c, documento: e.target.value }))} placeholder={cliente.tipo === 'ruc' ? '80012345-6' : '1234567'} maxLength={20}/></label>
              <label className={`${styles.cardSelectLabel} ${estilos.nombreCliente}`}><span>Nombre o razón social</span><input value={cliente.nombre} onChange={(e) => setCliente((c) => ({ ...c, nombre: e.target.value }))} maxLength={250}/></label>
            </div>
            {conReceta.length > 0 && <p className={styles.paymentNote}><FileText size={14}/> {receta ? `Receta N° ${receta.numero}` : 'Falta cargar la receta'} <button type="button" className={styles.rowAction} onClick={() => setRecetaAbierta(true)}>{receta ? 'Editar' : 'Cargar'}</button></p>}
          </div>
        </div>
        <div className={estilos.cobroPie}>
          {errorCobro && <p className={styles.logoError} role="alert">{errorCobro}</p>}
          {porAceptar && <RecetaUsada aviso={porAceptar}>
            <button type="button" className={styles.secondaryButton} onClick={() => { setRecetaAceptada(porAceptar.receta); void cobrar(porAceptar.receta) }}>Autorizar y cobrar</button>
          </RecetaUsada>}
          <button className={styles.confirmButton} onClick={() => void cobrar()} disabled={cobrando || porAceptar !== null}><Check size={18}/> {cobrando ? 'Cobrando…' : 'Confirmar cobro'}</button>
          <p className={styles.paymentNote}><ShieldCheck size={14}/> El servidor revisa precios, lotes y recetas; si se corta la conexión, reintentar no cobra dos veces.</p>
        </div>
      </section>
    </div>}

    {recetaAbierta && <PosRecetaDialog articulos={conReceta} hoy={ctx.hoy} validezDias={ajustes.recetaValidezDias} inicial={receta}
      onGuardar={(r) => { cambiarReceta(r); setRecetaAbierta(false); setErrorCobro(null) }} onCancelar={() => setRecetaAbierta(false)}/>}
    {pedidoAutorizacion && <PosAutorizacionDialog permiso={pedidoAutorizacion.permiso} contexto={pedidoAutorizacion.contexto} detalle={pedidoAutorizacion.detalle}
      onAutorizada={(a) => { const p = pedidoAutorizacion; setPedidoAutorizacion(null); p.alAutorizar(a) }} onCancelar={() => setPedidoAutorizacion(null)}>
      {pedidoAutorizacion.recetaUsada && <RecetaUsada aviso={pedidoAutorizacion.recetaUsada}/>}
    </PosAutorizacionDialog>}
    {resultado && <ResultadoModal resultado={resultado} impresion={ajustes.impresionFactura} onCerrar={() => { setResultado(null); entrada.current?.focus() }}/>}
  </div>
}
