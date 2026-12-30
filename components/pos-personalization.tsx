'use client'

// Configuración › Apariencia e identidad del negocio.
// La apariencia la elige cada terminal (queda en el navegador); quien administra los ajustes puede guardar la
// suya como predeterminada de la farmacia: es con la que arranca una terminal nueva o la pantalla de ingreso.

import { useState } from 'react'
import { useRouter } from 'next/navigation'
import { Check, Contrast, Loader2, Monitor, Moon, Palette, RotateCcw, Save, ShoppingCart, Sun } from 'lucide-react'
import { ajustesDeApariencia, type Apariencia, type Bordes, type Densidad, type Escala, type Modo, type Tema, type Tipografia } from '@/lib/apariencia'
import { llamarApi } from '@/lib/api-cliente'
import type { Negocio } from '@/lib/pos/negocio'
import { useApariencia } from './pos-apariencia-provider'
import PosIdentidad from './pos-identidad'
import { useSesion } from './pos-sesion-provider'
import estilos from './pos-apariencia.module.css'
import styles from './pos-workspace.module.css'

type Props = {
  negocio: Negocio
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

export function PosPersonalization({ negocio, onOpenSifen }: Props) {
  const { apariencia, cambiar, restablecer, propia } = useApariencia()
  const { tiene } = useSesion()
  const router = useRouter()
  const [guardando, setGuardando] = useState(false)
  const [resultado, setResultado] = useState<{ ok: boolean; texto: string } | null>(null)

  const puedeGuardarPorDefecto = tiene('ajustes.editar')

  async function guardarPorDefecto() {
    setGuardando(true)
    setResultado(null)
    try {
      await llamarApi<Record<string, unknown>>('PUT', '/api/ajustes', ajustesDeApariencia(apariencia))
      setResultado({ ok: true, texto: 'Guardado: las terminales nuevas y la pantalla de ingreso arrancan así.' })
      router.refresh() // «Volver a la de la farmacia» vuelve a esta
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

        <PosIdentidad negocio={negocio} />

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
