'use client'

// Ajustes del POS (SPEC 4.8) y seguridad de la sesión (motor SIFEN). «Emitir factura electrónica» está en Factura
// electrónica › General y qué se imprime al cobrar, en Ticket y KuDE: acá no se repiten.
import { useEffect, useState, type FormEvent } from 'react'
import { ErrorApiPos, llamarApi } from '@/lib/api-cliente'
import { cambiarSeguridad, obtenerConfiguracion, type AjusteSeguridadSifen } from '@/lib/sifen-api'
import { unaSola } from '@/lib/sucursales/alcance'
import { useSesion } from './pos-sesion-provider'
import styles from './pos-workspace.module.css'

type ClaveNumerica =
  | 'ventas.descuentoMaximoPorcentaje' | 'ventas.esperarSifenSegundos' | 'farmacia.bloqueoVentaDiasAntesVencimiento'
  | 'farmacia.recetaValidezDias' | 'farmacia.autorizacionMinutos' | 'sesion.inactividadMinutos'

interface CampoNumerico { clave: ClaveNumerica; etiqueta: string; min: number; max: number; ayuda: string }

const GRUPOS: Array<{ titulo: string; campos: CampoNumerico[] }> = [
  {
    titulo: 'Venta',
    campos: [
      { clave: 'ventas.descuentoMaximoPorcentaje', etiqueta: 'Descuento máximo por línea (%)', min: 0, max: 100, ayuda: 'Tope para quien tiene el permiso de descuentos.' },
      { clave: 'ventas.esperarSifenSegundos', etiqueta: 'Espera del veredicto de SIFEN al cobrar (segundos)', min: 0, max: 30, ayuda: 'Pasado ese tiempo, la venta queda registrada y la factura sigue por la cola.' },
    ],
  },
  {
    titulo: 'Farmacia',
    campos: [
      { clave: 'farmacia.bloqueoVentaDiasAntesVencimiento', etiqueta: 'No vender lotes que vencen en menos de (días)', min: 0, max: 365, ayuda: '0: se vende hasta el día del vencimiento.' },
      { clave: 'farmacia.recetaValidezDias', etiqueta: 'Validez de la receta (días)', min: 1, max: 365, ayuda: 'Antigüedad máxima de la receta al dispensar.' },
      { clave: 'farmacia.autorizacionMinutos', etiqueta: 'Vigencia de una autorización del regente (minutos)', min: 1, max: 30, ayuda: 'Tiempo para usar la autorización en la venta.' },
    ],
  },
  {
    titulo: 'Sesión',
    campos: [
      { clave: 'sesion.inactividadMinutos', etiqueta: 'Cerrar la sesión tras minutos sin uso', min: 1, max: 480, ayuda: 'Se aplica en el próximo pedido de cada sesión.' },
    ],
  },
]
const CAMPOS = GRUPOS.flatMap((g) => g.campos)
const ALERTAS = 'farmacia.alertasVencimientoDias'
const ALERTAS_POR_DEFECTO: [number, number, number] = [90, 60, 30]

type Valores = Record<ClaveNumerica, number> & { [ALERTAS]: [number, number, number] }

function deAjustes(a: Record<string, unknown>): Valores {
  const valores = {} as Valores
  for (const { clave, min } of CAMPOS) {
    const v = a[clave]
    valores[clave] = typeof v === 'number' ? v : min
  }
  const alertas = a[ALERTAS]
  valores[ALERTAS] = Array.isArray(alertas) && alertas.length === 3 && alertas.every((n) => typeof n === 'number')
    ? [alertas[0], alertas[1], alertas[2]] as [number, number, number]
    : ALERTAS_POR_DEFECTO
  return valores
}

function cambios(antes: Valores, ahora: Valores): Record<string, unknown> {
  const c: Record<string, unknown> = {}
  for (const { clave } of CAMPOS) if (antes[clave] !== ahora[clave]) c[clave] = ahora[clave]
  if (antes[ALERTAS].some((n, i) => n !== ahora[ALERTAS][i])) c[ALERTAS] = ahora[ALERTAS]
  return c
}

const mensaje = (e: unknown, porDefecto: string) => (e instanceof ErrorApiPos ? e.message : porDefecto)

