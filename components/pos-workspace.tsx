'use client'

import { useEffect, useMemo, useRef, useState } from 'react'
import { Activity, AlertTriangle, Barcode, Bell, Check, ChevronDown, CircleHelp, Clock3, CreditCard, FileText, Grid2X2, Layers3, Minus, Package, Plus, Printer, Search, Settings2, ShieldCheck, ShoppingBag, ShoppingCart, SlidersHorizontal, Sparkles, ToggleLeft, Truck, X } from 'lucide-react'
import { documents, money, products } from '@/lib/pos-data'
import type { CartItem, PosMode, PosModules, Product, ProductPresentation, SifenDocument, SifenState } from '@/lib/pos-types'
import { ModuleSettingsView, ProductManager } from './pos-modules'
import { PosPersonalization } from './pos-personalization'
import BillingDashboard, { SqlCoderView } from './billing-dashboard'
import styles from './pos-workspace.module.css'

const navItems = [
  { id: 'dashboard', label: 'Facturación', icon: Activity },
  { id: 'pos', label: 'Punto de venta', icon: ShoppingCart },
  { id: 'sqlcoder', label: 'Consultas IA', icon: Sparkles },
  { id: 'products', label: 'Productos', icon: Package },
  { id: 'documents', label: 'Comprobantes', icon: FileText, count: '24' },
  { id: 'purchases', label: 'Compras', icon: Truck },
  { id: 'inventory', label: 'Kardex', icon: Layers3 },
  { id: 'alerts', label: 'Alertas de stock', icon: AlertTriangle },
  { id: 'modules', label: 'Módulos', icon: ToggleLeft },
]

export function PosModeSwitch({ mode, onChange }: { mode: PosMode; onChange: (mode: PosMode) => void }) {
  return <div className={styles.modeSwitch} role="group" aria-label="Modo de operación">
    <button type="button" onClick={() => onChange('touch')} className={mode === 'touch' ? styles.modeActive : ''} aria-pressed={mode === 'touch'}>▦ <span>Táctil</span></button>
    <button type="button" onClick={() => onChange('keyboard')} className={mode === 'keyboard' ? styles.modeActive : ''} aria-pressed={mode === 'keyboard'}>⌘ <span>Clásico</span></button>
  </div>
}

export function SifenStatusBadge({ state }: { state: SifenState }) {
  const labels = { approved: 'SIFEN conectado', contingency: 'Contingencia', rejected: 'Rechazado' }
  return <span className={`${styles.sifenBadge} ${styles[state]}`}><span className={styles.statusDot} />{labels[state]}</span>
}

function TopBar({ mode, setMode, onOpenDocuments, businessName, businessLogo, showBusinessLogo }: { mode: PosMode; setMode: (mode: PosMode) => void; onOpenDocuments: () => void; businessName: string; businessLogo: string | null; showBusinessLogo: boolean }) {
  return <header className={styles.topbar}>
    <div className={styles.brand}><div className={styles.brandMark}>{showBusinessLogo && businessLogo ? <img className={styles.brandLogoImage} src={businessLogo} alt={`Logo de ${businessName}`} /> : <Grid2X2 size={19} />}</div><div><strong>{businessName || 'Mi negocio'}</strong><small>NEXO POS</small></div></div>
    <div className={styles.topRight}><div className={styles.establishment}><span className={styles.liveDot} />Sucursal Centro <ChevronDown size={13} /></div><SifenStatusBadge state="approved" /><PosModeSwitch mode={mode} onChange={setMode} /><button className={styles.iconButton} aria-label="Notificaciones" onClick={onOpenDocuments}><Bell size={18}/><i /></button><div className={styles.userChip}><span>MR</span><div><b>María R.</b><small>Cajera · Caja 01</small></div><ChevronDown size={14}/></div></div>
  </header>
}

