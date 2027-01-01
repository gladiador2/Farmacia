// Las cajas de cada sucursal: cuáles hay y cómo están ahora.
import type { PoolClient } from 'pg'
import { z } from 'zod'
import { registrarBitacora } from '../pos/bitacora.ts'
import { consultar, enTransaccion } from '../pos/db.ts'
import { ErrorPos } from '../pos/errores.ts'
import type { CajaEstado } from '../pos-types.ts'
import { exigirActual, sucursalDe } from '../sucursales/alcance.ts'
import type { ActorPos } from '../sucursales/alcance.ts'
import { exigirSucursalAbierta } from '../sucursales/sucursales.ts'
import { lanzar, validar } from './errores.ts'

const nombre = z.string({ error: 'Falta el nombre de la caja' }).trim().min(1, 'Falta el nombre de la caja').max(40, 'Nombre de la caja: hasta 40 caracteres')
export const esquemaCaja = z.strictObject({ nombre })
export const esquemaCambioCaja = z.strictObject({ nombre: nombre.optional(), activa: z.boolean().optional() })

/** Las de esas sucursales, las activas primero. */
export async function listarCajas(sucursales: readonly number[]): Promise<CajaEstado[]> {
    const filas = await consultar<{ id: number; sucursal_id: number; nombre: string; activa: boolean; arqueo_id: number | null; abierto_en: Date | null; abierto_por: string | null; cantidad: number | null; efectivo: number | null }>(
        `SELECT k.id, k.sucursal_id, k.nombre, k.activa, a.id AS arqueo_id, a.abierto_en, u.nombre AS abierto_por, e.cantidad, e.efectivo
         FROM pos.cajas k
         LEFT JOIN pos.arqueos a ON a.caja_id = k.id AND a.cerrado_en IS NULL
         LEFT JOIN sifen.usuarios u ON u.id = a.abierto_por
         LEFT JOIN (SELECT m.caja_id, count(DISTINCT (m.tipo, coalesce(m.devolucion_id, m.venta_id)))::int AS cantidad,
                           coalesce(sum(m.monto) FILTER (WHERE m.medio = 'efectivo'), 0)::float8 AS efectivo
                    FROM pos.movimientos_caja m WHERE m.arqueo_id IS NULL GROUP BY m.caja_id) e ON e.caja_id = k.id
         WHERE k.sucursal_id = ANY($1::int[])
         ORDER BY k.activa DESC, k.sucursal_id, k.id`,
        [sucursales]
    )
    return filas.map((f) => ({
        id: f.id,
        sucursalId: f.sucursal_id,
        nombre: f.nombre,
        activa: f.activa,
        arqueo: f.arqueo_id === null || f.abierto_en === null ? null : { id: f.arqueo_id, abiertoEn: f.abierto_en.toISOString(), abiertoPor: f.abierto_por ?? '' },
        enEspera: f.cantidad === null ? null : { cantidad: f.cantidad, efectivo: f.efectivo ?? 0 },
    }))
}

/**
 * Las de la sucursal donde está quien pregunta, o las de `sucursales`. Sin sucursal elegida no hay ninguna, y no es un error: la
 * página que pregunta cuál también las pide. Lo que espera el próximo arqueo lo ve solo quien trabaja con la caja.
 */
export async function cajasPara(s: ActorPos, sucursales: readonly number[] = s.alcance.actual === null ? [] : [s.alcance.actual]): Promise<CajaEstado[]> {
    const cajas = await listarCajas(sucursales)
    return s.permisos.has('caja.operar') || s.permisos.has('caja.ver') ? cajas : cajas.map((k) => ({ ...k, enEspera: null }))
}

async function cajaPorId(id: number, sucursalId: number): Promise<CajaEstado> {
    const caja = (await listarCajas([sucursalId])).find((k) => k.id === id)
    if (!caja) throw new ErrorPos('NO_ENCONTRADO', 'No existe la caja')
    return caja
}

