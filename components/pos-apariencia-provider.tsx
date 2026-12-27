'use client'

// Apariencia de esta terminal: la guarda en localStorage y la aplica a <html> (lib/apariencia.ts).
// El valor inicial lo manda el servidor (ajustes `apariencia.*`): es el predeterminado de la farmacia.

import { createContext, useCallback, useContext, useEffect, useMemo, useState, type ReactNode } from 'react'
import {
  APARIENCIA_POR_DEFECTO,
  aplicarApariencia,
  guardarAparienciaLocal,
  hayAparienciaLocal,
  leerAparienciaLocal,
  olvidarAparienciaLocal,
  type Apariencia,
} from '@/lib/apariencia'

interface ContextoApariencia {
  apariencia: Apariencia
  /** Apariencia predeterminada de la farmacia (la de los ajustes). */
  porDefecto: Apariencia
  /** true: esta terminal tiene su propia apariencia, distinta de la de la farmacia. */
  propia: boolean
  /** Modo oscuro efectivo (con «automático» ya resuelto). */
  oscuro: boolean
  cambiar: (parcial: Partial<Apariencia>) => void
  /** Vuelve a la apariencia de la farmacia y olvida la de esta terminal. */
  restablecer: () => void
}

const Contexto = createContext<ContextoApariencia | null>(null)

export function useApariencia(): ContextoApariencia {
  const c = useContext(Contexto)
  if (!c) throw new Error('useApariencia fuera de AparienciaProvider')
  return c
}

function prefiereOscuroAhora(): boolean {
  return typeof window !== 'undefined' && window.matchMedia('(prefers-color-scheme: dark)').matches
}

export default function AparienciaProvider({ inicial, children }: { inicial?: Apariencia; children: ReactNode }) {
  const porDefecto = inicial ?? APARIENCIA_POR_DEFECTO
  // Arranca con el valor del servidor para que el HTML del servidor y el del navegador coincidan;
  // en cuanto monta, toma la de esta terminal.
  const [apariencia, setApariencia] = useState<Apariencia>(porDefecto)
  const [propia, setPropia] = useState(false)
  const [prefiereOscuro, setPrefiereOscuro] = useState(false)

  useEffect(() => {
    setApariencia(leerAparienciaLocal(porDefecto))
    setPropia(hayAparienciaLocal())
    setPrefiereOscuro(prefiereOscuroAhora())
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [])

  // El modo «automático» sigue al sistema operativo mientras la pantalla está abierta.
  useEffect(() => {
    if (typeof window === 'undefined') return
    const consulta = window.matchMedia('(prefers-color-scheme: dark)')
    const alCambiar = (e: MediaQueryListEvent) => setPrefiereOscuro(e.matches)
    consulta.addEventListener('change', alCambiar)
    return () => consulta.removeEventListener('change', alCambiar)
  }, [])

  useEffect(() => {
    if (typeof document === 'undefined') return
    aplicarApariencia(document.documentElement, apariencia, prefiereOscuro)
  }, [apariencia, prefiereOscuro])

  const cambiar = useCallback((parcial: Partial<Apariencia>) => {
    setApariencia((anterior) => {
      const nueva = { ...anterior, ...parcial }
      guardarAparienciaLocal(nueva)
      return nueva
    })
    setPropia(true)
  }, [])

  const restablecer = useCallback(() => {
    olvidarAparienciaLocal()
    setApariencia(porDefecto)
    setPropia(false)
  }, [porDefecto])

  const valor = useMemo<ContextoApariencia>(
    () => ({
      apariencia,
      porDefecto,
      propia,
      oscuro: apariencia.modo === 'oscuro' || (apariencia.modo === 'auto' && prefiereOscuro),
      cambiar,
      restablecer,
    }),
    [apariencia, porDefecto, propia, prefiereOscuro, cambiar, restablecer]
  )

  return <Contexto.Provider value={valor}>{children}</Contexto.Provider>
}
