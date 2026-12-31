// Administrar las sucursales: crear otra, cambiarle el nombre, abrirla y cerrarla. Va aparte de sucursales.ts, que lo usa cada
// pedido para saber dónde está quien lo hace: esto necesita el motor de facturación.
import type { PoolClient } from 'pg'
import { z } from 'zod'
import { validar } from '../caja/errores.ts'
import { asegurarLotesGenericos } from '../catalogo/articulos.ts'
import { contar } from '../format.ts'
import { registrarBitacora } from '../pos/bitacora.ts'
import { consultar, enTransaccion, pool } from '../pos/db.ts'
import type { Ejecutor } from '../pos/db.ts'
import { ErrorPos, traducirErrorPg } from '../pos/errores.ts'
import type { ListaSucursales, SucursalDetalle } from '../pos-types.ts'
import { emisionPorDefecto, existePunto, faltaParaEmitir, puntosActivos } from '../sifen/pos-puente.ts'
import type { ActorPos } from './alcance.ts'

const nombre = z.string({ error: 'Falta el nombre de la sucursal' }).trim().min(1, 'Falta el nombre de la sucursal').max(60, 'Nombre de la sucursal: hasta 60 caracteres')
const codigo = (de: string) => z.string({ error: `Falta ${de}` }).regex(/^\d{3}$/, `Falta ${de}: son tres números`)
export const esquemaSucursal = z.strictObject({ nombre, establecimiento: codigo('el establecimiento'), punto: codigo('el punto de expedición') })
/** Con qué establecimiento factura no se cambia: sus notas de crédito tienen que seguir saliendo del mismo. */
export const esquemaCambioSucursal = z.strictObject({ nombre: nombre.optional(), activa: z.boolean().optional(), confirmar: z.boolean().optional() })

type FilaSucursal = Pick<SucursalDetalle, 'id' | 'nombre' | 'activa' | 'establecimiento'>

function lanzar(e: unknown): never {
    if (e instanceof ErrorPos) throw e
    // Cerrarla espera que termine lo que se está cobrando en sus cajas.
    if ((e as { code?: string }).code === '55P03') throw new ErrorPos('CONFLICTO', 'Hay una operación en curso: esperá unos segundos y volvé a intentar')
    throw traducirErrorPg(e)
}

/** La base admite más de una desde 0013, que saca este índice. */
async function admiteVarias(c: Ejecutor): Promise<boolean> {
    const [fila] = await consultar<{ varias: boolean }>("SELECT to_regclass('pos.sucursales_una_sola') IS NULL AS varias", [], c)
    return fila.varias
}

/** Lo que le falta para abrir o, si ya está abierta, para seguir vendiendo. La que factura con «Emisión por defecto» es la que ya estaba. */
async function faltantesDe(c: Ejecutor, s: Omit<SucursalDetalle, 'faltantes'>, conCaja: boolean): Promise<string[]> {
    if (s.establecimiento === null || s.punto === null) return []
    const faltan = await faltaParaEmitir(c, { establecimiento: s.establecimiento, punto: s.punto })
    if (!conCaja) faltan.push('Falta una caja activa')
    if (!s.activa && s.usuarios === 0) faltan.push('Falta que alguien trabaje ahí: se elige en «Usuarios»')
    return faltan
}

/** Todas, o la de `id`. */
async function detalles(c: Ejecutor, id: number | null = null): Promise<SucursalDetalle[]> {
    const filas = await consultar<Omit<SucursalDetalle, 'faltantes'> & { conCaja: boolean }>(
        `SELECT s.id, s.nombre, s.activa, s.establecimiento, s.punto,
                (SELECT count(*)::int FROM pos.usuario_sucursales x JOIN sifen.usuarios u ON u.id = x.usuario_id WHERE x.sucursal_id = s.id AND u.activo) AS usuarios,
                EXISTS (SELECT 1 FROM pos.cajas k WHERE k.sucursal_id = s.id AND k.activa) AS "conCaja"
         FROM pos.sucursales s WHERE $1::int IS NULL OR s.id = $1 ORDER BY s.id`,
        [id],
        c
    )
    const lista: SucursalDetalle[] = []
    for (const { conCaja, ...s } of filas) lista.push({ ...s, faltantes: await faltantesDe(c, s, conCaja) })
    return lista
}

