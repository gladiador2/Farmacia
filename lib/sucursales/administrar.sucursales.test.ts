// Abrir una sucursal, completar lo que le falta, activarla y cerrarla, cuando la base ya admite más de una (0013). Con una sola, en
// administrar.test.ts. Todo pasa en «Sur» (003), que se borra al terminar: a las demás pruebas de esta base les molesta una tercera.
import { after, before, test } from 'node:test'
import assert from 'node:assert/strict'
import { editarUsuario } from '../auth/usuarios.ts'
import { abrirCaja, cerrarArqueo } from '../caja/arqueos.ts'
import { cajasPara, crearCaja, editarCaja } from '../caja/cajas.ts'
import { crearArticulo } from '../catalogo/articulos.ts'
import { cambiarEstadoLote } from '../inventario/lotes.ts'
import { ajustar, ingresarMercaderia } from '../inventario/movimientos.ts'
import { consultar, enTransaccion, pool } from '../pos/db.ts'
import { ErrorPos } from '../pos/errores.ts'
import { articuloConLote, crearUsuarioConRol, datosArticulo, dosSucursales, ventaCargada } from '../pos/pruebas/fixtures.ts'
import type { SucursalDePrueba, UsuarioDePrueba } from '../pos/pruebas/fixtures.ts'
import { escribirConfig } from '../sifen/config/configuracion.ts'
import { agregarEstablecimientoPrueba, agregarNumeracionPrueba } from '../sifen/pruebas/configurar.ts'
import type { SucursalDetalle } from '../pos-types.ts'
import { crearSucursal, editarSucursal, listarSucursales } from './administrar.ts'
import { actorDeProceso } from './sucursales.ts'

let admin: UsuarioDePrueba
let centro: SucursalDePrueba
let norte: SucursalDePrueba
let sur: SucursalDetalle

before(async () => {
    admin = await crearUsuarioConRol('administrador')
    ;({ centro, norte } = await dosSucursales(admin.id))
    await agregarEstablecimientoPrueba(admin.id, { codigo: '003', denominacion: 'Sucursal Sur', direccion: 'Ruta Sur' }, { conNumeracion: false })
})

after(async () => {
    await enTransaccion(async (c) => {
        // Sin esto los disparadores no dejan borrar lotes, movimientos ni arqueos.
        await c.query('SET LOCAL session_replication_role = replica')
        const { rows: [s] } = await c.query<{ id: number }>("SELECT id FROM pos.sucursales WHERE establecimiento = '003'")
        if (s) {
            await c.query('DELETE FROM pos.arqueo_medios WHERE arqueo_id IN (SELECT a.id FROM pos.arqueos a JOIN pos.cajas k ON k.id = a.caja_id WHERE k.sucursal_id = $1)', [s.id])
            await c.query('DELETE FROM pos.arqueos WHERE caja_id IN (SELECT id FROM pos.cajas WHERE sucursal_id = $1)', [s.id])
            await c.query('DELETE FROM pos.venta_pagos WHERE venta_id IN (SELECT id FROM pos.ventas WHERE sucursal_id = $1)', [s.id])
            for (const tabla of ['bitacora', 'movimientos_caja', 'devoluciones', 'ventas', 'cajas', 'movimientos_stock', 'ingresos', 'lotes', 'usuario_sucursales']) {
                await c.query(`DELETE FROM pos.${tabla} WHERE sucursal_id = $1`, [s.id])
            }
            await c.query('DELETE FROM pos.sucursales WHERE id = $1', [s.id])
        }
        await c.query("DELETE FROM sifen.documentos WHERE establecimiento = '003'")
        await c.query("DELETE FROM sifen.numeraciones WHERE establecimiento = '003'")
        await c.query("DELETE FROM sifen.puntos_expedicion WHERE establecimiento = '003'")
        await c.query("DELETE FROM sifen.establecimientos WHERE codigo = '003'")
    })
})

const falla = (codigo: string, mensaje: string | RegExp, detalles?: unknown) => (e: unknown) => {
    assert.ok(e instanceof ErrorPos, String(e))
    assert.equal(e.codigo, codigo, e.message)
    if (typeof mensaje === 'string') assert.equal(e.message, mensaje)
    else assert.match(e.message, mensaje)
    if (detalles !== undefined) assert.deepEqual(e.detalles, detalles)
    return true
}

