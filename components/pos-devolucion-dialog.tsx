'use client'

import { useState, type FormEvent } from 'react'
import { RotateCcw, X } from 'lucide-react'
import { fechaDia, money } from '@/lib/format'
import { llamarApi, respondio } from '@/lib/api-cliente'
import type { ModoReintegro } from '@/lib/caja/reintegro'
import { uuidNuevo } from '@/lib/pos/uuid'
import type { DevolucionResumen, VentaDetalle } from '@/lib/pos-types'
import { redondeoDe } from '@/lib/ventas/redondeo'
import { useCaja } from './pos-caja-provider'
import PosReintegro from './pos-reintegro'
import { useEscape } from './usar-escape'
import estilos from './pos-devolucion-dialog.module.css'
import styles from './pos-workspace.module.css'

// Motivos de la nota de crédito (SIFEN, iMotEmi). La devolución de mercadería usa 2.
const MOTIVOS_SIFEN: { valor: number; texto: string }[] = [
  { valor: 2, texto: 'Devolución' }, { valor: 1, texto: 'Devolución y ajuste de precios' }, { valor: 3, texto: 'Descuento' },
  { valor: 4, texto: 'Bonificación' }, { valor: 5, texto: 'Crédito incobrable' }, { valor: 6, texto: 'Recupero de costo' },
  { valor: 7, texto: 'Recupero de gasto' }, { valor: 8, texto: 'Ajuste de precio' },
]

/**
 * Devolución parcial o total de una venta (SPEC 5.5). Con factura emite una nota de crédito; el stock vuelve al mismo
 * lote del que salió cada línea. Una factura innominada se nomina primero: por eso pide el cliente.
 */
