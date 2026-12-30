import { test } from 'node:test'
import assert from 'node:assert/strict'
import { readFileSync, writeFileSync } from 'node:fs'
import { liquidar } from './impuestos.ts'
import type { ConfigTicket } from './plantillas.ts'
import { AMBIENTE_DE_PRUEBA, LEYENDA_KUDE, SIN_VALOR_FISCAL, renglonesTicket } from './ticket.ts'
import type { DatosTicket, Renglon } from './ticket.ts'

const config: ConfigTicket = {
    anchoPapel: 80, encabezado: [], mensajeFinal: [], mostrarLogo: true, mostrarCajero: true, mostrarCliente: true,
    mostrarFechaHora: true, mostrarCantidadArticulos: true, mostrarLoteVencimiento: true, mostrarPrincipioActivo: true,
    mostrarCondicionVenta: true, mostrarAvisoCadenaFrio: true, leyendaControlados: 'Dispensado bajo receta archivada', copias: 1,
}

const iva10 = { ivaTipo: 1, ivaTasa: 10, ivaBase: 100 }

function venta(extra: Partial<DatosTicket> = {}): DatosTicket {
    const items = [
        { cantidad: 2, descripcion: 'Paracetamol 500 mg', presentacion: 'Blíster x 10', total: 19000, lote: 'PA-2029', vencimiento: '2029-12-31', principios: 'Paracetamol 500 mg', condicionVenta: 'venta_libre' as const, esControlado: false, requiereCadenaFrio: false, recetaNumero: null },
        { cantidad: 1, descripcion: 'Alcohol 70 % 250 ml', presentacion: 'Frasco 250 ml', total: 8500, lote: null, vencimiento: null, principios: null, condicionVenta: 'venta_libre' as const, esControlado: false, requiereCadenaFrio: false, recetaNumero: null },
    ]
    return {
        ventaId: 123,
        fecha: '2026-12-20T14:05:00.000Z',
        cajero: 'Cajero Uno',
        cliente: null,
        emisor: {
            ruc: '80069563-1', razonSocial: 'EMPRESA DE PRUEBA S.A.', nombreFantasia: 'FARMACIA DE PRUEBA',
            establecimiento: { codigo: '001', direccion: 'Avda. de Prueba 123', ciudad: 'ASUNCION (DISTRITO)', telefono: '0981000000', email: null },
            punto: '001', timbrado: { numero: '80069563', fechaInicio: '2026-01-01', fechaFin: null }, ambiente: 'test',
        },
        logoSha256: null,
        items,
        descuentoTotal: 0,
        total: 27500,
        liquidacion: liquidar(items.map((i) => ({ cantidad: i.cantidad, precioUnit: i.total / i.cantidad, total: i.total, ...iva10 }))),
        pagos: [{ tipo: 'efectivo', monto: 27500, entregado: 30000, vuelto: 2500 }],
        ...extra,
    }
}

const textos = (rs: Renglon[]) => rs.map((r) => (r.t === 'texto' ? r.texto : r.t === 'par' ? `${r.izq} | ${r.der}` : `<${r.t}>`))

test('U-TCK-06: una venta anulada lo dice arriba de todo y al pie; una con la anulación en trámite, también', () => {
    const limpio = textos(renglonesTicket(venta(), config))
    assert.ok(!limpio.some((x) => /anula/i.test(x)))
    const anulada = renglonesTicket(venta({ anulacion: { estado: 'anulada', fecha: '2026-12-29T17:30:00.000Z' } }), config)
    const t = textos(anulada)
    assert.deepEqual(t.slice(0, 2), ['*** ANULADA ***', 'Venta anulada el 29/12/2026 14:30: este comprobante no tiene validez'])
    assert.deepEqual(anulada[0], { t: 'texto', texto: '*** ANULADA ***', alinear: 'centro', negrita: true, grande: true })
    assert.equal(t.filter((x) => x === '*** ANULADA ***').length, 2)
    assert.equal(t.at(-1), '<corte>')
    // Lo demás no cambia: es una copia de la venta.
    assert.deepEqual(t.filter((x) => !/anula/i.test(x)), limpio)
    assert.deepEqual(textos(renglonesTicket(venta({ anulacion: { estado: 'anulacion_pendiente', fecha: null } }), config)).slice(0, 2), ['*** ANULACIÓN EN TRÁMITE ***', 'La anulación de esta venta espera la respuesta de SIFEN'])
})

