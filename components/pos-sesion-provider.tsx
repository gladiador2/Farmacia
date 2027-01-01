'use client'

import { createContext, useCallback, useContext, useEffect, useLayoutEffect, useMemo, useRef, useState, type ReactNode } from 'react'
import { EVENTO_INACTIVIDAD, EVENTO_REQUIERE_SUCURSAL, EVENTO_SESION_TERMINADA, llamarApi } from '@/lib/api-cliente'
import type { PedidoSucursal } from '@/lib/api-cliente'
import type { EstadoSesionPos } from '@/lib/auth/sesiones'
import type { Permiso } from '@/lib/auth/catalogo-permisos'
import { textoFaltaElegir } from '@/lib/sucursales/alcance'
import type { SucursalVisible } from '@/lib/sucursales/alcance'
import { fijarSucursal } from '@/lib/sucursales/navegador'
import PosElegirSucursal from './pos-sucursal'
import { vaciarVenta } from './venta-guardada'
import styles from './pos-workspace.module.css'

type UsuarioSesion = NonNullable<EstadoSesionPos['usuario']>

interface ContextoSesion {
  usuario: UsuarioSesion
  permisos: ReadonlySet<Permiso>
  tiene: (p: Permiso) => boolean
  salir: () => Promise<void>
  /** Vuelve a preguntar los permisos y las sucursales, si se cambiaron desde acá. */
  actualizar: () => Promise<void>
  /** La de esta pantalla, siempre la misma: para cambiarla se carga de nuevo. */
  sucursal: SucursalVisible
  cambiarSucursal: () => void
  /** Está abierto el diálogo para elegirla. */
  eligiendoSucursal: boolean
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
  // La hora del servidor, que es quien pone los vencimientos: la de esta PC puede estar mal. El desfase es lo que hay entre las dos.
  const [ahora, setAhora] = useState(() => Date.parse(inicial.ahora))
  const desfase = useRef(Date.parse(inicial.ahora) - Date.now())
  const ultimaActividad = useRef(Date.now())
  const terminada = useRef(false)
  const usuarioId = inicial.usuario?.id
  // La de cuando se abrió la pantalla, y no cambia: si algo vuelve a pedir la página (router.refresh), la cookie puede decir la que eligió
  // otra pestaña.
  const [sucursalId] = useState(inicial.usuario?.alcance.actual ?? null)
  const [pedidoSucursal, setPedidoSucursal] = useState<PedidoSucursal | 'cambiar' | null>(null)
  const ultima = useRef(0)
  const eligiendo = useRef(false)

  // Antes que el primer pedido de cualquier pantalla: esos salen de los useEffect, que corren después.
  useLayoutEffect(() => fijarSucursal(sucursalId), [sucursalId])

  const terminar = useCallback((motivo: string | null) => {
    if (terminada.current) return
    terminada.current = true
    if (usuarioId !== undefined) vaciarVenta(usuarioId)
    irAlLogin(motivo)
  }, [usuarioId])

  const recibir = useCallback((e: EstadoSesionPos) => {
    setEstado(e)
    desfase.current = Date.parse(e.ahora) - Date.now()
    setAhora(Date.parse(e.ahora))
    if (e.inactividadExpiraEn) setExpira(Date.parse(e.inactividadExpiraEn))
  }, [])

  const renovar = useCallback(async () => {
    const esta = ++ultima.current
    try {
      const e = await llamarApi<EstadoSesionPos>('POST', '/api/auth/sesion/renovar')
      // La que se pidió antes de que le sacaran la sucursal, si llega última, diría que todavía la tiene.
      if (esta === ultima.current) recibir(e)
    } catch {
      // El 401 ya dispara el evento de sesión terminada.
    }
  }, [recibir])

  const enPantalla = estado.usuario?.id
  /**
   * Pasó el tiempo: si se cierra, lo decide el servidor. Puede seguir abierta: le cambiaron la hora a la PC o se usó en otra pestaña. Si en
   * esa otra entró otra persona, se cierra igual: lo que hay acá es de la anterior.
   */
  const comprobar = useCallback(async () => {
    const esta = ++ultima.current
    const e = await llamarApi<EstadoSesionPos>('GET', '/api/auth/sesion').catch(() => null)
    if (!e || e.usuario?.id !== enPantalla) terminar('expirada')
    else if (esta === ultima.current) recibir(e)
  }, [enPantalla, recibir, terminar])

  const salir = useCallback(async () => {
    try {
      await llamarApi('POST', '/api/auth/logout')
    } finally {
      terminar(null)
    }
  }, [terminar])

