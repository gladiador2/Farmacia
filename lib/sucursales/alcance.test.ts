import { test } from 'node:test'
import assert from 'node:assert/strict'
import type { Permiso } from '../auth/catalogo-permisos.ts'
import { ErrorPos } from '../pos/errores.ts'
import { alcanceSifen, armarAlcance, elegirSucursal, enCual, exigirActual, exigirVisible, idsVisibles, motivoDeSoloVer, soloLaActual, sucursalDe, sucursalVista } from './alcance.ts'
import type { AlcanceSucursales, FilaSucursal } from './alcance.ts'
import { cookieDeSucursal, sucursalDeTexto } from './terminal.ts'

const fila = (id: number, nombre: string, extra: Partial<FilaSucursal> = {}): FilaSucursal => ({ id, nombre, activa: true, asignada: false, establecimiento: `00${id}`, ...extra })
const C = fila(1, 'Centro')
const N = fila(2, 'Norte')
const enLasDos = [{ ...C, asignada: true }, { ...N, asignada: true }]
const soloNorte = [C, { ...N, asignada: true }]
const permisos = (...p: Permiso[]): ReadonlySet<Permiso> => new Set(p)
const cajero = permisos('ventas.crear')
const sinDecir = { cabecera: null, cookie: null }
/** El alcance de quien está parado en esa sucursal. */
const en = (filas: readonly FilaSucursal[], p: ReadonlySet<Permiso>, sucursal: number | null): AlcanceSucursales =>
    elegirSucursal(armarAlcance(filas, p), { cabecera: sucursal === null ? null : String(sucursal), cookie: null })

function falla(fn: () => unknown, codigo: string, mensaje: string, detalles: unknown[] = []): void {
    assert.throws(fn, (e: unknown) => {
        assert.ok(e instanceof ErrorPos)
        assert.deepEqual([e.codigo, e.message, e.detalles], [codigo, mensaje, detalles])
        return true
    })
}
const LAS_DOS = [{ id: 1, nombre: 'Centro' }, { id: 2, nombre: 'Norte' }]
const SOLO_NORTE = [{ id: 2, nombre: 'Norte' }]
const ELEGI = 'Elegí en qué sucursal estás trabajando'

test('U-SUC-01: con una sola sucursal, todos la ven y trabajan en ella sin que se la asignen ni elegirla', () => {
    const a = armarAlcance([C], cajero)
    assert.equal(a.todas, true)
    assert.deepEqual(a.sucursales, [{ id: 1, nombre: 'Centro', activa: true, propia: true, establecimiento: '001' }])
    const elegida = elegirSucursal(a, sinDecir)
    assert.deepEqual([elegida.actual, elegida.ajena], [1, false])
    assert.equal(sucursalDe(elegida), 1)
    assert.equal(elegirSucursal(a, { cabecera: null, cookie: '7' }).actual, 1, 'una cookie vieja no molesta')
})

test('U-SUC-02: con dos, cada uno ve solo las que tiene asignadas', () => {
    const a = armarAlcance(soloNorte, cajero)
    assert.deepEqual([idsVisibles(a), a.todas], [[2], false])
    assert.equal(elegirSucursal(a, sinDecir).actual, 2, 'si trabaja en una sola, no hay que preguntarle')
})

test('U-SUC-03: lo que dice la pantalla le gana a la cookie, y nadie se para en una que no ve', () => {
    const a = armarAlcance(enLasDos, cajero)
    assert.equal(elegirSucursal(a, { cabecera: '1', cookie: '2' }).actual, 1)
    assert.equal(elegirSucursal(a, { cabecera: null, cookie: '2' }).actual, 2)
    const deNorte = armarAlcance(soloNorte, cajero)
    assert.deepEqual(elegirSucursal(deNorte, { cabecera: null, cookie: '1' }), { ...deNorte, actual: 2, ajena: false }, 'la cookie de una que no ve se ignora')
    for (const cabecera of ['1', 'abc', '', '9']) {
        assert.deepEqual(elegirSucursal(deNorte, { cabecera, cookie: '2' }), { ...deNorte, actual: null, ajena: true }, `cabecera «${cabecera}»`)
    }
})

