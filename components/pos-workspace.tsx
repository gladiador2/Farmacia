'use client'

import { useEffect, useState, type ReactNode } from 'react'
import { Activity, AlertTriangle, Bell, BookOpen, Check, FileText, Grid2X2, Layers3, Menu, Moon, Package, Plus, Settings2, ShieldCheck, ScrollText, ShoppingCart, Siren, SlidersHorizontal, Sparkles, Sun, ToggleLeft, Truck, X } from 'lucide-react'
import type { PosMode, PosModules, SifenState } from '@/lib/pos-types'
import { ModuleSettingsView, ProductManager } from './pos-modules'
import { PosPersonalization } from './pos-personalization'
import BillingDashboard, { SqlCoderView } from './billing-dashboard'
import styles from './pos-workspace.module.css'
import { llamarApi } from '@/lib/api-cliente'
import type { Permiso } from '@/lib/auth/catalogo-permisos'
import { useSesion } from './pos-sesion-provider'
import { useApariencia } from './pos-apariencia-provider'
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

// Cada sección exige un permiso (SPEC 7.4). permiso null: no se muestra (el asistente de consultas no está
// habilitado en farmacia: la capacidad asistente:consultar se rechaza siempre).
const navItems: { id: string; label: string; icon: typeof Activity; count?: string; permiso: Permiso | null }[] = [
  { id: 'dashboard', label: 'Facturación', icon: Activity, permiso: 'facturacion_electronica.ver' },
  { id: 'pos', label: 'Punto de venta', icon: ShoppingCart, permiso: 'ventas.crear' },
  { id: 'sqlcoder', label: 'Consultas IA', icon: Sparkles, permiso: null },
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
  { id: 'modules', label: 'Módulos', icon: ToggleLeft, permiso: 'ajustes.editar' },
  { id: 'users', label: 'Usuarios', icon: ShieldCheck, permiso: 'usuarios.administrar' },
  { id: 'bitacora', label: 'Bitácora', icon: ScrollText, permiso: 'auditoria.ver' },
]
const PERMISO_CONFIGURACION: Permiso = 'ajustes.editar'

/** En el celular la barra de abajo lleva las cuatro primeras que el usuario puede ver; las demás, en «Menú». */
const PRIMERO_EN_CELULAR = ['pos', 'documents', 'products', 'alerts', 'purchases', 'libro', 'bitacora', 'dashboard', 'users']

function iniciales(nombre: string): string {
  return nombre.split(/\s+/).filter(Boolean).slice(0, 2).map((p) => p[0]?.toUpperCase() ?? '').join('') || '?'
}

export function PosModeSwitch({ mode, onChange }: { mode: PosMode; onChange: (mode: PosMode) => void }) {
  return <div className={styles.modeSwitch} role="group" aria-label="Modo de operación">
    <button type="button" onClick={() => onChange('touch')} className={mode === 'touch' ? styles.modeActive : ''} aria-pressed={mode === 'touch'}>▦ <span>Táctil</span></button>
    <button type="button" onClick={() => onChange('keyboard')} className={mode === 'keyboard' ? styles.modeActive : ''} aria-pressed={mode === 'keyboard'}>⌘ <span>Clásico</span></button>
  </div>
}

export function SifenStatusBadge({ estado }: { estado: EstadoSifen }) {
  return <span className={`${styles.sifenBadge} ${styles[estado.state]}`} title={estado.detalle}><span className={styles.statusDot} />{estado.texto}</span>
}

