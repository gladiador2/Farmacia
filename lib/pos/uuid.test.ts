import { test } from 'node:test'
import assert from 'node:assert/strict'
import { z } from 'zod'
import { uuidNuevo } from './uuid.ts'

test('U-UUID-01: arma un UUID v4 aunque no exista crypto.randomUUID (POS abierto por http desde otra PC de la red)', () => {
    const original = Object.getOwnPropertyDescriptor(Object.getPrototypeOf(crypto), 'randomUUID')
    Object.defineProperty(crypto, 'randomUUID', { value: undefined, configurable: true })
    try {
        const hechos = Array.from({ length: 200 }, () => uuidNuevo())
        for (const u of hechos) {
            assert.match(u, /^[0-9a-f]{8}-[0-9a-f]{4}-4[0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/)
            assert.equal(z.uuid().safeParse(u).success, true, 'lo acepta la validación del servidor')
        }
        assert.equal(new Set(hechos).size, hechos.length)
    } finally {
        delete (crypto as { randomUUID?: unknown }).randomUUID
        assert.ok(original, 'randomUUID vuelve a ser el de Node')
    }
})
