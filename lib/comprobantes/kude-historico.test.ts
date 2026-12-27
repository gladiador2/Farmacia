import { after, before, test } from 'node:test'
import assert from 'node:assert/strict'
import { createHash } from 'node:crypto'
import fs from 'node:fs/promises'
import path from 'node:path'
import zlib from 'node:zlib'
import { consultar, enTransaccion } from '../pos/db.ts'
import { crearUsuarioConRol } from '../pos/pruebas/fixtures.ts'
import { DIR_CACHE } from '../sifen/config/paths.ts'
import { detenerCola } from '../sifen/nucleo/cola.ts'
import { emitirFacturaEnTransaccion } from '../sifen/pos-puente.ts'
import { obtenerDocumento } from '../sifen/repositorios/documentos.ts'
import { pool } from '../pos/db.ts'
import { configurarSifenPrueba } from '../sifen/pruebas/configurar.ts'
import { generarKudeHistorico, rutaDelLogoHistorico } from './kude-historico.ts'

// 1×1 PNG válido y otro distinto: el KuDE histórico usa el logo por sha, no el actual.
function pngDe(r: number, g: number, b: number): Buffer {
    const trozo = (tipo: string, datos: Buffer) => {
        const largo = Buffer.alloc(4)
        largo.writeUInt32BE(datos.length)
        const cuerpo = Buffer.concat([Buffer.from(tipo, 'latin1'), datos])
        const crc = Buffer.alloc(4)
        crc.writeUInt32BE(zlib.crc32(cuerpo))
        return Buffer.concat([largo, cuerpo, crc])
    }
    const ihdr = Buffer.from([0, 0, 0, 1, 0, 0, 0, 1, 8, 2, 0, 0, 0])
    return Buffer.concat([
        Buffer.from('89504e470d0a1a0a', 'hex'), trozo('IHDR', ihdr), trozo('IDAT', zlib.deflateSync(Buffer.from([0, r, g, b]))), trozo('IEND', Buffer.alloc(0)),
    ])
}
const PNG_A = pngDe(200, 30, 30)
const sha = (b: Buffer) => createHash('sha256').update(b).digest('hex')

let xml = ''

before(async () => {
    const admin = await crearUsuarioConRol('administrador')
    await configurarSifenPrueba(admin.id)
    const r = await enTransaccion((c) => emitirFacturaEnTransaccion(c, {
        referencia: `V-KUDE-${Date.now()}`,
        items: [{ codigo: 'PARA-500-UN', descripcion: 'Paracetamol 500 mg', cantidad: 1, precioUnitario: 1000, iva: 10, lote: 'PA-1', vencimiento: '2028-01-31' }],
    }, { usuarioId: admin.id, tokenId: null }))
    xml = (await obtenerDocumento(pool, r.documentoId))?.xmlFirmado ?? ''
    await consultar('INSERT INTO pos.logos_historial (sha256, tipo_mime, contenido) VALUES ($1, $2, $3) ON CONFLICT DO NOTHING', [sha(PNG_A), 'image/png', PNG_A])
})

after(async () => { await detenerCola(1000) })

test('KuDE histórico: elige el logo archivado por sha y genera un PDF no vacío', async () => {
    assert.ok(xml.includes('<rDE'), 'no hay XML firmado')
    const ruta = await rutaDelLogoHistorico(sha(PNG_A))
    assert.equal(ruta, path.join(DIR_CACHE, `logo-${sha(PNG_A)}.png`))
    assert.ok((await fs.readFile(ruta ?? '')).equals(PNG_A))
    assert.equal(await rutaDelLogoHistorico('f'.repeat(64)), null)
    for (const formato of ['A4', 'Ticket'] as const) {
        const pdf = await generarKudeHistorico(xml, formato, sha(PNG_A))
        assert.ok(pdf.length > 1000, `${formato}: PDF vacío`)
        assert.equal(pdf.subarray(0, 5).toString('latin1'), '%PDF-')
    }
    const sinLogo = await generarKudeHistorico(xml, 'A4', null)
    assert.equal(sinLogo.subarray(0, 5).toString('latin1'), '%PDF-')
})
