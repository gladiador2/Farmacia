import type { PoolClient } from 'pg'
import { z } from 'zod'
import { consultar, enTransaccion, pool } from '../pos/db.ts'
import type { Ejecutor } from '../pos/db.ts'
import { ErrorPos } from '../pos/errores.ts'
import { registrarBitacora } from '../pos/bitacora.ts'
import { idsVisibles } from '../sucursales/alcance.ts'
import type { ActorPos, SucursalRef } from '../sucursales/alcance.ts'
import { PERMISOS, ROL_ADMINISTRADOR, permisosEfectivos } from './catalogo-permisos.ts'
import type { Permiso } from './catalogo-permisos.ts'
import { generarClave, hashearClave, validarClave } from './claves.ts'
import { alcanzaA, exigirAlcanzaA, exigirPuedeDar, exigirVeTodas, sucursalesQueQuedan, trabajaEnOtra, veTodas } from './limites-usuarios.ts'

// Serializa las operaciones que pueden dejar al sistema sin administrador.
const BLOQUEO_ADMINISTRADORES = 7_100_001

const esquemaExcepcion = z.object({
    permiso: z.string().refine((p) => p in PERMISOS, 'Permiso desconocido'),
    concedido: z.boolean(),
})

const esquemaPerfil = z.object({
    documento: z.string().trim().max(40).nullable().optional(),
    registroProfesional: z.string().trim().max(60).nullable().optional(),
    cargo: z.string().trim().max(80).nullable().optional(),
})

const esquemaUsuario = z
    .string()
    .transform((v) => v.trim().toLowerCase())
    .pipe(z.string().regex(/^[a-z0-9._-]{3,40}$/, 'Usuario: de 3 a 40 letras minúsculas, números, punto, guion o guion bajo'))

/** Dónde trabaja. Con una sola en la empresa no hace falta. */
const esquemaSucursales = z.array(z.number().int().positive()).max(200).optional()

const esquemaCrear = z.object({
    usuario: esquemaUsuario,
    nombre: z.string().trim().min(1).max(150),
    email: z.string().trim().email().max(254).nullable().optional(),
    clave: z.string().optional(),
    roles: z.array(z.string()).min(1, 'Indique al menos un rol'),
    excepciones: z.array(esquemaExcepcion).default([]),
    perfil: esquemaPerfil.optional(),
    sucursales: esquemaSucursales,
})

const esquemaEditar = z.object({
    nombre: z.string().trim().min(1).max(150).optional(),
    email: z.string().trim().email().max(254).nullable().optional(),
    roles: z.array(z.string()).min(1, 'Indique al menos un rol').optional(),
    excepciones: z.array(esquemaExcepcion).optional(),
    perfil: esquemaPerfil.optional(),
    activo: z.boolean().optional(),
    sucursales: esquemaSucursales,
})

export type DatosCrearUsuario = z.input<typeof esquemaCrear>
export type CambiosUsuario = z.input<typeof esquemaEditar>
export type Excepcion = { permiso: Permiso; concedido: boolean }

function validar<T>(esquema: z.ZodType<T>, datos: unknown): T {
    const r = esquema.safeParse(datos)
    if (!r.success) {
        throw new ErrorPos('VALIDACION', r.error.issues.map((i) => i.message).join('; '), r.error.issues)
    }
    return r.data
}

function esUnicoUsuario(e: unknown): boolean {
    return e instanceof Error && 'code' in e && (e as { code?: string }).code === '23505'
}

async function idsDeRoles(c: Ejecutor, codigos: readonly string[]): Promise<number[]> {
    const unicos = [...new Set(codigos)]
    const filas = await consultar<{ id: number; codigo: string }>('SELECT id, codigo FROM pos.roles WHERE codigo = ANY($1::text[])', [unicos], c)
    if (filas.length !== unicos.length) {
        const conocidos = new Set(filas.map((f) => f.codigo))
        throw new ErrorPos('VALIDACION', `Rol desconocido: ${unicos.filter((r) => !conocidos.has(r)).join(', ')}`)
    }
    return filas.map((f) => f.id)
}

async function guardarRoles(c: PoolClient, usuarioId: number, roles: readonly string[]): Promise<void> {
    const ids = await idsDeRoles(c, roles)
    await c.query('DELETE FROM pos.usuario_roles WHERE usuario_id = $1', [usuarioId])
    await c.query('INSERT INTO pos.usuario_roles (usuario_id, rol_id) SELECT $1, unnest($2::int[])', [usuarioId, ids])
}