function Sidebar({ active, setActive, alerts, businessName, businessRuc, businessLogo, showBusinessLogo }: { active: string; setActive: (id: string) => void; alerts: number; businessName: string; businessRuc: string; businessLogo: string | null; showBusinessLogo: boolean }) {
  return <aside className={styles.sidebar}>
    <div className={styles.storeCard}><div className={styles.storeIcon}>{showBusinessLogo && businessLogo ? <img className={styles.brandLogoImage} src={businessLogo} alt=""/> : (businessName.trim().slice(0, 2).toUpperCase() || 'MI')}</div><div><b>{businessName || 'Mi negocio'}</b><small>RUC {businessRuc || 'Sin configurar'}</small></div><ChevronDown size={14}/></div>
    <div className={styles.navCaption}>OPERACIONES</div>
    <nav aria-label="Navegación principal">{navItems.map(({ id, label, icon: Icon, count }) => <button key={id} className={`${styles.navItem} ${active === id ? styles.navActive : ''}`} onClick={() => setActive(id)}><Icon size={17}/><span>{label}</span>{id === 'alerts' && alerts > 0 ? <i className={styles.navCount}>{alerts}</i> : count && <small>{count}</small>}</button>)}</nav>
    <div className={styles.sidebarBottom}><div className={styles.navCaption}>SISTEMA</div><button className={styles.navItem} onClick={() => setActive('settings')}><Settings2 size={17}/><span>Configuración</span></button><div className={styles.connection}><div className={styles.connectionIcon}><ShieldCheck size={16}/></div><div><b>Conexión segura</b><small>Conector SIFEN activo</small></div><span className={styles.liveDot}/></div><div className={styles.version}>NEXO POS <span>v2.4.0</span></div></div>
  </aside>
}

function ProductSearchBar({ query, setQuery, mode }: { query: string; setQuery: (value: string) => void; mode: PosMode }) {
  const input = useRef<HTMLInputElement>(null)
  useEffect(() => { if (mode === 'keyboard') input.current?.focus() }, [mode])
  return <div className={`${styles.searchBox} ${mode === 'keyboard' ? styles.searchFocused : ''}`}><Search size={17}/><input ref={input} value={query} onChange={event => setQuery(event.target.value)} placeholder={mode === 'keyboard' ? 'Escanear código o buscar producto…' : 'Buscar producto, SKU o código de barras'} aria-label="Buscar producto"/><kbd>{mode === 'keyboard' ? 'ESC' : '⌘ K'}</kbd>{mode === 'keyboard' && <Barcode size={18} className={styles.barcodeIcon}/>}</div>
}

