'use client'

import { useState, type FormEvent } from 'react'
import { Plus, Save, Trash2, X } from 'lucide-react'
import { ErrorApiPos, llamarApi } from '@/lib/api-cliente'
import type { ArticuloCatalogo, CondicionVenta } from '@/lib/pos-types'
import styles from './pos-workspace.module.css'

interface PresentacionBorrador {
  id?: number
  nombre: string
  factor: number
  precio: number
  /** Precio de lista (caja); '' = sin descuento predeterminado. */
  precioLista: string
  codigoItem: string
  esBase: boolean
  vendible: boolean
  codigosBarra: string
  /** No se edita acá, pero se manda igual: si falta, el servidor pone la predeterminada (77). */
  unidadMedidaSifen?: number
}

interface Borrador {
  sku: string
  nombreComercial: string
  categoria: string
  rubro: 'general' | 'farmacia' | 'bodega'
  laboratorio: string
  unidadBase: string
  controlaLote: boolean
  condicionVenta: CondicionVenta
  listaControl: string
  maxUnidadesPorReceta: string
  requiereCadenaFrio: boolean
  temperaturaMin: string
  temperaturaMax: string
  ivaTipo: 1 | 2 | 3 | 4
  ivaTasa: 0 | 5 | 10
  ivaBase: string
  stockMinimo: number
  activo: boolean
  /** Tampoco se editan acá: van como estaban. */
  color?: string
  icono?: string
  principios: { nombre: string; concentracion: string }[]
  presentaciones: PresentacionBorrador[]
}

const CONDICIONES: { valor: CondicionVenta; texto: string }[] = [
  { valor: 'venta_libre', texto: 'Venta libre' },
  { valor: 'bajo_receta', texto: 'Bajo receta' },
  { valor: 'receta_archivada', texto: 'Receta archivada' },
  { valor: 'controlado_psicotropico', texto: 'Controlado · psicotrópico' },
  { valor: 'controlado_estupefaciente', texto: 'Controlado · estupefaciente' },
]
const esControlada = (c: CondicionVenta) => c === 'controlado_psicotropico' || c === 'controlado_estupefaciente'

function desdeArticulo(a: ArticuloCatalogo | null): Borrador {
  if (!a) {
    return {
      sku: '', nombreComercial: '', categoria: 'General', rubro: 'farmacia', laboratorio: '', unidadBase: 'unidad', controlaLote: true,
      condicionVenta: 'venta_libre', listaControl: '', maxUnidadesPorReceta: '', requiereCadenaFrio: false, temperaturaMin: '', temperaturaMax: '',
      ivaTipo: 1, ivaTasa: 10, ivaBase: '', stockMinimo: 0, activo: true, principios: [{ nombre: '', concentracion: '' }],
      presentaciones: [{ nombre: 'Unidad', factor: 1, precio: 0, precioLista: '', codigoItem: '', esBase: true, vendible: true, codigosBarra: '' }],
    }
  }
  return {
    sku: a.sku, nombreComercial: a.nombreComercial, categoria: a.categoria, rubro: a.rubro, laboratorio: a.laboratorio ?? '', unidadBase: a.unidadBase,
    controlaLote: a.controlaLote, condicionVenta: a.condicionVenta, listaControl: a.listaControl ?? '',
    maxUnidadesPorReceta: a.maxUnidadesPorReceta?.toString() ?? '', requiereCadenaFrio: a.requiereCadenaFrio,
    temperaturaMin: a.temperaturaMin?.toString() ?? '', temperaturaMax: a.temperaturaMax?.toString() ?? '',
    ivaTipo: a.ivaTipo, ivaTasa: a.ivaTasa, ivaBase: a.ivaTipo === 4 ? String(a.ivaBase) : '', stockMinimo: a.stockMinimo, activo: a.activo,
    color: a.color, icono: a.icono,
    principios: a.principios.map((p) => ({ nombre: p.nombre, concentracion: p.concentracion ?? '' })),
    presentaciones: a.presentaciones.filter((p) => p.activo).map((p) => ({
      id: p.id, nombre: p.nombre, factor: p.factor, precio: p.precio, precioLista: p.precioLista?.toString() ?? '', codigoItem: p.codigoItem, esBase: p.esBase, vendible: p.vendible,
      codigosBarra: p.codigosBarra.join(', '), unidadMedidaSifen: p.unidadMedidaSifen,
    })),
  }
}

