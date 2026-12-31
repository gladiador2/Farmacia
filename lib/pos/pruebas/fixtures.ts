import { randomBytes } from 'node:crypto'
import { PERMISOS } from '../../auth/catalogo-permisos.ts'
import type { Permiso } from '../../auth/catalogo-permisos.ts'
import { crearUsuario } from '../../auth/usuarios.ts'
import type { Excepcion } from '../../auth/usuarios.ts'
import type { ActorPos } from '../../sucursales/alcance.ts'

/** La sucursal de la base que tiene una sola. */
export const CASA_CENTRAL = 1

/** Con esto, un usuario que no es administrador puede hacer de todo, pero solo donde trabaja: le faltan los permisos de sucursales. */
export const TODO_MENOS_SUCURSALES: Excepcion[] = (Object.keys(PERMISOS) as Permiso[]).filter((p) => !p.startsWith('sucursales.')).map((permiso) => ({ permiso, concedido: true }))

export interface UsuarioDePrueba {
    id: number
    usuario: string
    clave: string
    /** Quien pide, parado en la primera sucursal donde trabaja, como quedó al crearlo. */
    actor: ActorPos
}

/** Crea un usuario único con los roles indicados y una clave conocida. `sucursales`: dónde trabaja (con una sola no hace falta decirlo). */
export async function crearUsuarioConRol(roles: string | string[], excepciones: Excepcion[] = [], sucursales: readonly number[] = []): Promise<UsuarioDePrueba> {
    const usuario = `prueba_${randomBytes(5).toString('hex')}`
    const clave = `clave-${randomBytes(8).toString('hex')}`
    const { id } = await crearUsuario({ usuario, nombre: `Usuario ${usuario}`, clave, roles: Array.isArray(roles) ? roles : [roles], excepciones, sucursales: [...sucursales] })
    const { actorDeProceso } = await import('../../sucursales/sucursales.ts')
    return { id, usuario, clave, actor: await actorDeProceso(id) }
}

/** Usuario con rol y sesión iniciada (token de la cookie). */
export async function usuarioConSesion(roles: string | string[], ahora: Date = new Date(), sucursales: readonly number[] = []): Promise<UsuarioDePrueba & { token: string }> {
    const { entrar } = await import('../../auth/sesiones.ts')
    const u = await crearUsuarioConRol(roles, [], sucursales)
    const { token } = await entrar({ usuario: u.usuario, clave: u.clave }, { ip: `fixture-${u.id}`, ahora })
    return { ...u, token }
}

/** Deja abierta la caja activa: sin una caja abierta no se vende, no se anula ni se devuelve. */
export async function abrirCajaDePrueba(usuarioId: number): Promise<void> {
    const { abrirCaja } = await import('../../caja/arqueos.ts')
    const { cajasPara } = await import('../../caja/cajas.ts')
    const { actorDeProceso } = await import('../../sucursales/sucursales.ts')
    const actor = await actorDeProceso(usuarioId)
    const caja = (await cajasPara(actor)).find((c) => c.activa)
    if (caja?.arqueo === null) await abrirCaja(caja.id, { fondoInicial: 0 }, actor)
}

export interface SucursalDePrueba {
    id: number
    nombre: string
    establecimiento: string
    cajaId: number
}

/**
 * Centro (001) y Norte (002): SIFEN simulado, numeración de factura y de nota de crédito, y una caja abierta en cada una. Crea
 * lo que falte, así cada archivo la puede llamar. Solo en la base de las *.sucursales.test.ts.
 */