function ProductCatalogGrid({ items, mode, modules, onAdd }: { items: Product[]; mode: PosMode; modules: PosModules; onAdd: (product: Product, presentation?: ProductPresentation, batchLotId?: string) => void }) {
  const [selected, setSelected] = useState<Record<string, string>>({})
  const [selectedLot, setSelectedLot] = useState<Record<string, string>>({})
  return <div className={`${styles.productGrid} ${mode === 'keyboard' ? styles.compactGrid : ''}`}>
    {items.map(product => {
      const specialized = product.module === 'pharmacy' ? modules.pharmacy : product.module === 'warehouse' ? modules.warehouse : false
      const options = specialized ? product.presentations ?? [] : []
      const presentation = options.find(item => item.label === selected[product.id]) ?? options[0]
      const today = new Date().toISOString().slice(0, 10)
      const availableLots = product.module === 'pharmacy' && modules.pharmacy ? (product.lots ?? []).filter(lot => lot.status !== 'expired' && lot.expiry >= today && lot.quantity > 0).sort((left, right) => left.expiry.localeCompare(right.expiry)) : []
      const lotId = selectedLot[product.id] ?? availableLots[0]?.id
      const unitPrice = presentation?.price ?? product.price
      return <article className={`${styles.productCard} ${styles[product.color]}`} key={product.id}>
        <div className={styles.productVisual}><span>{product.icon}</span><small>{product.category}</small></div>
        <div className={styles.productInfo}><strong>{product.name}</strong><span className={styles.productMeta}>{product.sku}{product.module === 'pharmacy' && modules.pharmacy && product.laboratory ? ` · ${product.laboratory}` : ''}</span>
          {product.module === 'pharmacy' && modules.pharmacy && <span className={styles.pharmacyMeta}>{product.activeIngredient ?? 'Principio activo pendiente'}{product.saleCondition ? ` · ${product.saleCondition}` : ''}</span>}
          {options.length > 0 && <label className={styles.cardSelectLabel}><span>Presentación</span><select aria-label={`Presentación de ${product.name}`} value={presentation?.label ?? ''} onChange={event => setSelected(current => ({ ...current, [product.id]: event.target.value }))}>{options.map(option => <option value={option.label} key={option.label}>{option.label} · Gs. {money(option.price)}</option>)}</select></label>}
          {availableLots.length > 0 && <label className={styles.cardSelectLabel}><span>Lote · FEFO</span><select aria-label={`Lote de ${product.name}`} value={lotId} onChange={event => setSelectedLot(current => ({ ...current, [product.id]: event.target.value }))}>{availableLots.map(lot => <option value={lot.id} key={lot.id}>{lot.id} · vence {lot.expiry.slice(0, 7)}</option>)}</select></label>}
          <div className={styles.productBottom}><b>Gs. {money(unitPrice)}</b><span className={`${styles.vatBadge} ${product.vat === 10 ? styles.vat10 : product.vat === 5 ? styles.vat5 : styles.vat0}`}>{product.vat ? `IVA ${product.vat}%` : 'Exento'}</span></div>
          <button className={styles.addProductButton} disabled={product.stock <= 0 || (product.module === 'pharmacy' && modules.pharmacy && availableLots.length === 0)} onClick={() => onAdd(product, presentation, lotId)} aria-label={`Agregar ${product.name}${presentation ? ` ${presentation.label}` : ''} al carrito`}><Plus size={15}/> Agregar</button>
        </div>
        {product.stock <= product.minimumStock && <span className={styles.stockWarning}><AlertTriangle size={12}/> {product.stock} {product.baseUnit ?? 'uds.'}</span>}
      </article>
    })}
    {items.length === 0 && <div className={styles.emptyProducts}>No se encontraron productos para esta búsqueda.</div>}
  </div>
}

function CartSummaryPanel({ cart, onQuantity, onRemove, onPay, mode }: { cart: CartItem[]; onQuantity: (lineId: string, amount: number) => void; onRemove: (lineId: string) => void; onPay: () => void; mode: PosMode }) {
  const priceOf = (item: CartItem) => item.presentation?.price ?? item.product.price
  const subtotal = cart.reduce((sum, item) => sum + priceOf(item) * item.quantity, 0)
  const iva5 = cart.filter(item => item.product.vat === 5).reduce((sum, item) => sum + (priceOf(item) * item.quantity * 5 / 105), 0)
  const iva10 = cart.filter(item => item.product.vat === 10).reduce((sum, item) => sum + (priceOf(item) * item.quantity * 10 / 110), 0)
  return <section className={`${styles.cartPanel} ${mode === 'keyboard' ? styles.keyboardCart : ''}`}>
    <div className={styles.cartHeader}><div><h2>Venta actual</h2><span>Ticket #00482 <span className={styles.sep}>·</span> Hoy, 10:48</span></div><button onClick={() => cart.forEach(item => onRemove(item.lineId))} disabled={!cart.length} className={styles.clearButton}>Limpiar</button></div>
    <div className={styles.customerLine}><div className={styles.customerAvatar}>CF</div><div><b>Consumidor Final</b><small>RUC 44444401-7</small></div><button aria-label="Cambiar cliente" className={styles.customerChange}>Cambiar</button></div>
    <div className={styles.cartColumns}><span>PRODUCTO</span><span>CANT.</span><span>IMPORTE</span></div>
    <div className={styles.cartItems}>{cart.length === 0 ? <div className={styles.emptyCart}><div><ShoppingBag size={22}/></div><b>Tu venta comienza aquí</b><span>Selecciona productos del catálogo para agregarlos</span></div> : cart.map(item => <div className={styles.cartRow} key={item.lineId}><div className={styles.cartProduct}><span className={`${styles.miniIcon} ${styles[item.product.color]}`}>{item.product.icon}</span><div><b>{item.product.name}</b><small>{item.presentation?.label ?? 'Unidad'} · ×{item.presentation?.factor ?? 1} {item.product.baseUnit ?? 'uds.'} · IVA {item.product.vat}%{item.batchLotId ? ` · ${item.batchLotId}` : ''}</small></div><button className={styles.removeItem} onClick={() => onRemove(item.lineId)} aria-label={`Quitar ${item.product.name}`}><X size={14}/></button></div><div className={styles.qtyControl}><button aria-label="Reducir cantidad" onClick={() => onQuantity(item.lineId, -1)}><Minus size={13}/></button><span>{item.quantity}</span><button aria-label="Aumentar cantidad" onClick={() => onQuantity(item.lineId, 1)}><Plus size={13}/></button></div><b className={styles.lineTotal}>{money(priceOf(item) * item.quantity)}</b></div>)}</div>
    <div className={styles.cartTotals}><div><span>Subtotal</span><b>Gs. {money(subtotal)}</b></div><div><span>IVA 5% <small>incluido</small></span><b>Gs. {money(iva5)}</b></div><div><span>IVA 10% <small>incluido</small></span><b>Gs. {money(iva10)}</b></div><div className={styles.grandTotal}><span>Total a pagar</span><b><small>Gs.</small> {money(subtotal)}</b></div></div>
    <div className={styles.cartActions}><button className={styles.payButton} onClick={onPay} disabled={!cart.length}><CreditCard size={18}/> Cobrar <kbd>F8</kbd><span>Gs. {money(subtotal)}</span></button><div className={styles.paymentMethods}><span>Efectivo</span><span>Tarjeta</span><span>Transferencia / QR</span></div></div>
    {mode === 'keyboard' && <div className={styles.keyboardHints}><kbd>F2</kbd> Buscar <kbd>F4</kbd> Cliente <kbd>F8</kbd> Cobrar <kbd>ESC</kbd> Limpiar</div>}
  </section>
}

