'use client'

import { useEffect, useState } from 'react'
import { flushSync } from 'react-dom'
import { Activity, AlertTriangle, Bell, BookOpen, FileText, Grid2X2, Layers3, Menu, Moon, Package, Settings2, ShieldCheck, ScrollText, ShoppingCart, Siren, SlidersHorizontal, Store, Sun, Truck, Wallet, X } from 'lucide-react'
import type { CajaEstado, PosMode, SifenState } from '@/lib/pos-types'
import { contar } from '@/lib/format'
import { cookieDeModo } from '@/lib/modo-venta'
import { unaSola } from '@/lib/sucursales/alcance'
import { ProductManager } from './pos-modules'
import { PosPersonalization } from './pos-personalization'
import BillingDashboard from './billing-dashboard'
import styles from './pos-workspace.module.css'
import { llamarApi } from '@/lib/api-cliente'
import type { Permiso } from '@/lib/auth/catalogo-permisos'
import { useSesion } from './pos-sesion-provider'
import { SucursalDelEncabezado } from './pos-sucursal'
import deSucursal from './pos-sucursal.module.css'
import { useApariencia } from './pos-apariencia-provider'
import CajaProvider from './pos-caja-provider'
import PosCaja from './pos-caja'
import PosSucursales from './pos-sucursales'
import PosUsuarios from './pos-usuarios'
import PosKardex from './pos-kardex'
import PosComprobantesConfig from './pos-comprobantes-config'
import PosSifenSettings from './pos-sifen-settings'
import PosSemaforoSifen from './pos-semaforo-sifen'
import PosIngresoMercaderia from './pos-ingreso-mercaderia'
import PosVenta from './pos-venta'
import PosVentasHistorial from './pos-ventas-historial'
import PosLibroControlados from './pos-libro-controlados'
import PosBitacora from './pos-bitacora'
import PosAjustes from './pos-ajustes'
import PosAlertasVencimiento, { totalAlertas } from './pos-alertas-vencimiento'
import type { Alertas } from '@/lib/farmacia/alertas'
import { obtenerConfiguracion, textoFaltante, type ConfiguracionCompleta } from '@/lib/sifen-api'
import type { Negocio } from '@/lib/pos/negocio'
import { urlLogo } from './pos-logo'

/** Estado real de la facturación electrónica para el encabezado (antes era un «SIFEN conectado» fijo de la maqueta). */
interface EstadoSifen { state: SifenState; texto: string; detalle: string }

function estadoSifen(c: ConfiguracionCompleta): EstadoSifen {
  if (c.faltantes.length > 0) return { state: 'rejected', texto: 'SIFEN sin configurar', detalle: `Falta ${c.faltantes.map(textoFaltante).join(', ')}` }
  if (c.sifen.simulado) return { state: 'contingency', texto: 'SIFEN simulado', detalle: 'Las facturas no se envían a la SET' }
  if (c.sifen.ambiente === 'test') return { state: 'contingency', texto: 'SIFEN de pruebas', detalle: 'Ambiente de pruebas de la SET' }
  return { state: 'approved', texto: 'SIFEN producción', detalle: 'Facturas con validez fiscal' }
}

function establecimientoDe(c: ConfiguracionCompleta): string {
  const { establecimientoPorDefecto: codigo, puntoPorDefecto: punto } = c.emision
  const e = c.establecimientos.find((x) => x.codigo === codigo)
  return `${e?.denominacion || `Establecimiento ${codigo}`} · punto ${punto}`
}

