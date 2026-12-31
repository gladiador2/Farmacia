// Administrar las sucursales mientras la base admite una sola. Con dos, en administrar.sucursales.test.ts.
import { test } from 'node:test'
import assert from 'node:assert/strict'
import { consultar } from '../pos/db.ts'
import { ErrorPos } from '../pos/errores.ts'
import { CASA_CENTRAL, crearUsuarioConRol } from '../pos/pruebas/fixtures.ts'
import { crearSucursal, editarSucursal, listarSucursales } from './administrar.ts'

test('I-SUC-51: hasta 0013 no se abre la segunda, y el intento no deja nada a medias; la única cambia de nombre y no se cierra', async () => {
    const { actor } = await crearUsuarioConRol('administrador')
    const falla = (texto: RegExp) => (e: unknown) => e instanceof ErrorPos && e.codigo === 'ESTADO_NO_PERMITE' && texto.test(e.message)
    const foto = () => consultar(
        `SELECT (SELECT json_agg(s ORDER BY s.id) FROM pos.sucursales s) AS sucursales, (SELECT count(*) FROM pos.cajas) AS cajas,
                (SELECT count(*) FROM pos.lotes) AS lotes, (SELECT count(*) FROM pos.bitacora) AS bitacora`
    )
    const antes = await foto()
    const { sucursales, ...lista } = await listarSucursales()
    assert.deepEqual(lista, { puedeCrear: false, puntosLibres: [] })
    assert.deepEqual(sucursales.map(({ usuarios, ...s }) => ({ ...s, conUsuarios: usuarios > 0 })), [
        { id: CASA_CENTRAL, nombre: 'Casa central', activa: true, establecimiento: null, punto: null, faltantes: [], conUsuarios: true },
    ])
    await assert.rejects(crearSucursal({ nombre: 'Norte', establecimiento: '002', punto: '001' }, actor), falla(/^Este sistema todavía no admite más de una sucursal/))
    await assert.rejects(editarSucursal(CASA_CENTRAL, { activa: false }, actor), falla(/^Es la única sucursal activa/))
    assert.deepEqual(await foto(), antes)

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
