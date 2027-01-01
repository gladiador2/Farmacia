'use client'

import { useCallback, useEffect, useState, type FormEvent } from 'react'
import { ErrorApiPos, llamarApi } from '@/lib/api-cliente'
import { PERMISOS, type Permiso } from '@/lib/auth/catalogo-permisos'
import type { RolListado, UsuarioListado } from '@/lib/auth/usuarios'
import { contar } from '@/lib/format'
import { unaSola } from '@/lib/sucursales/alcance'
import { useSesion } from './pos-sesion-provider'
import deSucursales from './pos-sucursales.module.css'
import { DondeTrabaja, SucursalesDeUsuario, useAsignables } from './pos-usuario-sucursales'
import styles from './pos-workspace.module.css'

function mensaje(e: unknown): string {
  return e instanceof ErrorApiPos ? e.message : 'No se pudo completar la operación.'
}

function UsuarioNuevo({ roles, onCreado }: { roles: RolListado[]; onCreado: (aviso: string) => void }) {
  const [usuario, setUsuario] = useState('')
  const [nombre, setNombre] = useState('')
  const [rol, setRol] = useState('cajero')
  const { sucursal } = useSesion()
  const asignables = useAsignables()
  const [sucursales, setSucursales] = useState(() => asignables.filter((s) => s.id === sucursal.id).map((s) => s.id))
  const [error, setError] = useState<string | null>(null)
  async function crear(e: FormEvent) {
    e.preventDefault()
    setError(null)
    try {
      const r = await llamarApi<{ id: number; claveTemporal: string | null }>('POST', '/api/usuarios', { usuario, nombre, roles: [rol], ...(asignables.length > 0 ? { sucursales } : {}) })
      setUsuario('')
      setNombre('')
      onCreado(`Usuario creado. Clave temporal (se muestra una sola vez): ${r.claveTemporal ?? ''}`)
    } catch (err) {
      setError(mensaje(err))
    }
  }
  return <form className={`${styles.formGrid} ${styles.formEnPanel}`} onSubmit={crear} aria-label="Nuevo usuario">
    <label className={styles.fieldLabel}>Usuario<input required value={usuario} onChange={(e) => setUsuario(e.target.value)} /></label>
    <label className={styles.fieldLabel}>Nombre<input required value={nombre} onChange={(e) => setNombre(e.target.value)} /></label>
    <label className={styles.fieldLabel}>Rol<select value={rol} onChange={(e) => setRol(e.target.value)}>{roles.map((r) => <option key={r.id} value={r.codigo}>{r.nombre}</option>)}</select></label>
    {asignables.length > 0 && <DondeTrabaja opciones={asignables} elegidas={sucursales} onCambiar={setSucursales}/>}
    <div className={asignables.length > 0 ? `${styles.formActions} ${deSucursales.alFinal}` : styles.formActions}><button className={styles.primarySmall} type="submit">Crear usuario</button></div>
    {error && <p className={styles.logoError} role="alert">{error}</p>}
  </form>
}

function FilaUsuario({ u, roles, propio, conSucursales, onCambio }: { u: UsuarioListado; roles: RolListado[]; propio: boolean; conSucursales: boolean; onCambio: (aviso: string) => void }) {
  const [error, setError] = useState<string | null>(null)
  async function editar(cambios: Record<string, unknown>, aviso: string): Promise<boolean> {
    setError(null)
    try {
      await llamarApi('PUT', `/api/usuarios/${u.id}`, cambios)
      onCambio(aviso)
      return true
    } catch (err) {
      setError(mensaje(err))
      return false
    }
  }
  async function restablecer() {
    setError(null)
    try {
      const r = await llamarApi<{ claveTemporal: string }>('POST', `/api/usuarios/${u.id}/restablecer-clave`)
      onCambio(`Clave temporal de ${u.usuario} (se muestra una sola vez): ${r.claveTemporal}`)
    } catch (err) {
      setError(mensaje(err))
    }
  }
  return <tr>
    <td><b>{u.usuario}</b><small>{u.nombre}</small></td>
    <td>
      <select aria-label={`Rol de ${u.usuario}`} disabled={!u.editable} value={u.roles[0] ?? ''} onChange={(e) => void editar({ roles: [e.target.value] }, `Rol de ${u.usuario} actualizado`)}>
        {roles.map((r) => <option key={r.id} value={r.codigo}>{r.nombre}</option>)}
      </select>
      {u.roles.length > 1 && <small>{u.roles.join(', ')}</small>}
    </td>
    {conSucursales && <td><SucursalesDeUsuario u={u} roles={roles} onGuardar={(cambios) => editar(cambios, `Sucursales de ${u.usuario} actualizadas`)}/></td>}
    <td>{u.activo ? 'Activo' : 'Inactivo'}{u.debeCambiarClave ? ' · debe cambiar la clave' : ''}</td>
    <td className={styles.productRowActions}>
      <button type="button" className={styles.rowAction} disabled={propio || !u.editable} onClick={() => void editar({ activo: !u.activo }, `${u.usuario} ${u.activo ? 'desactivado' : 'activado'}`)}>{u.activo ? 'Desactivar' : 'Activar'}</button>
      <button type="button" className={styles.rowAction} disabled={!u.editable} onClick={() => void restablecer()}>Restablecer clave</button>
      {!u.editable && <small>{u.soloSucursales ? 'También trabaja en otra sucursal' : 'Tiene permisos que vos no tenés'}</small>}
      {error && <small className={styles.logoError} role="alert">{error}</small>}
    </td>
  </tr>
}