export async function listarSucursales(): Promise<ListaSucursales> {
    const sucursales = await detalles(pool)
    if (!(await admiteVarias(pool))) return { sucursales, puedeCrear: false, puntosLibres: [] }
    // El de una cerrada tampoco está libre: sigue siendo de ella.
    const porDefecto = await emisionPorDefecto(pool)
    const usados = new Set(sucursales.map((s) => s.establecimiento ?? porDefecto.establecimiento))
    return { sucursales, puedeCrear: true, puntosLibres: (await puntosActivos(pool)).filter((p) => !usados.has(p.establecimiento)) }
}

/** Una por vez: traba todas en el mismo orden y recién después las lee. Las ventas no esperan, su clave foránea pide menos. */
async function trabar(c: PoolClient): Promise<FilaSucursal[]> {
    await consultar('SELECT id FROM pos.sucursales ORDER BY id FOR NO KEY UPDATE', [], c)
    return consultar<FilaSucursal>('SELECT id, nombre, activa, establecimiento FROM pos.sucursales ORDER BY id', [], c)
}

async function exigirNombreLibre(c: PoolClient, nuevo: string, salvo: number | null): Promise<void> {
    const [igual] = await consultar<{ nombre: string }>('SELECT nombre FROM pos.sucursales WHERE pos.normalizar(btrim(nombre)) = pos.normalizar($1) AND id IS DISTINCT FROM $2::int', [nuevo, salvo], c)
    if (igual) throw new ErrorPos('CONFLICTO', `Ya hay una sucursal que se llama «${igual.nombre}»`)
}

/** Lo que cambia en las sucursales es de toda la empresa. */
const anotar = (c: PoolClient, s: ActorPos, accion: string, id: number, detalle: Record<string, unknown>) =>
    registrarBitacora(c, { accion, exito: true, sucursalId: null, usuarioId: s.usuarioId, entidad: 'sucursal', entidadId: String(id), detalle })

/** La que ya estaba factura con «Emisión por defecto»: habiendo otra se le escribe, para que cambiarla no le cambie las facturas. */
async function fijarEmision(c: PoolClient, s: ActorPos, primera: FilaSucursal): Promise<void> {
    const { establecimiento, punto } = await emisionPorDefecto(c)
    if (!(await existePunto(c, { establecimiento, punto }))) {
        throw new ErrorPos('ESTADO_NO_PERMITE', `«${primera.nombre}» factura con «Emisión por defecto» (${establecimiento}-${punto}), que no existe: corregila en «Factura electrónica»`)
    }
    await consultar('UPDATE pos.sucursales SET establecimiento = $2, punto = $3 WHERE id = $1', [primera.id, establecimiento, punto], c)
    await anotar(c, s, 'sucursal.editar', primera.id, { cambios: { establecimiento: { antes: null, despues: establecimiento }, punto: { antes: null, despues: punto } } })
}

/** Nace cerrada, con «Caja 1»: se abre con editarSucursal cuando no le falta nada. */
export async function crearSucursal(datos: unknown, s: ActorPos): Promise<SucursalDetalle> {
    const d = validar(esquemaSucursal, datos)
    return enTransaccion(async (c) => {
        if (!(await admiteVarias(c))) throw new ErrorPos('ESTADO_NO_PERMITE', 'Este sistema todavía no admite más de una sucursal')
        const todas = await trabar(c)
        await exigirNombreLibre(c, d.nombre, null)
        const porDefecto = await emisionPorDefecto(c)
        const usa = todas.find((x) => (x.establecimiento ?? porDefecto.establecimiento) === d.establecimiento)
        if (usa) throw new ErrorPos('CONFLICTO', `Con el establecimiento ${d.establecimiento} ya factura «${usa.nombre}»`)
        if (!(await existePunto(c, d))) throw new ErrorPos('VALIDACION', `No existe el punto ${d.establecimiento}-${d.punto}: agregalo en «Factura electrónica»`)
        const primera = todas.find((x) => x.establecimiento === null)
        if (primera) await fijarEmision(c, s, primera)
        const [{ id }] = await consultar<{ id: number }>('INSERT INTO pos.sucursales (nombre, establecimiento, punto, activa, creada_por) VALUES ($1, $2, $3, false, $4) RETURNING id', [d.nombre, d.establecimiento, d.punto, s.usuarioId], c)
        await consultar("INSERT INTO pos.cajas (sucursal_id, nombre, creada_por) VALUES ($1, 'Caja 1', $2)", [id, s.usuarioId], c)
        await asegurarLotesGenericos(c, { sucursalId: id })
        await anotar(c, s, 'sucursal.crear', id, d)
        return (await detalles(c, id))[0]
    }).catch(lanzar)
}