const verla = async (id: number): Promise<SucursalDetalle> => {
    const s = (await listarSucursales()).sucursales.find((x) => x.id === id)
    assert.ok(s, `no está la ${id}`)
    return s
}
const libres = async () => (await listarSucursales()).puntosLibres.filter((p) => ['001', '002', '003'].includes(p.establecimiento))
const editar = (datos: unknown) => editarSucursal(sur.id, datos, admin.actor)

const FALTA = {
    factura: 'Falta una numeración de factura para 003-001 con un timbrado de pruebas vigente: se agrega en «Factura electrónica»',
    nota: 'Falta una numeración de nota de crédito para 003-001 con un timbrado de pruebas vigente: se agrega en «Factura electrónica»',
    caja: 'Falta una caja activa',
    usuario: 'Falta que alguien trabaje ahí: se elige en «Usuarios»',
}

test('I-SUC-52: la segunda se abre con un establecimiento libre, y lo que está mal no deja nada a medias', async () => {
    // Como queda la que nació con la base: factura con «Emisión por defecto».
    await consultar('UPDATE pos.sucursales SET establecimiento = NULL, punto = NULL WHERE id = $1', [centro.id])
    assert.deepEqual(await libres(), [{ establecimiento: '003', punto: '001', nombre: 'Sucursal Sur' }])
    const foto = () => consultar('SELECT (SELECT json_agg(s ORDER BY s.id) FROM pos.sucursales s) AS sucursales, (SELECT count(*) FROM pos.cajas) AS cajas, (SELECT count(*) FROM pos.lotes) AS lotes')
    const antes = await foto()
    const crear = (datos: object) => crearSucursal({ nombre: 'Sur', establecimiento: '003', punto: '001', ...datos }, admin.actor)
    await assert.rejects(crear({ nombre: ' ' }), falla('VALIDACION', 'Falta el nombre de la sucursal'))
    await assert.rejects(crear({ nombre: 'NORTE' }), falla('CONFLICTO', 'Ya hay una sucursal que se llama «Norte»'))
    await assert.rejects(crear({ establecimiento: '002' }), falla('CONFLICTO', 'Con el establecimiento 002 ya factura «Norte»'))
    // Todavía no lo tiene escrito, pero es con el que factura.
    await assert.rejects(crear({ establecimiento: '001' }), falla('CONFLICTO', 'Con el establecimiento 001 ya factura «Centro»'))
    await assert.rejects(crear({ punto: '009' }), falla('VALIDACION', 'No existe el punto 003-009: agregalo en «Factura electrónica»'))
    const actor = { usuarioId: admin.id, tokenId: null }
    await escribirConfig('emision.puntoPorDefecto', '007', actor)
    try {
        await assert.rejects(crear({}), falla('ESTADO_NO_PERMITE', '«Centro» factura con «Emisión por defecto» (001-007), que no existe: corregila en «Factura electrónica»'))
    } finally {
        await escribirConfig('emision.puntoPorDefecto', '001', actor)
    }
    assert.deepEqual(await foto(), antes)
})

