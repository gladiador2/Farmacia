// Administrar las sucursales cuando hay una sola. Con dos, en administrar.sucursales.test.ts.
import { test } from 'node:test'
import assert from 'node:assert/strict'
import { consultar } from '../pos/db.ts'
import { ErrorPos } from '../pos/errores.ts'
import { CASA_CENTRAL, crearUsuarioConRol } from '../pos/pruebas/fixtures.ts'
import { editarSucursal, listarSucursales } from './administrar.ts'

test('I-SUC-54: la única cambia de nombre y no se cierra; factura con «Emisión por defecto» y no le falta nada', async () => {
    const { actor } = await crearUsuarioConRol('administrador')
    const { sucursales } = await listarSucursales()
    assert.deepEqual(sucursales.map(({ usuarios, ...s }) => ({ ...s, conUsuarios: usuarios > 0 })), [
        { id: CASA_CENTRAL, nombre: 'Casa central', activa: true, establecimiento: null, punto: null, faltantes: [], conUsuarios: true },
    ])
    await assert.rejects(editarSucursal(CASA_CENTRAL, { activa: false }, actor), (e: unknown) => e instanceof ErrorPos && e.codigo === 'ESTADO_NO_PERMITE' && /^Es la única sucursal activa/.test(e.message))
    assert.deepEqual((await listarSucursales()).sucursales, sucursales)

    try {
        assert.equal((await editarSucursal(CASA_CENTRAL, { nombre: ' Farmacia del Centro ' }, actor)).nombre, 'Farmacia del Centro')
        assert.deepEqual(
            await consultar("SELECT sucursal_id, entidad_id, detalle FROM pos.bitacora WHERE accion = 'sucursal.editar' AND usuario_id = $1", [actor.usuarioId]),
            [{ sucursal_id: null, entidad_id: '1', detalle: { cambios: { nombre: { antes: 'Casa central', despues: 'Farmacia del Centro' } } } }]
        )
    } finally {
        await consultar("UPDATE pos.sucursales SET nombre = 'Casa central' WHERE id = $1", [CASA_CENTRAL])
    }
})