function KudePreviewModal({ document, onClose, businessName, businessRuc, businessLogo, showBusinessLogo }: { document: SifenDocument; onClose: () => void; businessName: string; businessRuc: string; businessLogo: string | null; showBusinessLogo: boolean }) {
  return <div className={styles.modalBackdrop} role="presentation" onMouseDown={event => { if (event.target === event.currentTarget) onClose() }}><section className={styles.kudeModal} role="dialog" aria-modal="true" aria-labelledby="kude-title"><div className={styles.modalHeading}><div><span className={styles.eyebrow}>REPRESENTACIÓN GRÁFICA</span><h2 id="kude-title">KuDE · Factura electrónica</h2></div><button onClick={onClose} aria-label="Cerrar"><X size={19}/></button></div><div className={styles.kudePaper}><div className={styles.kudeBrand}><div className={styles.brandMark}>{showBusinessLogo && businessLogo ? <img className={styles.brandLogoImage} src={businessLogo} alt={`Logo de ${businessName}`}/> : <Grid2X2 size={17}/>}</div><div><b>{businessName || 'Mi negocio'}</b><small>RUC {businessRuc || 'Sin configurar'} · Asunción, Paraguay</small></div></div><div className={styles.kudeDoc}><b>FACTURA ELECTRÓNICA</b><span>Timbrado Nº 18234567</span><span>001-001-{document.number.slice(-7)}</span><span>Fecha: 19/05/2026</span></div><div className={styles.kudeData}><div>Receptor <b>{document.customer}</b></div><div>RUC / CI <b>{document.ruc}</b></div></div><div className={styles.kudeItems}><div>DESCRIPCIÓN <span>MONTO (Gs.)</span></div><div>Venta de productos <b>{money(document.total)}</b></div><div>IVA incluido <b>{money(document.total * .1 / 1.1)}</b></div><strong>TOTAL <b>Gs. {money(document.total)}</b></strong></div><div className={styles.qrSection}><div className={styles.qrMock}><span>▦</span><span>▦</span><span>▦</span><span>▦</span><span>▦</span><span>▦</span><span>▦</span><span>▦</span><span>▦</span></div><div><b>Consulte la validez de esta factura</b><small>CDC: {document.cdc}</small></div></div><div className={styles.kudeFoot}>ESTE DOCUMENTO ES UNA REPRESENTACIÓN GRÁFICA DE UN DOCUMENTO ELECTRÓNICO</div></div><div className={styles.modalActions}><button className={styles.secondaryButton} onClick={onClose}>Cerrar</button><button className={styles.primarySmall} onClick={() => window.print()}><Printer size={15}/> Imprimir KuDE</button></div></section></div>
}