async function exigirCompleta(c: PoolClient, s: FilaSucursal): Promise<void> {
    const [{ faltantes }] = await detalles(c, s.id)
    if (faltantes.length > 0) throw new ErrorPos('ESTADO_NO_PERMITE', `«${s.nombre}» todavía no se puede activar: falta completarla`, faltantes)
}

/** Cerrada, en ella no se opera: no puede quedar nada a medias. */
async function exigirTerminada(c: PoolClient, s: FilaSucursal, confirmado: boolean): Promise<void> {
    const no = (mensaje: string) => new ErrorPos('ESTADO_NO_PERMITE', mensaje)
    // Espera a lo que se está cobrando; abrir una caja espera a que esto termine.
    await consultar('SELECT id FROM pos.cajas WHERE sucursal_id = $1 ORDER BY id FOR UPDATE', [s.id], c)
    const cajas = await consultar<{ nombre: string; abierta: boolean; enEspera: boolean }>(
        `SELECT k.nombre, EXISTS (SELECT 1 FROM pos.arqueos a WHERE a.caja_id = k.id AND a.cerrado_en IS NULL) AS abierta,
                EXISTS (SELECT 1 FROM pos.movimientos_caja m WHERE m.caja_id = k.id AND m.arqueo_id IS NULL) AS "enEspera"
         FROM pos.cajas k WHERE k.sucursal_id = $1 ORDER BY k.id`,
        [s.id],
        c
    )
    const abiertas = cajas.filter((k) => k.abierta)
    if (abiertas.length > 0) throw no(`Tiene cajas abiertas: ${abiertas.map((k) => `«${k.nombre}»`).join(', ')}. Cerralas antes`)
    const [{ sinConfirmar, productos }] = await consultar<{ sinConfirmar: boolean; productos: number }>(
        `SELECT EXISTS (SELECT 1 FROM pos.ventas WHERE sucursal_id = $1 AND estado = 'anulacion_pendiente')
                OR EXISTS (SELECT 1 FROM pos.devoluciones WHERE sucursal_id = $1 AND estado = 'borrador') AS "sinConfirmar",
                (SELECT count(DISTINCT articulo_id)::int FROM pos.lotes WHERE sucursal_id = $1 AND saldo > 0) AS productos`,
        [s.id],
        c
    )
    if (sinConfirmar) throw no('Tiene anulaciones o devoluciones sin confirmar: esperá la respuesta de SIFEN o resolvelas en «Ventas»')
    const enEspera = cajas.find((k) => k.enEspera)
    if (enEspera) throw no(`«${enEspera.nombre}» tiene operaciones que entran en su próximo arqueo: abrila y cerrala antes`)
    if (productos > 0 && !confirmado) {
        throw new ErrorPos('REQUIERE_CONFIRMACION', `En «${s.nombre}» hay stock de ${contar(productos, 'producto')}: con la sucursal cerrada no se puede vender ni ajustar`)
    }
}

/** Cambia el nombre, o la abre o la cierra. No se borra: sus ventas y sus libros quedan. */
export async function editarSucursal(id: number, datos: unknown, s: ActorPos): Promise<SucursalDetalle> {
    const d = validar(esquemaCambioSucursal, datos)
    return enTransaccion(async (c) => {
        const todas = await trabar(c)
        const antes = todas.find((x) => x.id === id)
        if (!antes) throw new ErrorPos('NO_ENCONTRADO', 'No existe la sucursal')
        if (d.nombre !== undefined) await exigirNombreLibre(c, d.nombre, id)
        if (d.activa === true && !antes.activa) {
            await exigirCompleta(c, antes)
            // Los de un producto que se cargó mientras se la creaba: ninguno de los dos pedidos vio al otro.
            await asegurarLotesGenericos(c, { sucursalId: id })
        }
        if (d.activa === false && antes.activa) {
            if (!todas.some((x) => x.activa && x.id !== id)) throw new ErrorPos('ESTADO_NO_PERMITE', 'Es la única sucursal activa: tiene que quedar otra')
            await exigirTerminada(c, antes, d.confirmar === true)
        }
        const despues = { nombre: d.nombre ?? antes.nombre, activa: d.activa ?? antes.activa }
        await consultar('UPDATE pos.sucursales SET nombre = $2, activa = $3 WHERE id = $1', [id, despues.nombre, despues.activa], c)
        await anotar(c, s, 'sucursal.editar', id, {
            cambios: Object.fromEntries((['nombre', 'activa'] as const).filter((k) => antes[k] !== despues[k]).map((k) => [k, { antes: antes[k], despues: despues[k] }])),
        })
        return (await detalles(c, id))[0]
    }).catch(lanzar)
}
