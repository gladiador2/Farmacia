// El KuDE impreso: nada encimado, nada cortado, varias hojas y la marca de una venta anulada. Se lee el PDF ya hecho.
import { after, before, test } from 'node:test'
import assert from 'node:assert/strict'
import fs from 'node:fs/promises'
import os from 'node:os'
import path from 'node:path'
import zlib from 'node:zlib'
import { generateKuDE } from '../sifen/kude/kudeGenerador.ts'
import { encimados, paginasDePdf, salidosDeSuCelda, textoDePagina } from '../pos/pruebas/textos-pdf.ts'
import type { PaginaPdf } from '../pos/pruebas/textos-pdf.ts'

const generar = generateKuDE as (xml: string, salida: string, logo: string | null, formato: 'A4' | 'Ticket', marca?: string | null) => Promise<string>

let carpeta = ''
let logo = ''
before(async () => {
    carpeta = await fs.mkdtemp(path.join(os.tmpdir(), 'kude-'))
    logo = path.join(carpeta, 'logo.png')
    const trozo = (tipo: string, datos: Buffer) => {
        const cuerpo = Buffer.concat([Buffer.from(tipo, 'latin1'), datos])
        const n = Buffer.alloc(8)
        n.writeUInt32BE(datos.length, 0)
        n.writeUInt32BE(zlib.crc32(cuerpo), 4)
        return Buffer.concat([n.subarray(0, 4), cuerpo, n.subarray(4)])
    }
    await fs.writeFile(logo, Buffer.concat([
        Buffer.from('89504e470d0a1a0a', 'hex'), trozo('IHDR', Buffer.from([0, 0, 0, 1, 0, 0, 0, 1, 8, 2, 0, 0, 0])),
        trozo('IDAT', zlib.deflateSync(Buffer.from([0, 20, 120, 80]))), trozo('IEND', Buffer.alloc(0)),
    ]))
})
after(async () => { await fs.rm(carpeta, { recursive: true, force: true }) })

interface Item { codigo: string; descripcion: string; cantidad: number; precio: number; descuento?: number; iva: 0 | 5 | 10; unidad?: string }
interface Datos { tipo?: 1 | 5; emisor?: string; direccion?: string; actividades?: string[]; cliente?: string; direccionCliente?: string; items: Item[] }

const CDC = '01800123451001001000012322026122915123456789'
const CDC_ASOCIADO = '01800123451001001000004522026122815123456783'

function xmlDe(d: Datos): string {
    const total = (i: Item) => (i.precio - (i.descuento ?? 0)) * i.cantidad
    const suma = (iva: number) => d.items.filter((i) => i.iva === iva).reduce((s, i) => s + total(i), 0)
    const iva5 = Math.round(suma(5) / 21)
    const iva10 = Math.round(suma(10) / 11)
    return `<rDE xmlns="http://ekuatia.set.gov.py/sifen/xsd"><DE Id="${CDC}"><gOpeDE><iTipEmi>1</iTipEmi></gOpeDE>
<gTimb><iTiDE>${d.tipo ?? 1}</iTiDE><dNumTim>12345678</dNumTim><dEst>001</dEst><dPunExp>001</dPunExp><dNumDoc>0000123</dNumDoc><dFeIniT>2026-01-01</dFeIniT></gTimb>
<gDatGralOpe><dFeEmiDE>2026-12-29T14:30:00</dFeEmiDE><gOpeCom><dDesTipTra>Venta de mercadería</dDesTipTra><dDesMoneOpe>Guarani</dDesMoneOpe></gOpeCom>
<gEmis><dRucEm>80012345</dRucEm><dDVEmi>1</dDVEmi><dNomEmi>${d.emisor ?? 'FARMACIA DEL CENTRO'}</dNomEmi><dDirEmi>${d.direccion ?? 'Palma 123'}</dDirEmi><dDesCiuEmi>ASUNCION (DISTRITO)</dDesCiuEmi><dTelEmi>021 444 555</dTelEmi><dEmailE>facturacion@farmacia.example</dEmailE>
${(d.actividades ?? ['Comercio al por menor de productos farmacéuticos']).map((a, i) => `<gActEco><cActEco>4772${i}</cActEco><dDesActEco>${a}</dDesActEco></gActEco>`).join('')}</gEmis>
<gDatRec><dRucRec>80098765</dRucRec><dDVRec>4</dDVRec><dNomRec>${d.cliente ?? 'Ana Benítez'}</dNomRec><dDirRec>${d.direccionCliente ?? ''}</dDirRec><dTelRec>0981 555 444</dTelRec><dEmailRec>ana@correo.example</dEmailRec></gDatRec></gDatGralOpe>
<gDtipDE>${d.tipo === 5 ? '<gCamNCDE><iMotEmi>2</iMotEmi><dDesMotEmi>Devolución</dDesMotEmi></gCamNCDE>' : '<gCamCond><iCondOpe>1</iCondOpe><dDCondOpe>Contado</dDCondOpe></gCamCond>'}
${d.items.map((i) => `<gCamItem><dCodInt>${i.codigo}</dCodInt><dDesProSer>${i.descripcion}</dDesProSer><dDesUniMed>${i.unidad ?? 'UNI'}</dDesUniMed><dCantProSer>${i.cantidad}</dCantProSer>
<gValorItem><dPUniProSer>${i.precio}</dPUniProSer><gValorRestaItem><dDescItem>${i.descuento ?? 0}</dDescItem><dTotOpeItem>${total(i)}</dTotOpeItem></gValorRestaItem></gValorItem><gCamIVA><dTasaIVA>${i.iva}</dTasaIVA></gCamIVA></gCamItem>`).join('')}</gDtipDE>
<gTotSub><dSubExe>${suma(0)}</dSubExe><dSub5>${suma(5)}</dSub5><dSub10>${suma(10)}</dSub10><dTotGralOpe>${suma(0) + suma(5) + suma(10)}</dTotGralOpe><dIVA5>${iva5}</dIVA5><dIVA10>${iva10}</dIVA10><dTotIVA>${iva5 + iva10}</dTotIVA></gTotSub>
${d.tipo === 5 ? `<gCamDEAsoc><dCdCDERef>${CDC_ASOCIADO}</dCdCDERef><dDesTipDocAso>Electrónico</dDesTipDocAso></gCamDEAsoc>` : ''}</DE>
<gCamFuFD><dCarQR>https://ekuatia.set.gov.py/consultas/qr?nVersion=150&amp;Id=${CDC}</dCarQR></gCamFuFD></rDE>`
}

