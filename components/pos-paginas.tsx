'use client'

import { ChevronLeft, ChevronRight } from 'lucide-react'
import { contar } from '@/lib/format'
import styles from './pos-workspace.module.css'
import propios from './pos-paginas.module.css'

/** Pie de una lista por páginas: cuántos hay en total, en qué página se está y las flechas. */
export default function PosPaginas({ listado, uno, pagina, cargando, onCambiar }: {
  listado: { total: number; porPagina: number } | null
  /** El nombre de lo que se lista, en singular («venta»). */
  uno: string
  pagina: number
  cargando: boolean
  onCambiar: (pagina: number) => void
}) {
  const paginas = listado ? Math.max(1, Math.ceil(listado.total / listado.porPagina)) : 1
  return <div className={propios.paginas}>
    <span>{cargando ? 'Cargando…' : listado && `${contar(listado.total, uno)} · página ${pagina} de ${paginas}`}</span>
    <button type="button" className={styles.secondaryButton} disabled={pagina <= 1} onClick={() => onCambiar(pagina - 1)} aria-label="Página anterior"><ChevronLeft size={15}/></button>
    <button type="button" className={styles.secondaryButton} disabled={pagina >= paginas} onClick={() => onCambiar(pagina + 1)} aria-label="Página siguiente"><ChevronRight size={15}/></button>
  </div>
}
