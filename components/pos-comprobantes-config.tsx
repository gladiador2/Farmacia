'use client'

import { useCallback, useEffect, useMemo, useState, type ChangeEvent } from 'react'
import { ErrorApiPos, llamarApi } from '@/lib/api-cliente'
import { liquidar } from '@/lib/comprobantes/impuestos'
import type { ConfigTicket } from '@/lib/comprobantes/plantillas'
import type { EstadoComprobantes } from '@/lib/comprobantes/rutas'
import { renglonesTicket, type DatosTicket } from '@/lib/comprobantes/ticket'
import PosTicketPreview from './pos-ticket-preview'
import estilos from './pos-comprobantes-config.module.css'
import styles from './pos-workspace.module.css'

const INTERRUPTORES: Array<[keyof ConfigTicket, string]> = [
  ['mostrarLogo', 'Logo'], ['mostrarCajero', 'Cajero'], ['mostrarCliente', 'Cliente (siempre con factura)'],
  ['mostrarFechaHora', 'Fecha y hora (siempre con factura)'], ['mostrarCantidadArticulos', 'Cantidad de artículos'],
  ['mostrarLoteVencimiento', 'Lote y vencimiento'], ['mostrarPrincipioActivo', 'Principio activo'],
  ['mostrarCondicionVenta', 'Condición de venta'], ['mostrarAvisoCadenaFrio', 'Aviso de cadena de frío'],
]

function ejemplo(logoSha256: string | null, factura: boolean): DatosTicket {
  const items: DatosTicket['items'] = [
    { cantidad: 2, descripcion: 'Paracetamol 500 mg', presentacion: 'Blíster x 10', total: 19000, lote: 'PA-2029', vencimiento: '2029-12-31', principios: 'Paracetamol 500 mg', condicionVenta: 'venta_libre', esControlado: false, requiereCadenaFrio: false, recetaNumero: null },
    { cantidad: 1, descripcion: 'Insulina humana NPH', presentacion: 'Frasco 10 ml', total: 95000, lote: 'IN-2027', vencimiento: '2027-04-30', principios: 'Insulina humana 100 UI/ml', condicionVenta: 'bajo_receta', esControlado: false, requiereCadenaFrio: true, recetaNumero: null },
    { cantidad: 10, descripcion: 'Clonazepam 2 mg', presentacion: 'Comprimido', total: 16000, lote: 'CZ-2028', vencimiento: '2028-03-31', principios: 'Clonazepam 2 mg', condicionVenta: 'controlado_psicotropico', esControlado: true, requiereCadenaFrio: false, recetaNumero: 'R-000123' },
  ]
  const tasas = [{ ivaTipo: 1, ivaTasa: 10, ivaBase: 100 }, { ivaTipo: 1, ivaTasa: 5, ivaBase: 100 }, { ivaTipo: 1, ivaTasa: 10, ivaBase: 100 }]
  return {
    ventaId: 123, fecha: new Date().toISOString(), cajero: 'Cajero de ejemplo', cliente: { nombre: 'Cliente de ejemplo', documento: '1234567' },
    emisor: { ruc: '80000000-0', razonSocial: 'RAZÓN SOCIAL', nombreFantasia: 'Su farmacia', establecimiento: { codigo: '001', direccion: 'Dirección del local', ciudad: 'Ciudad', telefono: '021 000 000', email: null }, punto: '001', timbrado: { numero: '12345678', fechaInicio: '2026-01-01', fechaFin: null }, ambiente: 'test' },
    logoSha256, items, descuentoTotal: 0, total: 130000,
    liquidacion: liquidar(items.map((it, i) => ({ cantidad: it.cantidad, precioUnit: it.total / it.cantidad, total: it.total, ...(tasas[i] ?? tasas[0]!) }))),
    pagos: [{ tipo: 'efectivo', monto: 130000, entregado: 150000, vuelto: 20000 }],
    ...(factura ? { documento: { numero: '001-001-0000123', cdc: '01800000000001001000012322026010112345678901', qr: 'https://ekuatia.set.gov.py/consultas/qr?ejemplo' } } : {}),
  }
}

const renglonesTexto = (rs: string[]) => rs.join('\n')
const deTexto = (s: string) => s.split('\n')

