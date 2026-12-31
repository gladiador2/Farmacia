// NUEVO en farmacia (T30): el puente POS–SIFEN emite dentro de la transacción de quien llama.
import { after, before, test } from 'node:test'
import assert from 'node:assert/strict'
import { enTransaccion, consultar } from '../pos/db.ts'
import { crearUsuarioConRol } from '../pos/pruebas/fixtures.ts'
import { arrancarSifen } from './arranque.ts'
import { detenerCola } from './nucleo/cola.ts'
import { detenerRecuperacionEventos } from './nucleo/eventos.ts'
import { detenerConsultaLotes } from './nucleo/lotes.ts'
import { configurarSifenPrueba } from './pruebas/configurar.ts'
import { despuesDeConfirmar, emitirFacturaEnTransaccion, estadoDocumento, qrDeDocumento, snapshotEmisor } from './pos-puente.ts'

let actor = { usuarioId: 0, tokenId: null as number | null }

before(async () => {
    const admin = await crearUsuarioConRol('administrador')
    actor = { usuarioId: admin.id, tokenId: null }
    await configurarSifenPrueba(admin.id)
    assert.equal(await arrancarSifen(), true)
})

after(async () => {
    detenerConsultaLotes()
    await detenerRecuperacionEventos()
    await detenerCola(5000)
})

const ultimoNumero = async () =>
    (await consultar<{ n: number }>('SELECT ultimo_numero AS n FROM sifen.numeraciones WHERE tipo_documento = 1'))[0]?.n

const minimo = (referencia: string) => ({
    referencia,
    items: [{ codigo: 'PARA-500-UN', descripcion: 'Paracetamol 500 mg', cantidad: 2, precioUnitario: 1000, iva: 10 as const, lote: 'PA-1', vencimiento: '2028-01-31' }],
})

test('puente: emite en la transacción, confirma y el simulador aprueba', async () => {
    const antes = await ultimoNumero()
    const r = await enTransaccion((c) => emitirFacturaEnTransaccion(c, minimo('V-PUENTE-1'), actor))
    assert.equal(r.yaExistia, false)
    const resumen = await despuesDeConfirmar(r.documentoId, 30)
    assert.equal(resumen.estado, 'aprobado')
    assert.equal(resumen.total, 2000)
    assert.equal(await estadoDocumento(r.documentoId), 'aprobado')
    assert.equal(await ultimoNumero(), (antes ?? 0) + 1)
    const qr = await qrDeDocumento(r.documentoId)
    assert.ok(qr !== null && qr.startsWith('http') && !qr.includes('&amp;'), `QR: ${qr}`)
    const otra = await enTransaccion((c) => emitirFacturaEnTransaccion(c, minimo('V-PUENTE-1'), actor))
    assert.deepEqual([otra.documentoId, otra.yaExistia], [r.documentoId, true])
})

test('puente: si la venta revierte, la numeración no avanza', async () => {
    const antes = await ultimoNumero()
    await assert.rejects(enTransaccion(async (c) => {
        await emitirFacturaEnTransaccion(c, minimo('V-PUENTE-2'), actor)
        throw new Error('falla la venta')
    }), /falla la venta/)
    assert.equal(await ultimoNumero(), antes)
    const docs = await consultar("SELECT 1 FROM sifen.documentos WHERE referencia = 'V-PUENTE-2'")
    assert.equal(docs.length, 0)
})

test('puente: mínimo inválido → VALIDACION con detalles', async () => {
    await assert.rejects(
        enTransaccion((c) => emitirFacturaEnTransaccion(c, { referencia: 'V-MALA', items: [] }, actor)),
        (e: unknown) => (e as { codigo?: string }).codigo === 'VALIDACION' && ((e as { detalles?: unknown[] }).detalles?.length ?? 0) > 0,
    )
})

test('puente: snapshot del emisor', async () => {
    const s = await snapshotEmisor((await import('../pos/db.ts')).pool, null)
    assert.equal(s.ruc, '80069563-1')
    assert.equal(s.razonSocial, 'EMPRESA DE PRUEBA S.A.')
    assert.equal(s.establecimiento?.codigo, '001')
    assert.equal(s.punto, '001')
    assert.equal(s.timbrado?.numero, '80069563')
    assert.equal(s.ambiente, 'test')
})
