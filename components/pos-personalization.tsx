'use client'

// Configuración › Apariencia e identidad del negocio.
// La apariencia la elige cada terminal (queda en el navegador); quien administra los ajustes puede guardar la
// suya como predeterminada de la farmacia: es con la que arranca una terminal nueva o la pantalla de ingreso.

import { useState } from 'react'
import type { ChangeEvent } from 'react'
import { Check, Contrast, ImagePlus, Loader2, Monitor, Moon, Palette, RotateCcw, Save, ShoppingCart, Sun, Trash2 } from 'lucide-react'
import { ajustesDeApariencia, type Apariencia, type Bordes, type Densidad, type Escala, type Modo, type Tema, type Tipografia } from '@/lib/apariencia'
import { llamarApi } from '@/lib/api-cliente'
import { useApariencia } from './pos-apariencia-provider'
import { useSesion } from './pos-sesion-provider'
import estilos from './pos-apariencia.module.css'
import styles from './pos-workspace.module.css'

type Props = {
  businessName: string
  onBusinessNameChange: (name: string) => void
  ruc: string
  onRucChange: (ruc: string) => void
  logo: string | null
  onLogoChange: (logo: string | null) => void
  showLogo: boolean
  onShowLogoChange: (show: boolean) => void
  /** Abre los parámetros de factura electrónica (fase 9): los datos fiscales reales viven en el motor SIFEN. */
  onOpenSifen?: () => void
}

const TEMAS: { id: Tema; nombre: string; nota: string }[] = [
  { id: 'bosque', nombre: 'Bosque', nota: 'Verde sereno' },
  { id: 'oceano', nombre: 'Océano', nota: 'Azul confiable' },
  { id: 'indigo', nombre: 'Índigo', nota: 'Sobrio y actual' },
  { id: 'violeta', nombre: 'Violeta', nota: 'Cálido y distinto' },
  { id: 'arcilla', nombre: 'Arcilla', nota: 'Cálido y cercano' },
  { id: 'pizarra', nombre: 'Pizarra', nota: 'Neutro y enfocado' },
]

const MODOS: { id: Modo; nombre: string; icono: typeof Sun }[] = [
  { id: 'claro', nombre: 'Claro', icono: Sun },
  { id: 'oscuro', nombre: 'Oscuro', icono: Moon },
  { id: 'auto', nombre: 'Automático', icono: Monitor },
]

const DENSIDADES: { id: Densidad; nombre: string }[] = [
  { id: 'compacta', nombre: 'Compacta' },
  { id: 'comoda', nombre: 'Cómoda' },
  { id: 'amplia', nombre: 'Amplia' },
]

const ESCALAS: { id: Escala; nombre: string }[] = [
  { id: '90', nombre: '90 %' },
  { id: '100', nombre: '100 %' },
  { id: '110', nombre: '110 %' },
  { id: '125', nombre: '125 %' },
]

const BORDES: { id: Bordes; nombre: string }[] = [
  { id: 'redondeado', nombre: 'Redondeado' },
  { id: 'suave', nombre: 'Suave' },
  { id: 'recto', nombre: 'Recto' },
]

const TIPOGRAFIAS: { id: Tipografia; nombre: string }[] = [
  { id: 'sistema', nombre: 'Del sistema' },
  { id: 'clasica', nombre: 'Clásica' },
  { id: 'legible', nombre: 'Letra grande' },
]

function Segmentado<T extends string>({
  etiqueta,
  ayuda,
  opciones,
  valor,
  onElegir,
}: {
  etiqueta: string
  ayuda?: string
  opciones: { id: T; nombre: string; icono?: typeof Sun }[]
  valor: T
  onElegir: (id: T) => void
}) {
  return (
    <div className={estilos.grupo}>
      <span id={`grupo-${etiqueta}`}>{etiqueta}</span>
      <div className={estilos.segmentado} role="group" aria-labelledby={`grupo-${etiqueta}`}>
        {opciones.map(({ id, nombre, icono: Icono }) => (
          <button
            key={id}
            type="button"
            className={valor === id ? estilos.elegido : ''}
            aria-pressed={valor === id}
            onClick={() => onElegir(id)}
          >
            {Icono && <Icono size={13} aria-hidden="true" />}
            {nombre}
          </button>
        ))}
      </div>
      {ayuda && <small>{ayuda}</small>}
    </div>
  )
}

/** Muestra en chico cómo queda la elección, sin salir de la pantalla. */
function VistaPrevia() {
  return (
    <div className={estilos.previa} aria-label="Vista previa de la apariencia">
      <div className={estilos.previaBarra}>
        <span className={estilos.previaMarca}><ShoppingCart size={14} aria-hidden="true" /></span>
        <b>Venta actual</b>
        <span className={estilos.previaEtiqueta}>SIFEN</span>
      </div>
      <div className={estilos.previaFila}><span>Paracetamol 500 mg · Caja x 20</span><b>18.000</b></div>
      <div className={estilos.previaFila}><span>Ibuprofeno 400 mg · Comprimido</span><b>1.300</b></div>
      <div className={estilos.previaTotal}><span>Total a pagar</span><span>Gs. 19.300</span></div>
      <button type="button" className={estilos.previaBoton} tabIndex={-1} aria-hidden="true">Cobrar</button>
    </div>
  )
}

