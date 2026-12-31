// El stock se ingresa, se ajusta y se cuenta en la sucursal donde está.
import { before, test } from 'node:test'
import assert from 'node:assert/strict'
import { randomUUID } from 'node:crypto'
import { consultar } from '../pos/db.ts'
import { ErrorPos } from '../pos/errores.ts'
import { articuloConLote, crearUsuarioConRol, datosArticulo, dosSucursales, usuarioConSesion } from '../pos/pruebas/fixtures.ts'
import type { SucursalDePrueba, UsuarioDePrueba } from '../pos/pruebas/fixtures.ts'
import type { Listado } from '../catalogo/articulos.ts'
import { crearArticulo } from '../catalogo/articulos.ts'
import type { ActorPos } from '../sucursales/alcance.ts'
import { actorDeProceso } from '../sucursales/sucursales.ts'
import { cambiarEstadoLote, lotesParaAjustar } from './lotes.ts'
import { ajustar, ingresarMercaderia } from './movimientos.ts'
import type { IngresoEntrada, MovimientoKardex } from './movimientos.ts'
import * as rutas from './rutas.ts'

let admin: UsuarioDePrueba
let centro: SucursalDePrueba
let norte: SucursalDePrueba
let enCentro: ActorPos
let enNorte: ActorPos

before(async () => {
    admin = await crearUsuarioConRol('administrador')
    ;({ centro, norte } = await dosSucursales(admin.id))
    enCentro = await actorDeProceso(admin.id, centro.id)
    enNorte = (await crearUsuarioConRol('regente', [], [norte.id])).actor
})

const falla = (codigo: string, mensaje: string | RegExp) => (e: unknown) => {
    assert.ok(e instanceof ErrorPos, String(e))
    assert.equal(e.codigo, codigo)
    if (typeof mensaje === 'string') assert.equal(e.message, mensaje)
    else assert.match(e.message, mensaje)
    return true
}

const saldoDe = async (loteId: number) => (await consultar<{ saldo: number }>('SELECT saldo FROM pos.lotes WHERE id = $1', [loteId]))[0].saldo

/** Un producto con control de lote y un ingreso listo para mandar. */
async function ingresoDe(mas: Partial<IngresoEntrada> = {}): Promise<IngresoEntrada & { items: [IngresoEntrada['items'][number]] }> {
    const a = await crearArticulo(datosArticulo({ controlaLote: true }), enCentro)
    const unidad = a.presentaciones.find((p) => p.esBase)
    assert.ok(unidad)
    return {
        proveedor: `Droguería ${a.sku}`,
        items: [{ articuloId: a.id, presentacionId: unidad.id, cantidad: 10, lote: 'LOTE-COMUN', vencimiento: '2098-05-31', costoUnitario: 500 }],
        ...mas,
    } as IngresoEntrada & { items: [IngresoEntrada['items'][number]] }
}

test('I-SUC-20: el kardex es el de la sucursal desde la que se mira; con varias, cada movimiento dice de cuál es', async () => {
    const ingreso = await ingresoDe()
    const [{ articuloId }] = ingreso.items
    await ingresarMercaderia(ingreso, enCentro)
    const [{ loteId }] = (await ingresarMercaderia({ ...ingreso, items: [{ ...ingreso.items[0], cantidad: 4 }] }, enNorte)).movimientos
    await ajustar({ loteId, tipo: 'ajuste_negativo', cantidad: 1, motivo: 'Faltante o pérdida' }, enNorte)

    const ver = async (token: string, mas = '', cabecera?: number) => {
        const r = await rutas.movimientos(new Request(`http://localhost:3000/api/inventario/movimientos?articuloId=${articuloId}${mas}`, {
            headers: { host: 'localhost:3000', cookie: `farmacia_sesion=${token}`, ...(cabecera === undefined ? {} : { 'X-Sucursal': String(cabecera) }) },
        }), {})
        const { data, error } = (await r.json()) as { data?: Listado<MovimientoKardex>; error?: { codigo: string; mensaje: string } }
        if (!data) return [r.status, error?.codigo, error?.mensaje]
        assert.equal(data.total, data.items.length)
        return data.items.map((m) => [m.sucursal.nombre, m.tipo, m.cantidad, m.saldoArticulo])
    }
    const deCentro = [['Centro', 'ingreso_compra', 10, 10]]
    const deNorte = [['Norte', 'ajuste_negativo', -1, 3], ['Norte', 'ingreso_compra', 4, 4]]

    const cajero = await usuarioConSesion('cajero', new Date(), [norte.id])
    assert.deepEqual(await ver(cajero.token), deNorte)
    // «todas» son las que ve: no asoma nada de Centro, ni buscando el lote por su número.
    assert.deepEqual(await ver(cajero.token, '&sucursal=todas'), deNorte)
    assert.deepEqual(await ver(cajero.token, '&q=lote-comun'), deNorte)
    assert.deepEqual(await ver(cajero.token, `&sucursal=${centro.id}`), [403, 'SIN_PERMISO', 'No podés ver esa sucursal'])

    const { token } = await usuarioConSesion('administrador')
    assert.deepEqual(await ver(token, '', centro.id), deCentro)
    assert.deepEqual(await ver(token, `&sucursal=${norte.id}`, centro.id), deNorte)
    assert.deepEqual(await ver(token, '&sucursal=todas', centro.id), [...deNorte, ...deCentro])
})

