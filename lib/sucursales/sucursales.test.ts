// Con una sola sucursal nadie se entera de que existen: todos la ven y trabajan en ella, asignada o no.
import { test } from 'node:test'
import assert from 'node:assert/strict'
import { renovar } from '../auth/rutas.ts'
import { estadoSesionParaPagina } from '../auth/sesiones.ts'
import type { EstadoSesionPos } from '../auth/sesiones.ts'
import { consultar, pool } from '../pos/db.ts'
import { crearUsuarioConRol, usuarioConSesion } from '../pos/pruebas/fixtures.ts'
import { actorDeProceso, emisionDe } from './sucursales.ts'

const UNICA = { actual: 1, ajena: false, todas: true, sucursales: [{ id: 1, nombre: 'Casa central', activa: true, propia: true, establecimiento: null }] }

test('I-SUC-07: con una sola, los cinco roles de fábrica trabajan en ella sin elegirla ni tenerla asignada', async () => {
    for (const rol of ['administrador', 'regente', 'cajero', 'auxiliar', 'auditor']) {
        const u = await usuarioConSesion(rol)
        await consultar('DELETE FROM pos.usuario_sucursales WHERE usuario_id = $1', [u.id])
        const r = await renovar(new Request('http://localhost:3000/api/auth/sesion/renovar', { method: 'POST', headers: { host: 'localhost:3000', cookie: `farmacia_sesion=${u.token}` } }), {})
        assert.equal(r.status, 200, rol)
        assert.deepEqual(((await r.json()) as { data: EstadoSesionPos }).data.usuario?.alcance, UNICA, rol)
        assert.deepEqual((await estadoSesionParaPagina(u.token)).usuario?.alcance, UNICA, rol)
        const actor = await actorDeProceso(u.id)
        assert.deepEqual(actor.alcance, UNICA, rol)
        assert.equal(actor.usuarioId, u.id)
    }
})

test('emisionDe: la que nació con la base factura con «Emisión por defecto»; la que no existe, también', async () => {
    assert.equal(await emisionDe(pool, 1), null)
    assert.equal(await emisionDe(pool, 999_999), null)
})

test('actorDeProceso lleva los permisos del usuario', async () => {
    const cajero = await crearUsuarioConRol('cajero')
    const { permisos } = await actorDeProceso(cajero.id)
    assert.ok(permisos.has('ventas.crear'))
    assert.ok(!permisos.has('ventas.anular'))
})
