// Las sucursales en la base: cuáles alcanza un usuario y con qué establecimiento factura cada una.
import type { Permiso } from '../auth/catalogo-permisos.ts'
import { permisosDeUsuario } from '../auth/usuarios.ts'
import { consultar, pool } from '../pos/db.ts'
import type { Ejecutor } from '../pos/db.ts'
import { armarAlcance, elegirSucursal } from './alcance.ts'
import type { ActorPos, AlcanceSucursales, FilaSucursal } from './alcance.ts'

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

/** Para los guiones y las pruebas: el usuario con sus permisos, parado en esa sucursal (sin decirla, la primera donde trabaja). */
export async function actorDeProceso(usuarioId: number, sucursalId?: number): Promise<ActorPos> {
    const permisos = await permisosDeUsuario(usuarioId)
    const alcance = await alcanceDeUsuario(usuarioId, permisos)
    const donde = sucursalId ?? (alcance.sucursales.find((s) => s.propia) ?? alcance.sucursales.find((s) => s.activa))?.id
    return { usuarioId, permisos, alcance: elegirSucursal(alcance, { cabecera: donde === undefined ? null : String(donde), cookie: null }) }
}
