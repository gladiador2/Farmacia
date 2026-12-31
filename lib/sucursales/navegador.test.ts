import { test } from 'node:test'
import assert from 'node:assert/strict'
import { ErrorApiPos, EVENTO_REQUIERE_SUCURSAL, llamarApi } from '../api-cliente.ts'
import { obtenerDocumento } from '../sifen-api.ts'
import { fijarSucursal } from './navegador.ts'
import { CABECERA_SUCURSAL } from './terminal.ts'

test('U-SUC-10: cada pedido dice la sucursal de su pestaña, el del POS y el de facturación; sin elegirla, no dice nada', async (t) => {
    const dichas: (string | null)[] = []
    t.mock.method(globalThis, 'fetch', async (_ruta: string, init?: RequestInit) => {
        dichas.push(new Headers(init?.headers).get(CABECERA_SUCURSAL))
        return Response.json({ ok: true, data: null })
    })
    const pedir = async () => {
        await llamarApi('GET', '/api/ventas')
        await llamarApi('POST', '/api/ventas', {})
        await obtenerDocumento(1)
    }
    await pedir()
    fijarSucursal(2)
    await pedir()
    fijarSucursal(null)
    await pedir()
    assert.deepEqual(dichas, [null, null, null, '2', '2', '2', null, null, null])
})

test('U-SUC-11: si el servidor pide elegir la sucursal, la pantalla se entera del motivo y de cuáles hay', async (t) => {
    const ventana = new EventTarget()
    const avisos: unknown[] = []
    ventana.addEventListener(EVENTO_REQUIERE_SUCURSAL, (e) => avisos.push((e as CustomEvent).detail))
    Object.assign(globalThis, { window: ventana })
    t.after(() => { Reflect.deleteProperty(globalThis, 'window') })
    const contestar = (codigo: string, detalles?: unknown[]) => {
        t.mock.method(globalThis, 'fetch', async () => Response.json({ ok: false, error: { codigo, mensaje: 'Elegí otra', detalles } }, { status: 409 }))
        return assert.rejects(llamarApi('GET', '/api/ventas'), (e) => e instanceof ErrorApiPos && e.codigo === codigo)
    }
    await contestar('CONFLICTO')
    assert.deepEqual(avisos, [])
    await contestar('REQUIERE_SUCURSAL', [{ id: 2, nombre: 'Norte' }])
    assert.deepEqual(avisos, [{ mensaje: 'Elegí otra', sucursales: [{ id: 2, nombre: 'Norte' }] }])
})
