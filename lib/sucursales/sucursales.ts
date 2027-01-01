// Las sucursales en la base: cuáles alcanza un usuario, con qué establecimiento factura cada una y si se puede guardar algo en ella.
import type { PoolClient } from 'pg'
import type { Permiso } from '../auth/catalogo-permisos.ts'
import { permisosDeUsuario } from '../auth/usuarios.ts'
import { consultar, pool } from '../pos/db.ts'
import type { Ejecutor } from '../pos/db.ts'
import { ErrorPos } from '../pos/errores.ts'
import { armarAlcance, elegirSucursal, textoSoloMira } from './alcance.ts'
import type { ActorPos, AlcanceSucursales, FilaSucursal, SucursalRef } from './alcance.ts'

/** Lo que ve el usuario, sin elegir todavía en cuál está: eso lo dice cada pedido. */
export async function alcanceDeUsuario(usuarioId: number, permisos: ReadonlySet<Permiso>, c: Ejecutor = pool): Promise<AlcanceSucursales> {
    const filas = await consultar<FilaSucursal>(
        `SELECT s.id, s.nombre, s.activa, s.establecimiento, u.usuario_id IS NOT NULL AS asignada
         FROM pos.sucursales s LEFT JOIN pos.usuario_sucursales u ON u.sucursal_id = s.id AND u.usuario_id = $1
         ORDER BY s.id`,
        [usuarioId],
        c
    )
    return armarAlcance(filas, permisos)
}

/** Con qué establecimiento y punto factura; null = con los de «Emisión por defecto». */
export async function emisionDe(c: Ejecutor, sucursalId: number): Promise<{ establecimiento: string; punto: string } | null> {
    const [fila] = await consultar<{ establecimiento: string; punto: string }>('SELECT establecimiento, punto FROM pos.sucursales WHERE id = $1 AND establecimiento IS NOT NULL', [sucursalId], c)
    return fila ?? null
}

/**
 * Sigue abierta, y no se cierra hasta que termine esta transacción: el alcance del pedido es de cuando llegó. Lo pide, antes de cualquier
 * otro bloqueo, lo que guarda algo en la sucursal sin pasar por una caja abierta, que ya impide cerrarla.
 */
export async function exigirSucursalAbierta(c: PoolClient, sucursalId: number): Promise<void> {
    const [s] = await consultar<{ nombre: string; activa: boolean }>('SELECT nombre, activa FROM pos.sucursales WHERE id = $1 FOR SHARE', [sucursalId], c)
    if (!s.activa) throw new ErrorPos('SIN_PERMISO', textoSoloMira(s))
}

/** Para lo que se imprime o se exporta: qué sucursal es, y si hay más de una (con una sola no se la nombra). */
export async function sucursalImpresa(sucursalId: number, c: Ejecutor = pool): Promise<SucursalRef & { hayVarias: boolean }> {
    const [fila] = await consultar<SucursalRef & { hayVarias: boolean }>('SELECT id, nombre, (SELECT count(*) FROM pos.sucursales) > 1 AS "hayVarias" FROM pos.sucursales WHERE id = $1', [sucursalId], c)
    if (!fila) throw new ErrorPos('NO_ENCONTRADO', 'No existe la sucursal')
    return fila
}

/** Para los guiones y las pruebas: el usuario con sus permisos, parado en esa sucursal (sin decirla, la primera donde trabaja). */
export async function actorDeProceso(usuarioId: number, sucursalId?: number): Promise<ActorPos> {
    const permisos = await permisosDeUsuario(usuarioId)
    const alcance = await alcanceDeUsuario(usuarioId, permisos)
    const donde = sucursalId ?? (alcance.sucursales.find((s) => s.propia) ?? alcance.sucursales.find((s) => s.activa))?.id
    return { usuarioId, permisos, alcance: elegirSucursal(alcance, { cabecera: donde === undefined ? null : String(donde), cookie: null }) }
}