export default function PosAjustes() {
  const { tiene, usuario: { alcance } } = useSesion()
  const puedeSeguridad = tiene('facturacion_electronica.configurar') && alcance.todas
  const [guardados, setGuardados] = useState<Valores | null>(null)
  const [valores, setValores] = useState<Valores | null>(null)
  const [seguridad, setSeguridad] = useState<AjusteSeguridadSifen | null>(null)
  const [aviso, setAviso] = useState('')
  const [error, setError] = useState<string | null>(null)
  const [guardando, setGuardando] = useState(false)

  useEffect(() => {
    llamarApi<Record<string, unknown>>('GET', '/api/ajustes')
      .then((a) => { const v = deAjustes(a); setGuardados(v); setValores(v) })
      .catch((e: unknown) => setError(mensaje(e, 'No se pudieron cargar los ajustes.')))
    if (puedeSeguridad) obtenerConfiguracion().then((c) => setSeguridad(c.seguridad)).catch(() => setSeguridad(null))
  }, [puedeSeguridad])

  async function guardar(ev: FormEvent) {
    ev.preventDefault()
    if (!valores || !guardados) return
    const [aviso1, alerta, critico] = valores[ALERTAS]
    if (!(aviso1 > alerta && alerta > critico)) { setError('Los días de las alertas tienen que ir de mayor a menor (aviso > alerta > crítico).'); return }
    const c = cambios(guardados, valores)
    if (Object.keys(c).length === 0) { setError(null); setAviso('No hay cambios para guardar'); return }
    setGuardando(true)
    setError(null)
    try {
      const v = deAjustes(await llamarApi<Record<string, unknown>>('PUT', '/api/ajustes', c))
      setGuardados(v)
      setValores(v)
      setAviso('Ajustes guardados')
    } catch (e) {
      setError(mensaje(e, 'No se pudieron guardar los ajustes.'))
    } finally {
      setGuardando(false)
    }
  }

  async function guardarSeguridad(ev: FormEvent) {
    ev.preventDefault()
    if (!seguridad) return
    setGuardando(true)
    setError(null)
    try {
      setSeguridad((await cambiarSeguridad(seguridad)).seguridad)
      setAviso('Seguridad guardada')
    } catch (e) {
      setError(mensaje(e, 'No se pudo guardar la seguridad.'))
    } finally {
      setGuardando(false)
    }
  }

  const titulo = <div className={styles.sectionTitle}><div><span className={styles.eyebrow}>SISTEMA</span><h1>Ajustes del POS</h1><p>«Emitir factura electrónica» está en Factura electrónica › General; qué se imprime al cobrar, en Ticket y KuDE. Cada cambio queda en la bitácora.{!unaSola(alcance) && ' Valen para todas las sucursales.'}</p></div></div>
  if (!valores) return <div className={styles.contentView}>{titulo}{error ? <p className={styles.logoError} role="alert">{error}</p> : <p>Cargando…</p>}</div>
  const numero = (clave: ClaveNumerica) => (e: { target: { value: string } }) => setValores({ ...valores, [clave]: Number(e.target.value) })
  const alerta = (i: 0 | 1 | 2) => (e: { target: { value: string } }) => {
    const a: [number, number, number] = [...valores[ALERTAS]]
    a[i] = Number(e.target.value)
    setValores({ ...valores, [ALERTAS]: a })
  }
  const seg = (k: keyof AjusteSeguridadSifen) => (e: { target: { value: string } }) => seguridad && setSeguridad({ ...seguridad, [k]: Number(e.target.value) })

  return <div className={styles.contentView}>
    {titulo}
    {aviso && <p className={styles.moduleNotice} role="status">{aviso}</p>}
    {error && <p className={styles.logoError} role="alert">{error}</p>}
    <div className={styles.formGrid} style={{ alignItems: 'start' }}>
      <form className={styles.productForm} onSubmit={(e) => void guardar(e)}>
        {GRUPOS.map((g) => <fieldset key={g.titulo} className={styles.moduleFeatures}><legend>{g.titulo}</legend>
          {g.campos.map((c) => <label key={c.clave}>{c.etiqueta}
            <input type="number" required min={c.min} max={c.max} step={1} value={valores[c.clave]} onChange={numero(c.clave)}/>
            <small>{c.ayuda} Entre {c.min} y {c.max}.</small>
          </label>)}
          {g.titulo === 'Farmacia' && <>
            <label>Alerta de vencimiento: aviso (días)<input type="number" required min={1} step={1} value={valores[ALERTAS][0]} onChange={alerta(0)}/></label>
            <label>Alerta de vencimiento: alerta (días)<input type="number" required min={1} step={1} value={valores[ALERTAS][1]} onChange={alerta(1)}/></label>
            <label>Alerta de vencimiento: crítico (días)<input type="number" required min={1} step={1} value={valores[ALERTAS][2]} onChange={alerta(2)}/>
              <small>De mayor a menor. Marcan los colores de los lotes y la pantalla de alertas.</small></label>
          </>}
        </fieldset>)}
        <div className={styles.formActions}><button className={styles.primarySmall} type="submit" disabled={guardando}>Guardar ajustes</button></div>
      </form>
      {puedeSeguridad && seguridad && <form className={styles.productForm} onSubmit={(e) => void guardarSeguridad(e)}>
        <fieldset className={styles.moduleFeatures}><legend>Ingreso y sesión</legend>
          <label>Duración máxima de la sesión (horas)<input type="number" required min={1} max={24} step={1} value={seguridad.sesionHoras} onChange={seg('sesionHoras')}/><small>Aunque se use, la sesión termina pasado este tiempo. Entre 1 y 24.</small></label>
          <label>Intentos de clave antes de bloquear<input type="number" required min={3} max={20} step={1} value={seguridad.maxIntentosLogin} onChange={seg('maxIntentosLogin')}/><small>Entre 3 y 20.</small></label>
          <label>Minutos de bloqueo<input type="number" required min={1} max={1440} step={1} value={seguridad.bloqueoMinutos} onChange={seg('bloqueoMinutos')}/><small>Entre 1 y 1440.</small></label>
        </fieldset>
        <div className={styles.formActions}><button className={styles.primarySmall} type="submit" disabled={guardando}>Guardar seguridad</button></div>
      </form>}
    </div>
  </div>
}