test('I-SUC-52: la que ya estaba se queda con su establecimiento; la nueva nace cerrada y se activa cuando no le falta nada', async () => {
    const suelto = await crearArticulo(datosArticulo({ controlaLote: false }), admin.actor)
    sur = await crearSucursal({ nombre: ' Sur ', establecimiento: '003', punto: '001' }, admin.actor)
    assert.deepEqual(sur, { id: sur.id, nombre: 'Sur', activa: false, establecimiento: '003', punto: '001', usuarios: 0, faltantes: [FALTA.factura, FALTA.nota, FALTA.usuario] })
    const { establecimiento, punto, activa } = await verla(centro.id)
    assert.deepEqual([establecimiento, punto, activa], ['001', '001', true])
    assert.deepEqual(await libres(), [])
    assert.deepEqual(await consultar('SELECT nombre, activa FROM pos.cajas WHERE sucursal_id = $1', [sur.id]), [{ nombre: 'Caja 1', activa: true }])
    const sinLote = () => consultar('SELECT numero, saldo, es_generico FROM pos.lotes WHERE sucursal_id = $1 AND articulo_id = $2', [sur.id, suelto.id])
    assert.deepEqual(await sinLote(), [{ numero: 'S/L', saldo: 0, es_generico: true }])
    assert.deepEqual(
        await consultar("SELECT accion, sucursal_id, entidad_id, detalle FROM pos.bitacora WHERE accion LIKE 'sucursal.%' AND usuario_id = $1 ORDER BY id", [admin.id]),
        [
            { accion: 'sucursal.editar', sucursal_id: null, entidad_id: String(centro.id), detalle: { cambios: { establecimiento: { antes: null, despues: '001' }, punto: { antes: null, despues: '001' } } } },
            { accion: 'sucursal.crear', sucursal_id: null, entidad_id: String(sur.id), detalle: { nombre: 'Sur', establecimiento: '003', punto: '001' } },
        ]
    )

    const noDeja = async (faltantes: string[]) => {
        assert.deepEqual((await verla(sur.id)).faltantes, faltantes)
        await assert.rejects(editar({ activa: true }), falla('ESTADO_NO_PERMITE', '«Sur» todavía no se puede activar: falta completarla', faltantes))
        assert.equal((await verla(sur.id)).activa, false)
    }
    await noDeja([FALTA.factura, FALTA.nota, FALTA.usuario])
    await agregarNumeracionPrueba(admin.id, '003', 1)
    await noDeja([FALTA.nota, FALTA.usuario])
    await agregarNumeracionPrueba(admin.id, '003', 5)
    await noDeja([FALTA.usuario])
    // Quien ya no entra al sistema no cuenta.
    const cajero = await crearUsuarioConRol('cajero', [], [norte.id])
    await editarUsuario(cajero.id, { sucursales: [norte.id, sur.id], activo: false }, admin.actor)
    await noDeja([FALTA.usuario])
    await editarUsuario(cajero.id, { activo: true }, admin.actor)
    assert.deepEqual((await verla(sur.id)).faltantes, [])

    await consultar('UPDATE pos.cajas SET activa = false WHERE sucursal_id = $1', [sur.id])
    await noDeja([FALTA.caja])
    await consultar('UPDATE pos.cajas SET activa = true WHERE sucursal_id = $1', [sur.id])
    await consultar("UPDATE sifen.puntos_expedicion SET activo = false WHERE establecimiento = '003'")
    const INACTIVO = { punto: 'El punto 003-001 está inactivo: se activa en «Factura electrónica»', establecimiento: 'El establecimiento 003 está inactivo: se activa en «Factura electrónica»' }
    await noDeja([INACTIVO.punto])
    await consultar("UPDATE sifen.establecimientos SET activo = false WHERE codigo = '003'")
    await noDeja([INACTIVO.establecimiento, INACTIVO.punto])
    await consultar("UPDATE sifen.puntos_expedicion SET activo = true WHERE establecimiento = '003'")
    await noDeja([INACTIVO.establecimiento])
    await consultar("UPDATE sifen.establecimientos SET activo = true WHERE codigo = '003'")

    // Un producto que se cargó justo mientras se creaba la sucursal no la vio: se completa al activarla.
    await enTransaccion(async (c) => {
        await c.query('SET LOCAL session_replication_role = replica')
        await c.query('DELETE FROM pos.lotes WHERE sucursal_id = $1 AND articulo_id = $2', [sur.id, suelto.id])
    })
    assert.deepEqual(await editar({ activa: true }), { ...sur, activa: true, usuarios: 1, faltantes: [] })
    assert.deepEqual(await sinLote(), [{ numero: 'S/L', saldo: 0, es_generico: true }])
    // Ya abierta, que no haya nadie asignado no es un problema: quien administra las sucursales trabaja en todas.
    await editarUsuario(cajero.id, { activo: false }, admin.actor)
    assert.deepEqual(await verla(sur.id), { ...sur, activa: true, usuarios: 0, faltantes: [] })
    await editarUsuario(cajero.id, { activo: true }, admin.actor)
    // Lo que se elige al crearla no se cambia.
    await assert.rejects(editar({ establecimiento: '002' }), falla('VALIDACION', /establecimiento/))
})

/** Una factura suya que todavía no se mandó. */
const facturaPendiente = async (): Promise<number> =>
    (await consultar<{ id: number }>(
        `INSERT INTO sifen.documentos (ambiente, tipo_documento, numeracion_id, establecimiento, punto, numero, cdc, fecha_emision, origen, formato_entrada, modo_envio,
                receptor_tipo, receptor_nombre, total, json_entrada, json_completo, xml_firmado, firmado_en)
         SELECT 'test', 1, id, '003', '001', 1, repeat('3', 44), now(), 'integracion', 'minimo', 'sincrono', 'innominado', 'Sin Nombre', 1000, '{}', '{}', '', now()
         FROM sifen.numeraciones WHERE establecimiento = '003' AND tipo_documento = 1 RETURNING id`
    ))[0].id