function PaymentModal({ total, onClose, onConfirm }: { total: number; onClose: () => void; onConfirm: () => void }) {
  const [method, setMethod] = useState('Efectivo')
  const [received, setReceived] = useState(String(total))
  const change = Math.max(0, (Number(received) || 0) - total)
  return <div className={styles.modalBackdrop} role="presentation" onMouseDown={event => { if (event.target === event.currentTarget) onClose() }}><section className={styles.paymentModal} role="dialog" aria-modal="true" aria-labelledby="payment-title"><div className={styles.modalHeading}><div><span className={styles.eyebrow}>FINALIZAR VENTA</span><h2 id="payment-title">Cobrar venta</h2></div><button onClick={onClose} aria-label="Cerrar"><X size={19}/></button></div><div className={styles.paymentTotal}><span>Total a pagar</span><b>Gs. {money(total)}</b></div><label className={styles.fieldLabel}>MEDIO DE PAGO</label><div className={styles.methodGrid}>{['Efectivo', 'Débito', 'Crédito', 'Transferencia / QR'].map(item => <button key={item} className={method === item ? styles.methodActive : ''} onClick={() => setMethod(item)}>{item}</button>)}</div>{method === 'Efectivo' && <><label className={styles.fieldLabel} htmlFor="received">MONTO RECIBIDO</label><input id="received" className={styles.receivedInput} type="number" min={total} value={received} onChange={event => setReceived(event.target.value)}/><div className={styles.changeRow}><span>Vuelto</span><b>Gs. {money(change)}</b></div><div className={styles.numpad}>{['1','2','3','4','5','6','7','8','9','00','0','⌫'].map(key => <button key={key} onClick={() => setReceived(current => key === '⌫' ? current.slice(0,-1) : `${current}${key}`)}>{key}</button>)}</div></>}<button className={styles.confirmButton} onClick={onConfirm}><Check size={18}/> Confirmar y emitir DE</button><p className={styles.paymentNote}><ShieldCheck size={14}/> Se enviará el comprobante electrónico a SIFEN</p></section></div>
}

function DocumentsView({ onKude }: { onKude: (doc: SifenDocument) => void }) {
  return <div className={styles.contentView}><div className={styles.sectionTitle}><div><span className={styles.eyebrow}>DOCUMENTOS ELECTRÓNICOS</span><h1>Comprobantes</h1><p>Historial de documentos emitidos y su estado en SIFEN.</p></div><button className={styles.secondaryButton}><SlidersHorizontal size={15}/> Filtros</button></div><div className={styles.tablePanel}><div className={styles.tableToolbar}><div className={styles.searchBox}><Search size={16}/><input placeholder="Buscar por CDC, RUC o número"/></div><div className={styles.filterPills}><button className={styles.filterSelected}>Todos <span>24</span></button><button>Aprobados</button><button>Contingencia</button></div></div><div className={styles.tableWrap}><table className={styles.dataTable}><thead><tr><th>COMPROBANTE</th><th>CLIENTE</th><th>FECHA</th><th>TOTAL</th><th>ESTADO SIFEN</th><th></th></tr></thead><tbody>{documents.map(doc => <tr key={doc.id}><td><b>{doc.number}</b><small>CDC {doc.cdc}</small></td><td>{doc.customer}<small>RUC {doc.ruc}</small></td><td>{doc.date}</td><td className={styles.numeric}>Gs. {money(doc.total)}</td><td><SifenStatusBadge state={doc.state}/></td><td><button className={styles.rowAction} onClick={() => onKude(doc)} aria-label="Ver KuDE"><FileText size={16}/></button></td></tr>)}</tbody></table></div></div></div>
}

