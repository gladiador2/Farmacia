// I-ACC-01 (parcial, T14): sin cookie → 401; usuario sin el permiso → 403; con el permiso → ni 401 ni 403.
// Se amplía con cada ruta nueva de lib/*/rutas.ts.
import { test } from 'node:test'
import assert from 'node:assert/strict'
import type { SesionSifen } from '../../sifen/http/express.ts'
import { atenderPedidoSifen } from '../../sifen/rutas/index.ts'
import { leerSesion } from '../../auth/sesiones.ts'
import { crearAutorizacionRuta, crearRolRuta, crearUsuarioRuta, editarRolRuta, editarUsuarioRuta, listarRolesRuta, listarUsuariosRuta, logout, renovar, restablecerClaveRuta } from '../../auth/rutas.ts'
import { usuarioConSesion } from './fixtures.ts'
import * as caja from '../../caja/rutas.ts'
import * as catalogo from '../../catalogo/rutas.ts'
import * as inventario from '../../inventario/rutas.ts'
import * as farmacia from '../../farmacia/rutas.ts'
import * as comprobantes from '../../comprobantes/rutas.ts'
import * as ajustesRutas from '../rutas.ts'
import * as ventas from '../../ventas/rutas.ts'
import * as sucursales from '../../sucursales/rutas.ts'
import { actorDeProceso } from '../../sucursales/sucursales.ts'

type Manejador = (req: Request, ctx: { params: Promise<{ id: string }> }) => Promise<Response>

interface Caso {
    nombre: string
    metodo: string
    ruta: string
    /** Rol que NO tiene el permiso (null: la regla es solo «sesión»). */
    sinPermiso: string | null
    conPermiso: string
    atender: (req: Request, token: string | null) => Promise<Response>
}

function deManejador(m: Manejador, id?: number) {
    return (req: Request) => m(req, { params: Promise.resolve({ id: String(id ?? 0) }) })
}

async function sesionSifen(token: string | null): Promise<SesionSifen | null> {
    if (!token) return null
    const s = await leerSesion(token)
    return { usuarioId: s.usuarioId, permisos: s.permisos, debeCambiarClave: s.soloCambioClave, alcance: null }
}

const sifen = async (req: Request, token: string | null) => atenderPedidoSifen(req, await sesionSifen(token))