const numeroONulo = (v: string) => (v.trim() === '' ? null : Number(v))

function aEntrada(b: Borrador): Record<string, unknown> {
  return {
    sku: b.sku, nombreComercial: b.nombreComercial, categoria: b.categoria, rubro: b.rubro, laboratorio: b.laboratorio, unidadBase: b.unidadBase,
    controlaLote: b.controlaLote || esControlada(b.condicionVenta), condicionVenta: b.condicionVenta, listaControl: b.listaControl,
    maxUnidadesPorReceta: numeroONulo(b.maxUnidadesPorReceta), requiereCadenaFrio: b.requiereCadenaFrio,
    temperaturaMin: b.requiereCadenaFrio ? numeroONulo(b.temperaturaMin) : null, temperaturaMax: b.requiereCadenaFrio ? numeroONulo(b.temperaturaMax) : null,
    ivaTipo: b.ivaTipo, ivaTasa: b.ivaTipo === 2 || b.ivaTipo === 3 ? 0 : b.ivaTasa, ivaBase: b.ivaTipo === 4 ? Number(b.ivaBase) : undefined,
    stockMinimo: b.stockMinimo, activo: b.activo, color: b.color, icono: b.icono,
    principios: b.principios.filter((p) => p.nombre.trim() !== ''),
    presentaciones: b.presentaciones.map((p) => ({
      id: p.id, nombre: p.nombre, factor: p.factor, precio: p.precio, precioLista: numeroONulo(p.precioLista), codigoItem: p.codigoItem || `${b.sku}-${p.nombre.replace(/[^A-Za-z0-9]/g, '').slice(0, 8).toUpperCase()}`,
      esBase: p.esBase, vendible: p.vendible, codigosBarra: p.codigosBarra.split(/[\s,;]+/).filter(Boolean), unidadMedidaSifen: p.unidadMedidaSifen,
    })),
  }
}