/** Con la sucursal abierta, traba sus cajas, siempre en el mismo orden, y controla que el nombre no lo tenga otra. Las demás siguen cobrando. */
async function trabarTodas(c: PoolClient, sucursalId: number, nuevoNombre: string | undefined, salvo: number | null) {
    await exigirSucursalAbierta(c, sucursalId)
    const cajas = await consultar<{ id: number; nombre: string; activa: boolean }>('SELECT id, nombre, activa FROM pos.cajas WHERE sucursal_id = $1 ORDER BY id FOR UPDATE', [sucursalId], c)
    if (nuevoNombre === undefined) return cajas
    const [igual] = await consultar<{ nombre: string }>(
        'SELECT nombre FROM pos.cajas WHERE sucursal_id = $1 AND pos.normalizar(btrim(nombre)) = pos.normalizar($2) AND id IS DISTINCT FROM $3::int',
        [sucursalId, nuevoNombre, salvo],
        c
    )
    if (igual) throw new ErrorPos('CONFLICTO', `Ya hay una caja que se llama «${igual.nombre}»`)
    return cajas
}

export async function crearCaja(datos: unknown, s: ActorPos): Promise<CajaEstado> {
    const d = validar(esquemaCaja, datos)
    const sucursalId = sucursalDe(s.alcance)
    const id = await enTransaccion(async (c) => {
        await trabarTodas(c, sucursalId, d.nombre, null)
        const [caja] = await consultar<{ id: number }>('INSERT INTO pos.cajas (sucursal_id, nombre, creada_por) VALUES ($1, $2, $3) RETURNING id', [sucursalId, d.nombre, s.usuarioId], c)
        await registrarBitacora(c, { accion: 'caja.crear', exito: true, sucursalId, usuarioId: s.usuarioId, entidad: 'caja', entidadId: String(caja.id), detalle: { nombre: d.nombre } })
        return caja.id
    }).catch(lanzar)
    return cajaPorId(id, sucursalId)
}

/** Cambia el nombre, o la activa o desactiva. Una caja no se borra: sus arqueos quedan. */
export async function editarCaja(id: number, datos: unknown, s: ActorPos): Promise<CajaEstado> {
    const d = validar(esquemaCambioCaja, datos)
    const [propia] = await consultar<{ sucursal_id: number }>('SELECT sucursal_id FROM pos.cajas WHERE id = $1', [id])
    if (!propia) throw new ErrorPos('NO_ENCONTRADO', 'No existe la caja')
    exigirActual(s.alcance, propia.sucursal_id, 'No existe la caja')
    await enTransaccion(async (c) => {
        const cajas = await trabarTodas(c, propia.sucursal_id, d.nombre, id)
        const antes = cajas.find((k) => k.id === id)
        if (!antes) throw new ErrorPos('NO_ENCONTRADO', 'No existe la caja')
        if (d.activa === false && antes.activa) {
            if (!cajas.some((k) => k.activa && k.id !== id)) throw new ErrorPos('ESTADO_NO_PERMITE', 'Es la única caja activa: sin una caja no se puede vender')
            const [estado] = await consultar<{ abierta: boolean; en_espera: boolean }>(
                // sucursal: los de esa caja
                `SELECT EXISTS (SELECT 1 FROM pos.arqueos WHERE caja_id = $1 AND cerrado_en IS NULL) AS abierta,
                        EXISTS (SELECT 1 FROM pos.movimientos_caja WHERE caja_id = $1 AND arqueo_id IS NULL) AS en_espera`,
                [id],
                c
            )
            if (estado.abierta) throw new ErrorPos('ESTADO_NO_PERMITE', 'La caja está abierta: cerrala antes de desactivarla')
            if (estado.en_espera) throw new ErrorPos('ESTADO_NO_PERMITE', 'Tiene operaciones que entran en su próximo arqueo: abrila y cerrala antes de desactivarla')
        }
        const despues = { nombre: d.nombre ?? antes.nombre, activa: d.activa ?? antes.activa }
        // sucursal: por id, y ya se comprobó
        await consultar('UPDATE pos.cajas SET nombre = $2, activa = $3 WHERE id = $1', [id, despues.nombre, despues.activa], c)
        const cambios = Object.fromEntries((['nombre', 'activa'] as const).filter((k) => antes[k] !== despues[k]).map((k) => [k, { antes: antes[k], despues: despues[k] }]))
        await registrarBitacora(c, { accion: 'caja.editar', exito: true, sucursalId: propia.sucursal_id, usuarioId: s.usuarioId, entidad: 'caja', entidadId: String(id), detalle: { cambios } })
    }).catch(lanzar)
    return cajaPorId(id, propia.sucursal_id)
}