function OperationsView({ section }: { section: string }) {
  const title = section === 'purchases' ? 'Registro de compras' : section === 'inventory' ? 'Kardex de inventario' : 'Alertas de inventario'
  return <div className={styles.contentView}><div className={styles.sectionTitle}><div><span className={styles.eyebrow}>INVENTARIO · GESTIÓN</span><h1>{title}</h1><p>{section === 'purchases' ? 'Control de ingresos y actualización de costo promedio ponderado.' : section === 'inventory' ? 'Movimientos físicos y valorizados de inventario.' : 'Productos bajo mínimo y lotes próximos a vencer.'}</p></div><button className={styles.primarySmall}><Plus size={16}/> {section === 'purchases' ? 'Nueva compra' : section === 'alerts' ? 'Ver inventario' : 'Ajuste manual'}</button></div><div className={styles.metricStrip}><div><span>VALOR EN STOCK</span><b>Gs. 18.420.500</b><small><Activity size={13}/> Valorizado a CPP</small></div><div><span>UNIDADES EN STOCK</span><b>2.481 <small>uds.</small></b><small>En 146 productos</small></div><div><span>COSTO PROMEDIO PONDERADO</span><b>Gs. 7.426 <small>/ ud.</small></b><small>Actualizado en tiempo real</small></div></div><div className={styles.tablePanel}><div className={styles.tableToolbar}><div className={styles.searchBox}><Search size={16}/><input placeholder="Buscar producto o SKU"/></div><button className={styles.secondaryButton}><SlidersHorizontal size={15}/> Filtrar</button></div><div className={styles.tableWrap}><table className={styles.dataTable}><thead><tr><th>PRODUCTO / SKU</th><th>MOVIMIENTO</th><th>FECHA</th><th>UNIDADES BASE</th><th>COSTO CPP</th><th>SALDO VALORIZADO</th></tr></thead><tbody>{[['Paracetamol 500mg','FAR-001','Compra · Farmacenter','19 may 10:12','+120','Gs. 5.240','Gs. 648.000'],['Agua mineral 500ml','BEB-003','Venta · Pack x6','19 may 09:48','−6','Gs. 3.850','Gs. 577.500'],['Amoxicilina 500mg','FAR-024','Stock crítico','18 may 16:30','8 uds.','Gs. 21.400','Gs. 171.200'],['Yerba mate 1kg','ALM-042','Stock bajo','18 may 14:04','6 uds.','Gs. 14.200','Gs. 85.200']].map((row, i) => <tr key={i}><td><b>{row[0]}</b><small>{row[1]}</small></td><td>{row[2]}</td><td>{row[3]}</td><td className={styles.numeric}>{row[4]}</td><td className={styles.numeric}>{row[5]}</td><td className={styles.numeric}>{row[6]}</td></tr>)}</tbody></table></div></div></div>
}