export default function PosArticuloForm({ articulo, onClose, onGuardado }: { articulo: ArticuloCatalogo | null; onClose: () => void; onGuardado: (a: ArticuloCatalogo) => void }) {
  const [b, setB] = useState<Borrador>(() => desdeArticulo(articulo))
  const [error, setError] = useState<string | null>(null)
  const [guardando, setGuardando] = useState(false)
  const set = <K extends keyof Borrador>(k: K, v: Borrador[K]) => setB((x) => ({ ...x, [k]: v }))
  const setPres = (i: number, cambio: Partial<PresentacionBorrador>) => set('presentaciones', b.presentaciones.map((p, j) => (j === i ? { ...p, ...cambio } : cambio.esBase ? { ...p, esBase: false } : p)))
  const setPrin = (i: number, cambio: Partial<Borrador['principios'][number]>) => set('principios', b.principios.map((p, j) => (j === i ? { ...p, ...cambio } : p)))

  async function guardar(e: FormEvent) {
    e.preventDefault()
    setError(null)
    setGuardando(true)
    try {
      const a = articulo
        ? await llamarApi<ArticuloCatalogo>('PUT', `/api/articulos/${articulo.id}`, aEntrada(b))
        : await llamarApi<ArticuloCatalogo>('POST', '/api/articulos', aEntrada(b))
      onGuardado(a)
    } catch (err) {
      setError(err instanceof ErrorApiPos ? err.message : 'No se pudo guardar el artículo.')
    } finally {
      setGuardando(false)
    }
  }

  const controlado = esControlada(b.condicionVenta)
  return <div className={styles.modalBackdrop} role="presentation" onMouseDown={(e) => { if (e.target === e.currentTarget) onClose() }}>
    <section className={`${styles.productModal} ${styles.managerModal}`} role="dialog" aria-modal="true" aria-labelledby="titulo-articulo">
      <div className={styles.modalHeading}><div><span className={styles.eyebrow}>{articulo ? 'EDITAR ARTÍCULO' : 'NUEVO ARTÍCULO'}</span><h2 id="titulo-articulo">{articulo ? articulo.nombreComercial : 'Crear artículo'}</h2></div><button onClick={onClose} type="button" aria-label="Cerrar"><X size={19}/></button></div>
      <form onSubmit={guardar} className={styles.productForm}>
        <fieldset className={styles.formSection}><legend>Datos generales</legend><div className={styles.formGrid}>
          <label>Nombre comercial<input required maxLength={120} value={b.nombreComercial} onChange={(e) => set('nombreComercial', e.target.value)}/></label>
          <label>SKU<input required maxLength={40} pattern="[A-Za-z0-9._-]+" value={b.sku} onChange={(e) => set('sku', e.target.value)}/></label>
          <label>Categoría<input required maxLength={60} value={b.categoria} onChange={(e) => set('categoria', e.target.value)}/></label>
          <label>Rubro<select value={b.rubro} onChange={(e) => set('rubro', e.target.value as Borrador['rubro'])}><option value="farmacia">Farmacia</option><option value="general">General</option><option value="bodega">Bodega</option></select></label>
          <label>Laboratorio<input maxLength={120} value={b.laboratorio} onChange={(e) => set('laboratorio', e.target.value)}/></label>
          <label>Unidad base<input required maxLength={30} value={b.unidadBase} onChange={(e) => set('unidadBase', e.target.value)} placeholder="comprimido, ml, unidad"/></label>
          <label>Stock mínimo (unidades base)<input type="number" min={0} value={b.stockMinimo} onChange={(e) => set('stockMinimo', Number(e.target.value))}/></label>
          <label className={styles.switchLabel}><input type="checkbox" checked={b.activo} onChange={(e) => set('activo', e.target.checked)}/> Activo</label>
        </div></fieldset>

        <fieldset className={styles.formSection}><legend>Datos farmacéuticos</legend><div className={styles.formGrid}>
          <label>Condición de venta<select value={b.condicionVenta} onChange={(e) => set('condicionVenta', e.target.value as CondicionVenta)}>{CONDICIONES.map((c) => <option key={c.valor} value={c.valor}>{c.texto}</option>)}</select></label>
          <label className={styles.switchLabel}><input type="checkbox" checked={b.controlaLote || controlado} disabled={controlado} onChange={(e) => set('controlaLote', e.target.checked)}/> Controla lote y vencimiento</label>
          {controlado && <label>Lista de control<input maxLength={40} value={b.listaControl} onChange={(e) => set('listaControl', e.target.value)} placeholder="Lista IV"/></label>}
          {b.condicionVenta !== 'venta_libre' && <label>Máximo por receta (unidades base)<input type="number" min={1} value={b.maxUnidadesPorReceta} onChange={(e) => set('maxUnidadesPorReceta', e.target.value)}/></label>}
          <label className={styles.switchLabel}><input type="checkbox" checked={b.requiereCadenaFrio} onChange={(e) => set('requiereCadenaFrio', e.target.checked)}/> Cadena de frío</label>
          {b.requiereCadenaFrio && <><label>Temperatura mínima (°C)<input type="number" step="0.1" value={b.temperaturaMin} onChange={(e) => set('temperaturaMin', e.target.value)}/></label><label>Temperatura máxima (°C)<input type="number" step="0.1" value={b.temperaturaMax} onChange={(e) => set('temperaturaMax', e.target.value)}/></label></>}
        </div>
          <div className={styles.presentationHeading}><span>Principios activos y concentración</span><button type="button" className={styles.addPresentation} onClick={() => set('principios', [...b.principios, { nombre: '', concentracion: '' }])}><Plus size={14}/> Agregar</button></div>
          <div className={styles.presentationFormList}>{b.principios.map((p, i) => <div className={styles.presentationEditor} key={i}>
            <input aria-label={`Principio ${i + 1}`} value={p.nombre} onChange={(e) => setPrin(i, { nombre: e.target.value })} placeholder="Paracetamol"/>
            <input aria-label={`Concentración ${i + 1}`} value={p.concentracion} onChange={(e) => setPrin(i, { concentracion: e.target.value })} placeholder="500 mg"/>
            <button type="button" className={styles.removePresentation} onClick={() => set('principios', b.principios.filter((_, j) => j !== i))} aria-label="Quitar principio"><Trash2 size={14}/></button>
          </div>)}</div>
        </fieldset>

        <fieldset className={styles.formSection}><legend>IVA</legend><div className={styles.formGrid}>
          <label>Tipo<select value={b.ivaTipo} onChange={(e) => set('ivaTipo', Number(e.target.value) as Borrador['ivaTipo'])}><option value={1}>Gravado</option><option value={4}>Gravado parcial</option><option value={3}>Exento</option><option value={2}>Exonerado</option></select></label>
          {(b.ivaTipo === 1 || b.ivaTipo === 4) && <label>Tasa<select value={b.ivaTasa} onChange={(e) => set('ivaTasa', Number(e.target.value) as Borrador['ivaTasa'])}><option value={10}>10 %</option><option value={5}>5 %</option></select></label>}
          {b.ivaTipo === 4 && <label>Base gravada (%)<input required type="number" min={1} max={99} value={b.ivaBase} onChange={(e) => set('ivaBase', e.target.value)}/></label>}
        </div></fieldset>

        <fieldset className={styles.formSection}><legend>Presentaciones</legend>
          <div className={styles.presentationHeading}><span>Nombre · factor (unidades base) · precio de venta Gs. (se cobra) · precio de lista Gs. (el de la caja, opcional) · código de ítem · códigos de barra · base</span><button type="button" className={styles.addPresentation} onClick={() => set('presentaciones', [...b.presentaciones, { nombre: '', factor: 1, precio: 0, precioLista: '', codigoItem: '', esBase: false, vendible: true, codigosBarra: '' }])}><Plus size={14}/> Agregar</button></div>
          <div className={styles.presentationFormList}>{b.presentaciones.map((p, i) => {
            const lista = Number(p.precioLista)
            const descuento = p.precioLista.trim() !== '' && lista > p.precio ? Math.round(((lista - p.precio) * 100) / lista) : null
            return <div className={`${styles.presentationEditor} ${styles.presentationEditorPrecios}`} key={p.id ?? `n${i}`}>
              <input required aria-label={`Nombre presentación ${i + 1}`} value={p.nombre} onChange={(e) => setPres(i, { nombre: e.target.value })} placeholder="Caja x 20"/>
              <input required aria-label={`Factor presentación ${i + 1}`} type="number" min={1} value={p.factor} onChange={(e) => setPres(i, { factor: Number(e.target.value) })}/>
              <input required aria-label={`Precio presentación ${i + 1}`} title="Precio de venta: lo que se cobra" type="number" min={0} value={p.precio} onChange={(e) => setPres(i, { precio: Number(e.target.value) })}/>
              <input aria-label={`Precio de lista presentación ${i + 1}`} title="Precio de lista (el de la caja): la venta lo muestra y descuenta la diferencia" type="number" min={0} value={p.precioLista} onChange={(e) => setPres(i, { precioLista: e.target.value })} placeholder="Lista (opcional)"/>
              <button type="button" className={styles.removePresentation} onClick={() => set('presentaciones', b.presentaciones.filter((_, j) => j !== i))} aria-label="Quitar presentación"><Trash2 size={14}/></button>
              <div className={styles.presentationCodigos}>
                <input aria-label={`Código de ítem ${i + 1}`} value={p.codigoItem} onChange={(e) => setPres(i, { codigoItem: e.target.value })} placeholder="SKU-CJ20 (automático)"/>
                <input aria-label={`Códigos de barra ${i + 1}`} value={p.codigosBarra} onChange={(e) => setPres(i, { codigosBarra: e.target.value })} placeholder="7790001234567"/>
                <label className={styles.switchLabel}><input type="radio" name="presentacion-base" checked={p.esBase} onChange={() => setPres(i, { esBase: true, factor: 1 })}/> Base</label>
                {descuento !== null && <small>Descuento de lista {descuento} %</small>}
              </div>
            </div>
          })}</div>
        </fieldset>
        {error && <p className={styles.logoError} role="alert">{error}</p>}
        <div className={styles.formActions}><button type="button" className={styles.secondaryButton} onClick={onClose}>Cancelar</button><button type="submit" className={styles.primarySmall} disabled={guardando}><Save size={15}/> {guardando ? 'Guardando…' : 'Guardar'}</button></div>
      </form>
    </section>
  </div>
}