export default function PosComprobantesConfig() {
  const [estado, setEstado] = useState<EstadoComprobantes | null>(null)
  const [config, setConfig] = useState<ConfigTicket | null>(null)
  const [factura, setFactura] = useState(false)
  const [aviso, setAviso] = useState('')
  const [error, setError] = useState<string | null>(null)
  const [guardando, setGuardando] = useState(false)

  const aplicar = useCallback((e: EstadoComprobantes) => { setEstado(e); setConfig(e.plantilla.config) }, [])
  useEffect(() => {
    llamarApi<EstadoComprobantes>('GET', '/api/comprobantes/plantilla').then(aplicar).catch((e: unknown) => setError(e instanceof ErrorApiPos ? e.message : 'No se pudo cargar la plantilla.'))
  }, [aplicar])

  const renglones = useMemo(() => (config && estado ? renglonesTicket(ejemplo(estado.logoSha256, factura), config) : []), [config, estado, factura])

  async function accion(metodo: 'PUT' | 'DELETE', ruta: string, cuerpo: unknown, ok: string) {
    setGuardando(true)
    setError(null)
    try {
      aplicar(await llamarApi<EstadoComprobantes>(metodo, ruta, cuerpo))
      setAviso(ok)
    } catch (e) {
      setError(e instanceof ErrorApiPos ? e.message : 'No se pudo guardar.')
    } finally {
      setGuardando(false)
    }
  }

  function subirLogo(ev: ChangeEvent<HTMLInputElement>) {
    const f = ev.target.files?.[0]
    ev.target.value = ''
    if (!f) return
    if (f.type !== 'image/png' && f.type !== 'image/jpeg') { setError('El logo es PNG o JPEG'); return }
    if (f.size > 500 * 1024) { setError('El logo puede pesar hasta 500 KB'); return }
    const lector = new FileReader()
    lector.onload = () => {
      const base64 = String(lector.result).split(',')[1] ?? ''
      void accion('PUT', '/api/comprobantes/logo', { tipoMime: f.type, contenidoBase64: base64 }, 'Logo actualizado')
    }
    lector.readAsDataURL(f)
  }

  if (!config || !estado) return <div className={styles.contentView}>{error ? <p className={styles.logoError} role="alert">{error}</p> : <p>Cargando…</p>}</div>
  const set = <K extends keyof ConfigTicket>(k: K, v: ConfigTicket[K]) => setConfig({ ...config, [k]: v })

  return <div className={styles.contentView}>
    <div className={styles.sectionTitle}><div><span className={styles.eyebrow}>COMPROBANTES</span><h1>Ticket y KuDE</h1><p>Plantilla versión {estado.plantilla.version}. Cada cambio guarda una versión nueva: las ventas anteriores se reimprimen como salieron.</p></div></div>
    {aviso && <p className={styles.moduleNotice} role="status">{aviso}</p>}
    {error && <p className={styles.logoError} role="alert">{error}</p>}
    <div className={`${styles.formGrid} ${estilos.paneles}`} style={{ alignItems: 'start' }}>
      <form className={styles.productForm} onSubmit={(e) => { e.preventDefault(); void accion('PUT', '/api/comprobantes/plantilla', config, 'Plantilla guardada') }}>
        <label>Ancho del papel<select value={config.anchoPapel} onChange={(e) => set('anchoPapel', Number(e.target.value) === 58 ? 58 : 80)}><option value={80}>80 mm</option><option value={58}>58 mm</option></select></label>
        <label>Encabezado (hasta 4 renglones de 42 caracteres)<textarea rows={4} value={renglonesTexto(config.encabezado)} onChange={(e) => set('encabezado', deTexto(e.target.value))} placeholder="Tel., redes, horario"/></label>
        <label>Mensaje final (hasta 3 renglones)<textarea rows={3} value={renglonesTexto(config.mensajeFinal)} onChange={(e) => set('mensajeFinal', deTexto(e.target.value))} placeholder="¡Gracias por su compra!"/></label>
        <label>Leyenda para controlados<input maxLength={84} value={config.leyendaControlados ?? ''} onChange={(e) => set('leyendaControlados', e.target.value || null)} placeholder="Dispensado bajo receta archivada"/></label>
        <label>Copias<select value={config.copias} onChange={(e) => set('copias', Number(e.target.value) === 2 ? 2 : 1)}><option value={1}>1</option><option value={2}>2</option></select></label>
        <fieldset className={styles.moduleFeatures}><legend>Mostrar</legend>{INTERRUPTORES.map(([k, etiqueta]) => <label key={k} className={styles.switchLabel}><input type="checkbox" checked={config[k] === true} onChange={(e) => set(k, e.target.checked as never)}/> {etiqueta}</label>)}</fieldset>
        <div className={styles.formActions}><button className={styles.primarySmall} type="submit" disabled={guardando}>Guardar versión nueva</button></div>

        <h2>Logo</h2>
        <p>{estado.logoSha256 ? 'Hay un logo cargado (se usa en el ticket y en el KuDE).' : 'Sin logo.'}</p>
        <div className={styles.formActions}>
          <label className={styles.secondaryButton}>Subir PNG o JPEG<input type="file" accept="image/png,image/jpeg" hidden onChange={subirLogo}/></label>
          {estado.logoSha256 && <button type="button" className={styles.secondaryButton} disabled={guardando} onClick={() => void accion('DELETE', '/api/comprobantes/logo', undefined, 'Logo quitado')}>Quitar logo</button>}
        </div>

        <h2>Factura electrónica</h2>
        <label>Formato del KuDE<select value={estado.kudeFormato} onChange={(e) => void accion('PUT', '/api/comprobantes/kude', { formato: e.target.value, impresionFactura: estado.impresionFactura }, 'Formato del KuDE guardado')}><option value="A4">A4</option><option value="Ticket">Ticket</option></select></label>
        <label>Al cobrar con factura, imprimir<select value={estado.impresionFactura} onChange={(e) => void accion('PUT', '/api/comprobantes/kude', { formato: estado.kudeFormato, impresionFactura: e.target.value }, 'Preferencia guardada')}><option value="kude_pdf">KuDE en PDF</option><option value="ticket">Ticket con factura</option></select></label>
      </form>
      <div>
        <div className={styles.filaControles}>
          <label className={styles.checkLabel}><input type="checkbox" checked={factura} onChange={(e) => setFactura(e.target.checked)}/> Ver como factura electrónica</label>
          <button type="button" className={styles.secondaryButton} onClick={() => window.print()}>Imprimir prueba</button>
        </div>
        <PosTicketPreview renglones={renglones} anchoPapel={config.anchoPapel}/>
      </div>
    </div>
  </div>
}