test('U-SUC-04: ver todas no habilita a trabajar en una que no se tiene asignada', () => {
    const p = permisos('ventas.crear', 'sucursales.ver_todas')
    const a = armarAlcance([C, N], p)
    assert.deepEqual([idsVisibles(a), a.todas], [[1, 2], true])
    assert.equal(elegirSucursal(a, sinDecir).actual, null, 've dos: tiene que decir cuál')
    assert.equal(sucursalVista(en([C, N], p, 2)), 2)
    falla(() => sucursalDe(en([C, N], p, 2)), 'SIN_PERMISO', 'No trabajás en «Norte»: solo podés ver sus datos')
    assert.equal(elegirSucursal(armarAlcance(soloNorte, p), sinDecir).actual, 2, 've todas y trabaja en una: arranca en la suya')
    // Quien administra las sucursales trabaja en cualquiera.
    assert.equal(sucursalDe(en([C, N], permisos('sucursales.administrar'), 1)), 1)
})

test('U-SUC-05: quien trabaja en dos tiene que decir en cuál; el error trae las que puede elegir', () => {
    const a = en(enLasDos, cajero, null)
    assert.equal(a.actual, null)
    for (const f of [sucursalVista, sucursalDe]) falla(() => f(a), 'REQUIERE_SUCURSAL', ELEGI, LAS_DOS)
    falla(() => sucursalDe(en(soloNorte, cajero, 1)), 'REQUIERE_SUCURSAL', 'Ya no podés ver esa sucursal: elegí otra', SOLO_NORTE)
    for (const sucursal of [null, 1]) {
        falla(() => sucursalVista(en([C, N], cajero, sucursal)), 'REQUIERE_SUCURSAL', 'No tenés ninguna sucursal asignada: pedile a quien administra los usuarios')
    }
})

test('U-SUC-06: lo de otra sucursal no existe para quien no la ve, y se opera solo en la actual', () => {
    const deNorte = en(soloNorte, cajero, 2)
    for (const f of [exigirVisible, exigirActual]) falla(() => f(deNorte, 1, 'No existe la venta'), 'NO_ENCONTRADO', 'No existe la venta')
    exigirVisible(deNorte, 2, 'No existe la venta')
    exigirActual(deNorte, 2, 'No existe la venta')

    const auditor = en([C, N], permisos('sucursales.ver_todas'), 2)
    exigirVisible(auditor, 1, 'No existe la venta')
    falla(() => exigirActual(auditor, 1, 'No existe la venta'), 'SIN_PERMISO', 'No trabajás en «Centro»: solo podés ver sus datos')

    const deLasDos = en(enLasDos, cajero, 1)
    exigirVisible(deLasDos, 2, 'No existe la venta')
    falla(() => exigirActual(deLasDos, 2, 'No existe la venta'), 'REQUIERE_SUCURSAL', 'Es de «Norte»: cambiá a esa sucursal para seguir', SOLO_NORTE)
})

test('U-SUC-06: lo que pasó en otra sucursal lleva su nombre solo para quien la ve', () => {
    assert.equal(enCual(en(enLasDos, cajero, 2), 1), 'en «Centro»')
    assert.equal(enCual(en(soloNorte, cajero, 2), 1), 'en otra sucursal')
})

test('U-SUC-07: una sucursal cerrada se mira y no se usa, y cerrar una no devuelve el alcance total', () => {
    const cerrada = [{ ...C, asignada: true }, { ...N, asignada: true, activa: false }]
    const a = armarAlcance(cerrada, cajero)
    assert.deepEqual([idsVisibles(a), a.todas], [[1, 2], false])
    assert.equal(elegirSucursal(a, sinDecir).actual, 1, 'la única donde puede trabajar')
    falla(() => sucursalDe(en(cerrada, cajero, 2)), 'SIN_PERMISO', '«Norte» está cerrada: solo podés ver sus datos')
    assert.deepEqual(idsVisibles(armarAlcance([C, { ...N, activa: false }], cajero)), [], 'sin asignar, tampoco ve la única que queda')
})