test('U-TCK-01: venta interna de referencia = golden', () => {
    const archivo = new URL('./fixtures/ticket-interno.json', import.meta.url)
    const r = renglonesTicket(venta(), config)
    if (process.env['ACTUALIZAR_GOLDEN'] === '1') writeFileSync(archivo, `${JSON.stringify(r, null, 2)}\n`)
    assert.deepEqual(r, JSON.parse(readFileSync(archivo, 'utf8')))
    const t = textos(r)
    assert.ok(t.includes('COMPROBANTE INTERNO N° 0000123'))
    assert.ok(t.includes(SIN_VALOR_FISCAL))
    assert.ok(!t.some((x) => x.startsWith('Timbrado')))
})

test('U-TCK-02: con factura, cliente y fecha aunque estén apagados; QR, CDC y leyendas', () => {
    const r = renglonesTicket(venta({ documento: { numero: '001-001-0000045', cdc: '0'.repeat(44), qr: 'https://ekuatia.set.gov.py/consultas/qr?nVersion=150&Id=0' } }),
        { ...config, mostrarCliente: false, mostrarFechaHora: false })
    const t = textos(r)
    assert.ok(t.includes('Factura electrónica 001-001-0000045'))
    assert.ok(t.some((x) => x.startsWith('Fecha: 20/12/2026 11:05')))
    assert.ok(t.includes('Cliente: Sin nombre'))
    assert.ok(t.some((x) => x.startsWith('Timbrado: 80069563 · Vig: 01/01/2026')))
    assert.ok(r.some((x) => x.t === 'qr'))
    assert.ok(t.includes(`CDC: ${'0'.repeat(44)}`))
    assert.ok(t.includes(LEYENDA_KUDE))
    assert.ok(!t.includes(SIN_VALOR_FISCAL))
})

test('U-TCK-03: interruptores apagados; encabezado y pie propios', () => {
    const r = renglonesTicket(venta({ logoSha256: 'a'.repeat(64) }), {
        ...config, mostrarCajero: false, mostrarLoteVencimiento: false, mostrarPrincipioActivo: false, mostrarCantidadArticulos: false,
        mostrarCliente: false, mostrarFechaHora: false, mostrarLogo: false, encabezado: ['Abierto 24 horas'], mensajeFinal: ['Vuelva pronto'],
    })
    const t = textos(r)
    assert.ok(!t.some((x) => x.startsWith('Cajero') || x.includes('Lote') || x.startsWith('Cantidad de artículos') || x.startsWith('Cliente') || x.startsWith('Fecha')))
    assert.ok(!t.some((x) => x.trim() === 'Paracetamol 500 mg'))
    assert.ok(!r.some((x) => x.t === 'logo'))
    assert.ok(t.includes('Abierto 24 horas'))
    assert.ok(t.includes('Vuelva pronto'))
    assert.ok(!t.includes('¡Gracias por su compra!'))
})

test('U-TCK-04: controlado → leyenda y N° de receta, sin datos del paciente', () => {
    const base = venta()
    const d = venta({
        items: [...base.items, { cantidad: 10, descripcion: 'Clonazepam 2 mg', presentacion: 'Comprimido', total: 16000, lote: 'CZ-2028', vencimiento: '2028-03-31', principios: 'Clonazepam 2 mg', condicionVenta: 'controlado_psicotropico', esControlado: true, requiereCadenaFrio: false, recetaNumero: 'R-000777' }],
    })
    const json = JSON.stringify(renglonesTicket(d, config))
    const t = textos(renglonesTicket(d, config))
    assert.ok(t.includes('Dispensado bajo receta archivada'))
    assert.ok(t.includes('  Receta N° R-000777'))
    assert.ok(t.includes('  Psicotrópico · receta archivada'))
    assert.ok(!/paciente|cédula|domicilio|m[eé]dico/i.test(json))
    const sinControlado = textos(renglonesTicket(venta(), config))
    assert.ok(!sinControlado.includes('Dispensado bajo receta archivada'))
})