test('I-SUC-21: desde Norte no se toca un lote de Centro: para quien no la ve, no existe', async () => {
    const { articulo, loteId } = await articuloConLote({ usuarioId: admin.id, sucursalId: centro.id, cantidad: 8 })
    const tocar = (actor: ActorPos) => [
        () => ajustar({ loteId, tipo: 'ajuste_negativo', cantidad: 1, motivo: 'Faltante o pérdida' }, actor),
        () => cambiarEstadoLote(loteId, { estado: 'cuarentena', motivo: 'Caja mojada' }, actor),
    ]
    for (const intento of tocar(enNorte)) await assert.rejects(intento, falla('NO_ENCONTRADO', 'No existe el lote'))
    assert.deepEqual(await lotesParaAjustar(articulo.id, norte.id), [])

    const { actor: veTodas } = await crearUsuarioConRol('regente', [{ permiso: 'sucursales.ver_todas', concedido: true }], [norte.id])
    for (const intento of tocar(veTodas)) await assert.rejects(intento, falla('SIN_PERMISO', 'No trabajás en «Centro»: solo podés ver sus datos'))

    const adminEnNorte = await actorDeProceso(admin.id, norte.id)
    for (const intento of tocar(adminEnNorte)) await assert.rejects(intento, falla('REQUIERE_SUCURSAL', 'Es de «Centro»: cambiá a esa sucursal para seguir'))
    assert.equal(await saldoDe(loteId), 8)
    for (const intento of tocar(enCentro)) await intento()
    assert.equal(await saldoDe(loteId), 7)
})

test('I-SUC-22: el mismo número de lote con otro vencimiento en cada sucursal son dos lotes', async () => {
    const ingreso = await ingresoDe()
    const [item] = ingreso.items
    const [deCentro] = (await ingresarMercaderia(ingreso, enCentro)).movimientos
    const [deNorte] = (await ingresarMercaderia({ ...ingreso, items: [{ ...item, cantidad: 6, vencimiento: '2097-01-31' }] }, enNorte)).movimientos
    assert.notEqual(deNorte.loteId, deCentro.loteId)
    assert.deepEqual([await saldoDe(deCentro.loteId), await saldoDe(deNorte.loteId)], [10, 6])
    // En la misma sucursal sigue sin poder tener dos vencimientos.
    await assert.rejects(() => ingresarMercaderia({ ...ingreso, items: [{ ...item, vencimiento: '2097-01-31' }] }, enCentro), falla('VALIDACION', /el lote LOTE-COMUN ya existe con vencimiento 31\/05\/2098/))
    // Y el siguiente ingreso con los datos de Norte suma al suyo.
    await ingresarMercaderia({ ...ingreso, items: [{ ...item, cantidad: 1, vencimiento: '2097-01-31' }] }, enNorte)
    assert.equal(await saldoDe(deNorte.loteId), 7)

    // Lo que no controla lote entra al «S/L» de cada una.
    const suelto = await crearArticulo(datosArticulo(), enCentro)
    const deSuelto = (cantidad: number) => ({ proveedor: 'Droguería', items: [{ articuloId: suelto.id, presentacionId: suelto.presentaciones[2].id, cantidad }] })
    await ingresarMercaderia(deSuelto(5), enCentro)
    await ingresarMercaderia(deSuelto(2), enNorte)
    assert.deepEqual([await lotesParaAjustar(suelto.id, centro.id), await lotesParaAjustar(suelto.id, norte.id)].map((l) => l.map((x) => [x.numero, x.saldo])), [[['S/L', 5]], [['S/L', 2]]])
})