test('I-SUC-53: no se cierra la única activa, ni con la caja abierta o algo sin confirmar; con stock, hay que confirmarlo', async () => {
    const enSur = await actorDeProceso(admin.id, sur.id)
    const [caja] = await cajasPara(enSur)
    const noCierra = async (mensaje: string | RegExp, codigo = 'ESTADO_NO_PERMITE') => {
        await assert.rejects(editar({ activa: false }), falla(codigo, mensaje))
        assert.equal((await verla(sur.id)).activa, true)
    }

    await consultar('UPDATE pos.sucursales SET activa = false WHERE id = ANY($1::int[])', [[centro.id, norte.id]])
    try {
        await noCierra('Es la única sucursal activa: tiene que quedar otra')
    } finally {
        await consultar('UPDATE pos.sucursales SET activa = true WHERE id = ANY($1::int[])', [[centro.id, norte.id]])
    }

    const arqueo = await abrirCaja(caja.id, { fondoInicial: 0 }, enSur)
    await noCierra('Tiene cajas abiertas: «Caja 1». Cerralas antes')
    const ventaId = await ventaCargada({ sucursalId: sur.id, usuarioId: admin.id, total: 1000, cajaId: caja.id })
    await cerrarArqueo(arqueo.id, { contado: { efectivo: 1000 }, ultimoMovimientoId: Number.MAX_SAFE_INTEGER }, enSur)

    // Lo que falta que confirme SIFEN mueve plata y stock de acá.
    const SIN_CONFIRMAR = 'Tiene anulaciones o devoluciones sin confirmar: esperá la respuesta de SIFEN o resolvelas en «Ventas»'
    await consultar("UPDATE pos.ventas SET estado = 'anulacion_pendiente', motivo_anulacion = 'Se arrepintió' WHERE id = $1", [ventaId])
    await noCierra(SIN_CONFIRMAR)
    await consultar("UPDATE pos.ventas SET estado = 'confirmada', motivo_anulacion = NULL WHERE id = $1", [ventaId])
    await consultar("INSERT INTO pos.devoluciones (sucursal_id, venta_id, motivo_sifen, motivo, total, usuario_id, caja_id) VALUES ($1, $2, 2, 'A medias', 500, $3, $4)", [sur.id, ventaId, admin.id, caja.id])
    await noCierra(SIN_CONFIRMAR)
    await consultar("UPDATE pos.devoluciones SET estado = 'fallida' WHERE venta_id = $1", [ventaId])
    // Si SIFEN rechaza una factura con la sucursal cerrada, ahí ya no se puede arreglar.
    const factura = await facturaPendiente()
    for (const estado of ['pendiente', 'enviando']) {
        await consultar('UPDATE sifen.documentos SET estado = $2 WHERE id = $1', [factura, estado])
        await noCierra('SIFEN todavía no contestó todos sus comprobantes: esperá la respuesta')
    }
    await consultar("UPDATE sifen.documentos SET estado = 'aprobado', aprobado_en = now() WHERE id = $1", [factura])
    // Plata que se confirmó con la caja cerrada y todavía no entró en ningún arqueo.
    await consultar("INSERT INTO pos.movimientos_caja (sucursal_id, caja_id, tipo, medio, monto, venta_id, usuario_id) VALUES ($1, $2, 'anulacion', 'efectivo', -1000, $3, $4)", [sur.id, caja.id, ventaId, admin.id])
    await noCierra('«Caja 1» tiene operaciones que entran en su próximo arqueo: abrila y cerrala antes')
    const otro = await abrirCaja(caja.id, { fondoInicial: 0 }, enSur)
    await cerrarArqueo(otro.id, { contado: { efectivo: 0 }, ultimoMovimientoId: Number.MAX_SAFE_INTEGER, confirmar: true }, enSur)

    await articuloConLote({ usuarioId: admin.id, cantidad: 5, sucursalId: sur.id })
    await noCierra('En «Sur» hay stock de 1 producto: con la sucursal cerrada no se puede vender ni ajustar', 'REQUIERE_CONFIRMACION')
    assert.equal((await editar({ activa: false, confirmar: true })).activa, false)

    // Quien ya estaba adentro no la vuelve a abrir por la caja.
    await assert.rejects(abrirCaja(caja.id, { fondoInicial: 0 }, enSur), falla('SIN_PERMISO', '«Sur» está cerrada: solo podés ver sus datos'))
    // El establecimiento de una cerrada sigue siendo de ella: sus facturas y sus notas de crédito salen de ahí.
    await assert.rejects(crearSucursal({ nombre: 'Sur 2', establecimiento: '003', punto: '001' }, admin.actor), falla('CONFLICTO', 'Con el establecimiento 003 ya factura «Sur»'))
    assert.equal((await editar({ activa: true })).activa, true)
    assert.deepEqual(
        await consultar("SELECT detalle FROM pos.bitacora WHERE accion = 'sucursal.editar' AND entidad_id = $1 ORDER BY id", [String(sur.id)]),
        [true, false, true].map((activa) => ({ detalle: { cambios: { activa: { antes: !activa, despues: activa } } } }))
    )
})