const CASOS: Caso[] = [
    { nombre: 'renovar', metodo: 'POST', ruta: '/api/auth/sesion/renovar', sinPermiso: null, conPermiso: 'cajero', atender: deManejador(renovar) },
    { nombre: 'logout', metodo: 'POST', ruta: '/api/auth/logout', sinPermiso: null, conPermiso: 'cajero', atender: deManejador(logout) },
    { nombre: 'autorizaciones', metodo: 'POST', ruta: '/api/autorizaciones', sinPermiso: null, conPermiso: 'cajero', atender: deManejador(crearAutorizacionRuta) },
    { nombre: 'usuarios', metodo: 'GET', ruta: '/api/usuarios', sinPermiso: 'regente', conPermiso: 'administrador', atender: deManejador(listarUsuariosRuta) },
    { nombre: 'crear usuario', metodo: 'POST', ruta: '/api/usuarios', sinPermiso: 'regente', conPermiso: 'administrador', atender: deManejador(crearUsuarioRuta) },
    { nombre: 'editar usuario', metodo: 'PUT', ruta: '/api/usuarios/999999', sinPermiso: 'regente', conPermiso: 'administrador', atender: deManejador(editarUsuarioRuta, 999999) },
    { nombre: 'restablecer clave', metodo: 'POST', ruta: '/api/usuarios/999999/restablecer-clave', sinPermiso: 'regente', conPermiso: 'administrador', atender: deManejador(restablecerClaveRuta, 999999) },
    { nombre: 'roles', metodo: 'GET', ruta: '/api/roles', sinPermiso: 'auditor', conPermiso: 'administrador', atender: deManejador(listarRolesRuta) },
    { nombre: 'crear rol', metodo: 'POST', ruta: '/api/roles', sinPermiso: 'auditor', conPermiso: 'administrador', atender: deManejador(crearRolRuta) },
    { nombre: 'editar rol', metodo: 'PUT', ruta: '/api/roles/999999', sinPermiso: 'auditor', conPermiso: 'administrador', atender: deManejador(editarRolRuta, 999999) },
    { nombre: 'sucursales', metodo: 'GET', ruta: '/api/sucursales', sinPermiso: 'auditor', conPermiso: 'administrador', atender: deManejador(sucursales.listar) },
    { nombre: 'crear sucursal', metodo: 'POST', ruta: '/api/sucursales', sinPermiso: 'regente', conPermiso: 'administrador', atender: deManejador(sucursales.crear) },
    { nombre: 'editar sucursal', metodo: 'PUT', ruta: '/api/sucursales/999999', sinPermiso: 'auditor', conPermiso: 'administrador', atender: deManejador(sucursales.editar, 999999) },
    { nombre: 'artículos', metodo: 'GET', ruta: '/api/articulos', sinPermiso: null, conPermiso: 'auxiliar', atender: deManejador(catalogo.listar) },
    { nombre: 'buscar', metodo: 'GET', ruta: '/api/articulos/buscar?q=para', sinPermiso: null, conPermiso: 'cajero', atender: deManejador(catalogo.buscar) },
    { nombre: 'artículo', metodo: 'GET', ruta: '/api/articulos/999999', sinPermiso: null, conPermiso: 'auditor', atender: deManejador(catalogo.obtener, 999999) },
    { nombre: 'alternativas', metodo: 'GET', ruta: '/api/articulos/999999/alternativas', sinPermiso: null, conPermiso: 'cajero', atender: deManejador(catalogo.listarAlternativas, 999999) },
    { nombre: 'crear artículo', metodo: 'POST', ruta: '/api/articulos', sinPermiso: 'cajero', conPermiso: 'regente', atender: deManejador(catalogo.crear) },
    { nombre: 'editar artículo', metodo: 'PUT', ruta: '/api/articulos/999999', sinPermiso: 'auxiliar', conPermiso: 'regente', atender: deManejador(catalogo.editar, 999999) },
    { nombre: 'ingreso', metodo: 'POST', ruta: '/api/lotes', sinPermiso: 'cajero', conPermiso: 'auxiliar', atender: deManejador(inventario.ingresar) },
    { nombre: 'lotes para ajustar', metodo: 'GET', ruta: '/api/lotes?articuloId=999999', sinPermiso: 'auxiliar', conPermiso: 'regente', atender: deManejador(inventario.lotesDeUnArticulo) },
    { nombre: 'estado de lote', metodo: 'PUT', ruta: '/api/lotes/999999/estado', sinPermiso: 'auxiliar', conPermiso: 'regente', atender: deManejador(inventario.estadoLote, 999999) },
    { nombre: 'ajuste', metodo: 'POST', ruta: '/api/inventario/ajustes', sinPermiso: 'auxiliar', conPermiso: 'regente', atender: deManejador(inventario.ajuste) },
    { nombre: 'kardex', metodo: 'GET', ruta: '/api/inventario/movimientos', sinPermiso: null, conPermiso: 'auxiliar', atender: deManejador(inventario.movimientos) },
    { nombre: 'alertas', metodo: 'GET', ruta: '/api/farmacia/alertas', sinPermiso: null, conPermiso: 'cajero', atender: deManejador(farmacia.alertas) },
    { nombre: 'bitácora', metodo: 'GET', ruta: '/api/bitacora', sinPermiso: 'regente', conPermiso: 'auditor', atender: deManejador(ajustesRutas.bitacora) },
    { nombre: 'libro', metodo: 'GET', ruta: '/api/farmacia/libro', sinPermiso: 'cajero', conPermiso: 'auditor', atender: deManejador(farmacia.libro) },
    { nombre: 'exportar libro', metodo: 'GET', ruta: '/api/farmacia/libro/exportar?articuloId=999999', sinPermiso: 'cajero', conPermiso: 'auditor', atender: deManejador(farmacia.exportar) },
    { nombre: 'verificar libro', metodo: 'GET', ruta: '/api/farmacia/libro/verificar?articuloId=999999', sinPermiso: 'auxiliar', conPermiso: 'auditor', atender: deManejador(farmacia.verificar) },
    { nombre: 'ver plantilla', metodo: 'GET', ruta: '/api/comprobantes/plantilla', sinPermiso: null, conPermiso: 'cajero', atender: deManejador(comprobantes.obtener) },
    { nombre: 'guardar plantilla', metodo: 'PUT', ruta: '/api/comprobantes/plantilla', sinPermiso: 'regente', conPermiso: 'administrador', atender: deManejador(comprobantes.guardar) },
    { nombre: 'formato KuDE', metodo: 'PUT', ruta: '/api/comprobantes/kude', sinPermiso: 'cajero', conPermiso: 'administrador', atender: deManejador(comprobantes.kude) },
    { nombre: 'subir logo', metodo: 'PUT', ruta: '/api/comprobantes/logo', sinPermiso: 'auditor', conPermiso: 'administrador', atender: deManejador(comprobantes.subirLogo) },
    { nombre: 'ver ajustes', metodo: 'GET', ruta: '/api/ajustes', sinPermiso: null, conPermiso: 'cajero', atender: deManejador(ajustesRutas.obtenerAjustes) },
    { nombre: 'guardar ajustes', metodo: 'PUT', ruta: '/api/ajustes', sinPermiso: 'regente', conPermiso: 'administrador', atender: deManejador(ajustesRutas.guardarAjustes) },
    { nombre: 'cobrar', metodo: 'POST', ruta: '/api/ventas', sinPermiso: 'auxiliar', conPermiso: 'cajero', atender: deManejador(ventas.crear) },
    { nombre: 'ventas', metodo: 'GET', ruta: '/api/ventas', sinPermiso: null, conPermiso: 'auditor', atender: deManejador(ventas.listar) },
    { nombre: 'venta', metodo: 'GET', ruta: '/api/ventas/999999', sinPermiso: null, conPermiso: 'cajero', atender: deManejador(ventas.obtener, 999999) },
    { nombre: 'ticket de venta', metodo: 'GET', ruta: '/api/ventas/999999/ticket', sinPermiso: null, conPermiso: 'auxiliar', atender: deManejador(ventas.ticket, 999999) },
    { nombre: 'KuDE de venta', metodo: 'GET', ruta: '/api/ventas/999999/kude', sinPermiso: null, conPermiso: 'auditor', atender: deManejador(ventas.kude, 999999) },
    { nombre: 'anular venta', metodo: 'POST', ruta: '/api/ventas/999999/anular', sinPermiso: 'cajero', conPermiso: 'regente', atender: deManejador(ventas.anular, 999999) },
    { nombre: 'devolución', metodo: 'POST', ruta: '/api/ventas/999999/devoluciones', sinPermiso: 'cajero', conPermiso: 'regente', atender: deManejador(ventas.devolver, 999999) },
    { nombre: 'reintentar devolución', metodo: 'POST', ruta: '/api/devoluciones/999999/reintentar', sinPermiso: 'auxiliar', conPermiso: 'regente', atender: deManejador(ventas.reintentar, 999999) },
    { nombre: 'cajas', metodo: 'GET', ruta: '/api/cajas', sinPermiso: null, conPermiso: 'auxiliar', atender: deManejador(caja.cajas) },
    { nombre: 'crear caja', metodo: 'POST', ruta: '/api/cajas', sinPermiso: 'regente', conPermiso: 'administrador', atender: deManejador(caja.nuevaCaja) },
    { nombre: 'editar caja', metodo: 'PUT', ruta: '/api/cajas/999999', sinPermiso: 'regente', conPermiso: 'administrador', atender: deManejador(caja.cambiarCaja, 999999) },
    { nombre: 'abrir caja', metodo: 'POST', ruta: '/api/cajas/999999/abrir', sinPermiso: 'auditor', conPermiso: 'cajero', atender: deManejador(caja.abrir, 999999) },
    { nombre: 'ingreso o retiro', metodo: 'POST', ruta: '/api/cajas/999999/movimientos', sinPermiso: 'auditor', conPermiso: 'cajero', atender: deManejador(caja.anotar, 999999) },
    { nombre: 'arqueos', metodo: 'GET', ruta: '/api/arqueos', sinPermiso: 'auxiliar', conPermiso: 'auditor', atender: deManejador(caja.arqueos) },
    { nombre: 'arqueo', metodo: 'GET', ruta: '/api/arqueos/999999', sinPermiso: 'auxiliar', conPermiso: 'cajero', atender: deManejador(caja.arqueo, 999999) },
    { nombre: 'cerrar arqueo', metodo: 'POST', ruta: '/api/arqueos/999999/cerrar', sinPermiso: 'auditor', conPermiso: 'cajero', atender: deManejador(caja.cerrar, 999999) },
    { nombre: 'operaciones del arqueo', metodo: 'GET', ruta: '/api/arqueos/999999/movimientos', sinPermiso: 'auxiliar', conPermiso: 'auditor', atender: deManejador(caja.operaciones, 999999) },
    { nombre: 'arqueo impreso', metodo: 'GET', ruta: '/api/arqueos/999999/ticket', sinPermiso: 'auxiliar', conPermiso: 'cajero', atender: deManejador(caja.ticket, 999999) },
    { nombre: 'sifen documentos', metodo: 'GET', ruta: '/api/sifen/documentos', sinPermiso: 'auxiliar', conPermiso: 'cajero', atender: sifen },
    { nombre: 'sifen resumen', metodo: 'GET', ruta: '/api/sifen/documentos/resumen?desde=2026-02-10&hasta=2026-02-11', sinPermiso: 'auxiliar', conPermiso: 'cajero', atender: sifen },
    { nombre: 'sifen configuración', metodo: 'GET', ruta: '/api/sifen/configuracion', sinPermiso: 'auxiliar', conPermiso: 'auditor', atender: sifen },
    { nombre: 'sifen editar emisor', metodo: 'PUT', ruta: '/api/sifen/configuracion/emisor', sinPermiso: 'regente', conPermiso: 'administrador', atender: sifen },
    { nombre: 'sifen emitir', metodo: 'POST', ruta: '/api/sifen/documentos', sinPermiso: 'cajero', conPermiso: 'administrador', atender: sifen },
    { nombre: 'sifen sistema', metodo: 'GET', ruta: '/api/sifen/sistema/salud', sinPermiso: 'regente', conPermiso: 'administrador', atender: sifen },
]