function TopBar({ mode, setMode, onOpenDocuments, businessName, businessLogo, showBusinessLogo, establecimiento, sifen }: { mode: PosMode; setMode: (mode: PosMode) => void; onOpenDocuments: () => void; businessName: string; businessLogo: string | null; showBusinessLogo: boolean; establecimiento: string | null; sifen: EstadoSifen | null }) {
  return <header className={styles.topbar}>
    <div className={styles.brand}><div className={styles.brandMark}>{showBusinessLogo && businessLogo ? <img className={styles.brandLogoImage} src={businessLogo} alt={`Logo de ${businessName}`} /> : <Grid2X2 size={19} />}</div><div><strong>{businessName || 'Mi negocio'}</strong><small>NEXO POS</small></div></div>
    <div className={styles.topRight}>{establecimiento && <div className={styles.establishment}>{establecimiento}</div>}{sifen && <SifenStatusBadge estado={sifen}/>}<PosModeSwitch mode={mode} onChange={setMode} /><BotonModo /><button className={styles.iconButton} aria-label="Notificaciones" title="Notificaciones" onClick={onOpenDocuments}><Bell size={18}/><i /></button><UserChip /></div>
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

function Sidebar({ active, setActive, alerts, businessName, businessRuc, businessLogo, showBusinessLogo, sifen }: { active: string; setActive: (id: string) => void; alerts: number; businessName: string; businessRuc: string; businessLogo: string | null; showBusinessLogo: boolean; sifen: EstadoSifen | null }) {
  const { tiene } = useSesion()
  const [menu, setMenu] = useState(false)
  useEffect(() => {
    if (!menu) return
    const alEscapar = (e: KeyboardEvent) => { if (e.key === 'Escape') setMenu(false) }
    window.addEventListener('keydown', alEscapar)
    return () => window.removeEventListener('keydown', alEscapar)
  }, [menu])
  const ir = (id: string) => { setMenu(false); setActive(id) }
  const visibles = navItems.filter(({ permiso }) => permiso !== null && tiene(permiso))
  const enLaBarra = PRIMERO_EN_CELULAR.filter((id) => visibles.some((n) => n.id === id)).slice(0, 4)
  return <>{menu && <div className={styles.menuVelo} onClick={() => setMenu(false)} aria-hidden="true"/>}<aside className={`${styles.sidebar} ${menu ? styles.menuAbierto : ''}`}>
    <div className={styles.storeCard}><div className={styles.storeIcon}>{showBusinessLogo && businessLogo ? <img className={styles.brandLogoImage} src={businessLogo} alt=""/> : (businessName.trim().slice(0, 2).toUpperCase() || 'MI')}</div><div><b>{businessName || 'Mi negocio'}</b><small>RUC {businessRuc || 'Sin configurar'}</small></div></div>
    <div className={styles.navCaption}>OPERACIONES</div>
    <nav id="navegacion-principal" aria-label="Navegación principal">{visibles.map(({ id, label, icon: Icon, count }) => <button key={id} className={`${styles.navItem} ${active === id ? styles.navActive : ''} ${enLaBarra.includes(id) ? '' : styles.soloEnMenu}`} onClick={() => ir(id)} aria-label={label} title={label} aria-current={active === id ? 'page' : undefined}><Icon size={17}/><span>{label}</span>{id === 'alerts' && alerts > 0 ? <i className={styles.navCount}>{alerts}</i> : count && <small>{count}</small>}</button>)}</nav>
    <div className={styles.sidebarBottom}><div className={styles.navCaption}>SISTEMA</div>{tiene(PERMISO_CONFIGURACION) && <button className={`${styles.navItem} ${active === 'settings' ? styles.navActive : ''}`} onClick={() => ir('settings')} aria-label="Configuración" title="Configuración" aria-current={active === 'settings' ? 'page' : undefined}><Settings2 size={17}/><span>Configuración</span></button>}{sifen && <div className={styles.connection}><div className={styles.connectionIcon}><ShieldCheck size={16}/></div><div><b>{sifen.texto}</b><small>{sifen.detalle}</small></div>{sifen.state === 'approved' && <span className={styles.liveDot}/>}</div>}<div className={styles.version}>NEXO POS <span>v2.4.0</span></div></div>
    {menu && <div className={styles.menuCuenta}><UserChip/><BotonModo/></div>}
    <button type="button" className={styles.menuBoton} onClick={() => setMenu((x) => !x)} aria-label="Menú" aria-expanded={menu} aria-controls="navegacion-principal">{menu ? <X size={18}/> : <Menu size={18}/>}<span>Menú</span></button>
  </aside></>
}

function OperationsView({ section, onTotalAlertas }: { section: string; onTotalAlertas: (n: number) => void }) {
  if (section === 'users') return <PosUsuarios/>
  if (section === 'libro') return <PosLibroControlados/>
  if (section === 'bitacora') return <PosBitacora/>
  if (section === 'receipts') return <PosComprobantesConfig/>
  if (section === 'sifen') return <PosSifenSettings/>
  if (section === 'semaforo') return <PosSemaforoSifen/>
  if (section === 'inventory') return <PosKardex/>
  if (section === 'purchases') return <PosIngresoMercaderia/>
  return <PosAlertasVencimiento onTotal={onTotalAlertas}/>
}

function OperationsShell({ title, description, children }: { title: string; description: string; children: ReactNode }) {
  return <div className={styles.contentView}><div className={styles.sectionTitle}><div><span className={styles.eyebrow}>INVENTARIO · GESTIÓN</span><h1>{title}</h1><p>{description}</p></div><button className={styles.primarySmall}><Plus size={16}/> Acción</button></div>{children}</div>
}

export default function PosWorkspace() {
  const { tiene } = useSesion()
  const [mode, setMode] = useState<PosMode>('touch')
  // Quien puede vender entra al punto de venta (SPEC 10.4, E2E-ACC-01); el resto, a su primera sección permitida.
  const [section, setSectionCruda] = useState(() => (tiene('ventas.crear') ? 'pos' : navItems.find((n) => n.permiso !== null && tiene(n.permiso))?.id ?? 'ninguna'))
  const setSection = (id: string) => {
    const item = navItems.find((n) => n.id === id)
    const permitido = id === 'settings' ? tiene(PERMISO_CONFIGURACION) : item !== undefined && item.permiso !== null && tiene(item.permiso)
    if (permitido) setSectionCruda(id)
  }
  const [modules, setModules] = useState<PosModules>({ pharmacy: true, warehouse: true })
  const [notice, setNotice] = useState('')
  const [businessName, setBusinessName] = useState('')
  const [businessRuc, setBusinessRuc] = useState('')
  const [establecimiento, setEstablecimiento] = useState<string | null>(null)
  const [sifen, setSifen] = useState<EstadoSifen | null>(null)
  // Nombre, RUC, establecimiento y estado de SIFEN salen de la configuración del emisor (quien no la puede ver, no los ve).
  useEffect(() => {
    if (!tiene('facturacion_electronica.ver')) return
    obtenerConfiguracion().then((c) => {
      if (c.emisor) { setBusinessName(c.emisor.nombreFantasia || c.emisor.razonSocial); setBusinessRuc(c.emisor.ruc) }
      setEstablecimiento(establecimientoDe(c))
      setSifen(estadoSifen(c))
    }).catch(() => {})
  }, [tiene])
  const [businessLogo, setBusinessLogo] = useState<string | null>(null)
  const [showBusinessLogo, setShowBusinessLogo] = useState(false)
  const [alertCount, setAlertCount] = useState(0)
  useEffect(() => {
    if (!tiene('articulos.ver')) return
    llamarApi<Alertas>('GET', '/api/farmacia/alertas').then((a) => setAlertCount(totalAlertas(a))).catch(() => {})
  }, [tiene])
  useEffect(() => { const onKey = (event: KeyboardEvent) => { if (event.key === 'F2') { event.preventDefault(); setSection('pos'); setMode('keyboard'); document.querySelector<HTMLInputElement>('input[aria-label="Buscar producto"]')?.focus() } }; window.addEventListener('keydown', onKey); return () => window.removeEventListener('keydown', onKey) })
  return <main className={styles.appShell}><TopBar mode={mode} setMode={setMode} onOpenDocuments={() => setSection('documents')} businessName={businessName} businessLogo={businessLogo} showBusinessLogo={showBusinessLogo} establecimiento={establecimiento} sifen={sifen}/><div className={styles.mainLayout}><Sidebar active={section} setActive={setSection} alerts={alertCount} businessName={businessName} businessRuc={businessRuc} businessLogo={businessLogo} showBusinessLogo={showBusinessLogo} sifen={sifen}/>{section === 'dashboard' ? <BillingDashboard onOpenDocuments={() => setSection('documents')}/> : section === 'sqlcoder' ? <SqlCoderView/> : section === 'pos' ? <PosVenta mode={mode}/> : section === 'documents' ? <PosVentasHistorial/> : section === 'products' ? <ProductManager/> : section === 'ajustes' ? <PosAjustes/> : section === 'modules' ? <ModuleSettingsView modules={modules} onChange={setModules}/> : section === 'settings' ? <PosPersonalization businessName={businessName} onBusinessNameChange={setBusinessName} ruc={businessRuc} onRucChange={setBusinessRuc} logo={businessLogo} onLogoChange={setBusinessLogo} showLogo={showBusinessLogo} onShowLogoChange={setShowBusinessLogo} onOpenSifen={tiene('facturacion_electronica.ver') ? () => setSection('sifen') : undefined}/> : <OperationsView section={section} onTotalAlertas={setAlertCount}/>}</div>{notice && <div role="status" className={styles.toast}><Check size={17}/>{notice}<button onClick={() => setNotice('')} aria-label="Cerrar aviso"><X size={15}/></button></div>}</main>
}
