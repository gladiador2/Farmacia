// I-NEG-01: nombre, RUC y logo de la farmacia para las pantallas (también para quien no ve la factura electrónica).
import { test } from 'node:test'
import assert from 'node:assert/strict'
import { createHash } from 'node:crypto'
import { configurarSifenPrueba } from '../sifen/pruebas/configurar.ts'
import { pool } from './db.ts'
import { datosDelNegocio } from './negocio.ts'
import { crearUsuarioConRol } from './pruebas/fixtures.ts'

test('I-NEG-01: nombre de fantasía o razón social, RUC con dígito verificador y logo', async () => {
    const admin = await crearUsuarioConRol('administrador')
    await configurarSifenPrueba(admin.id)
    const c = await pool.connect()
    try {
        await c.query('BEGIN')
        await c.query("DELETE FROM sifen.archivos WHERE nombre = 'logo'")
        const { rows: [e] } = await c.query<{ ruc: string; dv: number }>('SELECT e.ruc, e.dv FROM sifen.emisor e')
        const datos = { nombre: 'FARMACIA DE PRUEBA', nombreFantasia: 'FARMACIA DE PRUEBA', razonSocial: 'EMPRESA DE PRUEBA S.A.', ruc: `${e?.ruc}-${e?.dv}`, logoSha256: null }
        assert.deepEqual({ ...(await datosDelNegocio(c)) }, datos)

        const png = Buffer.from('89504e470d0a1a0a', 'hex')
        const sha = createHash('sha256').update(png).digest('hex')
        await c.query("INSERT INTO sifen.archivos (nombre, tipo_mime, contenido, sha256) VALUES ('logo', 'image/png', $1, $2)", [png, sha])
        await c.query('UPDATE sifen.emisor SET nombre_fantasia = NULL')
        assert.deepEqual({ ...(await datosDelNegocio(c)) }, { ...datos, nombre: 'EMPRESA DE PRUEBA S.A.', nombreFantasia: null, logoSha256: sha })
    } finally {
        await c.query('ROLLBACK')
        c.release()
    }
})