async function guardarExcepciones(c: PoolClient, usuarioId: number, excepciones: readonly { permiso: string; concedido: boolean }[]): Promise<void> {
    const porPermiso = new Map(excepciones.map((e) => [e.permiso, e.concedido]))
    await c.query('DELETE FROM pos.usuario_permisos WHERE usuario_id = $1', [usuarioId])
    if (porPermiso.size === 0) return
    await c.query(
        'INSERT INTO pos.usuario_permisos (usuario_id, permiso, concedido) SELECT $1, p, v FROM unnest($2::text[], $3::boolean[]) AS x (p, v)',
        [usuarioId, [...porPermiso.keys()], [...porPermiso.values()]]
    )
}

async function guardarPerfil(c: PoolClient, usuarioId: number, perfil: z.infer<typeof esquemaPerfil>): Promise<void> {
    const limpio = (v: string | null | undefined) => (v === undefined || v === null || v === '' ? null : v)
    await c.query(
        `INSERT INTO pos.perfiles_usuario (usuario_id, documento, registro_profesional, cargo) VALUES ($1, $2, $3, $4)
         ON CONFLICT (usuario_id) DO UPDATE SET documento = EXCLUDED.documento,
             registro_profesional = EXCLUDED.registro_profesional, cargo = EXCLUDED.cargo`,
        [usuarioId, limpio(perfil.documento), limpio(perfil.registroProfesional), limpio(perfil.cargo)]
    )
}

/** La única que hay en la empresa, o null si ya son varias. */
async function sucursalUnica(c: Ejecutor): Promise<number | null> {
    const filas = await consultar<{ id: number }>('SELECT id FROM pos.sucursales ORDER BY id LIMIT 2', [], c)
    return filas.length === 1 ? filas[0].id : null
}

const sucursalesDe = async (c: Ejecutor, usuarioId: number): Promise<number[]> =>
    (await consultar<{ id: number }>('SELECT sucursal_id AS id FROM pos.usuario_sucursales WHERE usuario_id = $1 ORDER BY sucursal_id', [usuarioId], c)).map((f) => f.id)

/** Devuelve sus nombres. */
async function guardarSucursales(c: PoolClient, usuarioId: number, ids: readonly number[]): Promise<string[]> {
    const filas = await consultar<SucursalRef>('SELECT id, nombre FROM pos.sucursales WHERE id = ANY($1::int[]) ORDER BY id', [ids], c)
    if (filas.length !== ids.length) throw new ErrorPos('VALIDACION', 'Esa sucursal no existe')
    await c.query('DELETE FROM pos.usuario_sucursales WHERE usuario_id = $1 AND sucursal_id <> ALL($2::int[])', [usuarioId, ids])
    await c.query('INSERT INTO pos.usuario_sucursales (usuario_id, sucursal_id) SELECT $1, unnest($2::int[]) ON CONFLICT DO NOTHING', [usuarioId, ids])
    return filas.map((f) => f.nombre)
}

const exigirSucursal = (ids: readonly number[], permisos: ReadonlySet<Permiso>): void => {
    if (ids.length === 0 && !veTodas(permisos)) throw new ErrorPos('VALIDACION', 'Elegí en qué sucursales trabaja')
}

export async function rolesDeUsuario(usuarioId: number, ejecutor: Ejecutor = pool): Promise<string[]> {
    const filas = await consultar<{ codigo: string }>(
        'SELECT r.codigo FROM pos.usuario_roles ur JOIN pos.roles r ON r.id = ur.rol_id WHERE ur.usuario_id = $1 ORDER BY r.codigo',
        [usuarioId],
        ejecutor
    )
    return filas.map((f) => f.codigo)
}

