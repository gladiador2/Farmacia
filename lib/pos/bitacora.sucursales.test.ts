// La bitácora es de la sucursal donde pasó cada cosa. Lo que es de toda la empresa (usuarios, productos, ajustes) no es de
// ninguna, y lo ve solo quien ve todas.
import { after, before, test } from 'node:test'
import assert from 'node:assert/strict'
import { randomBytes, randomUUID } from 'node:crypto'
import { crearAutorizacion } from '../auth/autorizaciones.ts'
import { cambiarClave, entrar, salir } from '../auth/sesiones.ts'
import { crearRol, crearUsuario, editarRol, editarUsuario, restablecerClave } from '../auth/usuarios.ts'
import { abrirCaja, anotarManual, cerrarArqueo } from '../caja/arqueos.ts'
import { crearCaja, editarCaja } from '../caja/cajas.ts'
import { crearArticulo, editarArticulo } from '../catalogo/articulos.ts'
import { guardarPlantilla, plantillaVigente } from '../comprobantes/plantillas.ts'
import { exportarLibro } from '../farmacia/libro.ts'
import { cambiarEstadoLote } from '../inventario/lotes.ts'
import { ajustar, ingresarMercaderia } from '../inventario/movimientos.ts'
import type { ActorPos } from '../sucursales/alcance.ts'
import { actorDeProceso } from '../sucursales/sucursales.ts'
import { anularVenta } from '../ventas/anular-venta.ts'
import { crearVenta } from '../ventas/crear-venta.ts'
import { crearDevolucion } from '../ventas/devoluciones.ts'
import type { RecetaPedido } from '../ventas/esquemas.ts'
import { escribirAjuste } from './ajustes.ts'
import type { ListadoBitacora } from './bitacora.ts'
import { consultar } from './db.ts'
import { hoyParaguay } from './fechas.ts'
import { articuloConLote, crearUsuarioConRol, datosArticulo, dosSucursales, usuarioConSesion } from './pruebas/fixtures.ts'
import type { SucursalDePrueba, UsuarioDePrueba } from './pruebas/fixtures.ts'
import * as rutas from './rutas.ts'

let admin: UsuarioDePrueba
let centro: SucursalDePrueba
let norte: SucursalDePrueba
/** El administrador, parado en cada una. */
let enCentro: ActorPos
let enNorte: ActorPos

before(async () => {
    admin = await crearUsuarioConRol('administrador')
    ;({ centro, norte } = await dosSucursales(admin.id))
    enCentro = await actorDeProceso(admin.id, centro.id)
    enNorte = await actorDeProceso(admin.id, norte.id)
})

/** Las cajas que se crean acá: con dos activas, los demás archivos de esta base tendrían que elegir en cuál cobran. */
const cajas: { id: number; s: ActorPos }[] = []
async function cajaNueva(s: ActorPos): Promise<number> {
    const { id } = await crearCaja({ nombre: `Caja ${unico()}` }, s)
    cajas.push({ id, s })
    return id
}

after(async () => {
    for (const { id, s } of cajas) await editarCaja(id, { activa: false }, s)
})

const DISPENSAR = 'farmacia.controlados.dispensar'
const unico = () => randomBytes(4).toString('hex')
const ultima = async () => (await consultar<{ id: number }>('SELECT coalesce(max(id), 0)::int AS id FROM pos.bitacora'))[0].id

/** En qué sucursales quedó cada acción anotada después de esa. */
async function anotadas(desde: number): Promise<Record<string, (number | null)[]>> {
    const filas = await consultar<{ accion: string; donde: (number | null)[] }>('SELECT accion, array_agg(DISTINCT sucursal_id) AS donde FROM pos.bitacora WHERE id > $1 GROUP BY accion ORDER BY accion', [desde])
    return Object.fromEntries(filas.map((f) => [f.accion, f.donde]))
}

const conCodigo = (codigo: string) => (e: unknown) => {
    assert.equal((e as { codigo?: string }).codigo, codigo, String(e))
    return true
}

const pedir = (token: string, consulta: string, sucursalId?: number) =>
    rutas.bitacora(new Request(`http://localhost:3000/api/bitacora?${consulta}`, {
        headers: { host: 'localhost:3000', cookie: `farmacia_sesion=${token}`, ...(sucursalId === undefined ? {} : { 'x-sucursal': String(sucursalId) }) },
    }), {})

async function listar(token: string, consulta = '', sucursalId?: number): Promise<ListadoBitacora> {
    const r = await pedir(token, consulta, sucursalId)
    const j = (await r.json()) as { ok: boolean; data: ListadoBitacora }
    assert.equal(r.status, 200, JSON.stringify(j))
    return j.data
}