export async function dosSucursales(usuarioId: number): Promise<{ centro: SucursalDePrueba; norte: SucursalDePrueba }> {
    const { consultar } = await import('../db.ts')
    const { agregarEstablecimientoPrueba, configurarSifenPrueba } = await import('../../sifen/pruebas/configurar.ts')
    const { abrirCaja } = await import('../../caja/arqueos.ts')
    const { actorDeProceso } = await import('../../sucursales/sucursales.ts')
    await configurarSifenPrueba(usuarioId)
    await agregarEstablecimientoPrueba(usuarioId, { codigo: '002', denominacion: 'Sucursal Norte', direccion: 'Ruta Norte' })
    await consultar("UPDATE pos.sucursales SET nombre = 'Centro', establecimiento = '001', punto = '001', activa = true WHERE id = 1")
    await consultar("INSERT INTO pos.sucursales (nombre, establecimiento, punto) SELECT 'Norte', '002', '001' WHERE NOT EXISTS (SELECT 1 FROM pos.sucursales WHERE establecimiento = '002')")
    await consultar("UPDATE pos.sucursales SET nombre = 'Norte', activa = true WHERE establecimiento = '002'")
    await consultar("INSERT INTO pos.cajas (sucursal_id, nombre) SELECT s.id, 'Caja 1' FROM pos.sucursales s WHERE NOT EXISTS (SELECT 1 FROM pos.cajas k WHERE k.sucursal_id = s.id)")
    const filas = await consultar<{ id: number; nombre: string; establecimiento: string; caja_id: number; abierta: boolean }>(
        `SELECT s.id, s.nombre, s.establecimiento, k.id AS caja_id, EXISTS (SELECT 1 FROM pos.arqueos a WHERE a.caja_id = k.id AND a.cerrado_en IS NULL) AS abierta
         FROM pos.sucursales s JOIN pos.cajas k ON k.sucursal_id = s.id AND k.nombre = 'Caja 1' WHERE s.establecimiento IN ('001', '002') ORDER BY s.establecimiento`
    )
    for (const f of filas.filter((x) => !x.abierta)) await abrirCaja(f.caja_id, { fondoInicial: 0 }, await actorDeProceso(usuarioId, f.id))
    const [centro, norte] = filas.map((f) => ({ id: f.id, nombre: f.nombre, establecimiento: f.establecimiento, cajaId: f.caja_id }))
    return { centro, norte }
}

/** Una venta en efectivo guardada directo en la base, sin factura ni productos. Con `cajaId`, la cobró esa caja, que tiene que estar abierta. */
export async function ventaCargada(v: { sucursalId: number; usuarioId: number; total: number; cajaId?: number }): Promise<number> {
    const { consultar } = await import('../db.ts')
    const [venta] = await consultar<{ id: number }>(
        `INSERT INTO pos.ventas (sucursal_id, idempotencia, hash_pedido, usuario_id, total, exenta, plantilla_ticket_id, snapshot_emisor)
         SELECT $1, gen_random_uuid(), repeat('0', 64), $2, $3, $3, min(id), '{}' FROM pos.plantillas_comprobante RETURNING id`,
        [v.sucursalId, v.usuarioId, v.total]
    )
    await consultar("INSERT INTO pos.venta_pagos (venta_id, tipo, monto) VALUES ($1, 'efectivo', $2)", [venta.id, v.total])
    if (v.cajaId !== undefined) {
        await consultar(
            `INSERT INTO pos.movimientos_caja (sucursal_id, caja_id, arqueo_id, tipo, medio, monto, venta_id, usuario_id)
             SELECT $1, $2, a.id, 'venta', 'efectivo', $3, $4, $5 FROM pos.arqueos a WHERE a.caja_id = $2 AND a.cerrado_en IS NULL`,
            [v.sucursalId, v.cajaId, v.total, venta.id, v.usuarioId]
        )
    }
    return venta.id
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

/** Artículo con un lote con stock (apertura) en esa sucursal; si no se dice, en la 1. Devuelve el artículo creado y el id del lote. */
export async function articuloConLote(
    opciones: { usuarioId: number; extra?: Record<string, unknown>; numero?: string; vencimiento?: string | null; cantidad?: number; sucursalId?: number }
): Promise<{ articulo: import('../../pos-types.ts').ArticuloCatalogo; loteId: number }> {
    const { crearArticulo } = await import('../../catalogo/articulos.ts')
    const { abrirStock } = await import('../../inventario/movimientos.ts')
    const { actorDeProceso } = await import('../../sucursales/sucursales.ts')
    const { consultar } = await import('../db.ts')
    const extra = opciones.extra ?? {}
    const articulo = await crearArticulo(datosArticulo({ controlaLote: true, ...extra }), await actorDeProceso(opciones.usuarioId))
    const sucursalId = opciones.sucursalId ?? CASA_CENTRAL
    const [lote] = await consultar<{ id: number }>(
        'INSERT INTO pos.lotes (sucursal_id, articulo_id, numero, vencimiento) VALUES ($1, $2, $3, $4) RETURNING id',
        [sucursalId, articulo.id, opciones.numero ?? `L${randomBytes(3).toString('hex').toUpperCase()}`, opciones.vencimiento === undefined ? '2099-12-31' : opciones.vencimiento]
    )
    if ((opciones.cantidad ?? 100) > 0) await abrirStock(lote.id, opciones.cantidad ?? 100, await actorDeProceso(opciones.usuarioId, sucursalId))
    return { articulo, loteId: lote.id }
}