/** Permisos efectivos (sección 7.1). Se releen en cada pedido. */
export async function permisosDeUsuario(usuarioId: number, ejecutor: Ejecutor = pool): Promise<Set<Permiso>> {
    const roles = await rolesDeUsuario(usuarioId, ejecutor)
    const deRoles = await consultar<{ permiso: string }>(
        `SELECT DISTINCT rp.permiso FROM pos.usuario_roles ur JOIN pos.rol_permisos rp ON rp.rol_id = ur.rol_id
         WHERE ur.usuario_id = $1`,
        [usuarioId],
        ejecutor
    )
    const excepciones = await consultar<{ permiso: string; concedido: boolean }>(
        'SELECT permiso, concedido FROM pos.usuario_permisos WHERE usuario_id = $1',
        [usuarioId],
        ejecutor
    )
    const conocido = (p: string): p is Permiso => p in PERMISOS
    return permisosEfectivos(
        roles,
        deRoles.map((f) => f.permiso).filter(conocido),
        excepciones.filter((e): e is Excepcion => conocido(e.permiso))
    )
}

export function rolSifenDerivado(permisos: ReadonlySet<Permiso>): 'administrador' | 'operador' | 'consulta' {
    if (permisos.has('usuarios.administrar')) return 'administrador'
    if (permisos.has('ventas.crear') || permisos.has('facturacion_electronica.emitir')) return 'operador'
    return 'consulta'
}

/** Completa sifen.usuarios.rol por coherencia (el motor de farmacia no lo lee). */
export async function sincronizarRolSifen(usuarioId: number, ejecutor: Ejecutor = pool): Promise<string> {
    const rol = rolSifenDerivado(await permisosDeUsuario(usuarioId, ejecutor))
    await consultar('UPDATE sifen.usuarios SET rol = $2 WHERE id = $1 AND rol IS DISTINCT FROM $2', [usuarioId, rol], ejecutor)
    return rol
}

async function administradoresActivos(c: Ejecutor): Promise<number> {
    const [fila] = await consultar<{ n: number }>(
        `SELECT count(DISTINCT u.id)::int AS n FROM sifen.usuarios u
         JOIN pos.usuario_roles ur ON ur.usuario_id = u.id
         JOIN pos.roles r ON r.id = ur.rol_id
         WHERE r.codigo = $1 AND u.activo`,
        [ROL_ADMINISTRADOR],
        c
    )
    return fila.n
}

/** `actor` null: un guion, sin límites. */
export async function crearUsuario(datos: DatosCrearUsuario, actor: ActorPos | null = null): Promise<{ id: number; claveTemporal: string | null }> {
    const d = validar(esquemaCrear, datos)
    const claveTemporal = d.clave === undefined ? generarClave() : null
    const clave = d.clave ?? (claveTemporal as string)
    if (!validarClave(clave, d.usuario)) {
        throw new ErrorPos('VALIDACION', 'La clave debe tener de 10 a 128 caracteres y ser distinta del usuario')
    }
    const hash = await hashearClave(clave)
    try {
        return await enTransaccion(async (c) => {
            const [u] = await consultar<{ id: number }>(
                `INSERT INTO sifen.usuarios (usuario, nombre, email, rol, clave_hash, debe_cambiar_clave)
                 VALUES ($1, $2, $3, 'consulta', $4, $5) RETURNING id`,
                [d.usuario, d.nombre, d.email ?? null, hash, claveTemporal !== null],
                c
            )
            await guardarRoles(c, u.id, d.roles)
            await guardarExcepciones(c, u.id, d.excepciones)
            if (d.perfil) await guardarPerfil(c, u.id, d.perfil)
            const permisos = await permisosDeUsuario(u.id, c)
            if (actor) exigirPuedeDar(actor, new Set(), permisos)
            const unica = await sucursalUnica(c)
            const sucursales = unica !== null ? [unica] : sucursalesQueQuedan(actor, [], d.sucursales ?? [])
            exigirSucursal(sucursales, permisos)
            const nombres = await guardarSucursales(c, u.id, sucursales)
            await sincronizarRolSifen(u.id, c)
            await registrarBitacora(c, {
                accion: 'usuario.crear',
                exito: true,
                sucursalId: null,
                usuarioId: actor?.usuarioId,
                entidad: 'usuario',
                entidadId: String(u.id),
                detalle: { usuario: d.usuario, roles: [...new Set(d.roles)], excepciones: d.excepciones, sucursales: unica === null ? nombres : undefined },
            })
            return { id: u.id, claveTemporal }
        })
    } catch (e) {
        if (esUnicoUsuario(e)) throw new ErrorPos('CONFLICTO', `Ya existe el usuario ${d.usuario}`)
        throw e
    }
}

