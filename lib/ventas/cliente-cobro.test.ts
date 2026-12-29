import { test } from 'node:test'
import assert from 'node:assert/strict'
import { clienteDelCobro } from './cliente-cobro.ts'

// Lo que el cajero escribió no se descarta en silencio: antes, un RUC sin nombre salía como factura innominada.

test('U-CLI-01: sin datos (o con espacios) la factura sale innominada, sin error', () => {
    assert.deepEqual(clienteDelCobro({ tipo: 'ruc', documento: '', nombre: '' }), { cliente: null, error: null })
    assert.deepEqual(clienteDelCobro({ tipo: 'ci', documento: '  ', nombre: ' ' }), { cliente: null, error: null })
})

test('U-CLI-02: un documento sin nombre dice qué falta', () => {
    const ruc = clienteDelCobro({ tipo: 'ruc', documento: '80012345-6', nombre: ' ' })
    assert.equal(ruc.cliente, null)
    assert.match(ruc.error ?? '', /^Falta el nombre o razón social/)
    assert.match(ruc.error ?? '', /borrá el RUC/)
    assert.match(clienteDelCobro({ tipo: 'ci', documento: '1234567', nombre: '' }).error ?? '', /borrá la cédula/)
})

test('U-CLI-03: un nombre de menos de 4 letras (mínimo de SIFEN) no pasa', () => {
    const r = clienteDelCobro({ tipo: 'ci', documento: '1234567', nombre: 'Ana' })
    assert.equal(r.cliente, null)
    assert.match(r.error ?? '', /al menos 4/)
})

test('U-CLI-04: un nombre sin documento dice qué falta', () => {
    assert.match(clienteDelCobro({ tipo: 'ci', documento: '', nombre: 'Ana Benítez' }).error ?? '', /^Falta el número de cédula/)
    assert.match(clienteDelCobro({ tipo: 'ruc', documento: '', nombre: 'Comercial SA' }).error ?? '', /^Falta el RUC/)
})

test('U-CLI-05: con los dos datos va al pedido, sin los puntos ni los espacios del documento', () => {
    assert.deepEqual(clienteDelCobro({ tipo: 'ruc', documento: ' 80.012.345-6 ', nombre: ' Comercial SA ' }), {
        cliente: { ruc: '80012345-6', nombre: 'Comercial SA' }, error: null,
    })
    assert.deepEqual(clienteDelCobro({ tipo: 'ci', documento: '1.234.567', nombre: 'Ana Benítez' }), {
        cliente: { documento: '1234567', documentoTipo: 1, nombre: 'Ana Benítez' }, error: null,
    })
})