export default function PosDevolucionDialog({ venta, onHecha, onCancelar }: {
  venta: VentaDetalle
  onHecha: (d: DevolucionResumen) => void
  onCancelar: () => void
}) {
  const { caja, porLaCaja } = useCaja()
  const disponibles = venta.items.filter((i) => i.cantidad - i.devuelto > 0)
  const [cantidades, setCantidades] = useState<Record<number, number>>({})
  const [motivoSifen, setMotivoSifen] = useState(2)
  const [motivo, setMotivo] = useState('')
  const [reintegro, setReintegro] = useState<ModoReintegro>('mismo')
  const pideCliente = venta.documentoId !== null && venta.cliente === null
  const [cliente, setCliente] = useState<{ tipo: 'ruc' | 'ci'; documento: string; nombre: string }>({ tipo: 'ci', documento: '', nombre: '' })
  // Una clave por ventana: si se pierde la respuesta y se vuelve a registrar, el servidor la reconoce y no devuelve otra vez.
  const [idempotencia] = useState(uuidNuevo)
  const [enviando, setEnviando] = useState(false)
  useEscape(enviando ? null : onCancelar)
  const [error, setError] = useState<string | null>(null)

  const elegidos = disponibles.filter((i) => (cantidades[i.id] ?? 0) > 0)
  // Solo referencia para el cajero: el servidor calcula el importe exacto, que es el total de la nota de crédito.
  const suma = elegidos.reduce((s, i) => s + Math.round((i.total * (cantidades[i.id] ?? 0)) / i.cantidad), 0)
  const estimado = suma - redondeoDe(suma, venta.redondeoActivo)

  function fijar(id: number, valor: number, maximo: number) {
    setCantidades((c) => ({ ...c, [id]: Math.max(0, Math.min(maximo, Math.floor(valor) || 0)) }))
  }

  async function enviar(e: FormEvent) {
    e.preventDefault()
    if (elegidos.length === 0) return setError('Indicá cuánto se devuelve de al menos una línea')
    if (motivo.trim().length < 5) return setError('El motivo debe tener al menos 5 caracteres')
    const doc = cliente.documento.trim()
    const nombre = cliente.nombre.trim()
    if (pideCliente && (doc === '' || nombre.length < 4)) return setError('La factura es innominada: para la nota de crédito hacen falta el documento y el nombre del cliente')
    setEnviando(true)
    setError(null)
    try {
      const d = await llamarApi<DevolucionResumen>('POST', `/api/ventas/${venta.id}/devoluciones`, {
        idempotencia,
        items: elegidos.map((i) => ({ ventaItemId: i.id, cantidad: cantidades[i.id] })),
        motivoSifen,
        motivo: motivo.trim(),
        ...(caja ? { cajaId: caja.id } : {}),
        reintegro,
        ...(pideCliente ? { cliente: cliente.tipo === 'ruc' ? { ruc: doc, nombre } : { documento: doc, documentoTipo: 1, nombre } } : {}),
      })
      onHecha(d)
    } catch (err) {
      if (respondio(err)) porLaCaja(err, () => setError(null))
      setError(respondio(err) ? err.message : 'No llegó la respuesta del servidor: puede que la devolución ya esté registrada. Volvé a apretar «Registrar devolución»; si ya estaba, no se hace otra vez.')
    } finally {
      setEnviando(false)
    }
  }

  return <div className={styles.modalBackdrop} role="presentation">
    <form className={styles.productModal} role="dialog" aria-modal="true" aria-labelledby="devolucion-titulo" onSubmit={enviar}>
      <div className={styles.modalHeading}><div><span className={styles.eyebrow}>VENTA N° {venta.id}{venta.documento ? ` · FACTURA ${venta.documento.numero}` : ''}</span><h2 id="devolucion-titulo">Devolución</h2></div><button type="button" onClick={onCancelar} disabled={enviando} aria-label="Cerrar"><X size={19}/></button></div>
      <p className={styles.paymentNote}>{venta.documento ? 'Se emite una nota de crédito electrónica.' : 'La venta no tiene factura: se registra la devolución y se repone el stock.'} Cada unidad vuelve al mismo lote del que salió.</p>
      <div className={styles.tableWrap}><table className={`${styles.dataTable} ${estilos.tabla}`}>
        <thead><tr><th>PRODUCTO</th><th>LOTE</th><th className={styles.numeric}>VENDIDO</th><th className={styles.numeric}>YA DEVUELTO</th><th className={styles.numeric}>DEVOLVER</th></tr></thead>
        <tbody>{disponibles.map((i) => {
          const maximo = i.cantidad - i.devuelto
          return <tr key={i.id}>
            <td><b>{i.descripcion}</b><small>{i.presentacionNombre}</small></td>
            <td>{i.numeroLote}{i.vencimiento ? <small>vto. {fechaDia(i.vencimiento)}</small> : null}</td>
            <td className={styles.numeric}>{i.cantidad}</td>
            <td className={styles.numeric}>{i.devuelto}</td>
            <td className={styles.numeric}><input type="number" min={0} max={maximo} value={cantidades[i.id] ?? 0} onChange={(e) => fijar(i.id, Number(e.target.value), maximo)} aria-label={`Cantidad a devolver de ${i.descripcion}`}/></td>
          </tr>
        })}</tbody>
      </table></div>
      <div className={styles.formActions}><button type="button" className={styles.secondaryButton} onClick={() => setCantidades(Object.fromEntries(disponibles.map((i) => [i.id, i.cantidad - i.devuelto])))}>Devolver todo</button><span>Importe estimado: <b>Gs. {money(estimado)}</b></span></div>
      <PosReintegro quedan={venta.porDevolver} monto={estimado} modo={reintegro} onModo={setReintegro}/>
      <div className={styles.formGrid}>
        {venta.documento && <label className={styles.cardSelectLabel}><span>Motivo para SIFEN</span><select value={motivoSifen} onChange={(e) => setMotivoSifen(Number(e.target.value))}>{MOTIVOS_SIFEN.map((m) => <option key={m.valor} value={m.valor}>{m.texto}</option>)}</select></label>}
        <label className={styles.cardSelectLabel}><span>Motivo (queda en la bitácora)</span><input value={motivo} onChange={(e) => setMotivo(e.target.value)} minLength={5} maxLength={500} required placeholder="Ej.: el cliente devuelve el producto cerrado"/></label>
        {pideCliente && <>
          <label className={styles.cardSelectLabel}><span>Documento del cliente</span><select value={cliente.tipo} onChange={(e) => setCliente((c) => ({ ...c, tipo: e.target.value as 'ruc' | 'ci' }))}><option value="ci">Cédula</option><option value="ruc">RUC (con DV)</option></select></label>
          <label className={styles.cardSelectLabel}><span>Número</span><input value={cliente.documento} onChange={(e) => setCliente((c) => ({ ...c, documento: e.target.value }))} placeholder={cliente.tipo === 'ruc' ? '80012345-6' : '1234567'} maxLength={20} required/></label>
          <label className={styles.cardSelectLabel}><span>Nombre o razón social</span><input value={cliente.nombre} onChange={(e) => setCliente((c) => ({ ...c, nombre: e.target.value }))} maxLength={250} required/></label>
        </>}
      </div>
      {pideCliente && <p className={styles.paymentNote}>La factura salió sin nombre: antes de la nota de crédito se la nomina con estos datos.</p>}
      {error && <p className={styles.logoError} role="alert">{error}</p>}
      <div className={styles.modalActions}><button type="button" className={styles.secondaryButton} onClick={onCancelar} disabled={enviando}>Cancelar</button><button type="submit" className={styles.primarySmall} disabled={enviando}><RotateCcw size={15}/> {enviando ? 'Registrando…' : 'Registrar devolución'}</button></div>
    </form>
  </div>
}
