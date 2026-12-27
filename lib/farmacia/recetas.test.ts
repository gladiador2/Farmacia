import { test } from 'node:test'
import assert from 'node:assert/strict'
import { REGLAS_RECETA, validarReceta } from './recetas.ts'
import type { RecetaEntrada } from './recetas.ts'

const HOY = '2026-06-15'
const VALIDEZ = 30

function receta(extra: Partial<RecetaEntrada> = {}): RecetaEntrada {
    return {
        tipo: 'oficial',
        numero: 'R-0001',
        fechaEmision: '2026-06-10',
        prescriptor: { nombre: 'Dra. Ana Prueba', registro: 'MP 1234' },
        paciente: { nombre: 'Juan Paciente', documentoTipo: 1, documento: '1234567' },
        retenida: true,
        ...extra,
    }
}

const rutas = (e: { ruta: string }[]) => e.map((x) => x.ruta)

test('U-REC-01: venta libre no pide receta; las demás condiciones sí', () => {
    assert.deepEqual(validarReceta('venta_libre', null, HOY, VALIDEZ), [])
    for (const c of ['bajo_receta', 'receta_archivada', 'controlado_psicotropico', 'controlado_estupefaciente'] as const) {
        assert.deepEqual(rutas(validarReceta(c, null, HOY, VALIDEZ)), ['receta'], c)
    }
    assert.equal(REGLAS_RECETA.controlado_psicotropico.libro, true)
    assert.equal(REGLAS_RECETA.receta_archivada.libro, false)
})

test('U-REC-02: tipo de receta no aceptado', () => {
    assert.deepEqual(validarReceta('bajo_receta', receta({ tipo: 'simple', paciente: null, retenida: false }), HOY, VALIDEZ), [])
    assert.deepEqual(rutas(validarReceta('receta_archivada', receta({ tipo: 'simple' }), HOY, VALIDEZ)), ['receta.tipo'])
    assert.deepEqual(rutas(validarReceta('controlado_estupefaciente', receta({ tipo: 'archivada' }), HOY, VALIDEZ)), ['receta.tipo'])
    assert.deepEqual(validarReceta('controlado_psicotropico', receta({ tipo: 'archivada' }), HOY, VALIDEZ), [])
})

test('U-REC-03: falta el documento del paciente o el registro del prescriptor', () => {
    assert.deepEqual(rutas(validarReceta('controlado_psicotropico', receta({ paciente: null }), HOY, VALIDEZ)), ['receta.paciente'])
    assert.deepEqual(
        rutas(validarReceta('receta_archivada', receta({ prescriptor: { nombre: 'Dr. Sin Registro', registro: ' ' } }), HOY, VALIDEZ)),
        ['receta.prescriptor.registro']
    )
    // bajo receta simple no exige ninguno de los dos
    assert.deepEqual(validarReceta('bajo_receta', receta({ paciente: null, prescriptor: { nombre: 'Dr. Simple' } }), HOY, VALIDEZ), [])
})

test('U-REC-04: receta archivada o controlada no retenida', () => {
    assert.deepEqual(rutas(validarReceta('controlado_estupefaciente', receta({ retenida: false }), HOY, VALIDEZ)), ['receta.retenida'])
    assert.deepEqual(rutas(validarReceta('receta_archivada', receta({ retenida: false }), HOY, VALIDEZ)), ['receta.retenida'])
})

test('U-REC-05: vencida (31 días) o con fecha futura', () => {
    assert.deepEqual(validarReceta('bajo_receta', receta({ fechaEmision: '2026-05-16' }), HOY, VALIDEZ), []) // 30 días
    assert.deepEqual(rutas(validarReceta('bajo_receta', receta({ fechaEmision: '2026-05-15' }), HOY, VALIDEZ)), ['receta.fechaEmision'])
    assert.deepEqual(rutas(validarReceta('bajo_receta', receta({ fechaEmision: '2026-06-16' }), HOY, VALIDEZ)), ['receta.fechaEmision'])
    assert.deepEqual(rutas(validarReceta('bajo_receta', receta({ fechaEmision: '15/06/2026' }), HOY, VALIDEZ)), ['receta.fechaEmision'])
})

test('U-REC-06: tope de unidades por receta', () => {
    assert.deepEqual(validarReceta('controlado_psicotropico', receta(), HOY, VALIDEZ, { unidadesBase: 30, maxUnidades: 30 }), [])
    const e = validarReceta('controlado_psicotropico', receta(), HOY, VALIDEZ, { unidadesBase: 31, maxUnidades: 30, ruta: 'recetas.0' })
    assert.deepEqual(rutas(e), ['recetas.0'])
    assert.match(e[0].mensaje, /máximo/)
    assert.deepEqual(validarReceta('controlado_psicotropico', receta(), HOY, VALIDEZ, { unidadesBase: 999, maxUnidades: null }), [])
})
