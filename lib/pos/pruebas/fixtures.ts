import { randomBytes } from 'node:crypto'
import { crearUsuario } from '../../auth/usuarios.ts'
import type { Excepcion } from '../../auth/usuarios.ts'

export interface UsuarioDePrueba {
    id: number
    usuario: string
    clave: string
}

/** Crea un usuario único con los roles indicados y una clave conocida. */
export async function crearUsuarioConRol(roles: string | string[], excepciones: Excepcion[] = []): Promise<UsuarioDePrueba> {
    const usuario = `prueba_${randomBytes(5).toString('hex')}`
    const clave = `clave-${randomBytes(8).toString('hex')}`
    const { id } = await crearUsuario({ usuario, nombre: `Usuario ${usuario}`, clave, roles: Array.isArray(roles) ? roles : [roles], excepciones })
    return { id, usuario, clave }
}

/** Usuario con rol y sesión iniciada (token de la cookie). */
export async function usuarioConSesion(roles: string | string[], ahora: Date = new Date()): Promise<UsuarioDePrueba & { token: string }> {
    const { entrar } = await import('../../auth/sesiones.ts')
    const u = await crearUsuarioConRol(roles)
    const { token } = await entrar({ usuario: u.usuario, clave: u.clave }, { ip: `fixture-${u.id}`, ahora })
    return { ...u, token }
}

/** Deja abierta la caja activa: sin una caja abierta no se vende, no se anula ni se devuelve. */
export async function abrirCajaDePrueba(usuarioId: number): Promise<void> {
    const { abrirCaja } = await import('../../caja/arqueos.ts')
    const { listarCajas } = await import('../../caja/cajas.ts')
    const { permisosDeUsuario } = await import('../../auth/usuarios.ts')
    const caja = (await listarCajas()).find((c) => c.activa)
    if (caja?.arqueo === null) await abrirCaja(caja.id, { fondoInicial: 0 }, { usuarioId, permisos: await permisosDeUsuario(usuarioId) })
}

let secuencia = 0
/** Datos de un artículo único (para crearArticulo); se pueden pisar campos. */
export function datosArticulo(extra: Record<string, unknown> = {}): import('../../catalogo/esquemas.ts').ArticuloEntrada {
    const sku = `T${Date.now().toString(36)}${(secuencia++).toString(36)}${randomBytes(2).toString('hex')}`.toUpperCase()
    return {
        sku,
        nombreComercial: `Artículo ${sku}`,
        laboratorio: 'Lab Prueba',
        principios: [{ nombre: 'Paracetamol', concentracion: '500 mg' }],
        presentaciones: [
            { nombre: 'Caja x 20', factor: 20, precio: 20000, codigoItem: `${sku}-CJ20`, codigosBarra: [] },
            { nombre: 'Blíster x 10', factor: 10, precio: 10500, codigoItem: `${sku}-BL10` },
            { nombre: 'Unidad', factor: 1, precio: 1100, codigoItem: `${sku}-UN`, esBase: true },
        ],
        ...extra,
    } as import('../../catalogo/esquemas.ts').ArticuloEntrada
}

/** Artículo con un lote con stock (apertura). Devuelve el artículo creado y el id del lote. */
export async function articuloConLote(
    opciones: { usuarioId: number; extra?: Record<string, unknown>; numero?: string; vencimiento?: string | null; cantidad?: number }
): Promise<{ articulo: import('../../pos-types.ts').ArticuloCatalogo; loteId: number }> {
    const { crearArticulo } = await import('../../catalogo/articulos.ts')
    const { abrirStock } = await import('../../inventario/movimientos.ts')
    const { consultar } = await import('../db.ts')
    const extra = opciones.extra ?? {}
    const articulo = await crearArticulo(datosArticulo({ controlaLote: true, ...extra }), opciones.usuarioId)
    const [lote] = await consultar<{ id: number }>(
        'INSERT INTO pos.lotes (articulo_id, numero, vencimiento) VALUES ($1, $2, $3) RETURNING id',
        [articulo.id, opciones.numero ?? `L${randomBytes(3).toString('hex').toUpperCase()}`, opciones.vencimiento === undefined ? '2099-12-31' : opciones.vencimiento]
    )
    if ((opciones.cantidad ?? 100) > 0) await abrirStock(lote.id, opciones.cantidad ?? 100, opciones.usuarioId)
    return { articulo, loteId: lote.id }
}
