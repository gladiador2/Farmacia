'use client'

import type { ReactNode } from 'react'
import type { Permiso } from '@/lib/auth/catalogo-permisos'
import { useSesion } from './pos-sesion-provider'

/** Muestra el contenido solo con el permiso (equivalente a GuardRol de karu). El servidor igual rechaza. */
export default function RequierePermiso({ permiso, alternativa = null, children }: { permiso: Permiso | readonly Permiso[]; alternativa?: ReactNode; children: ReactNode }) {
  const { tiene } = useSesion()
  const lista: readonly Permiso[] = typeof permiso === 'string' ? [permiso] : permiso
  return <>{lista.every(tiene) ? children : alternativa}</>
}