async function kude(d: Datos, formato: 'A4' | 'Ticket' = 'A4', opciones: { logo?: boolean; marca?: string } = {}): Promise<PaginaPdf[]> {
    const salida = path.join(carpeta, `${Math.random().toString(36).slice(2)}.pdf`)
    await generar(xmlDe(d), salida, opciones.logo ? logo : null, formato, opciones.marca)
    return paginasDePdf(await fs.readFile(salida))
}

function prolijo(paginas: PaginaPdf[]) {
    paginas.forEach((p, i) => {
        assert.deepEqual(encimados(p), [], `página ${i + 1}: textos encimados`)
        assert.deepEqual(salidosDeSuCelda(p), [], `página ${i + 1}: textos fuera de su celda`)
    })
}

const COMUN: Item = { codigo: 'PARA-500-UN', descripcion: 'Paracetamol 500 mg', cantidad: 2, precio: 1000, iva: 5 }
const LARGO: Item = {
    codigo: 'AMOXCLAV-875-125-COMP-REC-X14', unidad: 'UNI', cantidad: 12, precio: 12500000, descuento: 1250000, iva: 10,
    descripcion: 'Amoxicilina 875 mg + Ácido clavulánico 125 mg comprimidos recubiertos, caja por 14 unidades - Lote AMX-2027-000451 Vto. 30/09/2027',
}
const LARGOS: Datos = {
    emisor: 'FARMACIA Y PERFUMERÍA SANTA ROSA DE LIMA SOCIEDAD ANÓNIMA COMERCIAL E INDUSTRIAL',
    direccion: 'Avda. Mariscal Francisco Solano López 3794 casi Capitán Nudelmann, Edificio Mirador, planta baja, local 4',
    actividades: ['Comercio al por menor de productos farmacéuticos, medicinales, cosméticos y artículos de tocador en comercios especializados', 'Comercio al por mayor de productos farmacéuticos y veterinarios', 'Actividades de laboratorios de análisis clínicos'],
    cliente: 'COOPERATIVA MULTIACTIVA DE AHORRO, CRÉDITO, PRODUCCIÓN Y SERVICIOS SAN CRISTÓBAL LIMITADA',
    direccionCliente: 'Ruta Transchaco km 17,5 e/ Avda. Mcal. Estigarribia y Tte. Rojas Silva, Mariano Roque Alonso',
    items: [LARGO, COMUN, { ...LARGO, iva: 5 }, { ...LARGO, iva: 0 }, COMUN],
}