/**
 * Los de quien se va a cambiar. A quien no comparte una sucursal con el actor se le contesta como si no existiera; a quien además
 * trabaja en otra que el actor no ve, solo se le cambian las sucursales.
 */
async function permisosDelEditado(c: Ejecutor, usuarioId: number, actor: ActorPos, soloSucursales = false): Promise<Set<Permiso>> {
    const visibles = idsVisibles(actor.alcance), suyas = await sucursalesDe(c, usuarioId)
    if (!actor.alcance.todas && !suyas.some((id) => visibles.includes(id))) throw new ErrorPos('NO_ENCONTRADO', 'No existe el usuario')
    const permisos = await permisosDeUsuario(usuarioId, c)
    exigirAlcanzaA(actor, permisos)
    if (!soloSucursales && trabajaEnOtra(actor, suyas)) throw new ErrorPos('SIN_PERMISO', 'También trabaja en otra sucursal: su cuenta la cambia quien ve todas')
    return permisos
}

export async function editarUsuario(usuarioId: number, cambios: CambiosUsuario, actor: ActorPos): Promise<void> {
    const d = validar(esquemaEditar, cambios)
    await enTransaccion(async (c) => {
        await c.query('SELECT pg_advisory_xact_lock($1)', [BLOQUEO_ADMINISTRADORES])
        const [actual] = await consultar<{ activo: boolean }>('SELECT activo FROM sifen.usuarios WHERE id = $1 FOR UPDATE', [usuarioId], c)
        if (!actual) throw new ErrorPos('NO_ENCONTRADO', 'No existe el usuario')
        const permisosAntes = await permisosDelEditado(c, usuarioId, actor, Object.entries(d).every(([campo, v]) => campo === 'sucursales' || v === undefined))
        const eraAdminActivo = actual.activo && (await rolesDeUsuario(usuarioId, c)).includes(ROL_ADMINISTRADOR)

        if (d.nombre !== undefined || d.email !== undefined) {
            await c.query('UPDATE sifen.usuarios SET nombre = coalesce($2, nombre), email = CASE WHEN $3 THEN $4 ELSE email END WHERE id = $1', [
                usuarioId,
                d.nombre ?? null,
                d.email !== undefined,
                d.email ?? null,
            ])
        }
        if (d.roles) await guardarRoles(c, usuarioId, d.roles)
        if (d.excepciones) await guardarExcepciones(c, usuarioId, d.excepciones)
        if (d.perfil) await guardarPerfil(c, usuarioId, d.perfil)
        const desactiva = d.activo === false && actual.activo
        if (d.activo !== undefined && d.activo !== actual.activo) {
            // Desactivar cierra sus sesiones: sube version_sesion.
            await c.query('UPDATE sifen.usuarios SET activo = $2, version_sesion = version_sesion + CASE WHEN $2 THEN 0 ELSE 1 END WHERE id = $1', [usuarioId, d.activo])
        }

        const esAdminActivo = (d.activo ?? actual.activo) && (await rolesDeUsuario(usuarioId, c)).includes(ROL_ADMINISTRADOR)
        if (eraAdminActivo && !esAdminActivo && (await administradoresActivos(c)) === 0) {
            throw new ErrorPos('ESTADO_NO_PERMITE', 'No se puede desactivar ni quitar el rol al último administrador activo')
        }
        const permisos = await permisosDeUsuario(usuarioId, c)
        if (usuarioId === actor.usuarioId) {
            if (desactiva) throw new ErrorPos('ESTADO_NO_PERMITE', 'No puede desactivarse a sí mismo')
            if (!permisos.has('usuarios.administrar')) {
                throw new ErrorPos('ESTADO_NO_PERMITE', 'No puede quitarse a sí mismo el permiso de administrar usuarios')
            }
        }
        exigirPuedeDar(actor, permisosAntes, permisos)
        await sincronizarRolSifen(usuarioId, c)

        const cambiaPermisos = d.roles !== undefined || d.excepciones !== undefined || d.sucursales !== undefined
        let sucursales: string[] | undefined
        if (cambiaPermisos && (await sucursalUnica(c)) === null) {
            const actuales = await sucursalesDe(c, usuarioId)
            const quedan = d.sucursales ? sucursalesQueQuedan(actor, actuales, d.sucursales) : actuales
            exigirSucursal(quedan, permisos)
            if (d.sucursales) sucursales = await guardarSucursales(c, usuarioId, quedan)
        }
        await registrarBitacora(c, {
            accion: cambiaPermisos ? 'usuario.cambiar_permisos' : 'usuario.editar',
            exito: true,
            sucursalId: null,
            usuarioId: actor.usuarioId,
            entidad: 'usuario',
            entidadId: String(usuarioId),
            detalle: {
                roles: d.roles,
                excepciones: d.excepciones,
                sucursales,
                activo: d.activo,
                datos: d.nombre !== undefined || d.email !== undefined || d.perfil !== undefined ? true : undefined,
            },
        })
    })
}