// Cada sección exige un permiso (SPEC 7.4) o, si son varios, alguno de ellos.
const navItems: { id: string; label: string; icon: typeof Activity; permiso: Permiso | readonly Permiso[] }[] = [
  { id: 'dashboard', label: 'Facturación', icon: Activity, permiso: 'facturacion_electronica.ver' },
  { id: 'pos', label: 'Punto de venta', icon: ShoppingCart, permiso: 'ventas.crear' },
  { id: 'caja', label: 'Caja', icon: Wallet, permiso: ['caja.operar', 'caja.ver'] },
  { id: 'products', label: 'Productos', icon: Package, permiso: 'articulos.ver' },
  { id: 'documents', label: 'Ventas', icon: FileText, permiso: 'ventas.ver' },
  { id: 'purchases', label: 'Compras', icon: Truck, permiso: 'stock.recibir' },
  { id: 'inventory', label: 'Kardex', icon: Layers3, permiso: 'articulos.ver' },
  { id: 'alerts', label: 'Alertas de stock', icon: AlertTriangle, permiso: 'articulos.ver' },
  { id: 'libro', label: 'Libro de controlados', icon: BookOpen, permiso: 'farmacia.controlados.auditar' },
  { id: 'sifen', label: 'Factura electrónica', icon: ShieldCheck, permiso: 'facturacion_electronica.ver' },
  { id: 'semaforo', label: 'Estado de SIFEN', icon: Siren, permiso: 'facturacion_electronica.ver' },
  { id: 'receipts', label: 'Ticket y KuDE', icon: FileText, permiso: 'comprobantes.configurar' },
  { id: 'ajustes', label: 'Ajustes del POS', icon: SlidersHorizontal, permiso: 'ajustes.editar' },
  { id: 'sucursales', label: 'Sucursales', icon: Store, permiso: 'sucursales.administrar' },
  { id: 'users', label: 'Usuarios', icon: ShieldCheck, permiso: 'usuarios.administrar' },
  { id: 'bitacora', label: 'Bitácora', icon: ScrollText, permiso: 'auditoria.ver' },
]
const PERMISO_CONFIGURACION: Permiso = 'ajustes.editar'
const puedeVer = (tiene: (p: Permiso) => boolean, { permiso }: (typeof navItems)[number]) => [permiso].flat().some(tiene)

/** En el celular la barra de abajo lleva las cuatro primeras que el usuario puede ver; las demás, en «Menú». */
const PRIMERO_EN_CELULAR = ['pos', 'documents', 'products', 'alerts', 'caja', 'purchases', 'libro', 'bitacora', 'dashboard', 'users']

function iniciales(nombre: string): string {
  return nombre.split(/\s+/).filter(Boolean).slice(0, 2).map((p) => p[0]?.toUpperCase() ?? '').join('') || '?'
}

export function SifenStatusBadge({ estado }: { estado: EstadoSifen }) {
  return <span className={`${styles.sifenBadge} ${styles[estado.state]}`} title={estado.detalle}><span className={styles.statusDot} />{estado.texto}</span>
}

function TopBar({ alerts, onOpenAlerts, negocio, establecimiento, sifen }: { alerts: number; onOpenAlerts: () => void; negocio: Negocio; establecimiento: string | null; sifen: EstadoSifen | null }) {
  const { usuario, tiene, sucursal, cambiarSucursal } = useSesion()
  const nombre = negocio.nombre ?? 'Mi negocio'
  const conSucursales = !unaSola(usuario.alcance)
  const textoAlertas = alerts > 0 ? `Alertas de stock: ${contar(alerts, 'pendiente')}` : 'Alertas de stock: ninguna pendiente'
  return <header className={conSucursales ? `${styles.topbar} ${deSucursal.barra}` : styles.topbar}>
    <div className={styles.brand}><div className={styles.brandMark}>{negocio.logoSha256 ? <img className={styles.brandLogoImage} src={urlLogo(negocio.logoSha256)} alt={`Logo de ${nombre}`} /> : <Grid2X2 size={19} />}</div><div><strong>{nombre}</strong><small>FARMACIA POS</small></div></div>
    <div className={styles.topRight}>{conSucursales ? <SucursalDelEncabezado alcance={usuario.alcance} sucursal={sucursal} onCambiar={cambiarSucursal}/> : establecimiento && <div className={styles.establishment}>{establecimiento}</div>}{sifen && <SifenStatusBadge estado={sifen}/>}<BotonModo />{tiene('articulos.ver') && <button type="button" className={styles.iconButton} aria-label={textoAlertas} title={textoAlertas} onClick={onOpenAlerts}><Bell size={18}/>{alerts > 0 && <i />}</button>}<UserChip /></div>
  </header>
}