test('U-KUD-01: con datos comunes entra en una hoja, sin textos encimados ni fuera de su celda', async () => {
    for (const conLogo of [false, true]) {
        const paginas = await kude({ items: [COMUN] }, 'A4', { logo: conLogo })
        assert.equal(paginas.length, 1)
        prolijo(paginas)
        const t = textoDePagina(paginas[0])
        for (const x of ['KuDE de Factura Electrónica', 'FARMACIA DEL CENTRO', 'Unidad de', 'medida', 'Paracetamol 500 mg', '001-001-0000123', 'Página 1 de 1']) assert.ok(t.includes(x), `falta «${x}»`)
    }
})

test('U-KUD-02: nombres, direcciones, códigos y descripciones largos salen enteros y sin pisar a los de al lado', async () => {
    for (const conLogo of [false, true]) {
        const paginas = await kude(LARGOS, 'A4', { logo: conLogo })
        assert.equal(paginas.length, 1)
        prolijo(paginas)
        const t = textoDePagina(paginas[0])
        for (const x of [LARGOS.emisor, LARGOS.direccion, ...(LARGOS.actividades ?? []), LARGOS.cliente, LARGOS.direccionCliente, LARGO.codigo, LARGO.descripcion, '12.500.000', '135.000.000']) {
            assert.ok(t.includes(String(x)), `falta o está cortado «${x}» en: ${t}`)
        }
    }
})

test('U-KUD-03: el título de la nota de crédito no pisa el número, y el documento asociado sale entero', async () => {
    const paginas = await kude({ tipo: 5, items: [COMUN] })
    prolijo(paginas)
    const t = textoDePagina(paginas[0])
    for (const x of ['NOTA DE CRÉDITO ELECTRÓNICA', '001-001-0000123', CDC_ASOCIADO, 'Devolución']) assert.ok(t.includes(x), `falta «${x}»`)
})

test('U-KUD-04: con más productos de los que entran sigue en otra hoja, con encabezado, y los totales van una sola vez', async () => {
    for (const n of [19, 23, 24, 25, 40, 90]) {
        const items = Array.from({ length: n }, (_, i): Item => ({ ...COMUN, codigo: `COD-${String(i + 1).padStart(3, '0')}` }))
        const paginas = await kude({ items })
        prolijo(paginas)
        const textos = paginas.map(textoDePagina)
        const todo = textos.join(' ')
        for (const i of items) assert.equal(todo.split(i.codigo).length - 1, 1, `${n} productos: ${i.codigo} no sale una vez`)
        for (const x of ['TOTAL DE LA OPERACIÓN:', 'LIQUIDACIÓN IVA:', 'CDC: ']) assert.equal(todo.split(x).length - 1, 1, `${n} productos: «${x}» no sale una vez`)
        textos.forEach((t, i) => {
            assert.ok(t.includes(`Página ${i + 1} de ${paginas.length}`), `${n} productos: falta el número en la hoja ${i + 1}`)
            assert.ok(t.includes('001-001-0000123') && t.includes('Descripción') && t.includes('COD-'), `${n} productos: la hoja ${i + 1} sale sin encabezado o sin productos`)
        })
        assert.ok(textos[textos.length - 1].includes('TOTAL DE LA OPERACIÓN:'))
    }
})

test('U-KUD-05: en formato ticket tampoco se enciman', async () => {
    const paginas = await kude(LARGOS, 'Ticket')
    assert.equal(paginas.length, 1)
    prolijo(paginas)
    assert.ok(textoDePagina(paginas[0]).includes(CDC.match(/.{4}/g)?.join(' ') ?? ''))
})

test('U-KUD-06: el KuDE de una venta anulada lo dice en cada hoja; el de una venta que vale, no', async () => {
    const items = Array.from({ length: 40 }, () => COMUN)
    for (const formato of ['A4', 'Ticket'] as const) {
        assert.ok(!(await kude({ items }, formato)).map(textoDePagina).join(' ').includes('ANULA'))
        const paginas = await kude({ items }, formato, { marca: 'ANULADA' })
        prolijo(paginas)
        for (const p of paginas) {
            assert.ok(p.textos.some((t) => !t.inclinado && t.texto.includes('ANULADA') && t.arriba < 60), `${formato}: falta el aviso arriba`)
            if (formato === 'A4') assert.ok(p.textos.some((t) => t.inclinado && t.texto === 'ANULADA' && t.tamano > 60), 'falta la marca de agua')
        }
    }
    prolijo(await kude({ items: [COMUN] }, 'A4', { marca: 'ANULACIÓN EN TRÁMITE' }))
})
