'use client'

// El logo de la farmacia: uno solo para el encabezado, el ticket y el KuDE. Se cambia desde Configuración y desde «Ticket y KuDE».

import { useState, type ChangeEvent } from 'react'
import { useRouter } from 'next/navigation'
import { ImagePlus, Trash2 } from 'lucide-react'
import { ErrorApiPos, llamarApi } from '@/lib/api-cliente'
import type { EstadoComprobantes } from '@/lib/comprobantes/rutas'
import { leerArchivoBase64 } from './archivo-base64'
import { useSesion } from './pos-sesion-provider'
import styles from './pos-workspace.module.css'

const RUTA = '/api/comprobantes/logo'

export const urlLogo = (sha256: string) => `${RUTA}/${sha256}`

export default function PosLogo({ sha256, onCambio }: { sha256: string | null; onCambio?: (e: EstadoComprobantes) => void }) {
  const { tiene } = useSesion()
  const router = useRouter()
  const [guardando, setGuardando] = useState(false)
  const [aviso, setAviso] = useState('')
  const [error, setError] = useState('')

  async function guardar(accion: () => Promise<EstadoComprobantes>, listo: string) {
    setGuardando(true)
    setAviso('')
    setError('')
    try {
      const estado = await accion()
      onCambio?.(estado)
      setAviso(listo)
      router.refresh() // el encabezado
    } catch (e) {
      setError(e instanceof ErrorApiPos ? e.message : 'No se pudo guardar el logo.')
    } finally {
      setGuardando(false)
    }
  }

  function subir(ev: ChangeEvent<HTMLInputElement>) {
    const f = ev.target.files?.[0]
    ev.target.value = ''
    if (!f) return
    if (f.type !== 'image/png' && f.type !== 'image/jpeg') { setError('El logo es PNG o JPEG'); return }
    if (f.size > 500 * 1024) { setError('El logo puede pesar hasta 500 KB'); return }
    void guardar(async () => llamarApi('PUT', RUTA, { tipoMime: f.type, contenidoBase64: await leerArchivoBase64(f) }), 'Logo guardado')
  }

  return <div className={styles.logoSettings}>
    <div className={styles.logoPreview}>{sha256 ? <img src={urlLogo(sha256)} alt="Logo del negocio"/> : <ImagePlus size={22} aria-hidden="true"/>}</div>
    <div className={styles.logoActions}>
      <b>Logo</b>
      <small>PNG o JPEG de hasta 500 KB. Va en el encabezado, en el ticket y en el KuDE.</small>
      {tiene('comprobantes.configurar') && <div className={styles.logoButtons}>
        <label className={styles.logoUpload}><ImagePlus size={15}/>{sha256 ? 'Cambiar logo' : 'Subir logo'}<input type="file" accept="image/png,image/jpeg" disabled={guardando} onChange={subir}/></label>
        {sha256 && <button type="button" className={styles.logoRemove} disabled={guardando} onClick={() => void guardar(() => llamarApi('DELETE', RUTA), 'Logo quitado')}><Trash2 size={14}/> Quitar</button>}
      </div>}
      {aviso && <small role="status">{aviso}</small>}
      {error && <span className={styles.logoError} role="alert">{error}</span>}
    </div>
  </div>
}