export default function PosWorkspace() {
  const [mode, setMode] = useState<PosMode>('touch')
  const [section, setSection] = useState('pos')
  const [query, setQuery] = useState('')
  const [category, setCategory] = useState('Todos')
  const [cart, setCart] = useState<CartItem[]>([])
  const [productCatalog, setProductCatalog] = useState<Product[]>(products)
  const [modules, setModules] = useState<PosModules>({ pharmacy: true, warehouse: true })
  const [paymentOpen, setPaymentOpen] = useState(false)
  const [kudeDocument, setKudeDocument] = useState<SifenDocument | null>(null)
  const [notice, setNotice] = useState('')
  const [theme, setTheme] = useState<'forest' | 'ocean' | 'clay' | 'slate'>('forest')
  const [businessName, setBusinessName] = useState('COMERCIAL SAN MIGUEL')
  const [businessRuc, setBusinessRuc] = useState('80012345-6')
  const [businessLogo, setBusinessLogo] = useState<string | null>(null)
  const [showBusinessLogo, setShowBusinessLogo] = useState(false)
  const categories = ['Todos', ...Array.from(new Set(productCatalog.map(product => product.category)))]
  const filtered = useMemo(() => productCatalog.filter(product => (category === 'Todos' || product.category === category) && `${product.name} ${product.sku} ${product.barcode}`.toLowerCase().includes(query.toLowerCase())), [category, query, productCatalog])
  const total = cart.reduce((sum, item) => sum + (item.presentation?.price ?? item.product.price) * item.quantity, 0)
  const alertCount = productCatalog.filter(product => product.stock <= product.minimumStock).length
  const addProduct = (product: Product, presentation?: ProductPresentation, batchLotId?: string) => {
    const requiredUnits = presentation?.factor ?? 1
    const alreadyReserved = cart.filter(item => item.product.id === product.id).reduce((sum, item) => sum + item.quantity * (item.presentation?.factor ?? 1), 0)
    const selectedLot = product.lots?.find(lot => lot.id === batchLotId)
    const lotReserved = selectedLot ? cart.filter(item => item.product.id === product.id && item.batchLotId === batchLotId).reduce((sum, item) => sum + item.quantity * (item.presentation?.factor ?? 1), 0) : 0
    if (alreadyReserved + requiredUnits > product.stock || (selectedLot && lotReserved + requiredUnits > selectedLot.quantity)) {
      setNotice(`Stock insuficiente para ${product.name}`)
      window.setTimeout(() => setNotice(''), 3500)
      return
    }
    const lineId = `${product.id}|${presentation?.label ?? 'base'}|${batchLotId ?? ''}`
    setCart(current => {
      const existing = current.find(item => item.lineId === lineId)
      return existing ? current.map(item => item.lineId === lineId ? { ...item, quantity: item.quantity + 1 } : item) : [...current, { lineId, product, quantity: 1, presentation, batchLotId }]
    })
  }
  const updateQuantity = (lineId: string, amount: number) => {
    const target = cart.find(item => item.lineId === lineId)
    if (!target) return
    if (amount > 0) {
      const unitsAfterChange = cart.filter(item => item.product.id === target.product.id).reduce((sum, item) => sum + (item.lineId === lineId ? item.quantity + amount : item.quantity) * (item.presentation?.factor ?? 1), 0)
      const lotAfterChange = target.batchLotId ? cart.filter(item => item.product.id === target.product.id && item.batchLotId === target.batchLotId).reduce((sum, item) => sum + (item.lineId === lineId ? item.quantity + amount : item.quantity) * (item.presentation?.factor ?? 1), 0) : 0
      const lot = target.product.lots?.find(item => item.id === target.batchLotId)
      if (unitsAfterChange > target.product.stock || (lot && lotAfterChange > lot.quantity)) {
        setNotice(`Stock insuficiente para ${target.product.name}`)
        window.setTimeout(() => setNotice(''), 3500)
        return
      }
    }
    setCart(current => current.map(item => item.lineId === lineId ? { ...item, quantity: item.quantity + amount } : item).filter(item => item.quantity > 0))
  }
  const removeProduct = (lineId: string) => setCart(current => current.filter(item => item.lineId !== lineId))
  const finishSale = () => { const doc = { id: `d${Date.now()}`, state: 'approved' as SifenState, cdc: '01800123456001001000012342026051912345678901234', number: '001-001-0001235', customer: 'Consumidor Final', ruc: '44444401-7', total, date: '19 may · ahora' }; setProductCatalog(current => current.map(product => { const soldItems = cart.filter(item => item.product.id === product.id); const soldUnits = soldItems.reduce((sum, item) => sum + item.quantity * (item.presentation?.factor ?? 1), 0); if (!soldUnits) return product; const lots = product.lots?.map(lot => { const lotUnits = soldItems.filter(item => item.batchLotId === lot.id).reduce((sum, item) => sum + item.quantity * (item.presentation?.factor ?? 1), 0); return { ...lot, quantity: Math.max(0, lot.quantity - lotUnits) } }); return { ...product, stock: Math.max(0, product.stock - soldUnits), lots } })); setPaymentOpen(false); setCart([]); setNotice('Documento aprobado por SIFEN · 001-001-0001235'); setKudeDocument(doc); window.setTimeout(() => setNotice(''), 5000) }
  useEffect(() => { const onKey = (event: KeyboardEvent) => { if (event.key === 'F2') { event.preventDefault(); setSection('pos'); setMode('keyboard'); document.querySelector<HTMLInputElement>('input[aria-label="Buscar producto"]')?.focus() } if (event.key === 'F8' && cart.length) { event.preventDefault(); setPaymentOpen(true) } if (event.key === 'Escape') { setQuery(''); if (paymentOpen) setPaymentOpen(false) } }; window.addEventListener('keydown', onKey); return () => window.removeEventListener('keydown', onKey) }, [cart.length, paymentOpen])
  return <main className={styles.appShell} data-theme={theme}><TopBar mode={mode} setMode={setMode} onOpenDocuments={() => setSection('documents')} businessName={businessName} businessLogo={businessLogo} showBusinessLogo={showBusinessLogo}/><div className={styles.mainLayout}><Sidebar active={section} setActive={setSection} alerts={alertCount} businessName={businessName} businessRuc={businessRuc} businessLogo={businessLogo} showBusinessLogo={showBusinessLogo}/>{section === 'dashboard' ? <BillingDashboard onOpenDocuments={() => setSection('documents')}/> : section === 'sqlcoder' ? <SqlCoderView/> : section === 'pos' ? <div className={`${styles.workspace} ${mode === 'keyboard' ? styles.keyboardWorkspace : ''}`}><section className={styles.catalogPane}><div className={styles.pageHeading}><div><span className={styles.eyebrow}>MARTES, 19 DE MAYO · CAJA 01</span><h1>Hola, María <span>—</span></h1><p>Lista para una nueva venta.</p></div><button className={styles.helpButton} title="Ayuda"><CircleHelp size={18}/></button></div><ProductSearchBar query={query} setQuery={setQuery} mode={mode}/><div className={styles.categoryRow} role="group" aria-label="Filtrar por categoría">{categories.map((item, index) => <button key={item} onClick={() => setCategory(item)} className={category === item ? styles.categoryActive : ''}>{item}{item === 'Todos' && <small>{productCatalog.length}</small>}</button>)}<button className={styles.filterButton} aria-label="Más filtros"><SlidersHorizontal size={16}/></button></div><div className={styles.catalogTitle}><div><h2>Productos</h2><span>{filtered.length} productos disponibles</span></div><button><span>Más vendidos</span><ChevronDown size={14}/></button></div><ProductCatalogGrid items={filtered} mode={mode} modules={modules} onAdd={addProduct}/><div className={styles.catalogFoot}><span><Sparkles size={14}/> Toca un producto para agregarlo</span><span><Clock3 size={14}/> Última sincronización hace 2 min</span></div></section><CartSummaryPanel cart={cart} onQuantity={updateQuantity} onRemove={removeProduct} onPay={() => setPaymentOpen(true)} mode={mode}/></div> : section === 'documents' ? <DocumentsView onKude={setKudeDocument}/> : section === 'products' ? <ProductManager products={productCatalog} modules={modules} onSave={product => setProductCatalog(current => current.some(item => item.id === product.id) ? current.map(item => item.id === product.id ? product : item) : [product, ...current])} onImport={setProductCatalog} onDelete={productId => { setProductCatalog(current => current.filter(product => product.id !== productId)); setCart(current => current.filter(item => item.product.id !== productId)) }}/> : section === 'modules' ? <ModuleSettingsView modules={modules} onChange={setModules}/> : section === 'settings' ? <PosPersonalization theme={theme} onThemeChange={setTheme} businessName={businessName} onBusinessNameChange={setBusinessName} ruc={businessRuc} onRucChange={setBusinessRuc} logo={businessLogo} onLogoChange={setBusinessLogo} showLogo={showBusinessLogo} onShowLogoChange={setShowBusinessLogo}/> : <OperationsView section={section}/>}</div>{notice && <div role="status" className={styles.toast}><Check size={17}/>{notice}<button onClick={() => setNotice('')} aria-label="Cerrar aviso"><X size={15}/></button></div>}{paymentOpen && <PaymentModal total={total} onClose={() => setPaymentOpen(false)} onConfirm={finishSale}/ >}{kudeDocument && <KudePreviewModal document={kudeDocument} onClose={() => setKudeDocument(null)} businessName={businessName} businessRuc={businessRuc} businessLogo={businessLogo} showBusinessLogo={showBusinessLogo}/>}</main>
}
