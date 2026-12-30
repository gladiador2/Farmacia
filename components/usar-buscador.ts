import { useEffect, useState } from 'react'

const ESPERA_MS = 250

/** El buscador de una lista por páginas: se busca al dejar de escribir, y cada búsqueda nueva empieza en la primera página. */
export function useBuscador() {
  const [q, setQ] = useState('')
  const [buscar, setBuscar] = useState('')
  const [pagina, setPagina] = useState(1)
  useEffect(() => {
    const texto = q.trim()
    // Si no hay nada nuevo que buscar no se espera: al terminar volvía a la primera página a quien ya había pasado a otra.
    if (texto === buscar) return
    const t = window.setTimeout(() => { setBuscar(texto); setPagina(1) }, ESPERA_MS)
    return () => window.clearTimeout(t)
  }, [q, buscar])
  return { q, setQ, buscar, pagina, setPagina }
}