export function PosPersonalization({
  businessName,
  onBusinessNameChange,
  ruc,
  onRucChange,
  logo,
  onLogoChange,
  showLogo,
  onShowLogoChange,
  onOpenSifen,
}: Props) {
  const { apariencia, cambiar, restablecer, propia } = useApariencia()
  const { tiene } = useSesion()
  const [logoError, setLogoError] = useState('')
  const [guardando, setGuardando] = useState(false)
  const [resultado, setResultado] = useState<{ ok: boolean; texto: string } | null>(null)

  const puedeGuardarPorDefecto = tiene('ajustes.editar')

  const handleLogo = (event: ChangeEvent<HTMLInputElement>) => {
    const file = event.target.files?.[0]
    event.target.value = ''
    if (!file) return
    if (!['image/png', 'image/jpeg', 'image/webp'].includes(file.type)) {
      setLogoError('Usá una imagen PNG, JPG o WebP.')
      return
    }
    if (file.size > 2 * 1024 * 1024) {
      setLogoError('El logo debe pesar menos de 2 MB.')
      return
    }
    const reader = new FileReader()
    reader.onload = () => {
      if (typeof reader.result === 'string') {
        onLogoChange(reader.result)
        onShowLogoChange(true)
        setLogoError('')
      }
    }
    reader.onerror = () => setLogoError('No se pudo leer la imagen. Intentalo de nuevo.')
    reader.readAsDataURL(file)
  }

  async function guardarPorDefecto() {
    setGuardando(true)
    setResultado(null)
    try {
      await llamarApi<Record<string, unknown>>('PUT', '/api/ajustes', ajustesDeApariencia(apariencia))
      setResultado({ ok: true, texto: 'Guardado: las terminales nuevas y la pantalla de ingreso arrancan así.' })
    } catch (e) {
      setResultado({ ok: false, texto: e instanceof Error ? e.message : 'No se pudo guardar la apariencia.' })
    } finally {
      setGuardando(false)
    }
  }

  const actualizar = (parcial: Partial<Apariencia>) => {
    cambiar(parcial)
    setResultado(null)
  }

  return (
    <section className={styles.contentView} aria-labelledby="personalization-title">
      <div className={styles.sectionTitle}>
        <div>
          <span className={styles.eyebrow}>TU ESPACIO DE TRABAJO</span>
          <h1 id="personalization-title">Apariencia y negocio</h1>
          <p>Ajustá colores, tamaño y comodidad de lectura. Los cambios se ven al instante y quedan en esta terminal.</p>
        </div>
        <Palette size={22} aria-hidden="true" />
      </div>

      <div className={estilos.panel}>
        <section className={estilos.bloque} aria-labelledby="tema-heading">
          <div className={estilos.tituloBloque}>
            <div>
              <h2 id="tema-heading">Tema de color</h2>
              <p>Elegí la paleta con la que trabaja tu equipo. Cambia toda la aplicación, también el ingreso.</p>
            </div>
            <div className={estilos.acciones}>
              {propia && (
                <button type="button" className={estilos.boton} onClick={restablecer}>
                  <RotateCcw size={14} aria-hidden="true" /> Volver a la de la farmacia
                </button>
              )}
              {puedeGuardarPorDefecto && (
                <button type="button" className={estilos.botonPrimario} onClick={() => void guardarPorDefecto()} disabled={guardando}>
                  {guardando ? <Loader2 size={14} className={estilos.girando} aria-hidden="true" /> : <Save size={14} aria-hidden="true" />}
                  {guardando ? 'Guardando…' : 'Guardar para la farmacia'}
                </button>
              )}
            </div>
          </div>

          <div className={estilos.temas} role="group" aria-label="Tema de color">
            {TEMAS.map((t) => (
              <button
                key={t.id}
                type="button"
                className={`${estilos.tema} ${apariencia.tema === t.id ? estilos.temaElegido : ''}`}
                onClick={() => actualizar({ tema: t.id })}
                aria-pressed={apariencia.tema === t.id}
              >
                <span className={estilos.muestra} data-tema={t.id} aria-hidden="true">
                  <i />
                  <i />
                  <i />
                </span>
                <span className={estilos.temaTexto}>
                  <b>{t.nombre}</b>
                  <small>{t.nota}</small>
                </span>
                {apariencia.tema === t.id && <Check size={16} className={estilos.tildeTema} aria-hidden="true" />}
              </button>
            ))}
          </div>

          {resultado && (
            <p className={`${estilos.aviso} ${resultado.ok ? estilos.ok : estilos.error}`} role="status">
              {resultado.ok ? <Check size={14} aria-hidden="true" /> : null}
              {resultado.texto}
            </p>
          )}
        </section>

        <section className={estilos.bloque} aria-labelledby="comodidad-heading">
          <div className={estilos.tituloBloque}>
            <div>
              <h2 id="comodidad-heading">Comodidad de lectura</h2>
              <p>Para una pantalla de mostrador conviene más tamaño; para un escritorio con mucho detalle, más densidad.</p>
            </div>
          </div>

          <div className={estilos.opciones}>
            <Segmentado etiqueta="Modo" opciones={MODOS} valor={apariencia.modo} onElegir={(modo) => actualizar({ modo })} ayuda="«Automático» sigue al sistema de la computadora." />
            <Segmentado etiqueta="Densidad" opciones={DENSIDADES} valor={apariencia.densidad} onElegir={(densidad) => actualizar({ densidad })} ayuda="Qué tan juntas van las filas y las tarjetas." />
            <Segmentado etiqueta="Tamaño" opciones={ESCALAS} valor={apariencia.escala} onElegir={(escala) => actualizar({ escala })} ayuda="Agranda o achica todo el sistema." />
            <Segmentado etiqueta="Bordes" opciones={BORDES} valor={apariencia.bordes} onElegir={(bordes) => actualizar({ bordes })} />
            <Segmentado etiqueta="Tipografía" opciones={TIPOGRAFIAS} valor={apariencia.tipografia} onElegir={(tipografia) => actualizar({ tipografia })} />
            <div className={estilos.grupo}>
              <span>Contraste</span>
              <label className={estilos.interruptor}>
                <input
                  type="checkbox"
                  checked={apariencia.contraste === 'alto'}
                  onChange={(e) => actualizar({ contraste: e.target.checked ? 'alto' : 'normal' })}
                />
                <span className={estilos.riel} aria-hidden="true" />
                <span className={estilos.etiquetaInterruptor}><Contrast size={13} aria-hidden="true" />Contraste alto</span>
              </label>
              <small>Letras más oscuras y bordes más marcados.</small>
            </div>
          </div>

          <div style={{ marginTop: 14 }}>
            <VistaPrevia />
          </div>
        </section>

        <section className={estilos.bloque} aria-labelledby="brand-heading">
          <div className={estilos.tituloBloque}>
            <div>
              <h2 id="brand-heading">Identidad del negocio</h2>
              <p>El nombre y el logo aparecen en el sistema y en la vista del comprobante.</p>
            </div>
          </div>
          <div className={styles.brandSettingsGrid}>
            <label className={styles.brandField}>Nombre comercial
              <input value={businessName} maxLength={60} onChange={(event) => onBusinessNameChange(event.target.value)} placeholder="Ej. Farmacia San Miguel" />
            </label>
            <label className={styles.brandField}>RUC
              <input value={ruc} maxLength={20} onChange={(event) => onRucChange(event.target.value)} placeholder="Ej. 80012345-6" />
            </label>
          </div>
          <div className={styles.logoSettings}>
            <div className={styles.logoPreview} aria-label={logo ? 'Vista previa del logo' : 'Vista previa del icono del negocio'}>
              {logo ? <img src={logo} alt="Logo del negocio" /> : <ImagePlus size={22} />}
            </div>
            <div className={styles.logoActions}>
              <b>Logo de la empresa</b>
              <small>PNG, JPG o WebP · máximo 2 MB</small>
              <div className={styles.logoButtons}>
                <label className={styles.logoUpload}>
                  <ImagePlus size={15} />{logo ? 'Cambiar logo' : 'Subir logo'}
                  <input type="file" accept="image/png,image/jpeg,image/webp" onChange={handleLogo} />
                </label>
                {logo && (
                  <button type="button" className={styles.logoRemove} onClick={() => { onLogoChange(null); setLogoError('') }}>
                    <Trash2 size={14} /> Quitar
                  </button>
                )}
              </div>
              {logoError && <span className={styles.logoError} role="alert">{logoError}</span>}
            </div>
          </div>
          <label className={styles.logoToggle}>
            <input type="checkbox" checked={showLogo} disabled={!logo} onChange={(event) => onShowLogoChange(event.target.checked)} />
            <span>Mostrar logo en el sistema y los comprobantes</span>
          </label>
        </section>

        {onOpenSifen && (
          <section className={estilos.bloque} aria-labelledby="fiscal-heading">
            <div className={estilos.tituloBloque}>
              <div>
                <h2 id="fiscal-heading">Datos fiscales y factura electrónica</h2>
                <p>La razón social, el RUC, los establecimientos, timbrados y el certificado que se usan en las facturas se configuran en «Factura electrónica».</p>
              </div>
              <button type="button" className={estilos.boton} onClick={onOpenSifen}>Abrir parámetros</button>
            </div>
          </section>
        )}
      </div>
    </section>
  )
}