function EditorRol({ rol, deTodas, onCambio }: { rol: RolListado; deTodas: boolean; onCambio: (aviso: string) => void }) {
  const [error, setError] = useState<string | null>(null)
  const editable = deTodas && rol.codigo !== 'administrador'
  async function alternar(p: Permiso) {
    setError(null)
    const permisos = rol.permisos.includes(p) ? rol.permisos.filter((x) => x !== p) : [...rol.permisos, p]
    try {
      await llamarApi('PUT', `/api/roles/${rol.id}`, { permisos })
      onCambio(`Permisos de ${rol.nombre} actualizados`)
    } catch (err) {
      setError(mensaje(err))
    }
  }
  return <details className={styles.moduleCard}>
    <summary><b>{rol.nombre}</b> <small>{contar(rol.usuarios, 'usuario')}{rol.esSistema ? ' · de fábrica' : ''}</small></summary>
    {error && <p className={styles.logoError} role="alert">{error}</p>}
    <div className={styles.moduleFeatures}>{(Object.keys(PERMISOS) as Permiso[]).map((p) => <label key={p} className={styles.switchLabel}>
      <input type="checkbox" checked={rol.permisos.includes(p)} disabled={!editable} onChange={() => void alternar(p)} /> {PERMISOS[p]}
    </label>)}</div>
  </details>
}

export default function PosUsuarios() {
  const { usuario, actualizar } = useSesion()
  const conSucursales = !unaSola(usuario.alcance)
  const [usuarios, setUsuarios] = useState<UsuarioListado[] | null>(null)
  const [roles, setRoles] = useState<RolListado[]>([])
  const [aviso, setAviso] = useState('')
  const [error, setError] = useState<string | null>(null)
  const cargar = useCallback(async () => {
    try {
      const [u, r] = await Promise.all([llamarApi<UsuarioListado[]>('GET', '/api/usuarios'), llamarApi<RolListado[]>('GET', '/api/roles')])
      setUsuarios(u)
      setRoles(r)
      setError(null)
    } catch (err) {
      setError(mensaje(err))
    }
  }, [])
  useEffect(() => { void cargar() }, [cargar])
  const cambio = (texto: string) => {
    setAviso(texto)
    void cargar()
    // Puede haber cambiado lo suyo: dónde trabaja o qué permite su rol.
    void actualizar()
  }
  return <section className={styles.contentView} aria-labelledby="titulo-usuarios">
    <div className={styles.sectionTitle}>
      <div>
        <span className={styles.eyebrow}>SEGURIDAD · ACCESOS</span>
        <h1 id="titulo-usuarios">Usuarios y roles</h1>
        <p>Quién entra al sistema, con qué rol, y qué permite cada rol.</p>
      </div>
    </div>
    {aviso && <p className={styles.moduleNotice} role="status">{aviso}</p>}
    {error && <p className={styles.logoError} role="alert">{error}</p>}
    <div className={styles.tablePanel}>
      <div className={styles.tableToolbar}><b>Nuevo usuario</b><small>Se crea con una clave temporal que la persona cambia al entrar.</small></div>
      <UsuarioNuevo roles={roles} onCreado={cambio} />
    </div>
    <div className={styles.tablePanel}>
      <div className={styles.tableToolbar}><b>Usuarios</b><small>{usuarios ? `${usuarios.length} en total` : !error && 'Cargando…'}</small></div>
      <div className={styles.tableWrap}><table className={styles.dataTable}>
        <thead><tr><th>Usuario</th><th>Rol</th>{conSucursales && <th>Sucursales</th>}<th>Estado</th><th>Acciones</th></tr></thead>
        <tbody>{usuarios?.map((u) => <FilaUsuario key={u.id} u={u} roles={roles} propio={u.id === usuario.id} conSucursales={conSucursales} onCambio={cambio} />)}</tbody>
      </table></div>
    </div>
    <div className={styles.subTitulo}><b>Roles y permisos</b><small>{usuario.alcance.todas ? 'Un permiso de más abre pantallas enteras: revisalo con calma.' : 'Son de toda la empresa: los cambia quien ve todas las sucursales.'}</small></div>
    <div className={styles.moduleGrid}>{roles.map((r) => <EditorRol key={r.id} rol={r} deTodas={usuario.alcance.todas} onCambio={cambio} />)}</div>
  </section>
}
