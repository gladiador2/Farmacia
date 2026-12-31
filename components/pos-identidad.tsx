'use client'

// Configuración › Identidad del negocio. No guarda nada propio: el nombre comercial es el nombre de fantasía de la factura y
// el logo, el de los comprobantes. El RUC se cambia en «Factura electrónica», con los demás datos fiscales.

import { useState, type FormEvent } from 'react'
import { useRouter } from 'next/navigation'
import { Check, Save } from 'lucide-react'
import type { Negocio } from '@/lib/pos/negocio'
import { cambiarEmisor, ErrorSifen, obtenerConfiguracion } from '@/lib/sifen-api'
import { unaSola } from '@/lib/sucursales/alcance'
import PosLogo from './pos-logo'
import { useSesion } from './pos-sesion-provider'
import estilos from './pos-apariencia.module.css'
import styles from './pos-workspace.module.css'

export default function PosIdentidad({ negocio }: { negocio: Negocio }) {
  const { tiene, usuario: { alcance } } = useSesion()
  const router = useRouter()
  const [nombre, setNombre] = useState(negocio.nombreFantasia ?? '')
  const [guardando, setGuardando] = useState(false)
  const [resultado, setResultado] = useState<{ ok: boolean; texto: string } | null>(null)
  const sinEmpresa = negocio.razonSocial === null
  const configura = tiene('facturacion_electronica.configurar')
  const edita = configura && alcance.todas && !sinEmpresa

  async function guardarNombre(e: FormEvent) {
    e.preventDefault()
    setGuardando(true)
    setResultado(null)
    try {
      // Los datos de la empresa se guardan todos juntos: se releen para no pisar lo que otro haya cambiado.
      const { emisor, actividades } = await obtenerConfiguracion()
      if (!emisor) throw new Error('No hay datos de la empresa')
      await cambiarEmisor({ ...emisor, nombreFantasia: nombre.trim() || null, actividades: actividades.map(({ codigo, descripcion }) => ({ codigo, descripcion })) })
      setResultado({ ok: true, texto: 'Nombre guardado' })
      router.refresh() // el encabezado
    } catch (err) {
      setResultado({ ok: false, texto: err instanceof ErrorSifen ? (err.detalles[0]?.mensaje ?? err.message) : 'No se pudo guardar el nombre.' })
    } finally {
      setGuardando(false)
    }
  }

  return (
    <section className={estilos.bloque} aria-labelledby="brand-heading">
      <div className={estilos.tituloBloque}>
        <div>
          <h2 id="brand-heading">Identidad del negocio</h2>
          <p>El nombre y el logo son los mismos en todas las {unaSola(alcance) ? 'terminales' : 'sucursales y terminales'}, en la factura, en el ticket y en el KuDE.</p>
        </div>
      </div>
      <form onSubmit={(e) => void guardarNombre(e)}>
        <div className={styles.brandSettingsGrid}>
          <label className={styles.brandField}>Nombre comercial
            <input value={nombre} minLength={4} maxLength={255} disabled={!edita} placeholder={negocio.razonSocial ?? ''} onChange={(e) => { setNombre(e.target.value); setResultado(null) }} />
          </label>
          <label className={styles.brandField}>RUC
            <input value={negocio.ruc ?? 'Sin configurar'} disabled />
          </label>
        </div>
        <div className={estilos.acciones} style={{ marginTop: 10 }}>
          {edita && (
            <button type="submit" className={estilos.botonPrimario} disabled={guardando}>
              <Save size={14} aria-hidden="true" /> {guardando ? 'Guardando…' : 'Guardar nombre'}
            </button>
          )}
          <small className={estilos.nota}>
            {configura && !alcance.todas ? 'Es de toda la empresa: lo cambia quien ve todas las sucursales.' : sinEmpresa ? 'Primero cargá los datos de la empresa en «Factura electrónica».' : 'Es el nombre de fantasía de la factura. El RUC y la razón social se cambian en «Factura electrónica».'}
          </small>
        </div>
        {resultado && <p className={`${estilos.aviso} ${resultado.ok ? estilos.ok : estilos.error}`} role={resultado.ok ? 'status' : 'alert'}>{resultado.ok && <Check size={14} aria-hidden="true" />}{resultado.texto}</p>}
      </form>
      <PosLogo sha256={negocio.logoSha256} />
    </section>
  )
}
