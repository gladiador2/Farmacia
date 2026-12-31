import { test } from 'node:test'
import assert from 'node:assert/strict'
import { esquemaDocumentoMinimo } from '../sifen/domain/esquemas.ts'
import { ventaADocumentoMinimo } from './documento-sifen.ts'
import type { ItemParaDocumento } from './documento-sifen.ts'
import { jsonCanonico } from '../pos/idempotencia.ts'
import { validarPedido } from './esquemas.ts'

function item(extra: Partial<ItemParaDocumento> = {}): ItemParaDocumento {
    return {
        codigoItem: 'PARA-CJ20', descripcion: 'Paracetamol 500 mg', presentacionNombre: 'Caja x 20', cantidad: 2, precioUnitario: 20000, descuento: 0,
        ivaTipo: 1, ivaTasa: 10, ivaBase: 100, unidadMedidaSifen: 77, numeroLote: 'PA-123', vencimiento: '2027-12-31', loteGenerico: false, ...extra,
    }
}

test('U-DOC-01: código por presentación, lote y vencimiento solo en lotes reales, ivaTipo/ivaBase y pagos aplicados', () => {
    const doc = ventaADocumentoMinimo({
        referencia: 'V-15',
        emision: null,
        cliente: null,
        items: [
            item(),
            item({ codigoItem: 'ALG-UN', descripcion: 'Algodón', presentacionNombre: 'Unidad', cantidad: 1, precioUnitario: 5000, ivaTipo: 3, ivaTasa: 0, ivaBase: 0, numeroLote: 'S/L', vencimiento: null, loteGenerico: true }),
            item({ codigoItem: 'MIX-BL10', ivaTipo: 4, ivaTasa: 5, ivaBase: 30, descuento: 1000, presentacionNombre: 'Blíster x 10', precioUnitario: 10000, cantidad: 1 }),
        ],
        pagos: [
            { tipo: 'efectivo', monto: 50000 },
            { tipo: 'tarjeta_debito', monto: 4000, tarjeta: { ultimosDigitos: '1234' } },
            { tipo: 'otro', monto: 4000, descripcion: 'Vale de canje' },
        ],
    })
    assert.deepEqual(doc.items[0], {
        codigo: 'PARA-CJ20', descripcion: 'Paracetamol 500 mg Caja x 20', cantidad: 2, precioUnitario: 20000, iva: 10, ivaTipo: 1, unidadMedida: 77,
        lote: 'PA-123', vencimiento: '2027-12-31',
    })
    assert.equal(doc.items[1].lote, undefined)
    assert.equal(doc.items[1].vencimiento, undefined)
    assert.deepEqual([doc.items[1].iva, doc.items[1].ivaTipo, doc.items[1].ivaBase], [0, 3, undefined])
    assert.deepEqual([doc.items[2].iva, doc.items[2].ivaTipo, doc.items[2].ivaBase, doc.items[2].descuento], [5, 4, 30, 1000])
    assert.equal(doc.cliente, undefined)
    assert.deepEqual(doc.pagos, [
        { tipo: 'efectivo', monto: 50000 },
        { tipo: 'tarjeta_debito', monto: 4000, tarjeta: { ultimosDigitos: '1234' } },
        { tipo: 'otro', monto: 4000, descripcion: 'Vale de canje' },
    ])
    // El motor lo acepta tal cual.
    const r = esquemaDocumentoMinimo.safeParse(doc)
    assert.ok(r.success, JSON.stringify(r.error?.issues))

    const nominado = ventaADocumentoMinimo({ referencia: 'V-16', emision: null, cliente: { ruc: '80069563-1', nombre: 'Cliente SA' }, items: [item()], pagos: [{ tipo: 'efectivo', monto: 40000 }] })
    assert.deepEqual(nominado.cliente, { ruc: '80069563-1', nombre: 'Cliente SA' })
})

test('I-SUC-41: sin establecimiento propio, el documento no dice con cuál; con uno, lleva el suyo', () => {
    const venta = { referencia: 'V-17', cliente: null, items: [item()], pagos: [{ tipo: 'efectivo', monto: 40000 }] }
    const deUnaSola = ventaADocumentoMinimo({ ...venta, emision: null })
    assert.deepEqual(['establecimiento' in deUnaSola, 'punto' in deUnaSola], [false, false])
    const deNorte = ventaADocumentoMinimo({ ...venta, emision: { establecimiento: '002', punto: '003' } })
    assert.deepEqual(deNorte, { ...deUnaSola, establecimiento: '002', punto: '003' })
    assert.ok(esquemaDocumentoMinimo.safeParse(deNorte).success)
})

test('esquemas: pedido válido, receta inexistente, pago efectivo y JSON canónico', () => {
    const base = {
        idempotencia: '0b0b8f1e-8a4f-4b51-9c43-5d5ef3c0f001',
        items: [{ presentacionId: 1, cantidad: 2, loteId: 3, recetaRef: 'r1' }],
        recetas: [{ ref: 'r1', tipo: 'simple', numero: '12', fechaEmision: '2026-06-01', prescriptor: { nombre: 'Dr. Uno' }, retenida: false }],
        pagos: [{ tipo: 'efectivo', monto: 1000, entregado: 5000 }],
    }
    assert.equal(validarPedido(base).items.length, 1)
    assert.throws(() => validarPedido({ ...base, items: [{ presentacionId: 1, cantidad: 1, loteId: 3, recetaRef: 'r9' }] }), /no está en el pedido/)
    assert.throws(() => validarPedido({ ...base, pagos: [{ tipo: 'efectivo', monto: 1000, entregado: 500 }] }), /no cubre/)
    assert.throws(() => validarPedido({ ...base, pagos: [{ tipo: 'tarjeta_credito', monto: 1000, entregado: 1000 }] }), /solo va con efectivo/)
    assert.throws(() => validarPedido({ ...base, items: [] }), /no tiene ítems/)
    assert.throws(() => validarPedido({ ...base, precio: 1 }))
    assert.equal(jsonCanonico({ b: 1, a: [{ d: 2, c: undefined }] }), '{"a":[{"d":2}],"b":1}')
})
