'use client'

import { useState } from 'react'
import { permisosEfectivos } from '@/lib/auth/catalogo-permisos'
import { veTodas } from '@/lib/auth/limites-usuarios'
import type { Excepcion, RolListado, UsuarioListado } from '@/lib/auth/usuarios'
import type { SucursalVisible } from '@/lib/sucursales/alcance'
import { unaSola } from '@/lib/sucursales/alcance'
import { useSesion } from './pos-sesion-provider'
import propio from './pos-sucursales.module.css'
import styles from './pos-workspace.module.css'

const VER_TODAS = 'sucursales.ver_todas'

/** Las que puede asignar quien está en la pantalla: todas si administra las sucursales; si no, donde trabaja. Ninguna si hay una sola. */
export function useAsignables(): SucursalVisible[] {
  const { usuario, tiene } = useSesion()
  return unaSola(usuario.alcance) ? [] : usuario.alcance.sucursales.filter((s) => s.propia || tiene('sucursales.administrar'))
}

export function DondeTrabaja({ opciones, elegidas, onCambiar }: { opciones: readonly SucursalVisible[]; elegidas: readonly number[]; onCambiar: (ids: number[]) => void }) {
  return <fieldset className={propio.donde}><legend>Dónde trabaja</legend>{opciones.map((s) => <label key={s.id} className={styles.checkLabel}>
    <input type="checkbox" checked={elegidas.includes(s.id)} onChange={(e) => onCambiar(e.target.checked ? [...elegidas, s.id] : elegidas.filter((id) => id !== s.id))}/>
    <span>{s.nombre}{!s.activa && ' (cerrada)'}</span>
  </label>)}</fieldset>
}

/** Dónde trabaja un usuario y si puede ver las demás. `onGuardar` devuelve si se guardó. */
export function SucursalesDeUsuario({ u, roles, onGuardar }: { u: UsuarioListado; roles: readonly RolListado[]; onGuardar: (cambios: { sucursales: number[]; excepciones?: Excepcion[] }) => Promise<boolean> }) {
  const { tiene } = useSesion()
  const opciones = useAsignables()
  const [edicion, setEdicion] = useState<{ ids: number[]; todas: boolean } | null>(null)
  const deRoles = roles.filter((r) => u.roles.includes(r.codigo)).flatMap((r) => r.permisos)
  const permisos = permisosEfectivos(u.roles, deRoles, u.excepciones)
  const todas = veTodas(permisos)

  const donde = u.sucursales.map((s) => s.nombre).join(', ')

  if (!edicion) return <>
    {todas ? `${donde ? `${donde} · ve` : 'Ve'} todas` : donde || 'Ninguna'}{' '}
    <button type="button" className={styles.rowAction} disabled={!u.editable && !u.soloSucursales} aria-label={`Cambiar las sucursales de ${u.usuario}`} onClick={() => setEdicion({ ids: u.sucursales.map((s) => s.id), todas })}>Cambiar</button>
  </>

  async function guardar({ ids, todas: puedeVer }: { ids: number[]; todas: boolean }) {
    // Lo que el rol ya da no se guarda como excepción: si el rol cambia, cambia para todos los que lo tienen.
    const otras = u.excepciones.filter((e) => e.permiso !== VER_TODAS)
    const excepciones: Excepcion[] = puedeVer === deRoles.includes(VER_TODAS) ? otras : [...otras, { permiso: VER_TODAS, concedido: puedeVer }]
    if (await onGuardar({ sucursales: ids, ...(puedeVer !== todas ? { excepciones } : {}) })) setEdicion(null)
  }
  return <div className={propio.cambiar}>
    <DondeTrabaja opciones={opciones} elegidas={edicion.ids} onCambiar={(ids) => setEdicion({ ...edicion, ids })}/>
    {tiene('sucursales.administrar') && <fieldset className={propio.donde}><legend>Las demás</legend><label className={styles.checkLabel}>
      <input type="checkbox" checked={edicion.todas} disabled={permisos.has('sucursales.administrar')} onChange={(e) => setEdicion({ ...edicion, todas: e.target.checked })}/>
      <span>Puede ver todas, sin trabajar en ellas</span>
    </label></fieldset>}
    <div className={propio.acciones}>
      <button type="button" className={styles.rowAction} onClick={() => void guardar(edicion)}>Guardar</button>
      <button type="button" className={styles.rowAction} onClick={() => setEdicion(null)}>Cancelar</button>
    </div>
  </div>
}
