import { test } from 'node:test'
import assert from 'node:assert/strict'
import { createHash } from 'node:crypto'
import { consultar, pool } from '../pos/db.ts'
import { crearUsuarioConRol } from '../pos/pruebas/fixtures.ts'
import { archivarLogoActual, guardarPlantilla, logoArchivado, plantillaVigente, validarConfigTicket, versionesPlantilla } from './plantillas.ts'
import type { ConfigTicket } from './plantillas.ts'

const base: ConfigTicket = {
    anchoPapel: 80, encabezado: ['Tel. 021 000 000'], mensajeFinal: [], mostrarLogo: true, mostrarCajero: true, mostrarCliente: true,
    mostrarFechaHora: true, mostrarCantidadArticulos: true, mostrarLoteVencimiento: true, mostrarPrincipioActivo: false,
    mostrarCondicionVenta: true, mostrarAvisoCadenaFrio: true, leyendaControlados: null, copias: 1,
}

test('validarConfigTicket: normaliza y rechaza en español', () => {
    const ok = validarConfigTicket({ ...base, encabezado: ['  Horario 7 a 22  ', ''], leyendaControlados: '' })
    assert.ok(ok.ok)
    if (ok.ok) {
        assert.deepEqual(ok.datos.encabezado, ['Horario 7 a 22'])
        assert.equal(ok.datos.leyendaControlados, null)
    }
    const largo = validarConfigTicket({ ...base, encabezado: ['x'.repeat(43)] })
    assert.ok(!largo.ok && /42 caracteres/.test(largo.error))
    const muchos = validarConfigTicket({ ...base, mensajeFinal: ['a', 'b', 'c', 'd'] })
    assert.ok(!muchos.ok && /3 renglones/.test(muchos.error))
    assert.ok(!validarConfigTicket({ ...base, anchoPapel: 70 }).ok)
    assert.ok(!validarConfigTicket({ ...base, copias: 3 }).ok)
    const extra = validarConfigTicket({ ...base, otro: true })
    assert.ok(!extra.ok && /otro/.test(extra.error))
})

test('guardarPlantilla: nueva versión, la anterior queda; una versión vieja no se modifica (42501)', async () => {
    const u = await crearUsuarioConRol('administrador')
    const antes = await plantillaVigente()
    const nueva = await guardarPlantilla({ ...base, anchoPapel: 58, copias: 2 }, u.id)
    assert.equal(nueva.version, antes.version + 1)
    const vigente = await plantillaVigente()
    assert.equal(vigente.id, nueva.id)
    assert.equal(vigente.config.anchoPapel, 58)
    const versiones = await versionesPlantilla()
    assert.equal(versiones.filter((v) => v.vigente).length, 1)
    assert.ok(versiones.some((v) => v.id === antes.id && !v.vigente))
    await assert.rejects(
        consultar("UPDATE pos.plantillas_comprobante SET config = '{}'::jsonb WHERE id = $1", [antes.id]),
        (e: unknown) => (e as { code?: string }).code === '42501'
    )
    await assert.rejects(consultar('UPDATE pos.plantillas_comprobante SET vigente = true WHERE id = $1', [antes.id]), (e: unknown) => (e as { code?: string }).code === '42501')
    await assert.rejects(consultar('DELETE FROM pos.plantillas_comprobante WHERE id = $1', [antes.id]), (e: unknown) => (e as { code?: string }).code === '42501')
    const bit = await consultar<{ n: number }>("SELECT count(*)::int AS n FROM pos.bitacora WHERE accion = 'plantilla.cambiar' AND entidad_id = $1", [String(nueva.id)])
    assert.equal(bit[0]?.n, 1)
    await assert.rejects(guardarPlantilla({ ...base, copias: 5 }, u.id), (e: unknown) => (e as { codigo?: string }).codigo === 'VALIDACION')
})

test('archivarLogoActual: copia el logo del motor una sola vez', async () => {
    const vacio = await consultar<{ n: number }>("SELECT count(*)::int AS n FROM sifen.archivos WHERE nombre = 'logo'")
    if ((vacio[0]?.n ?? 0) === 0) assert.equal(await archivarLogoActual(pool), null)
    const png = Buffer.from('89504e470d0a1a0a0000000d49484452000000010000000108060000001f15c4890000000d4944415478da63f8ffff3f0005fe02fea7d6a4af0000000049454e44ae426082', 'hex')
    const sha = createHash('sha256').update(png).digest('hex')
    await consultar(
        `INSERT INTO sifen.archivos (nombre, tipo_mime, contenido, sha256) VALUES ('logo', 'image/png', $1, $2)
         ON CONFLICT (nombre) DO UPDATE SET tipo_mime = EXCLUDED.tipo_mime, contenido = EXCLUDED.contenido, sha256 = EXCLUDED.sha256`,
        [png, sha]
    )
    assert.equal(await archivarLogoActual(pool), sha)
    assert.equal(await archivarLogoActual(pool), sha)
    const l = await logoArchivado(sha)
    assert.equal(l?.tipoMime, 'image/png')
    assert.ok(l?.contenido.equals(png))
})