function pedido(c: Caso, token: string | null): Request {
    const h = new Headers({ host: 'localhost:3000' })
    if (token) h.set('cookie', `farmacia_sesion=${token}`)
    const conCuerpo = c.metodo !== 'GET'
    if (conCuerpo) h.set('content-type', 'application/json')
    return new Request(`http://localhost:3000${c.ruta}`, { method: c.metodo, headers: h, body: conCuerpo ? '{}' : undefined })
}

for (const c of CASOS) {
    test(`I-ACC-01 ${c.metodo} ${c.ruta} (${c.nombre})`, async () => {
        assert.equal((await c.atender(pedido(c, null), null)).status, 401, 'sin cookie')
        if (c.sinPermiso) {
            const u = await usuarioConSesion(c.sinPermiso)
            assert.equal((await c.atender(pedido(c, u.token), u.token)).status, 403, `con ${c.sinPermiso}`)
        }
        const u = await usuarioConSesion(c.conPermiso)
        const r = await c.atender(pedido(c, u.token), u.token)
        assert.ok(r.status !== 401 && r.status !== 403, `con ${c.conPermiso}: ${r.status} ${await r.text()}`)
    })
}

test('I-ACC-01: ajuste de un controlado sin farmacia.controlados.ajustar → 403', async () => {
    const { crearRol } = await import('../../auth/usuarios.ts')
    const { articuloConLote, crearUsuarioConRol } = await import('./fixtures.ts')
    const { entrar } = await import('../../auth/sesiones.ts')
    const admin = await crearUsuarioConRol('administrador')
    await crearRol({ codigo: 'ajustador_prueba', nombre: 'Ajustador', permisos: ['stock.ajustar'] }, await actorDeProceso(admin.id))
    const u = await crearUsuarioConRol('ajustador_prueba')
    const { token } = await entrar({ usuario: u.usuario, clave: u.clave }, { ip: 'acc-ajuste' })
    const { loteId } = await articuloConLote({ usuarioId: admin.id, extra: { condicionVenta: 'controlado_psicotropico' }, cantidad: 5 })
    const pedir = () => new Request('http://localhost:3000/api/inventario/ajustes', {
        method: 'POST',
        headers: { host: 'localhost:3000', cookie: `farmacia_sesion=${token}`, 'content-type': 'application/json' },
        body: JSON.stringify({ loteId, tipo: 'baja_vencimiento', cantidad: 1, motivo: 'Vencido en góndola' }),
    })
    const r = await inventario.ajuste(pedir(), {})
    assert.equal(r.status, 403)
    assert.equal(((await r.json()) as { error: { codigo: string } }).error.codigo, 'SIN_PERMISO')
})