/** Espera a que haya `n` operaciones de esta base detenidas por un bloqueo. */
async function detenidas(n: number): Promise<void> {
    for (let i = 0; i < 200; i++) {
        const [f] = await consultar<{ n: number }>("SELECT count(*)::int AS n FROM pg_stat_activity WHERE datname = current_database() AND wait_event_type = 'Lock'")
        if (f.n >= n) return
        await new Promise((ok) => setTimeout(ok, 15))
    }
    throw new Error(`no hay ${n} operaciones esperando`)
}

test('I-SUC-60: el cierre espera a lo que se está guardando, y lo que llega después no queda guardado en una cerrada', async () => {
    // Pedidos que llegaron antes del cierre: para ellos la sucursal todavía está abierta.
    const enSur = await actorDeProceso(admin.id, sur.id)
    const { articulo, loteId } = await articuloConLote({ usuarioId: admin.id, cantidad: 0, sucursalId: sur.id })
    const unidad = articulo.presentaciones.find((p) => p.factor === 1)
    assert.ok(unidad)
    const ingresar = (lote: string) =>
        ingresarMercaderia({ proveedor: 'Droguería', items: [{ articuloId: articulo.id, presentacionId: unidad.id, cantidad: 9, lote, vencimiento: '2098-01-31' }] }, enSur)

    const otra = await pool.connect()
    try {
        await otra.query('BEGIN')
        await otra.query('SELECT id FROM pos.articulos WHERE id = $1 FOR UPDATE', [articulo.id])
        const guardando = ingresar('A-TIEMPO')
        await detenidas(1)
        // El stock que pide confirmar ya cuenta el del ingreso.
        const cierre = assert.rejects(editar({ activa: false }), falla('REQUIERE_CONFIRMACION', 'En «Sur» hay stock de 2 productos: con la sucursal cerrada no se puede vender ni ajustar'))
        await Promise.race([cierre, detenidas(2)])
        await otra.query('COMMIT')
        await guardando
        await cierre
    } finally {
        await otra.query('ROLLBACK')
        otra.release()
    }

    assert.equal((await editar({ activa: false, confirmar: true })).activa, false)
    const [caja] = await cajasPara(enSur)
    const foto = async () => [
        await consultar('SELECT id, numero, saldo, estado FROM pos.lotes WHERE sucursal_id = $1 ORDER BY id', [sur.id]),
        await consultar('SELECT id, nombre, activa FROM pos.cajas WHERE sucursal_id = $1 ORDER BY id', [sur.id]),
        await consultar('SELECT (SELECT count(*) FROM pos.ingresos WHERE sucursal_id = $1) AS ingresos, (SELECT count(*) FROM pos.movimientos_stock WHERE sucursal_id = $1) AS movimientos, (SELECT count(*) FROM pos.bitacora WHERE sucursal_id = $1) AS bitacora', [sur.id]),
    ]
    const antes = await foto()
    const llegaTarde: Record<string, () => Promise<unknown>> = {
        ingreso: () => ingresar('TARDE'),
        ajuste: () => ajustar({ loteId, tipo: 'ajuste_positivo', cantidad: 3, motivo: 'Sobraban tres' }, enSur),
        'estado de un lote': () => cambiarEstadoLote(loteId, { estado: 'cuarentena', motivo: 'Llegó mojado' }, enSur),
        'caja nueva': () => crearCaja({ nombre: 'Tardía' }, enSur),
        'nombre de una caja': () => editarCaja(caja.id, { nombre: 'Otra' }, enSur),
    }
    for (const [cual, guardar] of Object.entries(llegaTarde)) {
        await assert.rejects(guardar(), falla('SIN_PERMISO', '«Sur» está cerrada: solo podés ver sus datos'), cual)
    }
    assert.deepEqual(await foto(), antes)
})