/** Clave temporal nueva: obliga a cambiarla y cierra las sesiones abiertas. */
export async function restablecerClave(usuarioId: number, actor: ActorPos): Promise<string> {
    const claveTemporal = generarClave()
    const hash = await hashearClave(claveTemporal)
    await enTransaccion(async (c) => {
        const [u] = await consultar<{ id: number }>('SELECT id FROM sifen.usuarios WHERE id = $1 FOR UPDATE', [usuarioId], c)
        if (!u) throw new ErrorPos('NO_ENCONTRADO', 'No existe el usuario')
        await permisosDelEditado(c, usuarioId, actor)
        await c.query(
            `UPDATE sifen.usuarios SET clave_hash = $2, debe_cambiar_clave = true, version_sesion = version_sesion + 1,
                 intentos_fallidos = 0, bloqueado_hasta = NULL
             WHERE id = $1`,
            [usuarioId, hash]
        )
        await registrarBitacora(c, { accion: 'usuario.restablecer_clave', exito: true, sucursalId: null, usuarioId: actor.usuarioId, entidad: 'usuario', entidadId: String(usuarioId) })
    })
    return claveTemporal
}

// ---- Listados y roles (T17) ----

export interface UsuarioListado {
    id: number
    usuario: string
    nombre: string
    email: string | null
    activo: boolean
    debeCambiarClave: boolean
    bloqueadoHasta: string | null
    ultimoAccesoEn: string | null
    roles: string[]
    excepciones: Excepcion[]
    perfil: { documento: string | null; registroProfesional: string | null; cargo: string | null }
    /** Donde trabaja, de las que ve quien lo pide. */
    sucursales: SucursalRef[]
    /** false: tiene permisos que quien lo pide no tiene, o trabaja también en una sucursal que no ve. */
    editable: boolean
    /** Por lo segundo: lo puede poner o sacar de las suyas, y nada más. */
    soloSucursales: boolean
}

/** Quien no ve todas las sucursales, solo a los que trabajan en alguna de las suyas. */
export async function listarUsuarios(actor: ActorPos, ejecutor: Ejecutor = pool): Promise<UsuarioListado[]> {
    const deRol = new Map((await listarRoles(actor, ejecutor)).map((r) => [r.codigo, r.permisos]))
    const filas = await consultar<{
        id: number; usuario: string; nombre: string; email: string | null; activo: boolean; debe_cambiar_clave: boolean
        bloqueado_hasta: Date | null; ultimo_acceso_en: Date | null; roles: string[]; excepciones: Excepcion[]; sucursales: SucursalRef[]
        documento: string | null; registro_profesional: string | null; cargo: string | null; en_otra: boolean
    }>(
        `SELECT u.id, u.usuario, u.nombre, u.email, u.activo, u.debe_cambiar_clave, u.bloqueado_hasta, u.ultimo_acceso_en,
                coalesce((SELECT array_agg(r.codigo ORDER BY r.codigo) FROM pos.usuario_roles ur JOIN pos.roles r ON r.id = ur.rol_id
                          WHERE ur.usuario_id = u.id), '{}') AS roles,
                coalesce((SELECT json_agg(json_build_object('permiso', up.permiso, 'concedido', up.concedido) ORDER BY up.permiso)
                          FROM pos.usuario_permisos up WHERE up.usuario_id = u.id), '[]') AS excepciones,
                coalesce(t.sucursales, '[]') AS sucursales,
                NOT $2 AND EXISTS (SELECT 1 FROM pos.usuario_sucursales us WHERE us.usuario_id = u.id AND us.sucursal_id <> ALL($1::int[])) AS en_otra,
                p.documento, p.registro_profesional, p.cargo
         FROM sifen.usuarios u
         LEFT JOIN pos.perfiles_usuario p ON p.usuario_id = u.id
         LEFT JOIN LATERAL (SELECT json_agg(json_build_object('id', s.id, 'nombre', s.nombre) ORDER BY s.id) AS sucursales
                            FROM pos.usuario_sucursales us JOIN pos.sucursales s ON s.id = us.sucursal_id
                            WHERE us.usuario_id = u.id AND s.id = ANY($1::int[])) t ON true
         WHERE $2 OR t.sucursales IS NOT NULL
         ORDER BY u.activo DESC, u.usuario`,
        [idsVisibles(actor.alcance), actor.alcance.todas],
        ejecutor
    )
    const alcanza = (f: (typeof filas)[number]) => alcanzaA(actor, permisosEfectivos(f.roles, f.roles.flatMap((r) => deRol.get(r) ?? []), f.excepciones))
    return filas.map((f) => ({
        id: f.id,
        usuario: f.usuario,
        nombre: f.nombre,
        email: f.email,
        activo: f.activo,
        debeCambiarClave: f.debe_cambiar_clave,
        bloqueadoHasta: f.bloqueado_hasta?.toISOString() ?? null,
        ultimoAccesoEn: f.ultimo_acceso_en?.toISOString() ?? null,
        roles: f.roles,
        excepciones: f.excepciones,
        perfil: { documento: f.documento, registroProfesional: f.registro_profesional, cargo: f.cargo },
        sucursales: f.sucursales,
        editable: !f.en_otra && alcanza(f),
        soloSucursales: f.en_otra && alcanza(f),
    }))
}