test('I-SUC-46: lo que pasa en un local queda anotado en su sucursal', async () => {
    const desde = await ultima()
    await escribirAjuste('ventas.emitirFactura', false, admin.id)

    // La caja: crearla, renombrarla, abrirla, un retiro, un cierre que no coincide y el cierre.
    const cajaId = await cajaNueva(enNorte)
    await editarCaja(cajaId, { nombre: `Caja ${unico()}` }, enNorte)
    const arqueo = await abrirCaja(cajaId, { fondoInicial: 5000 }, enNorte)
    await anotarManual(cajaId, { idempotencia: randomUUID(), tipo: 'retiro', monto: 1000, motivo: 'Al banco' }, enNorte)
    const [{ mov }] = await consultar<{ mov: number }>('SELECT max(id)::int AS mov FROM pos.movimientos_caja WHERE arqueo_id = $1', [arqueo.id])
    await assert.rejects(cerrarArqueo(arqueo.id, { contado: { efectivo: 1 }, ultimoMovimientoId: mov }, enNorte), conCodigo('REQUIERE_CONFIRMACION'))
    await cerrarArqueo(arqueo.id, { contado: { efectivo: 4000 }, ultimoMovimientoId: mov }, enNorte)

    // El stock: un ingreso, un ajuste y un lote bloqueado.
    const { articulo } = await articuloConLote({ usuarioId: admin.id, extra: { condicionVenta: 'controlado_psicotropico' }, cantidad: 0, sucursalId: norte.id })
    const unidad = articulo.presentaciones.find((p) => p.factor === 1)?.id ?? 0
    const { movimientos } = await ingresarMercaderia({ proveedor: 'Droguería', items: [{ articuloId: articulo.id, presentacionId: unidad, cantidad: 10, lote: 'NORTE-1', vencimiento: '2098-06-30' }] }, enNorte)
    const { loteId } = movimientos[0]
    await ajustar({ loteId, tipo: 'ajuste_positivo', cantidad: 1, motivo: 'Conteo de la mañana' }, enNorte)
    await cambiarEstadoLote(loteId, { estado: 'cuarentena', motivo: 'Caja golpeada' }, enNorte)
    await cambiarEstadoLote(loteId, { estado: 'disponible' }, enNorte)

    // La firma: una clave mal, quien no tiene el permiso, quien no trabaja ahí y una que vale.
    const cajero = await crearUsuarioConRol('cajero', [], [norte.id])
    const regente = await crearUsuarioConRol('regente', [], [norte.id])
    const deCentro = await crearUsuarioConRol('regente', [], [centro.id])
    const deUsuarios = await ultima()
    const firmar = (quien: { usuario: string; clave: string }) =>
        crearAutorizacion({ usuario: quien.usuario, clave: quien.clave, permiso: DISPENSAR, contexto: { articuloIds: [articulo.id] } }, cajero.actor, { ip: `bit-${unico()}` })
    await assert.rejects(firmar({ ...regente, clave: 'no-es-esta-clave' }), conCodigo('CREDENCIALES_INVALIDAS'))
    await assert.rejects(firmar(await crearUsuarioConRol('cajero', [], [norte.id])), conCodigo('SIN_PERMISO'))
    await assert.rejects(firmar(deCentro), conCodigo('SIN_PERMISO'))
    await firmar(regente)

    // Dos ventas con la misma receta; una se anula y la otra se devuelve.
    const receta: RecetaPedido = {
        ref: 'r', tipo: 'oficial', numero: `BIT-${Date.now()}`, fechaEmision: hoyParaguay(), prescriptor: { nombre: 'Dra. Receta', registro: `MP ${Date.now()}` },
        paciente: { nombre: 'Paciente', documentoTipo: 1, documento: '1234567' }, retenida: true,
    }
    const vender = (mas: object = {}) => crearVenta({ idempotencia: randomUUID(), items: [{ presentacionId: unidad, cantidad: 1, loteId, recetaRef: 'r' }], recetas: [receta], pagos: [{ tipo: 'efectivo', monto: 1100 }], cajaId: norte.cajaId, ...mas }, enNorte)
    const primera = await vender()
    const segunda = await vender({ recetasRepetidas: [receta.numero] })
    await anularVenta(primera.venta.id, { motivo: 'Se cobró dos veces', cajaId: norte.cajaId }, enNorte)
    const [item] = await consultar<{ id: number }>('SELECT id FROM pos.venta_items WHERE venta_id = $1', [segunda.venta.id])
    await crearDevolucion(segunda.venta.id, { idempotencia: randomUUID(), motivoSifen: 2, motivo: 'No lo necesitaba', cajaId: norte.cajaId, items: [{ ventaItemId: item.id, cantidad: 1 }] }, enNorte)
    await exportarLibro(articulo.id, {}, norte.id, admin.id)
    await escribirAjuste('ventas.emitirFactura', true, admin.id)

    const { 'articulo.crear': producto, 'usuario.crear': usuarios, ...delLocal } = await anotadas(desde)
    assert.deepEqual([producto, usuarios], [[null], [null]])
    assert.deepEqual(delLocal, Object.fromEntries([
        'autorizacion.crear', 'autorizacion.fallida', 'caja.abrir', 'caja.cerrar', 'caja.crear', 'caja.editar', 'caja.movimiento', 'devolucion.confirmar', 'devolucion.crear',
        'libro.exportar', 'lote.cambiar_estado', 'receta.repetida', 'stock.ajustar', 'stock.ingresar', 'venta.anular', 'venta.crear',
    ].map((accion) => [accion, [norte.id]])))
    // Las tres formas de fallar una firma, no solo una.
    const fallidas = await consultar<{ motivo: string }>("SELECT detalle->>'motivo' AS motivo FROM pos.bitacora WHERE id > $1 AND accion = 'autorizacion.fallida' AND sucursal_id = $2 ORDER BY id", [deUsuarios, norte.id])
    assert.deepEqual(fallidas.map((f) => f.motivo), ['clave', 'sin_permiso', 'otra_sucursal'])
})