test('U-TCK-07: una factura del ambiente de prueba lo aclara y manda a consultar al sitio de prueba; una de producción, no', () => {
    const real = 'https://ekuatia.set.gov.py/consultas'
    const factura = (ambiente: 'test' | 'prod', sitio: string | null) => renglonesTicket(venta({
        emisor: { ...venta().emisor, ambiente },
        documento: { numero: '001-001-0000045', cdc: '0'.repeat(44), qr: sitio && `${sitio}/qr?nVersion=150&Id=0` },
    }), config)
    const consulta = (rs: Renglon[]) => textos(rs).filter((x) => x.startsWith('https://'))
    const aclara = (rs: Renglon[]) => rs.filter((r) => r.t === 'texto' && r.texto === AMBIENTE_DE_PRUEBA)

    const prueba = factura('test', `${real}-test`)
    assert.match(AMBIENTE_DE_PRUEBA, /prueba.*sin valor comercial ni fiscal/)
    assert.deepEqual(aclara(prueba), [{ t: 'texto', texto: AMBIENTE_DE_PRUEBA, alinear: 'centro', negrita: true }])
    assert.deepEqual(consulta(prueba), [`${real}-test`])

    const produccion = factura('prod', real)
    assert.deepEqual(aclara(produccion), [])
    assert.deepEqual(consulta(produccion), [real])

    // Sin el QR (todavía no se firmó) la dirección sale del ambiente.
    assert.deepEqual(consulta(factura('test', null)), [`${real}-test`])
    assert.deepEqual(consulta(factura('prod', null)), [real])
    // El comprobante interno ya dice que no es una factura.
    assert.deepEqual(aclara(renglonesTicket(venta(), config)), [])
})

test('U-TCK-05: descuento (precio de lista o manual) → precio y descuento por ítem, subtotal y descuento total', () => {
    const base = venta()
    const items = [{ ...base.items[0], precioUnitario: 11000, descuento: 1500 }, base.items[1]]
    const t = textos(renglonesTicket(venta({ items, descuentoTotal: 3000 }), config))
    const i = t.indexOf('2× Paracetamol 500 mg (Blíster x 10) | Gs. 19.000')
    assert.equal(t[i + 1], '  Precio Gs. 11.000 - Desc. Gs. 1.500 c/u')
    assert.ok(!t.some((x) => x.includes('Gs. 8.500 - Desc.')))
    const s = t.indexOf('Subtotal | Gs. 30.500')
    assert.deepEqual(t.slice(s, s + 3), ['Subtotal | Gs. 30.500', 'Descuento | -Gs. 3.000', 'TOTAL | Gs. 27.500'])
    // Sin descuento no hay subtotal.
    assert.ok(!textos(renglonesTicket(base, config)).some((x) => x.startsWith('Subtotal')))
})

test('U-TCK-08: el redondeo a favor del cliente explica por qué el total no es la suma de los productos', () => {
    const totales = (extra: Partial<DatosTicket>) => {
        const t = textos(renglonesTicket(venta(extra), config))
        return t.slice(t.indexOf('Cantidad de artículos: 3') + 2, t.findIndex((x) => x.startsWith('TOTAL | ')) + 1)
    }
    assert.deepEqual(totales({ total: 27450, redondeo: 30 }), ['Subtotal | Gs. 27.480', 'Redondeo | -Gs. 30', 'TOTAL | Gs. 27.450'])
    assert.deepEqual(totales({ total: 27450, redondeo: 30, descuentoTotal: 3000 }), ['Subtotal | Gs. 30.480', 'Descuento | -Gs. 3.000', 'Redondeo | -Gs. 30', 'TOTAL | Gs. 27.450'])
    assert.deepEqual(totales({ redondeo: 0 }), ['TOTAL | Gs. 27.500'])
})