/** Cambio rápido de modo claro/oscuro: en el turno de noche la pantalla clara cansa. */
function BotonModo() {
  const { oscuro, cambiar } = useApariencia()
  const texto = oscuro ? 'Pasar a modo claro' : 'Pasar a modo oscuro'
  return <button type="button" className={styles.iconButton} onClick={() => cambiar({ modo: oscuro ? 'claro' : 'oscuro' })} aria-label={texto} title={texto}>{oscuro ? <Sun size={18}/> : <Moon size={18}/>}</button>
}

function UserChip() {
  const { usuario, salir } = useSesion()
  return <div className={styles.userChip}><span>{iniciales(usuario.nombre)}</span><div><b>{usuario.nombre}</b><small>{usuario.roles.join(', ')}</small></div><button type="button" className={styles.secondaryButton} onClick={() => void salir()}>Salir</button></div>
}

function Sidebar({ active, setActive, alerts, negocio, sifen }: { active: string; setActive: (id: string) => void; alerts: number; negocio: Negocio; sifen: EstadoSifen | null }) {
  const { tiene } = useSesion()
  const nombre = negocio.nombre ?? 'Mi negocio'
  const [menu, setMenu] = useState(false)
  useEffect(() => {
    if (!menu) return
    const alEscapar = (e: KeyboardEvent) => { if (e.key === 'Escape') setMenu(false) }
    window.addEventListener('keydown', alEscapar)
    return () => window.removeEventListener('keydown', alEscapar)
  }, [menu])
  const ir = (id: string) => { setMenu(false); setActive(id) }
  const visibles = navItems.filter((n) => puedeVer(tiene, n))
  const enLaBarra = PRIMERO_EN_CELULAR.filter((id) => visibles.some((n) => n.id === id)).slice(0, 4)
  return <>{menu && <div className={styles.menuVelo} onClick={() => setMenu(false)} aria-hidden="true"/>}<aside className={`${styles.sidebar} ${menu ? styles.menuAbierto : ''}`}>
    <div className={styles.storeCard}><div className={styles.storeIcon}>{negocio.logoSha256 ? <img className={styles.brandLogoImage} src={urlLogo(negocio.logoSha256)} alt=""/> : nombre.slice(0, 2).toUpperCase()}</div><div><b>{nombre}</b><small>RUC {negocio.ruc ?? 'Sin configurar'}</small></div></div>
    <div className={styles.navCaption}>OPERACIONES</div>
    <nav id="navegacion-principal" aria-label="Navegación principal">{visibles.map(({ id, label, icon: Icon }) => <button key={id} className={`${styles.navItem} ${active === id ? styles.navActive : ''} ${enLaBarra.includes(id) ? '' : styles.soloEnMenu}`} onClick={() => ir(id)} aria-label={label} title={label} aria-current={active === id ? 'page' : undefined}><Icon size={17}/><span>{label}</span>{id === 'alerts' && alerts > 0 && <i className={styles.navCount}>{alerts}</i>}</button>)}</nav>
    <div className={styles.sidebarBottom}><div className={styles.navCaption}>SISTEMA</div>{tiene(PERMISO_CONFIGURACION) && <button className={`${styles.navItem} ${active === 'settings' ? styles.navActive : ''}`} onClick={() => ir('settings')} aria-label="Configuración" title="Configuración" aria-current={active === 'settings' ? 'page' : undefined}><Settings2 size={17}/><span>Configuración</span></button>}{sifen && <div className={styles.connection}><div className={styles.connectionIcon}><ShieldCheck size={16}/></div><div><b>{sifen.texto}</b><small>{sifen.detalle}</small></div>{sifen.state === 'approved' && <span className={styles.liveDot}/>}</div>}<div className={styles.version}>FARMACIA POS</div></div>
    {menu && <div className={styles.menuCuenta}><UserChip/><BotonModo/></div>}
    <button type="button" className={styles.menuBoton} onClick={() => setMenu((x) => !x)} aria-label="Menú" aria-expanded={menu} aria-controls="navegacion-principal">{menu ? <X size={18}/> : <Menu size={18}/>}<span>Menú</span></button>
  </aside></>
}

