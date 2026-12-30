import { useEffect, useRef } from 'react'

type Cerrar = (() => void) | null

// Los diálogos abiertos, del primero al último: Esc cierra solo el de arriba.
const abiertos: { current: Cerrar }[] = []

function alEscapar(e: KeyboardEvent) {
  if (e.key !== 'Escape' || e.defaultPrevented) return
  abiertos.at(-1)?.current?.()
}

/** Esc cierra el diálogo. Con `cerrar` null (se está enviando) no hace nada, y tampoco cierra el de abajo. */
export function useEscape(cerrar: Cerrar, abierto = true) {
  const actual = useRef(cerrar)
  useEffect(() => { actual.current = cerrar })
  useEffect(() => {
    if (!abierto) return
    if (abiertos.length === 0) window.addEventListener('keydown', alEscapar)
    abiertos.push(actual)
    return () => {
      abiertos.splice(abiertos.indexOf(actual), 1)
      if (abiertos.length === 0) window.removeEventListener('keydown', alEscapar)
    }
  }, [abierto])
}