export interface RolListado {
    id: number
    codigo: string
    nombre: string
    descripcion: string | null
    esSistema: boolean
    permisos: Permiso[]
    /** Cuántos lo tienen, de los que ve quien lo pide. */
    usuarios: number
}

export async function listarRoles(actor: ActorPos, ejecutor: Ejecutor = pool): Promise<RolListado[]> {
    const filas = await consultar<{ id: number; codigo: string; nombre: string; descripcion: string | null; es_sistema: boolean; permisos: string[]; usuarios: number }>(
        `SELECT r.id, r.codigo, r.nombre, r.descripcion, r.es_sistema,
                coalesce((SELECT array_agg(rp.permiso ORDER BY rp.permiso) FROM pos.rol_permisos rp WHERE rp.rol_id = r.id), '{}') AS permisos,
                (SELECT count(*)::int FROM pos.usuario_roles ur WHERE ur.rol_id = r.id
                 AND ($2 OR EXISTS (SELECT 1 FROM pos.usuario_sucursales us WHERE us.usuario_id = ur.usuario_id AND us.sucursal_id = ANY($1::int[])))) AS usuarios
         FROM pos.roles r ORDER BY r.es_sistema DESC, r.nombre`,
        [idsVisibles(actor.alcance), actor.alcance.todas],
        ejecutor
    )
    return filas.map((f) => ({
        id: f.id,
        codigo: f.codigo,
        nombre: f.nombre,
        descripcion: f.descripcion,
        esSistema: f.es_sistema,
        // El administrador no lleva filas: tiene siempre todo el catálogo.
        permisos: f.codigo === ROL_ADMINISTRADOR ? (Object.keys(PERMISOS) as Permiso[]) : f.permisos.filter((p): p is Permiso => p in PERMISOS),
        usuarios: f.usuarios,
    }))
}

const esquemaPermisos = z.array(z.string().refine((p): p is Permiso => p in PERMISOS, 'Permiso desconocido'))

const esquemaRolNuevo = z.object({
    codigo: z.string().trim().regex(/^[a-z_]{3,40}$/, 'Código: de 3 a 40 letras minúsculas o guion bajo'),
    nombre: z.string().trim().min(1).max(80),
    descripcion: z.string().trim().max(300).nullable().optional(),
    permisos: esquemaPermisos,
})

const esquemaRolEdicion = z.object({
    codigo: z.string().trim().regex(/^[a-z_]{3,40}$/).optional(),
    nombre: z.string().trim().min(1).max(80).optional(),
    descripcion: z.string().trim().max(300).nullable().optional(),
    permisos: esquemaPermisos.optional(),
})

