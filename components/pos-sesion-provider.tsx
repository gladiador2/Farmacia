'use client'

import { createContext, useCallback, useContext, useEffect, useMemo, useRef, useState, type ReactNode } from 'react'
import { EVENTO_INACTIVIDAD, EVENTO_SESION_TERMINADA, llamarApi } from '@/lib/api-cliente'
import type { EstadoSesionPos } from '@/lib/auth/sesiones'
import type { Permiso } from '@/lib/auth/catalogo-permisos'
import { vaciarVenta } from './venta-guardada'
import styles from './pos-workspace.module.css'

type UsuarioSesion = NonNullable<EstadoSesionPos['usuario']>

interface ContextoSesion {
  usuario: UsuarioSesion
  permisos: ReadonlySet<Permiso>
  tiene: (p: Permiso) => boolean
  salir: () => Promise<void>
}

const Contexto = createContext<ContextoSesion | null>(null)

const LATIDO_MS = 2 * 60_000
const AVISO_MS = 60_000

export function useSesion(): ContextoSesion {
  const c = useContext(Contexto)
  if (!c) throw new Error('useSesion fuera de SesionProvider')
  return c
}

/** Termina la sesión en la interfaz: una navegación completa descarta carrito y datos de receta en memoria. */
function irAlLogin(motivo: string | null) {
  window.location.assign(motivo ? `/login?motivo=${encodeURIComponent(motivo)}` : '/login')
}

export default function SesionProvider({ inicial, children }: { inicial: EstadoSesionPos; children: ReactNode }) {
  const [estado, setEstado] = useState(inicial)
  const [expira, setExpira] = useState<number | null>(inicial.inactividadExpiraEn ? Date.parse(inicial.inactividadExpiraEn) : null)
  const [ahora, setAhora] = useState(() => Date.now())
  const ultimaActividad = useRef(Date.now())
  const terminada = useRef(false)
  const usuarioId = inicial.usuario?.id

  const terminar = useCallback((motivo: string | null) => {
    if (terminada.current) return
    terminada.current = true
    if (usuarioId !== undefined) vaciarVenta(usuarioId)
    irAlLogin(motivo)
  }, [usuarioId])

  const renovar = useCallback(async () => {
    try {
      const e = await llamarApi<EstadoSesionPos>('POST', '/api/auth/sesion/renovar')
      setEstado(e)
      if (e.inactividadExpiraEn) setExpira(Date.parse(e.inactividadExpiraEn))
    } catch {
      // El 401 ya dispara el evento de sesión terminada.
    }
  }, [])

  const salir = useCallback(async () => {
    try {
      await llamarApi('POST', '/api/auth/logout')
    } finally {
      terminar(null)
    }
  }, [terminar])

  useEffect(() => {
    const alTerminar = () => terminar('expirada')
    const alExpirar = (e: Event) => {
      const iso = (e as CustomEvent<string>).detail
      const t = Date.parse(iso)
      if (!Number.isNaN(t) && t > 0) setExpira(t)
    }
    const alActuar = () => { ultimaActividad.current = Date.now() }
    window.addEventListener(EVENTO_SESION_TERMINADA, alTerminar)
    window.addEventListener(EVENTO_INACTIVIDAD, alExpirar)
    window.addEventListener('keydown', alActuar)
    window.addEventListener('pointerdown', alActuar)
    const latido = window.setInterval(() => {
      if (Date.now() - ultimaActividad.current <= LATIDO_MS) void renovar()
    }, LATIDO_MS)
    const reloj = window.setInterval(() => setAhora(Date.now()), 1000)
    return () => {
      window.removeEventListener(EVENTO_SESION_TERMINADA, alTerminar)
      window.removeEventListener(EVENTO_INACTIVIDAD, alExpirar)
      window.removeEventListener('keydown', alActuar)
      window.removeEventListener('pointerdown', alActuar)
      window.clearInterval(latido)
      window.clearInterval(reloj)
    }
  }, [renovar, terminar])

  const absoluta = estado.expiraEn ? Date.parse(estado.expiraEn) : null
  useEffect(() => {
    if ((expira !== null && ahora >= expira) || (absoluta !== null && ahora >= absoluta)) terminar('expirada')
  }, [ahora, expira, absoluta, terminar])

  const usuario = estado.usuario
  const valor = useMemo<ContextoSesion | null>(() => {
    if (!usuario) return null
    const permisos = new Set<Permiso>(usuario.permisos)
    return { usuario, permisos, tiene: (p) => permisos.has(p), salir }
  }, [usuario, salir])

  if (!valor) return null
  const restante = expira === null ? null : expira - ahora
  return <Contexto.Provider value={valor}>
    {children}
    {restante !== null && restante > 0 && restante <= AVISO_MS && <div className={styles.toast} role="alertdialog" aria-live="assertive">
      <span>Tu sesión se cerrará en {Math.ceil(restante / 1000)} s por inactividad.</span>
      <button type="button" className={styles.primarySmall} onClick={() => { ultimaActividad.current = Date.now(); void renovar() }}>Seguir conectado</button>
    </div>}
  </Contexto.Provider>
}