test('I-SUC-23: una factura del proveedor ya cargada en otra sucursal avisa, sin contar lo que no se puede ver', async () => {
    const ingreso = await ingresoDe({ comprobante: '001-001-0000123' })
    const { ingresoId } = await ingresarMercaderia(ingreso, enCentro)
    const cual = `El comprobante 001-001-0000123 de ${ingreso.proveedor} ya está cargado`
    await assert.rejects(() => ingresarMercaderia(ingreso, enNorte), (e: unknown) => {
        falla('REQUIERE_CONFIRMACION', `${cual} en otra sucursal`)(e)
        assert.deepEqual((e as ErrorPos).detalles, [{ aviso: 'comprobante_repetido', mensaje: `${cual} en otra sucursal` }])
        return true
    })
    // Quien ve la otra, sí sabe cuál es.
    const [{ cargado, usuario }] = await consultar<{ cargado: string; usuario: string }>(
        "SELECT to_char(i.creado_en AT TIME ZONE 'America/Asuncion', 'DD/MM/YYYY') AS cargado, u.nombre AS usuario FROM pos.ingresos i JOIN sifen.usuarios u ON u.id = i.usuario_id WHERE i.id = $1", [ingresoId]
    )
    const adminEnNorte = await actorDeProceso(admin.id, norte.id)
    await assert.rejects(() => ingresarMercaderia(ingreso, adminEnNorte), falla('REQUIERE_CONFIRMACION', `${cual} en «Centro»: ingreso N° ${ingresoId} del ${cargado}, por ${usuario}`))
    // Con la confirmación entra. Desde ahí, la repetida que importa es la de la propia sucursal.
    const { ingresoId: propio } = await ingresarMercaderia({ ...ingreso, confirmar: ['comprobante_repetido'] }, enNorte)
    await assert.rejects(() => ingresarMercaderia(ingreso, enNorte), falla('REQUIERE_CONFIRMACION', new RegExp(`^${cual}: ingreso N° ${propio} del `)))
    await assert.rejects(() => ingresarMercaderia(ingreso, enCentro), falla('REQUIERE_CONFIRMACION', new RegExp(`^${cual}: ingreso N° ${ingresoId} del `)))
})

test('I-SUC-24: repetir en otra sucursal un ingreso que se quedó sin respuesta no lo carga dos veces', async () => {
    const ingreso = await ingresoDe({ idempotencia: randomUUID() })
    const { ingresoId } = await ingresarMercaderia(ingreso, enCentro)
    const adminEnNorte = await actorDeProceso(admin.id, norte.id)
    await assert.rejects(() => ingresarMercaderia(ingreso, adminEnNorte), (e: unknown) => {
        falla('CONFLICTO', `Este ingreso ya quedó registrado en «Centro» con el N° ${ingresoId}: acá no se cargó nada.`)(e)
        assert.deepEqual((e as ErrorPos).detalles, [{ ingresoId }])
        return true
    })
    // Le sacaron la sucursal mientras tanto: el número sale igual, porque el ingreso lo cargó esa misma pantalla.
    await assert.rejects(() => ingresarMercaderia(ingreso, enNorte), falla('CONFLICTO', `Este ingreso ya quedó registrado en otra sucursal con el N° ${ingresoId}: acá no se cargó nada.`))
    const [{ n }] = await consultar<{ n: number }>('SELECT count(*)::int AS n FROM pos.movimientos_stock WHERE articulo_id = $1', [ingreso.items[0].articuloId])
    assert.equal(n, 1)
    assert.equal((await ingresarMercaderia(ingreso, enCentro)).yaExistia, true)
})