test('I-SUC-46: lo que es de toda la empresa no queda en ninguna sucursal, aunque se haga desde una', async () => {
    const desde = await ultima()
    const clave = `clave-${unico()}${unico()}`
    const { id } = await crearUsuario({ usuario: `empresa_${unico()}`, nombre: 'De la empresa', clave, roles: ['cajero'], sucursales: [norte.id] }, enNorte)
    const [{ usuario }] = await consultar<{ usuario: string }>('SELECT usuario FROM sifen.usuarios WHERE id = $1', [id])
    await assert.rejects(entrar({ usuario, clave: 'no-es-esta-clave' }, { ip: `bit-${unico()}` }), conCodigo('CREDENCIALES_INVALIDAS'))
    const { token } = await entrar({ usuario, clave }, { ip: `bit-${unico()}` })
    const otra = await cambiarClave(token, { claveActual: clave, claveNueva: `${clave}-nueva` })
    await salir(otra.token)
    await editarUsuario(id, { nombre: 'Otro nombre' }, enNorte)
    await editarUsuario(id, { roles: ['auxiliar'] }, enNorte)
    await restablecerClave(id, enNorte)
    const rol = await crearRol({ codigo: `rol_${unico().replace(/\d/g, 'x')}`, nombre: `Rol ${unico()}`, permisos: ['ventas.ver'] }, enNorte)
    await editarRol(rol.id, { nombre: `Rol ${unico()}` }, enNorte)
    const datos = datosArticulo()
    const articulo = await crearArticulo(datos, enNorte)
    await editarArticulo(articulo.id, { ...datos, nombreComercial: 'Otro nombre' }, enNorte)
    await guardarPlantilla((await plantillaVigente()).config, admin.id)
    const { token: deAdmin } = await usuarioConSesion('administrador')
    const r = await rutas.guardarAjustes(new Request('http://localhost:3000/api/ajustes', {
        method: 'PUT', headers: { host: 'localhost:3000', cookie: `farmacia_sesion=${deAdmin}`, 'x-sucursal': String(norte.id), 'content-type': 'application/json' }, body: JSON.stringify({ 'ventas.emitirFactura': true }),
    }), {})
    assert.equal(r.status, 200)

    assert.deepEqual(await anotadas(desde), Object.fromEntries([
        'ajustes.cambiar', 'articulo.crear', 'articulo.editar', 'plantilla.cambiar', 'rol.crear', 'rol.editar', 'sesion.cambiar_clave', 'sesion.fallida', 'sesion.iniciar', 'sesion.salir',
        'usuario.cambiar_permisos', 'usuario.crear', 'usuario.editar', 'usuario.restablecer_clave',
    ].map((accion) => [accion, [null]])))
})

