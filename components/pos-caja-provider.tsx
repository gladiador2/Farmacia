'use client'

import { createContext, useCallback, useContext, useEffect, useMemo, useRef, useState, type ReactNode } from 'react'
import { llamarApi, type ErrorApiPos } from '@/lib/api-cliente'
import { cajaDeTrabajo, cookieDeCaja } from '@/lib/caja/terminal'
import type { ArqueoDetalle, CajaEstado } from '@/lib/pos-types'
import PosCajaAbrir from './pos-caja-abrir'

interface ContextoCaja {
  cajas: CajaEstado[]
  /** La de esta terminal. Null: hay más de una y todavía no eligió. */
  caja: CajaEstado | null
  /** Hay más de una activa: en las pantallas se dice cuál. */
  varias: boolean
  /** Vuelve a preguntar cómo están. False si no se pudo. */
  recargar: () => Promise<boolean>
  /** Esta terminal pasa a trabajar en esa caja. */
  elegir: (id: number) => void
  abierta: (a: ArqueoDetalle) => void
  /** Pide elegir otra caja para la terminal. */
  cambiar: () => void
  /** Sigue si la caja está abierta; si no, pide abrirla (o elegirla) y sigue después. */
  conCaja: (seguir: () => void) => void
  /** El servidor no hizo la operación porque la caja está cerrada o falta elegirla: lo resuelve ahí mismo y devuelve true. */
  porLaCaja: (e: ErrorApiPos, seguir: () => void) => boolean
  /** Está abierto el diálogo de la caja. */
  pidiendo: boolean
}

/** `seguir` null: solo cambia de caja. */
type Pedido = { seguir: (() => void) | null }

const Contexto = createContext<ContextoCaja | null>(null)

export function useCaja(): ContextoCaja {
  const c = useContext(Contexto)
  if (!c) throw new Error('useCaja fuera de CajaProvider')
  return c
}

/** En qué caja trabaja la terminal y si está abierta. Sin la caja abierta no se cobra, no se anula ni se devuelve. */
export default function CajaProvider({ inicial, elegidaInicial, children }: { inicial: CajaEstado[]; elegidaInicial: number | null; children: ReactNode }) {
  const [cajas, setCajas] = useState(inicial)
  const [elegida, setElegida] = useState(elegidaInicial)
  const [pedido, setPedido] = useState<Pedido | null>(null)
  const caja = cajaDeTrabajo(cajas, elegida)
  const activas = useMemo(() => cajas.filter((k) => k.activa), [cajas])

  // Lo que se preguntó antes de abrirla, o antes de otra pregunta, ya no vale: la mostraría cerrada de nuevo.
  const ultima = useRef(0)
  const recargar = useCallback(async () => {
    const esta = ++ultima.current
    try {
      const actuales = await llamarApi<CajaEstado[]>('GET', '/api/cajas')
      if (esta === ultima.current) setCajas(actuales)
      return true
    } catch {
      return false
    }
  }, [])

  const elegir = useCallback((id: number) => {
    setElegida(id)
    document.cookie = cookieDeCaja(id)
  }, [])

  const abierta = useCallback((a: ArqueoDetalle) => {
    ultima.current++
    setCajas((actuales) => actuales.map((k) => (k.id === a.cajaId ? { ...k, arqueo: { id: a.id, abiertoEn: a.abiertoEn, abiertoPor: a.abiertoPor }, enEspera: null } : k)))
  }, [])

  const cambiar = useCallback(() => {
    setPedido({ seguir: null })
    void recargar()
  }, [recargar])

  const estaAbierta = caja?.arqueo != null
  const conCaja = useCallback((seguir: () => void) => {
    if (estaAbierta) return seguir()
    // Puede que ya la hayan abierto en otra PC: mientras se pregunta, el diálogo ya está.
    setPedido({ seguir })
    void recargar()
  }, [estaAbierta, recargar])

  const porLaCaja = useCallback((e: ErrorApiPos, seguir: () => void) => {
    const loEs = e.codigo === 'CAJA_CERRADA' || e.detalles.some((d) => (d as { ruta?: string }).ruta === 'cajaId')
    // Acá figura abierta: primero se ve cómo está de verdad.
    if (loEs) void recargar().then((sePudo) => { if (sePudo) setPedido({ seguir }) })
    return loEs
  }, [recargar])

  // La abrió quien está acá, o ya la habían abierto en otra PC.
  useEffect(() => {
    if (!pedido?.seguir || !estaAbierta) return
    setPedido(null)
    pedido.seguir()
  }, [pedido, estaAbierta])

  const valor = useMemo<ContextoCaja>(() => ({
    cajas, caja, varias: activas.length > 1, recargar, elegir, abierta, cambiar, conCaja, porLaCaja, pidiendo: pedido !== null,
  }), [cajas, caja, activas, recargar, elegir, abierta, cambiar, conCaja, porLaCaja, pedido])

  return <Contexto.Provider value={valor}>
    {children}
    {pedido && <PosCajaAbrir cajas={activas} inicial={caja} soloElegir={pedido.seguir === null} onVolverAMirar={recargar} onCancelar={() => setPedido(null)}
      onElegida={(id) => { elegir(id); if (pedido.seguir === null) setPedido(null) }} onAbierta={(a) => { elegir(a.cajaId); abierta(a) }}/>}
  </Contexto.Provider>
}
