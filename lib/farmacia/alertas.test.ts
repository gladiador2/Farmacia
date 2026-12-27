import { test } from 'node:test'
import assert from 'node:assert/strict'
import { articuloConLote, crearUsuarioConRol } from '../pos/pruebas/fixtures.ts'
import { obtenerAlertas } from './alertas.ts'

test('alertas: franjas 90/60/30, vencidos y stock bajo', async () => {
    const u = await crearUsuarioConRol('regente')
    const ahora = new Date('2026-06-01T15:00:00Z')
    const casos = { vencido: '2026-05-31', critico: '2026-06-20', alerta: '2026-07-20', aviso: '2026-08-20', ok: '2027-01-01' }
    const ids: Record<string, number> = {}
    for (const [k, v] of Object.entries(casos)) ids[k] = (await articuloConLote({ usuarioId: u.id, vencimiento: v, cantidad: 3 })).loteId
    const bajo = await articuloConLote({ usuarioId: u.id, extra: { stockMinimo: 50 }, cantidad: 3 })
    const a = await obtenerAlertas(undefined, ahora)
    assert.equal(a.hoy, '2026-06-01')
    assert.ok(a.vencidos.some((l) => l.loteId === ids.vencido && l.dias === -1))
    assert.ok(a.criticos.some((l) => l.loteId === ids.critico))
    assert.ok(a.alertas.some((l) => l.loteId === ids.alerta))
    assert.ok(a.avisos.some((l) => l.loteId === ids.aviso))
    const todos = [...a.vencidos, ...a.criticos, ...a.alertas, ...a.avisos]
    assert.ok(!todos.some((l) => l.loteId === ids.ok))
    assert.ok(a.stockBajo.some((s) => s.articuloId === bajo.articulo.id && s.saldoVendible === 3))
})