test('I-SUC-46: el auditor de Norte no ve lo de Centro ni lo de la empresa, y los filtros no lo nombran', async () => {
    const deCentro = await crearUsuarioConRol('regente', [], [centro.id])
    const deNorte = await crearUsuarioConRol('regente', [], [norte.id])
    const cajaCentro = await cajaNueva(enCentro)
    const cajaNorte = await cajaNueva(enNorte)
    const { articulo } = await articuloConLote({ usuarioId: admin.id, extra: { esControlado: true, condicionVenta: 'controlado_psicotropico' }, sucursalId: centro.id })
    await exportarLibro(articulo.id, {}, centro.id, deCentro.id)
    await exportarLibro(articulo.id, {}, norte.id, deNorte.id)

    const limitado = await crearUsuarioConRol('auditor', [{ permiso: 'sucursales.ver_todas', concedido: false }], [norte.id])
    const auditor = await entrar(limitado, { ip: `bit-${unico()}` })
    const ve = await listar(auditor.token, 'pagina=1')
    assert.ok(ve.total > 0)
    assert.deepEqual([...new Set(ve.items.map((x) => x.sucursal?.nombre))], ['Norte'])
    assert.ok(ve.items.some((x) => x.accion === 'caja.crear' && x.entidadId === String(cajaNorte)))
    // Los filtros salen de lo que puede ver: ni quien trabaja en Centro, ni las acciones de toda la empresa.
    assert.ok(ve.usuarios.some((u) => u.id === deNorte.id))
    assert.ok(!ve.usuarios.some((u) => u.id === deCentro.id))
    assert.ok(ve.acciones.includes('libro.exportar'))
    assert.deepEqual(ve.acciones.filter((a) => /^(usuario|sesion|rol|articulo|ajustes|plantilla)\./.test(a)), [])
    // Tampoco pidiéndolo: «todas» son las que ve.
    assert.equal((await listar(auditor.token, 'sucursal=todas')).total, (await listar(auditor.token)).total)
    assert.equal((await listar(auditor.token, `usuarioId=${deCentro.id}`)).total, 0)
    assert.equal((await listar(auditor.token, 'accion=usuario&sucursal=todas')).total, 0)
    assert.equal((await pedir(auditor.token, `sucursal=${centro.id}`)).status, 403)

    // Quien ve todas mira la que tiene en pantalla; lo de la empresa aparece cuando pide todas.
    const dueno = await usuarioConSesion('auditor', new Date(), [norte.id])
    const nombres = async (consulta: string) => [...new Set((await listar(dueno.token, consulta, norte.id)).items.map((x) => x.sucursal?.nombre ?? null))]
    assert.deepEqual(await nombres('accion=caja'), ['Norte'])
    assert.deepEqual(await nombres('accion=usuario'), [])
    assert.deepEqual(await nombres(`accion=caja&sucursal=${centro.id}`), ['Centro'])
    assert.deepEqual((await nombres('accion=caja&sucursal=todas')).sort(), ['Centro', 'Norte'])
    assert.deepEqual(await nombres('accion=usuario&sucursal=todas'), [null])
    const todo = await listar(dueno.token, 'accion=caja.crear&sucursal=todas', norte.id)
    assert.deepEqual(todo.items.find((x) => x.entidadId === String(cajaCentro))?.sucursal, { id: centro.id, nombre: 'Centro' })
    assert.ok(todo.usuarios.some((u) => u.id === deCentro.id))
    assert.ok(todo.acciones.includes('usuario.crear'))
})

test('I-SUC-46: el aviso que se aceptó al ingresar no cuenta en Norte lo que pasó en Centro', async () => {
    const { articulo } = await articuloConLote({ usuarioId: admin.id, cantidad: 0, sucursalId: norte.id })
    const unidad = articulo.presentaciones.find((p) => p.factor === 1)?.id ?? 0
    const factura = { proveedor: `Droguería ${unico()}`, comprobante: `001-001-${unico()}1`, items: [{ articuloId: articulo.id, presentacionId: unidad, cantidad: 1, lote: 'L1', vencimiento: '2098-06-30' }] }
    const enLaOtra = await ingresarMercaderia(factura, enCentro)
    // Quien lo carga en Norte ve las dos, y el aviso le dice dónde está.
    await assert.rejects(ingresarMercaderia(factura, enNorte), (e: unknown) => conCodigo('REQUIERE_CONFIRMACION')(e) && assert.match((e as Error).message, new RegExp(`en «Centro»: ingreso N° ${enLaOtra.ingresoId}`)) === undefined)
    const { ingresoId } = await ingresarMercaderia({ ...factura, confirmar: ['comprobante_repetido'] }, enNorte)
    const [{ detalle }] = await consultar<{ detalle: unknown }>("SELECT detalle FROM pos.bitacora WHERE accion = 'stock.ingresar' AND entidad_id = $1", [String(ingresoId)])
    assert.deepEqual(detalle, { items: 1, confirmado: [`El comprobante ${factura.comprobante} de ${factura.proveedor} ya está cargado en otra sucursal`] })
})
