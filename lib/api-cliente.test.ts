import { after, before, test } from 'node:test'
import assert from 'node:assert/strict'
import { createServer } from 'node:http'
import type { AddressInfo } from 'node:net'
import { ErrorApiPos, llamarApi, respondio } from './api-cliente.ts'

// Un servidor de verdad: contesta la API, contesta un intermediario (HTML), corta a mitad de la respuesta.
const servidor = createServer((req, res) => {
    if (req.url === '/rechazo') {
        res.writeHead(409, { 'content-type': 'application/json' })
        return res.end(JSON.stringify({ ok: false, error: { codigo: 'CONFLICTO', mensaje: 'Ya está', detalles: [{ ingresoId: 7 }] } }))
    }
    if (req.url === '/intermediario') {
        res.writeHead(504, { 'content-type': 'text/html' })
        return res.end('<html>Gateway Timeout</html>')
    }
    if (req.url === '/cortada') {
        res.writeHead(200, { 'content-type': 'application/json' })
        return res.end('{"ok":true,"da')
    }
    req.socket.destroy()
})
before(() => new Promise<void>((listo) => servidor.listen(0, '127.0.0.1', listo)))
after(() => servidor.close())

const errorDe = async (ruta: string): Promise<unknown> => {
    try {
        await llamarApi('POST', `http://127.0.0.1:${(servidor.address() as AddressInfo).port}${ruta}`, {})
    } catch (e) {
        return e
    }
    throw new Error(`${ruta} no falló`)
}

test('U-API-01: solo un rechazo de la API dice qué pasó con el pedido; sin red, con un 504 o con la respuesta cortada no se sabe', async () => {
    const rechazo = await errorDe('/rechazo')
    assert.equal(respondio(rechazo), true)
    assert.deepEqual((rechazo as ErrorApiPos).detalles, [{ ingresoId: 7 }])
    for (const ruta of ['/intermediario', '/cortada', '/sin-respuesta']) assert.equal(respondio(await errorDe(ruta)), false, ruta)
})