test('U-SUC-08: para la API de facturación, el alcance se dice en establecimientos; con una sola sucursal no hay límite', () => {
    for (const filas of [[C], [{ ...C, establecimiento: null }]]) assert.equal(alcanceSifen(en(filas, cajero, 1)), null)
    assert.deepEqual(alcanceSifen(en(enLasDos, cajero, 1)), { todas: false, visibles: ['001', '002'], actual: '001', opera: '001' })
    assert.deepEqual(alcanceSifen(en(soloNorte, cajero, 2)), { todas: false, visibles: ['002'], actual: '002', opera: '002' })
    const auditor = permisos('sucursales.ver_todas')
    assert.deepEqual(alcanceSifen(en(soloNorte, auditor, 1)), { todas: true, visibles: ['001', '002'], actual: '001', opera: null }, 've Centro, pero no trabaja ahí')
    assert.deepEqual(alcanceSifen(en([C, { ...N, asignada: true, activa: false }], auditor, 2)), { todas: true, visibles: ['001', '002'], actual: '002', opera: null }, 'una cerrada solo se mira')
    assert.deepEqual(alcanceSifen(en(enLasDos, cajero, null)), { todas: false, visibles: ['001', '002'], actual: null, opera: null })
    assert.deepEqual(alcanceSifen(en([C, N], cajero, null)), { todas: false, visibles: [], actual: null, opera: null }, 'sin ninguna asignada no ve nada')
    assert.deepEqual(alcanceSifen(en([{ ...C, establecimiento: null, asignada: true }, N], cajero, 1)), { todas: false, visibles: [], actual: null, opera: null }, 'le falta el establecimiento')
})

test('U-SUC-09: lo que queda escrito para que lo lea cualquiera de la sucursal no nombra a las otras', () => {
    const dueno = en(enLasDos, permisos('sucursales.administrar'), 2)
    assert.equal(enCual(soloLaActual(dueno), 1), 'en otra sucursal')
    assert.equal(enCual(soloLaActual(dueno), 2), 'en «Norte»')
    assert.deepEqual([soloLaActual(dueno).todas, idsVisibles(soloLaActual(dueno)), idsVisibles(dueno)], [false, [2], [1, 2]], 'no cambia el alcance de quien lo hizo')
})

test('U-SUC-12: con lo que muestra una lista se opera solo si es de la actual y trabaja en ella; si no, dice por qué', () => {
    const enCentro = en(enLasDos, cajero, 1)
    assert.deepEqual([motivoDeSoloVer(enCentro, 1), motivoDeSoloVer(enCentro, 'todas')], [null, null], 'con «todas», en los renglones de la actual')
    assert.equal(motivoDeSoloVer(enCentro, 2), 'Estás mirando «Norte»: para operar en ella cambiá de sucursal')
    const auditor = en(soloNorte, permisos('sucursales.ver_todas'), 2)
    assert.equal(motivoDeSoloVer(auditor, 1), 'No trabajás en «Centro»: solo podés ver sus datos', 'cambiar de sucursal no le serviría')
    const mirando = en(soloNorte, permisos('sucursales.ver_todas'), 1)
    for (const elegida of [1, 'todas'] as const) assert.equal(motivoDeSoloVer(mirando, elegida), 'No trabajás en «Centro»: solo podés ver sus datos')
    const cerrada = [{ ...C, asignada: true }, { ...N, asignada: true, activa: false }]
    assert.equal(motivoDeSoloVer(en(cerrada, cajero, 1), 2), '«Norte» está cerrada: solo podés ver sus datos')
    assert.equal(motivoDeSoloVer(en([C], cajero, 1), 1), null)
    assert.equal(motivoDeSoloVer(en(soloNorte, cajero, 1), 'todas'), 'Ya no podés ver esa sucursal: elegí otra', 'se la sacaron mientras miraba')
})

test('U-SUC-03: la sucursal de la terminal va en una cookie que el servidor puede leer', () => {
    const [par, ...resto] = cookieDeSucursal(12).split('; ')
    assert.deepEqual(par.split('='), ['farmacia_sucursal', '12'])
    assert.deepEqual(resto, ['Path=/', 'Max-Age=31536000', 'SameSite=Lax'])
    assert.equal(sucursalDeTexto('12'), 12)
    for (const basura of [undefined, null, '', 'x', '-1', '1.5', '0', '1 OR 1=1']) assert.equal(sucursalDeTexto(basura), null, String(basura))
})