function OperationsView({ section, onTotalAlertas }: { section: string; onTotalAlertas: (n: number) => void }) {
  if (section === 'users') return <PosUsuarios/>
  if (section === 'sucursales') return <PosSucursales/>
  if (section === 'caja') return <PosCaja/>
  if (section === 'libro') return <PosLibroControlados/>
  if (section === 'bitacora') return <PosBitacora/>
  if (section === 'receipts') return <PosComprobantesConfig/>
  if (section === 'sifen') return <PosSifenSettings/>
  if (section === 'semaforo') return <PosSemaforoSifen/>
  if (section === 'inventory') return <PosKardex/>
  if (section === 'purchases') return <PosIngresoMercaderia/>
  return <PosAlertasVencimiento onTotal={onTotalAlertas}/>
}

export default function PosWorkspace({ negocio, modoVenta, cajas, cajaElegida }: { negocio: Negocio; modoVenta: PosMode; cajas: CajaEstado[]; cajaElegida: number | null }) {
  const { tiene, sucursal } = useSesion()
  const [mode, setMode] = useState(modoVenta)
  /** La terminal lo recuerda: la del mostrador con lector y teclado es siempre la misma. */
  const cambiarModo = (m: PosMode) => {
    setMode(m)
    document.cookie = cookieDeModo(m)
  }
  // Quien puede vender entra al punto de venta (SPEC 10.4, E2E-ACC-01); el resto, a su primera sección permitida.
  const [section, setSectionCruda] = useState(() => (tiene('ventas.crear') ? 'pos' : navItems.find((n) => puedeVer(tiene, n))?.id ?? 'ninguna'))
  const setSection = (id: string) => {
    const item = navItems.find((n) => n.id === id)
    const permitido = id === 'settings' ? tiene(PERMISO_CONFIGURACION) : item !== undefined && puedeVer(tiene, item)
    if (permitido) setSectionCruda(id)
  }

  const [establecimiento, setEstablecimiento] = useState<string | null>(null)
  const [sifen, setSifen] = useState<EstadoSifen | null>(null)
  // Solo para quien puede ver la factura electrónica. `negocio` llega de nuevo cada vez que se guarda su configuración.
  useEffect(() => {
    if (!tiene('facturacion_electronica.ver')) return
    obtenerConfiguracion().then((c) => {
      setEstablecimiento(establecimientoDe(c))
      setSifen(estadoSifen(c))
    }).catch(() => {})
  }, [tiene, negocio])
  const [alertCount, setAlertCount] = useState(0)
  // Al cambiar de sección se cuenta de nuevo: una venta o un ingreso pueden haber cambiado las alertas.
  useEffect(() => {
    if (!tiene('articulos.ver')) return
    llamarApi<Alertas>('GET', '/api/farmacia/alertas').then((a) => setAlertCount(totalAlertas(a, sucursal.id))).catch(() => {})
  }, [tiene, section, sucursal.id])
  useEffect(() => { const onKey = (event: KeyboardEvent) => { if (event.key === 'F2') { event.preventDefault(); flushSync(() => setSection('pos')); const buscador = document.querySelector<HTMLInputElement>('input[aria-label="Buscar producto"]'); buscador?.focus(); buscador?.select() } }; window.addEventListener('keydown', onKey); return () => window.removeEventListener('keydown', onKey) })
  return <main className={`${styles.appShell} ${section === 'pos' && mode === 'keyboard' ? styles.pantallaFija : ''}`}><CajaProvider inicial={cajas} elegidaInicial={cajaElegida}><TopBar alerts={alertCount} onOpenAlerts={() => setSection('alerts')} negocio={negocio} establecimiento={establecimiento} sifen={sifen}/><div className={styles.mainLayout}><Sidebar active={section} setActive={setSection} alerts={alertCount} negocio={negocio} sifen={sifen}/>{section === 'dashboard' ? <BillingDashboard onOpenDocuments={() => setSection('documents')}/> : section === 'pos' ? <PosVenta mode={mode} onMode={cambiarModo}/> : section === 'documents' ? <PosVentasHistorial/> : section === 'products' ? <ProductManager/> : section === 'ajustes' ? <PosAjustes/> : section === 'settings' ? <PosPersonalization negocio={negocio} onOpenSifen={tiene('facturacion_electronica.ver') ? () => setSection('sifen') : undefined}/> : <OperationsView section={section} onTotalAlertas={setAlertCount}/>}</div></CajaProvider></main>
}
