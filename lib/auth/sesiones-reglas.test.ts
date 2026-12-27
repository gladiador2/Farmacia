import { test } from 'node:test'
import assert from 'node:assert/strict'
import { decidirExpiracion, debeRenovar } from './sesiones-reglas.ts'
import type { DatosVigencia } from './sesiones-reglas.ts'

const base: DatosVigencia = {
    revocadaEn: null,
    expiraEn: new Date('2026-12-21T18:00:00Z'),
    ultimaActividadEn: new Date('2026-12-21T12:00:00Z'),
    inactividadMinutos: 30,
    usuarioActivo: true,
    versionSesion: 1,
    versionUsuario: 1,
}

test('decidirExpiracion: vigente', () => {
    assert.deepEqual(decidirExpiracion(base, new Date('2026-12-21T12:29:59Z')), { vigente: true })
})

test('decidirExpiracion: inactividad en el borde exacto', () => {
    assert.deepEqual(decidirExpiracion(base, new Date('2026-12-21T12:30:00Z')), { vigente: false, codigo: 'SESION_EXPIRADA', revocar: 'inactividad' })
})

test('decidirExpiracion: expiración absoluta gana', () => {
    const s = { ...base, ultimaActividadEn: new Date('2026-12-21T17:59:00Z') }
    assert.deepEqual(decidirExpiracion(s, new Date('2026-12-21T18:00:00Z')), { vigente: false, codigo: 'SESION_EXPIRADA', revocar: 'expirada' })
})

test('decidirExpiracion: revocada, desactivado y versión distinta', () => {
    const t = new Date('2026-12-21T12:10:00Z')
    assert.deepEqual(decidirExpiracion({ ...base, revocadaEn: t }, t), { vigente: false, codigo: 'NO_AUTENTICADO', revocar: null })
    assert.deepEqual(decidirExpiracion({ ...base, usuarioActivo: false }, t), { vigente: false, codigo: 'NO_AUTENTICADO', revocar: 'usuario_desactivado' })
    assert.deepEqual(decidirExpiracion({ ...base, versionUsuario: 2 }, t), { vigente: false, codigo: 'NO_AUTENTICADO', revocar: 'clave_cambiada' })
})

test('debeRenovar solo pasados 60 s', () => {
    assert.equal(debeRenovar(base.ultimaActividadEn, new Date('2026-12-21T12:01:00Z')), false)
    assert.equal(debeRenovar(base.ultimaActividadEn, new Date('2026-12-21T12:01:01Z')), true)
})