async function guardarPermisosDeRol(c: PoolClient, rolId: number, permisos: readonly string[]): Promise<void> {
    await c.query('DELETE FROM pos.rol_permisos WHERE rol_id = $1', [rolId])
    await c.query('INSERT INTO pos.rol_permisos (rol_id, permiso) SELECT $1, unnest($2::text[])', [rolId, [...new Set(permisos)]])
}

async function sincronizarUsuariosDeRol(c: PoolClient, rolId: number): Promise<void> {
    const filas = await consultar<{ usuario_id: number }>('SELECT usuario_id FROM pos.usuario_roles WHERE rol_id = $1', [rolId], c)
    for (const f of filas) await sincronizarRolSifen(f.usuario_id, c)
}

export async function crearRol(datos: z.input<typeof esquemaRolNuevo>, actor: ActorPos): Promise<{ id: number }> {
    exigirVeTodas(actor)
    const d = validar(esquemaRolNuevo, datos)
    exigirPuedeDar(actor, new Set(), new Set(d.permisos))
    try {
        return await enTransaccion(async (c) => {
            const [r] = await consultar<{ id: number }>('INSERT INTO pos.roles (codigo, nombre, descripcion) VALUES ($1, $2, $3) RETURNING id', [d.codigo, d.nombre, d.descripcion ?? null], c)
            await guardarPermisosDeRol(c, r.id, d.permisos)
            await registrarBitacora(c, { accion: 'rol.crear', exito: true, sucursalId: null, usuarioId: actor.usuarioId, entidad: 'rol', entidadId: String(r.id), detalle: { codigo: d.codigo, permisos: d.permisos } })
            return { id: r.id }
        })
    } catch (e) {
        if (esUnicoUsuario(e)) throw new ErrorPos('CONFLICTO', `Ya existe el rol ${d.codigo}`)
        throw e
    }
}

export async function editarRol(rolId: number, cambios: z.input<typeof esquemaRolEdicion>, actor: ActorPos): Promise<void> {
    exigirVeTodas(actor)
    const d = validar(esquemaRolEdicion, cambios)
    try {
        await enTransaccion(async (c) => {
            await c.query('SELECT pg_advisory_xact_lock($1)', [BLOQUEO_ADMINISTRADORES])
            const [rol] = await consultar<{ codigo: string; es_sistema: boolean }>('SELECT codigo, es_sistema FROM pos.roles WHERE id = $1 FOR UPDATE', [rolId], c)
            if (!rol) throw new ErrorPos('NO_ENCONTRADO', 'No existe el rol')
            if (d.codigo !== undefined && d.codigo !== rol.codigo && rol.es_sistema) {
                throw new ErrorPos('ESTADO_NO_PERMITE', 'Los roles de fábrica no cambian de código')
            }
            if (d.permisos !== undefined && rol.codigo === ROL_ADMINISTRADOR) {
                throw new ErrorPos('ESTADO_NO_PERMITE', 'El administrador tiene siempre todos los permisos')
            }
            await c.query(
                'UPDATE pos.roles SET codigo = coalesce($2, codigo), nombre = coalesce($3, nombre), descripcion = CASE WHEN $4 THEN $5 ELSE descripcion END WHERE id = $1',
                [rolId, d.codigo ?? null, d.nombre ?? null, d.descripcion !== undefined, d.descripcion ?? null]
            )
            if (d.permisos !== undefined) {
                const antes = await consultar<{ permiso: Permiso }>('SELECT permiso FROM pos.rol_permisos WHERE rol_id = $1', [rolId], c)
                exigirPuedeDar(actor, new Set(antes.map((f) => f.permiso)), new Set(d.permisos))
                await guardarPermisosDeRol(c, rolId, d.permisos)
                await sincronizarUsuariosDeRol(c, rolId)
                if (!(await permisosDeUsuario(actor.usuarioId, c)).has('usuarios.administrar')) {
                    throw new ErrorPos('ESTADO_NO_PERMITE', 'No puede quitarse a sí mismo el permiso de administrar usuarios')
                }
            }
            await registrarBitacora(c, { accion: 'rol.editar', exito: true, sucursalId: null, usuarioId: actor.usuarioId, entidad: 'rol', entidadId: String(rolId), detalle: d })
        })
    } catch (e) {
        if (esUnicoUsuario(e)) throw new ErrorPos('CONFLICTO', `Ya existe el rol ${d.codigo ?? ''}`)
        throw e
    }
}