  const cambiarSucursal = useCallback(() => {
    setPedidoSucursal('cambiar')
    void renovar()
  }, [renovar])

  useEffect(() => {
    const alTerminar = () => terminar('expirada')
    const alPedirSucursal = (e: Event) => {
      setPedidoSucursal((e as CustomEvent<PedidoSucursal>).detail)
      // Con el diálogo abierto ya se preguntó. Cada respuesta cambia la sesión y las pantallas piden lo suyo de nuevo: si se lo vuelven
      // a negar, no terminaría nunca.
      if (!eligiendo.current) void renovar()
    }
    const alExpirar = (e: Event) => {
      const iso = (e as CustomEvent<string>).detail
      const t = Date.parse(iso)
      if (!Number.isNaN(t) && t > 0) setExpira(t)
    }
    const alActuar = () => { ultimaActividad.current = Date.now() }
    window.addEventListener(EVENTO_SESION_TERMINADA, alTerminar)
    window.addEventListener(EVENTO_INACTIVIDAD, alExpirar)
    window.addEventListener(EVENTO_REQUIERE_SUCURSAL, alPedirSucursal)
    window.addEventListener('keydown', alActuar)
    window.addEventListener('pointerdown', alActuar)
    const latido = window.setInterval(() => {
      if (Date.now() - ultimaActividad.current <= LATIDO_MS) void renovar()
    }, LATIDO_MS)
    const reloj = window.setInterval(() => setAhora(Date.now() + desfase.current), 1000)
    return () => {
      window.removeEventListener(EVENTO_SESION_TERMINADA, alTerminar)
      window.removeEventListener(EVENTO_INACTIVIDAD, alExpirar)
      window.removeEventListener(EVENTO_REQUIERE_SUCURSAL, alPedirSucursal)
      window.removeEventListener('keydown', alActuar)
      window.removeEventListener('pointerdown', alActuar)
      window.clearInterval(latido)
      window.clearInterval(reloj)
    }
  }, [renovar, terminar])

  const absoluta = estado.expiraEn ? Date.parse(estado.expiraEn) : null
  const vencida = (expira !== null && ahora >= expira) || (absoluta !== null && ahora >= absoluta)
  useEffect(() => {
    if (vencida) void comprobar()
  }, [vencida, comprobar])

  const usuario = estado.usuario
  // Si se la sacaron mientras trabajaba, lo que hay en pantalla sigue siendo de ella hasta que elija otra.
  const sucursal = [usuario, inicial.usuario].flatMap((u) => u?.alcance.sucursales ?? []).find((s) => s.id === sucursalId) ?? null
  const sinSucursal = usuario !== null && (sucursal === null || usuario.alcance.actual !== sucursal.id)
  const eligiendoSucursal = sinSucursal || pedidoSucursal !== null
  useLayoutEffect(() => { eligiendo.current = eligiendoSucursal }, [eligiendoSucursal])
  const valor = useMemo<ContextoSesion | null>(() => {
    if (!usuario || !sucursal) return null
    const permisos = new Set<Permiso>(usuario.permisos)
    return { usuario, permisos, tiene: (p) => permisos.has(p), salir, actualizar: renovar, sucursal, cambiarSucursal, eligiendoSucursal }
  }, [usuario, salir, renovar, sucursal, cambiarSucursal, eligiendoSucursal])

  if (!usuario) return null
  const deLaApi = !sinSucursal && pedidoSucursal !== null && pedidoSucursal !== 'cambiar' ? pedidoSucursal : null
  const elegir = eligiendoSucursal && <PosElegirSucursal usuarioId={usuario.id} actual={sinSucursal ? null : sucursal}
    mensaje={sinSucursal ? textoFaltaElegir(usuario.alcance) : deLaApi?.mensaje ?? null}
    opciones={usuario.alcance.sucursales.filter((s) => !deLaApi || deLaApi.sucursales.some((x) => x.id === s.id))}
    onCancelar={() => setPedidoSucursal(null)} onSalir={() => void salir()}/>
  // Sin una sucursal no hay nada que mostrar: todo lo que se ve es de una.
  if (!valor) return elegir
  const restante = expira === null ? null : expira - ahora
  return <Contexto.Provider value={valor}>
    {children}
    {elegir}
    {restante !== null && restante > 0 && restante <= AVISO_MS && <div className={styles.toast} role="alertdialog" aria-live="assertive">
      <span>Tu sesión se cerrará en {Math.ceil(restante / 1000)} s por inactividad.</span>
      <button type="button" className={styles.primarySmall} onClick={() => { ultimaActividad.current = Date.now(); void renovar() }}>Seguir conectado</button>
    </div>}
  </Contexto.Provider>
}
